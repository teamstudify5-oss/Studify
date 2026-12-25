export type OmrOption = 'A' | 'B' | 'C' | 'D';
export type OmrQuestionStatus = 'solved' | 'guess' | 'revisit';
export type SolveSyncMode = 'web_locks' | 'idb_tx' | 'single_tab';
export type SolvePersistenceStatus = 'idle' | 'saving' | 'saved_local' | 'saved_cloud' | 'save_failed';

export interface OmrEntry {
  selectedOption?: OmrOption;
  status?: OmrQuestionStatus;
  updatedAt: string;
}

export interface SolveSession {
  paperId: string;
  paperTitle: string;
  subject?: string;
  examBoard?: string;
  year?: number;
  userScopeId: string; // 'guest' or user.id
  questionCount: number;
  durationMinutes: number;
  startedAtMs: number;
  deadlineMs: number | null;
  remainingSecAtPause: number | null;
  isPaused: boolean;
  isEnded: boolean;
  endedAt?: string;
  lastActiveTab: 'paper' | 'omr';
  linkedProjectId?: string;
  omrEntries: Record<number, OmrEntry>;
  quarantinedNotice?: string;
  updatedAt: string;
}

export interface SolveStateSaveResult {
  session: SolveSession | null;
  status: SolvePersistenceStatus;
  syncMode: SolveSyncMode;
  error?: string;
}

const SOLVE_INDEX_KEY_PREFIX = 'studify_solve_sessions_v1_';
const SOLVE_QUARANTINE_PREFIX = 'studify_solve_quarantine_v1_';
const SOLVE_IDB_NAME = 'studify_solve_sessions_db_v1';
const SOLVE_IDB_STORE = 'sessions';
const SYNC_CHANNEL_NAME = 'studify_solve_sync';

let activeBroadcastChannel: BroadcastChannel | null = null;
const sessionMemoryStore = new Map<string, Record<string, SolveSession>>();
const sequentialQueueMap = new Map<string, Promise<unknown>>();

function getScopeKey(scopeId?: string | null): string {
  return scopeId && scopeId.trim() ? scopeId.trim() : 'guest';
}

function getLocalStorageKey(scopeId: string): string {
  return `${SOLVE_INDEX_KEY_PREFIX}${scopeId}`;
}

export function detectSolveSyncMode(): SolveSyncMode {
  if (typeof navigator !== 'undefined' && typeof (navigator as any).locks?.request === 'function') {
    return 'web_locks';
  }
  if (typeof indexedDB !== 'undefined') {
    return 'idb_tx';
  }
  return 'single_tab';
}

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!activeBroadcastChannel) {
    try {
      activeBroadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return activeBroadcastChannel;
}

function hasIdb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openSolveDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(SOLVE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SOLVE_IDB_STORE)) {
          db.createObjectStore(SOLVE_IDB_STORE, { keyPath: 'scopeKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Could not open Solve Mode database.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = String((err as any).name || '');
  const msg = String((err as any).message || '').toLowerCase();
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || msg.includes('quota');
}

function safeParseSessionMap(raw: string | null, scopeId: string): { map: Record<string, SolveSession>; corrupted: boolean } {
  if (!raw) return { map: {}, corrupted: false };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid solve session store format.');
    }
    const cleanMap: Record<string, SolveSession> = {};
    for (const [pid, val] of Object.entries(parsed)) {
      if (val && typeof val === 'object' && typeof (val as any).paperId === 'string') {
        cleanMap[pid] = val as SolveSession;
      }
    }
    return { map: cleanMap, corrupted: false };
  } catch {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(`${SOLVE_QUARANTINE_PREFIX}${scopeId}_${Date.now()}`, raw);
      } catch {
        // ignore quarantine write failures
      }
    }
    return { map: {}, corrupted: true };
  }
}

function readSessionsSync(scopeId: string): { map: Record<string, SolveSession>; corrupted: boolean } {
  if (typeof localStorage === 'undefined') {
    return { map: { ...(sessionMemoryStore.get(scopeId) || {}) }, corrupted: false };
  }
  try {
    const raw = localStorage.getItem(getLocalStorageKey(scopeId));
    const parsed = safeParseSessionMap(raw, scopeId);
    if (parsed.corrupted) {
      localStorage.removeItem(getLocalStorageKey(scopeId));
    }
    return parsed;
  } catch {
    return { map: { ...(sessionMemoryStore.get(scopeId) || {}) }, corrupted: false };
  }
}

function writeSessionsSync(scopeId: string, map: Record<string, SolveSession>): void {
  sessionMemoryStore.set(scopeId, map);
  if (typeof localStorage === 'undefined') return;
  const key = getLocalStorageKey(scopeId);
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch (err) {
    if (!isQuotaError(err)) throw err;
    // Evict oldest ended sessions first and retry
    const entries = Object.entries(map).sort((a, b) =>
      (a[1].updatedAt || '').localeCompare(b[1].updatedAt || '')
    );
    const trimmed = { ...map };
    let evicted = false;
    for (const [pid, s] of entries) {
      if (s.isEnded) {
        delete trimmed[pid];
        evicted = true;
      }
    }
    if (!evicted && entries.length > 1) {
      delete trimmed[entries[0][0]];
    }
    sessionMemoryStore.set(scopeId, trimmed);
    localStorage.setItem(key, JSON.stringify(trimmed));
  }
}

