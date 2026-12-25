import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { PDFDocument } from 'https://esm.sh/pdf-lib@1.17.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MIN_PDF_BYTES = 64;
const MAX_PDF_PARSE_MS = 4000;
const MAX_OBJ_STM_MARKERS = 64;
const MAX_XREF_MARKERS = 32;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function countOccurrences(haystack: string, pattern: RegExp, stopAfter: number): number {
  let count = 0;
  for (const _ of haystack.matchAll(pattern)) {
    count++;
    if (count > stopAfter) return count;
  }
  return count;
}

async function validatePdfStructure(bytes: Uint8Array): Promise<{ valid: boolean; pageCount?: number; reason?: string }> {
  if (bytes.byteLength < MIN_PDF_BYTES || bytes.byteLength > MAX_PDF_BYTES) {
    return { valid: false, reason: 'File size outside 64B–25MB PDF bounds.' };
  }

  const dec = new TextDecoder('latin1');
  const head = dec.decode(bytes.subarray(0, Math.min(1024, bytes.byteLength)));
  if (!/%PDF-(1\.[0-7]|2\.0)/.test(head)) {
    return { valid: false, reason: 'Missing valid %PDF version header.' };
  }

  const tail = dec.decode(bytes.subarray(Math.max(0, bytes.byteLength - 8192)));
  if (!/%%EOF/.test(tail) || !/startxref/.test(tail)) {
    return { valid: false, reason: 'Truncated PDF: missing startxref or %%EOF trailer.' };
  }

  // Structural pre-filter BEFORE PDFDocument.load heap allocation
  const fullAscii = dec.decode(bytes);
  if (!/\/Root\b/.test(fullAscii)) {
    return { valid: false, reason: 'Corrupt PDF: missing /Root catalog.' };
  }
  if (countOccurrences(fullAscii, /\/ObjStm\b/g, MAX_OBJ_STM_MARKERS) > MAX_OBJ_STM_MARKERS) {
    return { valid: false, reason: 'PDF rejected: excessive object-stream count.' };
  }
  if (countOccurrences(fullAscii, /\bxref\b/g, MAX_XREF_MARKERS) > MAX_XREF_MARKERS) {
    return { valid: false, reason: 'PDF rejected: excessive cross-reference section count.' };
  }

  const startedAt = performance.now();
  try {
    const pdfDoc = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      capNumbers: true,
      updateMetadata: false,
    });
    const parseElapsedMs = performance.now() - startedAt;
    if (parseElapsedMs > MAX_PDF_PARSE_MS) {
      return { valid: false, reason: 'PDF rejected: structural parse complexity exceeded 4s verification budget.' };
    }
    const pageCount = pdfDoc.getPageCount();
    if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 2000) {
      return { valid: false, reason: 'PDF must contain between 1 and 2000 valid pages.' };
    }
    return { valid: true, pageCount };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('encrypted')) {
      return { valid: false, reason: 'Encrypted or password-protected PDFs cannot be verified for upload credit.' };
    }
    return { valid: false, reason: 'Corrupt or structurally invalid PDF file.' };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return json({ error: 'Server misconfigured.' }, 500);

  const authHeader = req.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return json({ error: 'Unauthorized.' }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authErr } = await admin.auth.getUser(match[1].trim());
  if (authErr || !authData?.user) return json({ error: 'Invalid session token.' }, 401);
  const userId = authData.user.id;

  let body: { paperId?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const paperId = (body.paperId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(paperId)) return json({ error: 'Valid paperId UUID required.' }, 400);

  // 1. Pre-download SQL ownership, bucket, prefix & live objectVersion verification
  const { data: ownership, error: ownErr } = await admin.rpc('verify_community_pyq_storage_ownership', {
    p_user_id: userId,
    p_paper_id: paperId,
  });

  if (ownErr || !ownership) {
    console.error('verify_community_pyq_storage_ownership failed:', ownErr?.message);
    return json({ error: 'Could not verify Storage ownership.', retryable: true }, 500);
  }

  if (!ownership.ok) {
    const status = Number(ownership.statusCode || 403);
    return json(
      { error: String(ownership.reason || 'Storage ownership verification failed.'), eligible: ownership.eligible ?? false },
      status
    );
  }

  const bucketId = String(ownership.bucketId || '');
  const objectPath = String(ownership.objectPath || '');
  const objectVersion = String(ownership.objectVersion || '');
  if (bucketId !== 'community-pyqs' || !objectPath.startsWith(`${userId}/`) || !objectVersion) {
    return json({ error: 'Rejected unexpected Storage bucket, path prefix, or missing object version.' }, 403);
  }

  // Version-bound idempotent fast-path (blocks double-crediting even across post-credit admin file replacements)
  const recordedHash = typeof ownership.verifiedFileHash === 'string' ? ownership.verifiedFileHash.trim() : '';
  const recordedPath = typeof ownership.verifiedObjectPath === 'string' ? ownership.verifiedObjectPath.trim() : '';
  const recordedVersion = typeof ownership.verifiedObjectVersion === 'string' ? ownership.verifiedObjectVersion.trim() : '';
  if (ownership.alreadyCredited) {
    if (
      /^[a-f0-9]{64}$/i.test(recordedHash) &&
      recordedPath === objectPath &&
      recordedVersion === objectVersion
    ) {
      const { data: fastRes, error: fastErr } = await admin.rpc('credit_verified_upload_quota', {
        p_user_id: userId,
        p_paper_id: paperId,
        p_object_path: objectPath,
        p_object_version: objectVersion,
        p_verified_hash: recordedHash,
      });
      if (fastErr) {
        console.error('credit_verified_upload_quota fast-path error:', fastErr.message);
        return json({ error: 'Quota credit processing failed. Please retry.', retryable: true }, 500);
      }
      return json(fastRes, 200);
    }

    // Post-credit admin replacement cleared recorded attestations; preserve no-double-credit guarantee without downloading
    return json({ credited: false, alreadyCredited: true, duplicateHash: false, unlocked: false, replacedAfterCredit: true }, 200);
  }

  // 2. Download verified owned object from community-pyqs and check blob.size BEFORE allocating buffer
  const { data: blob, error: dlErr } = await admin.storage.from('community-pyqs').download(objectPath);
  if (dlErr || !blob) {
    return json({ error: 'Could not retrieve PDF from Storage. Please retry.', retryable: true }, 502);
  }
  if (blob.size < MIN_PDF_BYTES || blob.size > MAX_PDF_BYTES) {
    return json({ error: 'File size outside 64B–25MB PDF bounds.', eligible: false }, 422);
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const check = await validatePdfStructure(bytes);
  if (!check.valid) {
    return json({ error: check.reason || 'Invalid PDF structure.', eligible: false }, 422);
  }

  const digestBuf = await crypto.subtle.digest('SHA-256', bytes);
  const hashHex = Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const { data: creditRes, error: creditErr } = await admin.rpc('credit_verified_upload_quota', {
    p_user_id: userId,
    p_paper_id: paperId,
    p_object_path: objectPath,
    p_object_version: objectVersion,
    p_verified_hash: hashHex,
  });

  if (creditErr) {
    console.error('credit_verified_upload_quota error:', creditErr.message);
    return json({ error: 'Quota credit processing failed. Please retry.', retryable: creditErr.code !== '22023' }, creditErr.code === '40901' ? 409 : 500);
  }

  console.info(JSON.stringify({ event: 'verify_upload_quota', paperId, userId, pageCount: check.pageCount, credited: creditRes?.credited }));
  return json(creditRes, 200);
});
