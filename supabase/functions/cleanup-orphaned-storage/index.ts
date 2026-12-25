import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const CLEANUP_BATCH_LIMIT = 25;
const MAX_WALL_CLOCK_MS = 25_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ae = new TextEncoder().encode(a);
  const be = new TextEncoder().encode(b);
  if (ae.length !== be.length) return false;
  let diff = 0;
  for (let i = 0; i < ae.length; i++) diff |= ae[i] ^ be[i];
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret = Deno.env.get('CLEANUP_CRON_SECRET') || '';
  if (!supabaseUrl || !serviceKey) return json({ error: 'Server misconfigured.' }, 500);

  const authHeader = req.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return json({ error: 'Unauthorized.' }, 401);
  const token = match[1].trim();

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let onlyUserId: string | null = null;
  const isCron = Boolean(cronSecret) && timingSafeEqualStr(token, cronSecret);

  if (!isCron) {
    const { data: authData, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !authData?.user) return json({ error: 'Unauthorized.' }, 401);
    onlyUserId = authData.user.id;
  }

  const startedAt = Date.now();
  const leaseId = crypto.randomUUID();
  const { data: claimed, error: claimErr } = await admin.rpc('claim_and_lock_unreferenced_cleanups', {
    p_only_user_id: onlyUserId,
    p_limit: CLEANUP_BATCH_LIMIT,
    p_worker_lease_id: leaseId,
  });

  if (claimErr) {
    console.error('claim_and_lock_unreferenced_cleanups failed:', claimErr);
    return json({ error: claimErr.message }, 500);
  }

  const items = Array.isArray(claimed) ? claimed : [];
  let completed = 0;
  let failed = 0;
  let stoppedEarlyByBudget = false;

  for (const item of items) {
    if (Date.now() - startedAt >= MAX_WALL_CLOCK_MS) {
      stoppedEarlyByBudget = true;
      break;
    }

    let outcome: 'completed' | 'failed' = 'failed';
    let detail = '';

    try {
      const { error: rmErr } = await admin.storage.from(item.bucket_id).remove([item.object_path]);
      if (!rmErr) {
        outcome = 'completed';
        detail = item.previous_status === 'deletion_claimed' ? 'crash_lease_recovered' : 'removed';
      } else {
        // Verify idempotently via .info() whether object is already 404/absent
        const bucketApi = admin.storage.from(item.bucket_id) as unknown as {
          info?: (p: string) => Promise<{ data: unknown; error: any }>;
        };
        if (typeof bucketApi.info === 'function') {
          const { data: infoData, error: infoErr } = await bucketApi.info(item.object_path);
          const status = Number(infoErr?.statusCode ?? infoErr?.status ?? 0);
          if (!infoData && (status === 404 || String(infoErr?.message || '').toLowerCase().includes('not found'))) {
            outcome = 'completed';
            detail = 'already_absent';
          } else {
            detail = rmErr.message || 'Storage remove failed';
          }
        } else {
          detail = rmErr.message || 'Storage remove failed';
        }
      }
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err);
    }

    const { error: markErr } = await admin.rpc('mark_storage_cleanup_result', {
      p_cleanup_id: item.id,
      p_worker_lease_id: leaseId,
      p_outcome: outcome,
      p_error: detail,
    });
    if (markErr) {
      console.error('mark_storage_cleanup_result failed:', item.id, markErr);
      failed++;
    } else if (outcome === 'completed') {
      completed++;
    } else {
      failed++;
    }
  }

  console.info(JSON.stringify({ event: 'cleanup_sweep', leaseId, scope: onlyUserId || 'cron_all', claimed: items.length, completed, failed, stoppedEarlyByBudget }));
  return json({ leaseId, claimed: items.length, completed, failed, stoppedEarlyByBudget }, 200);
});