function mergeSessionRecords(existing: SolveSession | undefined, incoming: SolveSession): SolveSession {
  if (!existing) return incoming;
  const mergedEntries: Record<number, OmrEntry> = { ...(existing.omrEntries || {}) };
  for (const [qStr, incEntry] of Object.entries(incoming.omrEntries || {})) {
    const qNum = Number(qStr);
    const curEntry = mergedEntries[qNum];
    if (!curEntry || (incEntry.updatedAt || '') >= (curEntry.updatedAt || '')) {
      mergedEntries[qNum] = incEntry;
    }
  }
  const latest = (incoming.updatedAt || '') >= (existing.updatedAt || '') ? incoming : existing;
  return {
    ...latest,
    omrEntries: mergedEntries,
  };
}

async function runSerializedMutation<T>(scopeId: string, fn: () => Promise<T>): Promise<{ result: T; syncMode: SolveSyncMode }> {
  const mode = detectSolveSyncMode();
  const lockName = `studify_solve_lock_${scopeId}`;

  if (mode === 'web_locks') {
    const result = await (navigator as any).locks.request(lockName, async () => fn());
    return { result, syncMode: 'web_locks' };
  }

  // Always serialize within the current tab using a promise chain as well
  const prev = sequentialQueueMap.get(lockName) || Promise.resolve();
  const next = prev.then(() => fn(), () => fn());
  sequentialQueueMap.set(lockName, next);
  const result = await next;
  return { result, syncMode: mode };
}

export function computeRemainingSeconds(session: SolveSession, nowMs: number = Date.now()): number {
  if (session.isEnded) return 0;
  if (session.isPaused) {
    return Math.max(0, Math.round(session.remainingSecAtPause ?? session.durationMinutes * 60));
  }
  if (session.deadlineMs !== null) {
    return Math.max(0, Math.round((session.deadlineMs - nowMs) / 1000));
  }
  return Math.max(0, Math.round(session.durationMinutes * 60));
}

export function createInitialSolveSession(params: {
  paperId: string;
  paperTitle: string;
  subject?: string;
  examBoard?: string;
  year?: number;
  userScopeId?: string | null;
  questionCount?: number;
  durationMinutes?: number;
  linkedProjectId?: string;
}): SolveSession {
  const now = Date.now();
  const durationMinutes = Math.max(5, Math.min(360, params.durationMinutes || 180));
  const questionCount = Math.max(5, Math.min(200, params.questionCount || 40));
  return {
    paperId: params.paperId,
    paperTitle: params.paperTitle,
    subject: params.subject,
    examBoard: params.examBoard,
    year: params.year,
    userScopeId: getScopeKey(params.userScopeId),
    questionCount,
    durationMinutes,
    startedAtMs: now,
    deadlineMs: now + durationMinutes * 60 * 1000,
    remainingSecAtPause: null,
    isPaused: false,
    isEnded: false,
    lastActiveTab: 'paper',
    linkedProjectId: params.linkedProjectId,
    omrEntries: {},
    updatedAt: new Date(now).toISOString(),
  };
}

