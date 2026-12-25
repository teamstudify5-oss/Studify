import { supabase } from '../supabaseClient.js';
import {
  CreatePaperRequestInput,
  MyPaperRequest,
  PaperRequestSpamReport,
  PaperRequestStatus,
  PublicPaperRequest,
} from '../types/requests';
import { durableQueueStore } from './durableQueueStore';

function mapPublicRequestRow(row: any): PublicPaperRequest {
  return {
    id: String(row.id),
    requesterDisplayName: String(row.requester_display_name || 'Student'),
    examBoard: String(row.exam_board || ''),
    grade: String(row.grade || ''),
    subject: String(row.subject || ''),
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    examType: String(row.exam_type || ''),
    sessionOrShift: String(row.session_or_shift || ''),
    setCode: String(row.set_code || ''),
    examNotes: String(row.exam_notes || ''),
    upvoteCount: Number(row.upvote_count || 0),
    status: (row.status || 'open') as PaperRequestStatus,
    fulfilledPaperId: row.fulfilled_paper_id || null,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapMyRequestRow(row: any): MyPaperRequest {
  return {
    id: String(row.id),
    examBoard: String(row.exam_board || ''),
    grade: String(row.grade || ''),
    subject: String(row.subject || ''),
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    examType: String(row.exam_type || ''),
    sessionOrShift: String(row.session_or_shift || ''),
    setCode: String(row.set_code || ''),
    examNotes: String(row.exam_notes || ''),
    upvoteCount: Number(row.upvote_count || 0),
    status: (row.status || 'open') as PaperRequestStatus,
    fulfilledPaperId: row.fulfilled_paper_id || null,
    reopenedIntoRequestId: row.reopened_into_request_id || null,
    cancellationReason: row.cancellation_reason || null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function generateUploadAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  throw new Error('crypto.randomUUID() is unavailable to generate an upload attempt ID.');
}

function normalizeObjectPath(path: string): string {
  return String(path || '').trim().replace(/^\/+/, '');
}

function isRetiredOrConflictError(err: any): boolean {
  if (!err) return false;
  if (String(err.code || '') === '40901') return true;
  const msg = String(err.message || err || '');
  return /\b40901\b|cannot be reused|requires a fresh path|detached or abandoned|belongs to another upload attempt/i.test(msg);
}

function isTransientNetworkError(err: any): boolean {
  if (!err || isRetiredOrConflictError(err)) return false;
  const msg = String(err.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('load failed') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up')
  );
}

export interface RequestRpcClient {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: any; error: any }>;
}

export function createPaperRequestService(client: RequestRpcClient = supabase) {
  // Tracks active uploadAttemptId per (bucket + paths) flow so network retries reuse the exact same UUID,
  // while abandoned or 40901-retired paths/attempts require both a fresh object path and a fresh uploadAttemptId.
  const activeAttemptByFlow = new Map<string, string>();
  const activeFlowByAttemptId = new Map<string, { bucketId: string; flowKey: string; paths: string[] }>();
  const retiredPaths = new Set<string>();
  const retiredAttemptIds = new Set<string>();

  const isPathRetired = (bucketId: string, cleanPath: string): boolean =>
    retiredPaths.has(cleanPath) || retiredPaths.has(`${bucketId}:${cleanPath}`);

  const retireAttemptId = (attemptId: string | undefined | null) => {
    if (!attemptId) return;
    retiredAttemptIds.add(attemptId);
    const meta = activeFlowByAttemptId.get(attemptId);
    if (meta) {
      if (activeAttemptByFlow.get(meta.flowKey) === attemptId) {
        activeAttemptByFlow.delete(meta.flowKey);
      }
      activeFlowByAttemptId.delete(attemptId);
    }
  };

  const retirePathsAndAttempts = (cleanPaths: string[], bucketId?: string, attemptId?: string) => {
    if (attemptId) {
      retireAttemptId(attemptId);
    }
    for (const cleanPath of cleanPaths) {
      if (!cleanPath) continue;
      if (bucketId) {
        retiredPaths.add(`${bucketId}:${cleanPath}`);
      } else {
        retiredPaths.add(cleanPath);
      }
      for (const [activeId, meta] of activeFlowByAttemptId.entries()) {
        if ((!bucketId || meta.bucketId === bucketId) && meta.paths.includes(cleanPath)) {
          retireAttemptId(activeId);
        }
      }
    }
  };

  return {
    async listPublicRequests(filters?: {
      board?: string | null;
      grade?: string | null;
      subject?: string | null;
      status?: PaperRequestStatus | null;
      limit?: number;
      offset?: number;
    }): Promise<{ requests: PublicPaperRequest[]; error: Error | null }> {
      try {
        // Must pass explicit 6-arg signature matching M3 get_public_paper_requests
        const { data, error } = await client.rpc('get_public_paper_requests', {
          p_board: filters?.board?.trim() || null,
          p_grade: filters?.grade?.trim() || null,
          p_subject: filters?.subject?.trim() || null,
          p_status: filters?.status?.trim() || null,
          p_limit: filters?.limit ?? 50,
          p_offset: filters?.offset ?? 0,
        });

        if (error) {
          return { requests: [], error: new Error(error.message || 'Failed to load paper requests.') };
        }
        const rows = Array.isArray(data) ? data : [];
        return { requests: rows.map(mapPublicRequestRow), error: null };
      } catch (err: any) {
        return { requests: [], error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async listMyRequests(): Promise<{ requests: MyPaperRequest[]; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('get_my_paper_requests');
        if (error) {
          return { requests: [], error: new Error(error.message || 'Failed to load your requests.') };
        }
        const rows = Array.isArray(data) ? data : [];
        return { requests: rows.map(mapMyRequestRow), error: null };
      } catch (err: any) {
        return { requests: [], error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async createRequest(input: CreatePaperRequestInput): Promise<{
      created: boolean;
      duplicate: boolean;
      existingRequestId?: string;
      status?: string;
      request?: MyPaperRequest;
      error: Error | null;
    }> {
      try {
        const { data, error } = await client.rpc('create_paper_request', {
          p_exam_board: input.examBoard.trim(),
          p_grade: input.grade.trim(),
          p_subject: input.subject.trim(),
          p_year: input.year,
          p_exam_type: input.examType?.trim() || '',
          p_session_or_shift: input.sessionOrShift?.trim() || '',
          p_set_code: input.setCode?.trim() || '',
          p_exam_notes: input.examNotes?.trim() || '',
        });

        if (error) {
          return {
            created: false,
            duplicate: false,
            error: new Error(error.message || 'Could not create paper request.'),
          };
        }

        if (data?.duplicate) {
          return {
            created: false,
            duplicate: true,
            existingRequestId: data.existingRequestId,
            status: data.status,
            error: null,
          };
        }

        return {
          created: Boolean(data?.created),
          duplicate: false,
          request: data?.request ? mapMyRequestRow(data.request) : undefined,
          error: null,
        };
      } catch (err: any) {
        return {
          created: false,
          duplicate: false,
          error: err instanceof Error ? err : new Error(String(err)),
        };
      }
    },

    async toggleUpvote(requestId: string): Promise<{ upvoted?: boolean; upvoteCount?: number; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('toggle_paper_request_upvote', {
          p_request_id: requestId,
        });
        if (error) {
          return { error: new Error(error.message || 'Could not update upvote.') };
        }
        return {
          upvoted: Boolean(data?.upvoted),
          upvoteCount: typeof data?.upvoteCount === 'number' ? data.upvoteCount : undefined,
          error: null,
        };
      } catch (err: any) {
        return { error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async cancelRequest(requestId: string, reason: string = 'Cancelled by requester'): Promise<{ cancelled: boolean; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('cancel_paper_request', {
          p_request_id: requestId,
          p_reason: reason,
        });
        if (error) {
          return { cancelled: false, error: new Error(error.message || 'Could not cancel request.') };
        }
        return { cancelled: Boolean(data?.cancelled), error: null };
      } catch (err: any) {
        return { cancelled: false, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async reportSpam(requestId: string, reason: string, details: string = ''): Promise<{ reported: boolean; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('report_paper_request_spam', {
          p_request_id: requestId,
          p_reason: reason,
          p_details: details,
        });
        if (error) {
          return { reported: false, error: new Error(error.message || 'Could not report request.') };
        }
        return { reported: Boolean(data?.reported), error: null };
      } catch (err: any) {
        return { reported: false, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async registerCleanupCandidates(
      bucketId: 'community-pyqs' | 'app-files',
      objectPaths: string[],
      leaseMinutes: number = 15,
      uploadAttemptId?: string
    ): Promise<{ attemptId: string; error: Error | null }> {
      const cleanPaths = objectPaths.map(normalizeObjectPath).filter(Boolean);
      const flowKey = `${bucketId}::${[...cleanPaths].sort().join('|')}`;
      const requestedAttemptId = uploadAttemptId?.trim() || undefined;

      if (requestedAttemptId && retiredAttemptIds.has(requestedAttemptId)) {
        const err = Object.assign(
          new Error('Upload attempt was abandoned or retired (40901). Please use a fresh object path and a fresh uploadAttemptId.'),
          { code: '40901' }
        );
        return { attemptId: requestedAttemptId, error: err };
      }

      if (cleanPaths.some((p) => isPathRetired(bucketId, p))) {
        if (requestedAttemptId) {
          retireAttemptId(requestedAttemptId);
        }
        const err = Object.assign(
          new Error('Storage path was abandoned or retired (40901). Please use a fresh object path and a fresh uploadAttemptId.'),
          { code: '40901' }
        );
        return { attemptId: requestedAttemptId || '', error: err };
      }

      const existingFlowAttemptId = cleanPaths.length > 0 ? activeAttemptByFlow.get(flowKey) : undefined;
      const attemptId =
        existingFlowAttemptId && !retiredAttemptIds.has(existingFlowAttemptId)
          ? existingFlowAttemptId
          : requestedAttemptId || generateUploadAttemptId();

      if (cleanPaths.length > 0) {
        activeAttemptByFlow.set(flowKey, attemptId);
        activeFlowByAttemptId.set(attemptId, { bucketId, flowKey, paths: cleanPaths });
      }

      if (objectPaths.length === 0) return { attemptId, error: null };

      const maxAttempts = 3;
      let lastError: any = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const leaseUntil = new Date(Date.now() + leaseMinutes * 60_000).toISOString();
        try {
          const { error } = await client.rpc('register_storage_cleanup_candidates', {
            p_bucket_id: bucketId,
            p_object_paths: objectPaths,
            p_lease_until: leaseUntil,
            p_upload_attempt_id: attemptId,
          });

          if (!error) {
            return { attemptId, error: null };
          }

          lastError = error;
          if (isRetiredOrConflictError(error)) {
            retirePathsAndAttempts(cleanPaths, bucketId, attemptId);
            const conflictErr = Object.assign(
              new Error(error.message || 'Storage path or upload attempt retired (40901). Use a fresh object path and a fresh uploadAttemptId.'),
              { code: '40901' }
            );
            return { attemptId, error: conflictErr };
          }

          if (!isTransientNetworkError(error) || attempt === maxAttempts) {
            break;
          }
        } catch (err: any) {
          lastError = err;
          if (isRetiredOrConflictError(err)) {
            retirePathsAndAttempts(cleanPaths, bucketId, attemptId);
            const conflictErr = Object.assign(
              new Error(err?.message || 'Storage path or upload attempt retired (40901). Use a fresh object path and a fresh uploadAttemptId.'),
              { code: '40901' }
            );
            return { attemptId, error: conflictErr };
          }
          if (!isTransientNetworkError(err) || attempt === maxAttempts) {
            break;
          }
        }

        await new Promise((resolve) => setTimeout(resolve, attempt * 100));
      }

      return {
        attemptId,
        error: lastError instanceof Error
          ? lastError
          : new Error(lastError?.message || 'Failed to register upload lease.'),
      };
    },

    async refreshUploadLease(objectPaths: string[], leaseMinutes: number = 15): Promise<void> {
      if (objectPaths.length === 0) return;
      const leaseUntil = new Date(Date.now() + leaseMinutes * 60_000).toISOString();
      await client.rpc('refresh_upload_lease', {
        p_object_paths: objectPaths,
        p_lease_until: leaseUntil,
      });
    },

    async markUploadAbandoned(objectPaths: string[]): Promise<void> {
      if (objectPaths.length === 0) return;
      const cleanPaths = objectPaths.map(normalizeObjectPath).filter(Boolean);
      retirePathsAndAttempts(cleanPaths);
      try {
        const { error } = await client.rpc('mark_upload_attempt_abandoned', {
          p_object_paths: objectPaths,
        });
        if (error) {
          await durableQueueStore.enqueueCleanupConfirmation('abandon', objectPaths, error.message);
        }
      } catch (err: any) {
        await durableQueueStore.enqueueCleanupConfirmation('abandon', objectPaths, err?.message || 'network_error');
      }
    },

    async confirmPathsCommitted(objectPaths: string[]): Promise<void> {
      if (objectPaths.length === 0) return;
      const cleanPaths = objectPaths.map(normalizeObjectPath).filter(Boolean);
      retirePathsAndAttempts(cleanPaths);
      try {
        const { error } = await client.rpc('confirm_upload_paths_committed', {
          p_object_paths: objectPaths,
        });
        if (error) {
          await durableQueueStore.enqueueCleanupConfirmation('confirm', objectPaths, error.message);
        }
      } catch (err: any) {
        await durableQueueStore.enqueueCleanupConfirmation('confirm', objectPaths, err?.message || 'network_error');
      }
    },

    async flushPendingCleanupConfirmations(): Promise<{ processed: number }> {
      const jobs = await durableQueueStore.listCleanupConfirmations();
      const now = Date.now();
      let processed = 0;
      for (const job of jobs) {
        if (job.nextAttemptAt > now) continue;
        try {
          const fn = job.action === 'abandon' ? 'mark_upload_attempt_abandoned' : 'confirm_upload_paths_committed';
          const { error } = await client.rpc(fn, { p_object_paths: job.paths });
          if (!error) {
            await durableQueueStore.removeCleanupConfirmation(job.id);
            processed += 1;
          } else {
            await durableQueueStore.enqueueCleanupConfirmation(job.action, job.paths, error.message);
          }
        } catch (err: any) {
          await durableQueueStore.enqueueCleanupConfirmation(job.action, job.paths, err?.message || 'retry_error');
        }
      }
      return { processed };
    },

    async publishPaperAndFulfillRequest(params: {
      requestId: string | null;
      idempotencyKey: string;
      title: string;
      subject: string;
      grade: string;
      examBoard: string;
      year: number | null;
      chapter?: string;
      description?: string;
      fileName: string;
      filePath: string;
      fileUrl: string;
      fileSizeBytes: number;
      tags: string[];
      sections: unknown[];
      uploaderDisplayName: string;
      totalMarks: number | null;
      timeAllowedMinutes: number | null;
    }): Promise<{ data: any | null; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('publish_paper_and_fulfill_request', {
          p_request_id: params.requestId,
          p_idempotency_key: params.idempotencyKey,
          p_title: params.title,
          p_subject: params.subject,
          p_grade: params.grade,
          p_exam_board: params.examBoard,
          p_year: params.year,
          p_chapter: params.chapter || '',
          p_description: params.description || '',
          p_file_name: params.fileName,
          p_file_path: params.filePath,
          p_file_url: params.fileUrl,
          p_file_size_bytes: params.fileSizeBytes,
          p_tags: params.tags,
          p_sections: params.sections,
          p_uploader_display_name: params.uploaderDisplayName,
          p_total_marks: params.totalMarks,
          p_time_allowed_minutes: params.timeAllowedMinutes,
        });
        if (error) {
          return { data: null, error: new Error(error.message || 'Publish failed.') };
        }
        return { data, error: null };
      } catch (err: any) {
        return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async checkFulfillmentStatus(idempotencyKey: string): Promise<{ found: boolean; requestId?: string; requestStatus?: string; paper?: any }> {
      try {
        const { data, error } = await client.rpc('check_paper_fulfillment_status', {
          p_idempotency_key: idempotencyKey,
        });
        if (error || !data) return { found: false };
        return {
          found: Boolean(data.found),
          requestId: data.requestId,
          requestStatus: data.requestStatus,
          paper: data.paper,
        };
      } catch {
        return { found: false };
      }
    },

    async adminListSpamReports(): Promise<{ reports: PaperRequestSpamReport[]; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('admin_list_paper_request_spam_reports');
        if (error) {
          return { reports: [], error: new Error(error.message || 'Failed to load spam reports.') };
        }
        const list = Array.isArray(data) ? data : [];
        return { reports: list as PaperRequestSpamReport[], error: null };
      } catch (err: any) {
        return { reports: [], error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async adminResolveSpamReport(
      reportId: string,
      action: 'dismiss' | 'remove_request',
      note: string = ''
    ): Promise<{ resolved: boolean; error: Error | null }> {
      try {
        const { data, error } = await client.rpc('admin_resolve_paper_request_spam_report', {
          p_report_id: reportId,
          p_action: action,
          p_note: note,
        });
        if (error) {
          return { resolved: false, error: new Error(error.message || 'Failed to resolve spam report.') };
        }
        return { resolved: Boolean(data?.resolved), error: null };
      } catch (err: any) {
        return { resolved: false, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },
  };
}

export const paperRequestService = createPaperRequestService();
