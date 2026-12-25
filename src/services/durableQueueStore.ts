const RECOVERY_DB_NAME = 'studify_recovery_queues_v1';
const RECOVERY_DB_VERSION = 1;
const STORE_QUOTA = 'pending_quota_credits';
const STORE_CLEANUP = 'pending_cleanup_confirmations';

export interface PendingQuotaCreditJob {
  paperId: string;
  userId: string;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingCleanupConfirmationJob {
  id: string;
  action: 'abandon' | 'confirm';
  paths: string[];
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
  createdAt: string;
}

const BACKOFF_MS = [10_000, 30_000, 120_000, 600_000];

export function computeBackoffDelayMs(attempt: number): number {
  const idx = Math.max(0, Math.min(BACKOFF_MS.length - 1, attempt - 1));
  return BACKOFF_MS[idx];
}

const memoryQuotaQueue = new Map<string, PendingQuotaCreditJob>();
const memoryCleanupQueue = new Map<string, PendingCleanupConfirmationJob>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openRecoveryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(RECOVERY_DB_NAME, RECOVERY_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_QUOTA)) {
          db.createObjectStore(STORE_QUOTA, { keyPath: 'paperId' });
        }
        if (!db.objectStoreNames.contains(STORE_CLEANUP)) {
          db.createObjectStore(STORE_CLEANUP, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open recovery queue database.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function putInStore<T>(storeName: string, record: T): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openRecoveryDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to persist recovery job.'));
    });
  } finally {
    db.close();
  }
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  if (!hasIndexedDb()) return [];
  const db = await openRecoveryDb();
  try {
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('Failed to read recovery queue.'));
    });
  } finally {
    db.close();
  }
}

async function deleteFromStore(storeName: string, key: string): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openRecoveryDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete recovery job.'));
    });
  } finally {
    db.close();
  }
}

export const durableQueueStore = {
  async enqueueQuotaCredit(paperId: string, userId: string, lastError?: string): Promise<PendingQuotaCreditJob> {
    const existingList = await this.listQuotaCredits();
    const existing = existingList.find((j) => j.paperId === paperId);
    const attempts = (existing?.attempts || 0) + 1;
    const now = Date.now();
    const job: PendingQuotaCreditJob = {
      paperId,
      userId,
      attempts,
      nextAttemptAt: now + computeBackoffDelayMs(attempts),
      lastError,
      createdAt: existing?.createdAt || new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };
    memoryQuotaQueue.set(paperId, job);
    await putInStore(STORE_QUOTA, job).catch(() => undefined);
    return job;
  },

  async listQuotaCredits(userId?: string): Promise<PendingQuotaCreditJob[]> {
    const all = hasIndexedDb()
      ? await getAllFromStore<PendingQuotaCreditJob>(STORE_QUOTA).catch(() => Array.from(memoryQuotaQueue.values()))
      : Array.from(memoryQuotaQueue.values());
    return userId ? all.filter((j) => j.userId === userId) : all;
  },

  async removeQuotaCredit(paperId: string): Promise<void> {
    memoryQuotaQueue.delete(paperId);
    await deleteFromStore(STORE_QUOTA, paperId).catch(() => undefined);
  },

  async enqueueCleanupConfirmation(
    action: 'abandon' | 'confirm',
    paths: string[],
    lastError?: string
  ): Promise<PendingCleanupConfirmationJob> {
    const id = `${action}:${paths.slice().sort().join('|')}`;
    const existingList = await this.listCleanupConfirmations();
    const existing = existingList.find((j) => j.id === id);
    const attempts = (existing?.attempts || 0) + 1;
    const now = Date.now();
    const job: PendingCleanupConfirmationJob = {
      id,
      action,
      paths,
      attempts,
      nextAttemptAt: now + computeBackoffDelayMs(attempts),
      lastError,
      createdAt: existing?.createdAt || new Date(now).toISOString(),
    };
    memoryCleanupQueue.set(id, job);
    await putInStore(STORE_CLEANUP, job).catch(() => undefined);
    return job;
  },

  async listCleanupConfirmations(): Promise<PendingCleanupConfirmationJob[]> {
    if (!hasIndexedDb()) return Array.from(memoryCleanupQueue.values());
    return getAllFromStore<PendingCleanupConfirmationJob>(STORE_CLEANUP).catch(() =>
      Array.from(memoryCleanupQueue.values())
    );
  },

  async removeCleanupConfirmation(id: string): Promise<void> {
    memoryCleanupQueue.delete(id);
    await deleteFromStore(STORE_CLEANUP, id).catch(() => undefined);
  },

  clearInMemoryForTest(): void {
    memoryQuotaQueue.clear();
    memoryCleanupQueue.clear();
  },
};