export const solveSessionService = {
  detectSyncMode: detectSolveSyncMode,

  async getSession(paperId: string, scopeId?: string | null): Promise<{ session: SolveSession | null; quarantinedNotice?: string }> {
    const scope = getScopeKey(scopeId);
    if (hasIdb()) {
      try {
        const db = await openSolveDb();
        try {
          const idbMap = await new Promise<Record<string, SolveSession> | null>((resolve, reject) => {
            const tx = db.transaction(SOLVE_IDB_STORE, 'readonly');
            const req = tx.objectStore(SOLVE_IDB_STORE).get(scope);
            req.onsuccess = () => resolve((req.result as any)?.sessions || null);
            req.onerror = () => reject(req.error);
          });
          if (idbMap && idbMap[paperId]) {
            return { session: idbMap[paperId] };
          }
        } finally {
          db.close();
        }
      } catch {
        // Fallback to localStorage below
      }
    }

    const { map, corrupted } = readSessionsSync(scope);
    return {
      session: map[paperId] || null,
      quarantinedNotice: corrupted
        ? 'Corrupted local solve session data was safely quarantined and a fresh session was prepared.'
        : undefined,
    };
  },

  async saveSession(session: SolveSession): Promise<SolveStateSaveResult> {
    const scope = getScopeKey(session.userScopeId);
    const stamped: SolveSession = {
      ...session,
      userScopeId: scope,
      updatedAt: new Date().toISOString(),
    };

    try {
      const { result: saved, syncMode } = await runSerializedMutation(scope, async () => {
        if (hasIdb()) {
          try {
            const db = await openSolveDb();
            try {
              const merged = await new Promise<SolveSession>((resolve, reject) => {
                const tx = db.transaction(SOLVE_IDB_STORE, 'readwrite');
                const store = tx.objectStore(SOLVE_IDB_STORE);
                const getReq = store.get(scope);
                getReq.onsuccess = () => {
                  const existingMap: Record<string, SolveSession> = (getReq.result as any)?.sessions || {};
                  const mergedSession = mergeSessionRecords(existingMap[stamped.paperId], stamped);
                  existingMap[stamped.paperId] = mergedSession;
                  store.put({ scopeKey: scope, sessions: existingMap, updatedAt: stamped.updatedAt });
                  tx.oncomplete = () => resolve(mergedSession);
                };
                getReq.onerror = () => reject(getReq.error);
                tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
              });
              try {
                const ls = readSessionsSync(scope).map;
                ls[stamped.paperId] = merged;
                writeSessionsSync(scope, ls);
              } catch {
                // ignore secondary localStorage quota issue if IDB succeeded
              }
              return merged;
            } finally {
              db.close();
            }
          } catch (idbErr) {
            // Fall through to localStorage atomic write
            console.warn('Solve IDB save fallback:', idbErr);
          }
        }

        const { map } = readSessionsSync(scope);
        const merged = mergeSessionRecords(map[stamped.paperId], stamped);
        map[stamped.paperId] = merged;
        writeSessionsSync(scope, map);
        return merged;
      });

      const ch = getChannel();
      if (ch) {
        try {
          ch.postMessage({ type: 'solve_session_updated', scopeId: scope, paperId: saved.paperId, updatedAt: saved.updatedAt });
        } catch {
          // ignore
        }
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('studify:solve-session-updated', { detail: { paperId: saved.paperId } }));
      }

      return { session: saved, status: 'saved_local', syncMode };
    } catch (err) {
      return {
        session: stamped,
        status: 'save_failed',
        syncMode: detectSolveSyncMode(),
        error: err instanceof Error ? err.message : 'Unable to save session locally.',
      };
    }
  },

  async listResumableSessions(scopeId?: string | null): Promise<SolveSession[]> {
    const scope = getScopeKey(scopeId);
    let combined: Record<string, SolveSession> = {};

    if (hasIdb()) {
      try {
        const db = await openSolveDb();
        try {
          const idbMap = await new Promise<Record<string, SolveSession> | null>((resolve, reject) => {
            const tx = db.transaction(SOLVE_IDB_STORE, 'readonly');
            const req = tx.objectStore(SOLVE_IDB_STORE).get(scope);
            req.onsuccess = () => resolve((req.result as any)?.sessions || null);
            req.onerror = () => reject(req.error);
          });
          if (idbMap) combined = { ...idbMap };
        } finally {
          db.close();
        }
      } catch {
        // fallback below
      }
    }

    const lsMap = readSessionsSync(scope).map;
    for (const [pid, s] of Object.entries(lsMap)) {
      combined[pid] = mergeSessionRecords(combined[pid], s);
    }

    return Object.values(combined)
      .filter((s) => !s.isEnded && (Object.keys(s.omrEntries || {}).length > 0 || s.isPaused || computeRemainingSeconds(s) < s.durationMinutes * 60))
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  },

  async deleteSession(paperId: string, scopeId?: string | null): Promise<void> {
    const scope = getScopeKey(scopeId);
    await runSerializedMutation(scope, async () => {
      if (hasIdb()) {
        try {
          const db = await openSolveDb();
          try {
            await new Promise<void>((resolve, reject) => {
              const tx = db.transaction(SOLVE_IDB_STORE, 'readwrite');
              const store = tx.objectStore(SOLVE_IDB_STORE);
              const req = store.get(scope);
              req.onsuccess = () => {
                const map: Record<string, SolveSession> = (req.result as any)?.sessions || {};
                delete map[paperId];
                store.put({ scopeKey: scope, sessions: map, updatedAt: new Date().toISOString() });
                tx.oncomplete = () => resolve();
              };
              req.onerror = () => reject(req.error);
            });
          } finally {
            db.close();
          }
        } catch {
          // ignore
        }
      }
      const { map } = readSessionsSync(scope);
      delete map[paperId];
      try {
        writeSessionsSync(scope, map);
      } catch {
        // ignore
      }
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('studify:solve-session-updated', { detail: { paperId } }));
    }
  },

  subscribeCrossTabUpdates(onUpdate: (payload: { paperId: string; scopeId: string }) => void): () => void {
    const ch = getChannel();
    if (!ch) return () => {};
    const handler = (ev: MessageEvent) => {
      if (ev.data?.type === 'solve_session_updated' && ev.data?.paperId) {
        onUpdate({ paperId: String(ev.data.paperId), scopeId: String(ev.data.scopeId || 'guest') });
      }
    };
    ch.addEventListener('message', handler);
    return () => ch.removeEventListener('message', handler);
  },

  clearInMemoryForTest(): void {
    sessionMemoryStore.clear();
  },
};
