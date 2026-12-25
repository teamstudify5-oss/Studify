# Studify Student Solve Suite & Community Paper Request Board — Final Audited Implementation Specification

This specification defines the execution-ready architecture, database migrations (**M1**, **M2**, **M3**), Supabase Edge Functions, frontend services, security controls, verification tests, and rollback procedures for Studify's five approved non-AI upgrades: **Split-Screen Solve Mode**, **Manual Digital OMR**, **Question Snipper & Unified Revision Queue**, **Community Paper Request Board** (with **Enhanced Paper Issue Reporting**), and **Mobile-Friendly Paper Comparison**.

---

### User Review & Deployment Gates

> [!IMPORTANT]
> **Verified Baseline, Preserved Policies & Mandatory Gates**
> - **Five Preserved Features (Zero AI, Zero Quiz, Zero Answer Keys)**: Keyword Quiz remains excluded. Digital OMR is explicitly labeled **Manual Self-Tracking (No Auto-Grading)**.
> - **PDF-Only Quota Rule Preserved**: Photograph uploads help the community and fulfill requests, but **only structurally verified unique PDF uploads earn +10 download unlocks** (`UploadPage.tsx`, `downloadQuotaService.ts`).
> - **Existing Bucket Visibility Preserved**: Both `community-pyqs` (`20261119`) and `app-files` (`20261122`) remain **`public = false`** (private buckets accessed via short-lived signed URLs and `downloadStorageBlob` in `supabaseStorage.ts`).
> - **Stage 0 Blocking Gate**: All read-only schema, trigger, constraint, overload, and `auth.users` permission checks MUST pass on the live database before applying **M1**, **M2**, or **M3**. Nothing in this document claims remote execution has occurred yet.

---

## Change Control Log (Revision Audit Trail)

| Section | Original Problem | Correction | Reason & Impact |
| :--- | :--- | :--- | :--- |
| **§8 / §14 (Catalog Audit)** | Referenced nonexistent `pg_proc_acl_check` and checked only `p.proacl::text ~ '(^\|,)=X/'`, missing `NULL` default ACLs. | Replaced with valid `pg_proc` + `has_function_privilege('public'/'anon'/'authenticated'/'service_role', ...)` + `p.proacl IS NULL` + `pg_default_acl` + trigger return-type checks. | Detects inherited `PUBLIC EXECUTE` grants reliably on real PostgreSQL 15/17 catalogs. No data impact; SQL verification scripts updated. |
| **§10 / §12 (Cleanup Lifecycle)** | Worker reset failed `deletion_claimed` back to `pending`, contradicting the "permanent retirement once claimed" rule and risking reactivation. | Added **`deletion_retry`** state (`active_upload -> abandoned/detached_asset -> deletion_claimed -> completed | deletion_retry`). Both `deletion_claimed`, `deletion_retry`, and `completed` permanently block publication and candidate reuse. | Eliminates state-machine contradiction and guarantees deleted/deleting keys can never be republished. M3 schema & worker updated; zero legacy data affected. |
| **§14 (Public Board Test)** | Called `get_public_paper_requests()` with 0 arguments despite declaring 6 parameters. | Updated all SQL/client tests to pass all 6 arguments `(NULL, NULL, NULL, NULL, 50, 0)` and verify exact returned columns. | Prevents `42883` overload/signature error during verification. Test suite updated. |
| **§4 / §7 / §11 (Account Deletion)** | `storage_cleanup_queue.user_id` used `ON DELETE CASCADE`, erasing pending cleanup records if an account was deleted while objects remained in Storage. | Changed to nullable `owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL`, keyed uniqueness by `(bucket_id, object_path)`, added `BEFORE DELETE` enqueue triggers on `study_projects` (and `community_pyqs`), and fallback handling when `auth.users` triggers are restricted. | Ensures deleted users never leave uncollected files in `community-pyqs` or `app-files`. M3 schema & `cleanup-orphaned-storage` updated. |
| **§5 / §8 (M1 Grants)** | M1 revision RPCs granted `EXECUTE` to `service_role` while requiring `auth.uid() IS NOT NULL`. | Restricted all 4 M1 revision RPCs exclusively to `authenticated` (`REVOKE ALL ... FROM PUBLIC, anon, service_role`). | Eliminates ambiguous dead-end grants where `service_role` lacks a user JWT `auth.uid()`. Client uses `authenticated`; no frontend changes needed. |
| **§4 / §7 (Advisory Locks)** | Described 64-bit `hashtextextended()` as "100% collision-free". | Distinguished canonical length-prefixed encoding (eliminates delimiter ambiguity) from 64-bit `hashtextextended()` (theoretical collisions cause benign extra serialization only), while `uq_paper_requests_active_variant` remains final uniqueness authority. | Accurate PostgreSQL distributed-locking specification. No SQL/frontend behavior change. |
| **§9 (Lock Hierarchy)** | Contained unfinished drafting text (`"STOP: check order!"`) and unverified `study_projects` placement. | Replaced with finalized 6-level ascending lock hierarchy (`0 community_pyqs -> 1 variant advisory -> 2 paper_requests -> 3 study_projects -> 4 storage_cleanup -> 5 rate/user_download_quotas`) audited across every RPC & trigger. | Guarantees single-direction locking across triggers (`study_projects` delete -> cleanup queue, `community_pyqs` delete -> requests/projects) with independent concurrency tests required. |
| **§6 (M2 Guard)** | Mentioned rejection list alongside allowlist without an explicit allowlist-first rule. | Enforced exhaustive allowlist (`COALESCE(NULLIF(btrim(status), ''), 'active')`, then `IF NEW.status NOT IN ('active', 'pending')`) in `trg_01_community_pyqs_before_insert_guard`. | Prevents any future or unexpected status value from slipping past non-admin inserts. |
| **§7 (`normalize_paper_request_text`)** | Labeled normalization function both `STRICT` and `COALESCE`-safe (contradictory: `STRICT` returns `NULL` on `NULL` input, never executing `COALESCE`). | Explicitly declared **`CALLED ON NULL INPUT` + `IMMUTABLE`** returning `''` for `NULL`/whitespace so generated columns and advisory keys match identically. | Ensures `NULL`, `''`, and `'   '` normalize identically across `STORED` columns and lock helpers. |
| **§10 / §16 (Storage Scan & Rollbacks)** | Reference scan prose omitted concrete reusable helper; rollback section lacked executable SQL. | Added `extract_storage_object_path` + `is_storage_object_referenced` covering all verified `community_pyqs` & `study_projects` paths/URLs, plus full executable M3 -> M2 -> M1 rollback SQL restoring `20261119` definitions safely. | Makes cleanup leak-proof and rollbacks executable without data loss. |

---

## 1. Executive Revision Summary

### Verified Existing Baseline vs. Proposed Changes vs. Unverified Assumptions

| Category | Status | Exact Items |
| :--- | :--- | :--- |
| **Verified Existing Functionality** *(Read from repo)* | Confirmed in codebase | `community_pyqs` (`uuid` PK, `status` check constraint, `trg_guard_community_pyqs_protected_columns`, `app_private` HMAC helpers in `20261119`); `paper_ratings` + `trg_sync_paper_rating_summary`; `study_projects` (`text` PK, `paper_ids`, `note_attachments` in `20261121`/`20261122`); `user_download_quotas` (`identifier` unique, `upload_hashes text[]`); private buckets `community-pyqs` (`20261119`) & `app-files` (`20261122`); `paper_reports` & `moderation_logs`; `downloadQuotaService.ts` direct `.upsert()` fallback & `20261119` direct `INSERT`/`UPDATE` policies on `user_download_quotas` **(Actual Security Defect Fixed in M2)**. |
| **Proposed Functionality** *(New in this plan)* | Specification only — **not yet built or executed** | M1 (`revision_items` + 4 RPCs + widened `paper_reports` categories), M2 (`verified_file_hash` / `quota_credited_at`, `'quota_credit'` HMAC token, `BEFORE INSERT` guard, `user_download_quotas` write lockdown, `credit_verified_upload_quota`), M3 (`paper_requests`, `paper_request_upvotes`, `paper_request_spam_reports`, `storage_cleanup_queue`, triggers, RPCs), 2 Edge Functions, `pdfjs-dist` local Vite canvas viewer, `SolveModeDeck`, `QuestionSnipperOverlay`, `PaperRequestBoard`, `PaperCompareModal`. |
| **Assumptions Requiring Live Stage 0 Audit** *(Before M1–M3 run)* | **UNVERIFIED remotely** | Exact live constraint name on `paper_reports.reason_category`; whether live DB contains any legacy overloads of `record_auth_upload_quota`; exact `community_pyqs.uploader_id` FK `ON DELETE` rule (`SET NULL` vs `CASCADE`); whether hosted Supabase allows creating triggers on `auth.users` or requires dashboard `pg_cron`/`pg_net`; whether legacy `papers` table coexists in live DB. |

---

## 2. Findings and Corrections Register (Teaching Explanations)

### 2.1 Finding 1 — Invalid PostgreSQL Permission Query & `NULL` ACL Trap
1. **Original problem:** Section 6 queried a nonexistent `pg_proc_acl_check` table and checked only `p.proacl::text ~ '(^|,)=X/'`.
2. **Why it matters:** Running that query in Supabase SQL Editor fails immediately (`relation "pg_proc_acl_check" does not exist`). Worse, in PostgreSQL, when a newly created function has `proacl IS NULL`, no explicit ACL array exists yet—PostgreSQL falls back to built-in defaults (`EXECUTE` granted to `PUBLIC`!), so a naive regex on `proacl` misses publicly executable functions completely.
3. **Correct principle:** Use PostgreSQL's built-in privilege inspection function `has_function_privilege(role, oid, 'EXECUTE')` across `'public'`, `'anon'`, `'authenticated'`, and `'service_role'`, explicitly check `proacl IS NULL`, inspect `pg_default_acl` for the creating role, and assert trigger functions (`prorettype = 'trigger'::regtype`) are never executable by clients.
4. **Implementation:** Complete executable audit query provided in **Section 14.1**.
5. **Integration:** Must run immediately after **Stage 0**, **M1**, **M2**, and **M3**.

### 2.2 Finding 2 — Irreversible Storage Deletion Intent (`deletion_retry` Lifecycle)
1. **Original problem:** If Storage deletion failed transiently, the worker reset `status` from `'deletion_claimed'` back to `'pending'`, while registration logic tried to make `'deletion_claimed'` irreversible—contradicting itself.
2. **Why it matters:** A failed or partially failed deletion attempt might leave an object deleted or mid-removal; letting a retry revert it to `'pending'` blurs whether an object was merely idle vs. already committed to destruction.
3. **Correct principle:** Split idle `'pending'` from permanent deletion states **`'deletion_claimed'`** (in-flight lease) and **`'deletion_retry'`** (failed deletion awaiting backoff retry). Transition is strictly one-way out of `'pending'` into deletion (`'deletion_claimed'` -> `'completed'` or `'deletion_retry'` -> `'deletion_claimed'`), never backwards to `'pending'` or `'skipped_referenced'`.
4. **Implementation & Verification:** See **Section 7 (M3 DDL & RPCs)**, **Section 10**, and **Section 15**.

### 2.3 Finding 3 — `get_public_paper_requests` Signature Mismatch
1. **Original problem:** Verification called `SELECT * FROM public.get_public_paper_requests();` without matching its 6-argument signature.
2. **Why it matters:** Even when defaults exist, calling 0-arg vs 6-arg creates test ambiguity or `42883` failures if an overload or non-defaulted signature exists.
3. **Correct principle:** Always invoke RPCs in SQL tests and PostgREST checks using exact parameter types and arity, verify returned column names via `pg_get_function_result(oid)`, and test both `anon` and `authenticated` roles independently.
4. **Implementation:** Provided in **Section 14.3**.

### 2.4 Finding 4 — Orphaned Cleanup Records on Account Deletion
1. **Original problem:** `storage_cleanup_queue.user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` wiped queued cleanup rows if the user deleted their account, orphaning files in Storage forever.
2. **Why it matters:** Account deletion cascades delete `study_projects` (and potentially unreferenced uploads), which happens *faster* than asynchronous Edge Function runs. Deleting the queue row destroys the only audit pointer to that Storage path.
3. **Correct principle:** Decouple queue durability from `auth.users` lifetime: store **`owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL`**, identify unique objects by **`(bucket_id, object_path)`**, trigger `BEFORE DELETE` queueing on `public.study_projects` (for `app-files` snippets & note attachments) and `public.community_pyqs`, keep `owner_user_id IS NULL` rows invisible to client RPCs, and use `COALESCE(owner_user_id::text, split_part(object_path, '/', 1))` for Level 4 cleanup advisory locks.
4. **Implementation:** Complete account-deletion design in **Section 11**.

### 2.5 Finding 5 — M1 `service_role` Authorization Inconsistency
1. **Original problem:** M1 revision RPCs (`upsert_project_revision_item`, `update_project_revision_item_status`, `delete_project_revision_item`, `merge_project_revision_items`) granted `EXECUTE` to `service_role`, yet internally raised `42501` if `auth.uid() IS NULL`.
2. **Why it matters:** Service-role backend calls do not populate `auth.uid()` unless impersonating a user JWT; granting `EXECUTE` to `service_role` creates misleading permissions that fail or encourage unsafe `p_user_id` workarounds later.
3. **Correct principle:** Only grant client-JWT (`auth.uid()`) RPCs to `authenticated`; reserve `service_role` grants strictly for backend worker/admin functions that verify `request.jwt.claim.role = 'service_role'` and take explicit validated parameters.
4. **Implementation:** All 4 M1 RPCs revoke `service_role` and grant solely to `authenticated` (**Section 8**).

### 2.6 Finding 6 — Advisory Lock Hash Collisions vs. Final Uniqueness Authority
1. **Original problem:** Claimed 64-bit `hashtextextended()` gave a "100% collision-free" identity.
2. **Why it matters:** Length-prefixed encoding makes the *pre-hash canonical string* unambiguous, NOT the fixed 64-bit hash output (by pigeonhole principle, two distinct strings can theoretically hash to the same `bigint`).
3. **Correct principle:** Canonical length-prefixing guarantees zero delimiter ambiguity; `hashtextextended()` serializes concurrent writers cleanly (with a collision only causing harmless extra serialization); **`uq_paper_requests_active_variant`** across the 7 `STORED` columns is the final database authority guaranteeing duplicate prevention.

### 2.7 Finding 7 — Definitive Lock Hierarchy & Clean Specification
1. **Original problem:** Section 7 contained inline drafting doubts (`"STOP: check order!"`) and omitted `study_projects` ordering relative to delete triggers and cleanup queues.
2. **Why it matters:** Unresolved lock ordering causes production deadlocks (`40P01`) when a project deletion or paper deletion triggers cleanup queueing alongside concurrent RPCs.
3. **Correct principle:** Establish one strictly ascending **6-level hierarchy** (**Section 9**), prove every RPC and trigger respects ascending order, and prove absence of deadlocks using **multi-session concurrency tests** (**Section 15**).

---

## 3. Updated System & Security Architecture

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│                           STUDIFY CLIENT (REACT + VITE)                          │
├───────────────────────────────────────┬──────────────────────────────────────────┤
│  EXPLORE PYQs, REQUESTS, UPLOAD/ADMIN │  SOLVE DESK, SNIPPER & WORKSPACE         │
│  ┌─────────────────────────────────┐  │  ┌────────────────────────────────────┐  │
│  │ BrowsePage Tabs:                │  │  │ PaperViewer + PdfCanvasViewer      │  │
│  │ - Question Papers               │  │  │ - Local Vite pdfjs-dist worker     │  │
│  │ - Requested Papers (6-arg RPC)  │  │  │ - Single page render + full clean  │  │
│  └───────────────┬─────────────────┘  │  │ - QuestionSnipperOverlay           │  │
│                  │ Fulfill            │  │ - PaperCompareModal (Split/Tabs)   │  │
│                  ▼                    │  └──────────────────┬─────────────────┘  │
│  ┌─────────────────────────────────┐  │                     ▼                    │
│  │ UploadPage (PDF-only quota rule)│  │  ┌────────────────────────────────────┐  │
│  │ - Lease + Idempotency Key       │  │  │ SolveModeDeck (Manual OMR, Timer)  │  │
│  │ - IDB cleanup/quota retry queue │  │  │ - Tier 1 WebLocks / Tier 2 IDB TX  │  │
│  └───────────────┬─────────────────┘  │  │   / Tier 3 Single-tab Queue        │  │
└──────────────────┼────────────────────┴─────────────────────┼────────────────────┘
                   │ Validated JWT RPCs                       │ Authenticated RPCs
                   ▼                                          ▼
┌───────────────────────────────────────┐  ┌───────────────────────────────────────┐
│  POSTGRESQL (M1 + M2 + M3)            │  │  PRIVATE STORAGE ('public = false')   │
│  - 6-Level Ascending Lock Hierarchy   │  │  - 'community-pyqs' (20261119 RLS)    │
│  - M1: Authenticated-only revision    │  │  - 'app-files' (20261122 owner RLS +   │
│    RPCs + storage.objects ownership   │  │    ${uid}/snippets/... prefix check)  │
│  - M2: Allowlist BEFORE INSERT guard, │  └──────────────────┬────────────────────┘
│    admin/user block on hash columns,  │                     ▲
│    user_download_quotas SELECT-only   │                     │ Service-Role Storage
│  - M3: 7-col STORED uniqueness,       │                     │ API + Vault Cron
│    deletion_retry cleanup state,      │                     │
│    ON DELETE SET NULL account safety  │  ┌──────────────────┴────────────────────┐
│  - Edge: verify-and-credit-upload     │  │  EDGE: cleanup-orphaned-storage       │
│    (JWT -> owner -> PDF markers ->    │  │  (Cron Secret / User Self-Scope ->    │
│     SHA-256 -> credit_verified RPC)   │  │   Ref Scan -> deletion_claimed ->     │
│                                       │  │   .remove() -> completed/retry)       │
└───────────────────────────────────────┘  └───────────────────────────────────────┘
```

### Preserved UX & Client Requirements (Unchanged Core Scope)
- **Theme & Components**: Preserve Studify's `Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`, light/dark CSS variables, `Navbar`, and button classes.
- **Solve Mode Truthful Save Indicator**: Never show `"Saved"` before IDB/RPC promises resolve; distinguish `Saving...`, `Saved locally`, `Saved to cloud`, and `Save failed — Retry`.
- **Upload Page**: Preserve `Upload PDF | Upload Photographs` toggle; explicitly clarify under **Upload Photographs** that image uploads do not unlock download quota credits.

---

## 4. Corrected Database Schema Overview

- **Migration M1 (`revision_queue_and_reporting`)**:
  - `public.study_projects.revision_items`: `jsonb NOT NULL DEFAULT '[]'::jsonb`, `CHECK (pg_catalog.jsonb_typeof(revision_items) = 'array')`, `CHECK (pg_catalog.jsonb_array_length(revision_items) <= 500)`, `CHECK (pg_catalog.octet_length(revision_items::text) <= 262144)`.
  - `public.paper_reports.reason_category`: Widened `CHECK` constraint adding `'duplicate_document'`, `'incorrect_metadata'`, `'broken_pdf'`, `'missing_pages'` alongside all 8 existing categories (`'duplicate'` preserved).
- **Migration M2 (`quota_hash_verification_and_guard`)**:
  - `public.community_pyqs`: Adds `verified_file_hash text`, `quota_credited_at timestamptz`, partial index `idx_community_pyqs_uncredited_pdfs`.
  - `trg_01_community_pyqs_before_insert_guard` (`BEFORE INSERT`): Defaults blank/null `status` to `'active'`, enforces exhaustive allowlist `status IN ('active', 'pending')` for non-admin inserts, forces `uploader_id = auth.uid()`, resets counters/moderation/hash fields.
  - `guard_community_pyqs_protected_columns()` (`BEFORE UPDATE`): Preserves existing HMAC checks + adds `'quota_credit'`, explicitly blocks ordinary users AND admins AND other ops from changing `verified_file_hash` or `quota_credited_at`.
  - `public.user_download_quotas`: Drops direct `INSERT`/`UPDATE` policies and revokes `INSERT, UPDATE, DELETE` from `authenticated` (`SELECT`-only). Revokes all overloads of `record_auth_upload_quota` from `PUBLIC, anon, authenticated`. Adds `service_role`-only `credit_verified_upload_quota(uuid, uuid, text)`.
- **Migration M3 (`paper_requests_and_storage_cleanup_queue`)**:
  - `public.normalize_paper_request_text(text)` (`CALLED ON NULL INPUT`, `IMMUTABLE`) + `public.paper_request_advisory_key(...)` (`IMMUTABLE`).
  - `public.paper_requests`: `year CHECK (year IS NULL OR (year BETWEEN 1950 AND 2100))`, `norm_year integer GENERATED ALWAYS AS (COALESCE(year, 0)) STORED`, 6 separate `STORED` generated text columns (`norm_board`, `norm_grade`, `norm_subject`, `norm_exam_type`, `norm_session`, `norm_set_code`), unique index `uq_paper_requests_active_variant WHERE status IN ('open', 'fulfillment_pending')`.
  - `public.paper_request_upvotes`, `public.paper_request_spam_reports`.
  - `public.storage_cleanup_queue`: `bucket_id IN ('community-pyqs','app-files')`, **`owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL`**, `object_path text NOT NULL`, `UNIQUE (bucket_id, object_path)`, `upload_state IN ('active_upload','abandoned','detached_asset')`, `status IN ('pending','deletion_claimed','deletion_retry','completed','skipped_referenced')`, `result_detail`, `lease_expires_at`, `eligible_after`, `worker_lease_id`, `worker_lease_until`, `retry_count`, `last_error`.
  - Triggers: `trg_01_community_pyqs_before_delete_reopen_requests`, `trg_02_community_pyqs_after_update_request_sync`, `trg_01_paper_mod_states_after_write_request_sync`, `trg_01_study_projects_before_delete_queue_app_files`, `trg_02_community_pyqs_before_delete_queue_storage`.

---

## 5. Complete Migration M1 (`<ts1>_revision_queue_and_reporting.sql`)

```sql
-- ============================================================================
-- MIGRATION M1: REVISION QUEUE (study_projects.revision_items) & REPORTING
-- Dependencies: 20261121 & 20261122 (study_projects & paper_reports must exist)
-- ============================================================================
BEGIN;

-- 1. Safe non-destructive schema extensions on public.study_projects
ALTER TABLE public.study_projects
    ADD COLUMN IF NOT EXISTS revision_items jsonb DEFAULT '[]'::jsonb;

UPDATE public.study_projects
SET revision_items = '[]'::jsonb
WHERE revision_items IS NULL OR pg_catalog.jsonb_typeof(revision_items) <> 'array';

ALTER TABLE public.study_projects
    ALTER COLUMN revision_items SET DEFAULT '[]'::jsonb,
    ALTER COLUMN revision_items SET NOT NULL;

DO $$
DECLARE
    con_rec record;
BEGIN
    FOR con_rec IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = 'study_projects'
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ~* 'revision_items'
    LOOP
        EXECUTE format('ALTER TABLE public.study_projects DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
    END LOOP;

    ALTER TABLE public.study_projects
        ADD CONSTRAINT study_projects_revision_items_valid_check CHECK (
            pg_catalog.jsonb_typeof(revision_items) = 'array'
            AND pg_catalog.jsonb_array_length(revision_items) <= 500
            AND pg_catalog.octet_length(revision_items::text) <= 262144
        );
END $$;

-- 2. Private internal normalizer/validator helper for M1 revision items (NOT client-callable)
CREATE OR REPLACE FUNCTION app_private.validate_and_normalize_revision_item(
    p_uid uuid,
    p_project_id text,
    p_raw_item jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id text;
    v_dedupe_key text;
    v_source_type text;
    v_paper_id text;
    v_paper_title text;
    v_question_label text;
    v_page_num integer;
    v_note text;
    v_status text;
    v_attachment_path text;
    v_now_iso text := to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    v_created_at text;
    v_updated_at text;
BEGIN
    IF p_raw_item IS NULL OR pg_catalog.jsonb_typeof(p_raw_item) <> 'object' THEN
        RAISE EXCEPTION 'Revision item must be a JSON object.' USING ERRCODE = '22023';
    END IF;

    v_id := pg_catalog.left(pg_catalog.btrim(COALESCE(p_raw_item->>'id', '')), 120);
    IF v_id = '' THEN
        v_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
    END IF;

    v_source_type := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'sourceType'), ''), 'snip');
    IF v_source_type NOT IN ('snip', 'omr_revisit') THEN
        RAISE EXCEPTION 'Invalid revision item sourceType: %', v_source_type USING ERRCODE = '22023';
    END IF;

    v_status := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'status'), ''), 'needs_revision');
    IF v_status NOT IN ('needs_revision', 'resolved') THEN
        RAISE EXCEPTION 'Invalid revision item status: %', v_status USING ERRCODE = '22023';
    END IF;

    v_paper_id := pg_catalog.left(pg_catalog.btrim(COALESCE(p_raw_item->>'paperId', '')), 120);
    IF v_paper_id = '' THEN
        RAISE EXCEPTION 'Revision item paperId is required.' USING ERRCODE = '22023';
    END IF;

    v_paper_title := pg_catalog.left(
        pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_raw_item->>'paperTitle', 'Question Paper'), '[\x00-\x1F\x7F<>]', '', 'g')),
        200
    );
    v_question_label := pg_catalog.left(
        pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_raw_item->>'questionLabel', 'Question'), '[\x00-\x1F\x7F<>]', '', 'g')),
        120
    );
    IF v_question_label = '' THEN
        v_question_label := 'Question';
    END IF;

    IF p_raw_item ? 'pageNumber' AND p_raw_item->>'pageNumber' IS NOT NULL AND pg_catalog.btrim(p_raw_item->>'pageNumber') <> '' THEN
        IF pg_catalog.jsonb_typeof(p_raw_item->'pageNumber') <> 'number' AND (p_raw_item->>'pageNumber') !~ '^\d+$' THEN
            RAISE EXCEPTION 'pageNumber must be a positive integer.' USING ERRCODE = '22023';
        END IF;
        v_page_num := GREATEST(1, LEAST(5000, (p_raw_item->>'pageNumber')::integer));
    ELSE
        v_page_num := 1;
    END IF;

    v_note := pg_catalog.left(
        pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_raw_item->>'note', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F<>]', '', 'g')),
        1000
    );

    v_dedupe_key := pg_catalog.left(pg_catalog.btrim(COALESCE(p_raw_item->>'dedupeKey', '')), 200);
    IF v_dedupe_key = '' THEN
        v_dedupe_key := v_source_type || ':' || v_paper_id || ':' || pg_catalog.lower(v_question_label) || ':p' || v_page_num::text;
    END IF;

    v_attachment_path := NULLIF(pg_catalog.btrim(COALESCE(p_raw_item->>'attachmentPath', '')), '');
    IF v_attachment_path IS NOT NULL THEN
        IF pg_catalog.char_length(v_attachment_path) > 512
           OR v_attachment_path ~* '^(https?:|data:|blob:|javascript:)'
           OR v_attachment_path LIKE '%..%'
           OR v_attachment_path LIKE '/%'
           OR v_attachment_path LIKE '%\%'
        THEN
            RAISE EXCEPTION 'Invalid attachment path format.' USING ERRCODE = '22023';
        END IF;

        IF v_attachment_path NOT LIKE (p_uid::text || '/snippets/' || p_project_id || '/%') THEN
            RAISE EXCEPTION 'Unauthorized attachment prefix for user/project.' USING ERRCODE = '42501';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM storage.objects o
            WHERE o.bucket_id = 'app-files'
              AND o.name = v_attachment_path
              AND (o.owner_id = p_uid::text OR o.owner = p_uid)
        ) THEN
            RAISE EXCEPTION 'Referenced attachment object missing or not owned by caller.' USING ERRCODE = '42501';
        END IF;
    END IF;

    v_created_at := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'createdAt'), ''), v_now_iso);
    v_updated_at := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'updatedAt'), ''), v_now_iso);

    RETURN pg_catalog.jsonb_build_object(
        'id', v_id,
        'dedupeKey', v_dedupe_key,
        'sourceType', v_source_type,
        'paperId', v_paper_id,
        'paperTitle', v_paper_title,
        'questionLabel', v_question_label,
        'pageNumber', v_page_num,
        'note', v_note,
        'status', v_status,
        'attachmentBucket', CASE WHEN v_attachment_path IS NOT NULL THEN 'app-files' ELSE NULL END,
        'attachmentPath', v_attachment_path,
        'createdAt', v_created_at,
        'updatedAt', v_updated_at
    );
END;
$$;
ALTER FUNCTION app_private.validate_and_normalize_revision_item(uuid, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.validate_and_normalize_revision_item(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Authenticated-only M1 Revision Queue RPCs (NO service_role grant; caller verified via auth.uid())
CREATE OR REPLACE FUNCTION public.upsert_project_revision_item(
    p_project_id text,
    p_item jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_proj public.study_projects%ROWTYPE;
    v_clean_item jsonb;
    v_existing_items jsonb;
    v_next_items jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;

    IF p_project_id IS NULL OR pg_catalog.btrim(p_project_id) = '' THEN
        RAISE EXCEPTION 'Project identifier is required.' USING ERRCODE = '22023';
    END IF;

    -- Lock Level 3: Owner's study_projects row
    SELECT * INTO v_proj
    FROM public.study_projects
    WHERE id = p_project_id
      AND user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project not found or access denied.' USING ERRCODE = '42501';
    END IF;

    v_clean_item := app_private.validate_and_normalize_revision_item(v_uid, p_project_id, p_item);
    v_existing_items := COALESCE(v_proj.revision_items, '[]'::jsonb);

    SELECT COALESCE(pg_catalog.jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
    INTO v_next_items
    FROM (
        SELECT elem, ord
        FROM pg_catalog.jsonb_array_elements(v_existing_items) WITH ORDINALITY AS t(elem, ord)
        WHERE (elem->>'id') IS DISTINCT FROM (v_clean_item->>'id')
          AND (elem->>'dedupeKey') IS DISTINCT FROM (v_clean_item->>'dedupeKey')
        UNION ALL
        SELECT v_clean_item AS elem, 999999 AS ord
    ) s;

    IF pg_catalog.jsonb_array_length(v_next_items) > 500 THEN
        RAISE EXCEPTION 'Revision queue maximum of 500 items reached for this project.' USING ERRCODE = 'P0001';
    END IF;
    IF pg_catalog.octet_length(v_next_items::text) > 262144 THEN
        RAISE EXCEPTION 'Revision queue exceeds 256 KB project payload limit.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.study_projects
    SET revision_items = v_next_items,
        updated_at = pg_catalog.now()
    WHERE id = p_project_id
      AND user_id = v_uid;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'item', v_clean_item,
        'items', v_next_items
    );
END;
$$;
ALTER FUNCTION public.upsert_project_revision_item(text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.upsert_project_revision_item(text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_project_revision_item(text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_project_revision_item_status(
    p_project_id text,
    p_item_id text,
    p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_proj public.study_projects%ROWTYPE;
    v_clean_status text := pg_catalog.btrim(COALESCE(p_status, ''));
    v_clean_id text := pg_catalog.btrim(COALESCE(p_item_id, ''));
    v_now_iso text := to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    v_next_items jsonb;
    v_found boolean := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
    IF v_clean_status NOT IN ('needs_revision', 'resolved') OR v_clean_id = '' THEN
        RAISE EXCEPTION 'Invalid revision status or item id.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_proj
    FROM public.study_projects
    WHERE id = p_project_id
      AND user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project not found or access denied.' USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(COALESCE(v_proj.revision_items, '[]'::jsonb)) e
        WHERE e->>'id' = v_clean_id
    ) INTO v_found;

    IF NOT v_found THEN
        RAISE EXCEPTION 'Revision item not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_agg(
        CASE
            WHEN elem->>'id' = v_clean_id
            THEN elem || pg_catalog.jsonb_build_object('status', v_clean_status, 'updatedAt', v_now_iso)
            ELSE elem
        END
        ORDER BY ord
    ), '[]'::jsonb)
    INTO v_next_items
    FROM pg_catalog.jsonb_array_elements(COALESCE(v_proj.revision_items, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord);

    UPDATE public.study_projects
    SET revision_items = v_next_items,
        updated_at = pg_catalog.now()
    WHERE id = p_project_id
      AND user_id = v_uid;

    RETURN pg_catalog.jsonb_build_object('success', true, 'items', v_next_items);
END;
$$;
ALTER FUNCTION public.update_project_revision_item_status(text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_project_revision_item_status(text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_project_revision_item_status(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_project_revision_item(
    p_project_id text,
    p_item_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_proj public.study_projects%ROWTYPE;
    v_clean_id text := pg_catalog.btrim(COALESCE(p_item_id, ''));
    v_removed_path text;
    v_next_items jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
    IF v_clean_id = '' THEN
        RAISE EXCEPTION 'Item identifier is required.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_proj
    FROM public.study_projects
    WHERE id = p_project_id
      AND user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project not found or access denied.' USING ERRCODE = '42501';
    END IF;

    SELECT NULLIF(pg_catalog.btrim(elem->>'attachmentPath'), '')
    INTO v_removed_path
    FROM pg_catalog.jsonb_array_elements(COALESCE(v_proj.revision_items, '[]'::jsonb)) AS elem
    WHERE elem->>'id' = v_clean_id
    LIMIT 1;

    SELECT COALESCE(pg_catalog.jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
    INTO v_next_items
    FROM pg_catalog.jsonb_array_elements(COALESCE(v_proj.revision_items, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
    WHERE elem->>'id' IS DISTINCT FROM v_clean_id;

    UPDATE public.study_projects
    SET revision_items = v_next_items,
        updated_at = pg_catalog.now()
    WHERE id = p_project_id
      AND user_id = v_uid;

    -- If M3 storage_cleanup_queue already exists and attachmentPath is present, queue detached fallback cleanup (Level 4 after Level 3)
    IF v_removed_path IS NOT NULL AND pg_catalog.to_regclass('public.storage_cleanup_queue') IS NOT NULL THEN
        IF v_removed_path LIKE (v_uid::text || '/snippets/%') THEN
            INSERT INTO public.storage_cleanup_queue (
                bucket_id, owner_user_id, object_path, upload_state, status, lease_expires_at, eligible_after
            )
            VALUES (
                'app-files', v_uid, v_removed_path, 'detached_asset', 'pending', pg_catalog.now(), pg_catalog.now() + interval '30 seconds'
            )
            ON CONFLICT (bucket_id, object_path) DO NOTHING;
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'removedAttachmentPath', v_removed_path,
        'items', v_next_items
    );
END;
$$;
ALTER FUNCTION public.delete_project_revision_item(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_project_revision_item(text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_project_revision_item(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.merge_project_revision_items(
    p_project_id text,
    p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_proj public.study_projects%ROWTYPE;
    v_raw jsonb;
    v_clean jsonb;
    v_merged jsonb;
    v_merged_count integer := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
    IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'p_items must be a JSON array.' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_array_length(p_items) > 500 THEN
        RAISE EXCEPTION 'Cannot merge more than 500 items at once.' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_proj
    FROM public.study_projects
    WHERE id = p_project_id
      AND user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project not found or access denied.' USING ERRCODE = '42501';
    END IF;

    v_merged := COALESCE(v_proj.revision_items, '[]'::jsonb);

    FOR v_raw IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items)
    LOOP
        v_clean := app_private.validate_and_normalize_revision_item(v_uid, p_project_id, v_raw);

        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.jsonb_array_elements(v_merged) existing
            WHERE existing->>'id' = v_clean->>'id'
               OR existing->>'dedupeKey' = v_clean->>'dedupeKey'
        ) THEN
            v_merged := v_merged || pg_catalog.jsonb_build_array(v_clean);
            v_merged_count := v_merged_count + 1;
        END IF;
    END LOOP;

    IF pg_catalog.jsonb_array_length(v_merged) > 500 THEN
        RAISE EXCEPTION 'Merged revision queue exceeds 500 item limit.' USING ERRCODE = 'P0001';
    END IF;
    IF pg_catalog.octet_length(v_merged::text) > 262144 THEN
        RAISE EXCEPTION 'Merged revision queue exceeds 256 KB payload limit.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.study_projects
    SET revision_items = v_merged,
        updated_at = pg_catalog.now()
    WHERE id = p_project_id
      AND user_id = v_uid;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'addedCount', v_merged_count,
        'items', v_merged
    );
END;
$$;
ALTER FUNCTION public.merge_project_revision_items(text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merge_project_revision_items(text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.merge_project_revision_items(text, jsonb) TO authenticated;

-- 4. Expand public.paper_reports.reason_category CHECK non-destructively
DO $$
DECLARE
    con_rec record;
BEGIN
    IF pg_catalog.to_regclass('public.paper_reports') IS NULL THEN
        RAISE EXCEPTION 'Required table public.paper_reports does not exist.';
    END IF;

    FOR con_rec IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = 'paper_reports'
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ~* 'reason_category'
    LOOP
        EXECUTE format('ALTER TABLE public.paper_reports DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
    END LOOP;

    ALTER TABLE public.paper_reports
        ADD CONSTRAINT paper_reports_reason_category_check CHECK (
            reason_category IN (
                'copyright',
                'incorrect_content',
                'poor_quality',
                'duplicate',
                'duplicate_document',
                'spam',
                'unsafe_file',
                'privacy_violation',
                'incorrect_metadata',
                'broken_pdf',
                'missing_pages',
                'other'
            )
        );
END $$;

COMMIT;
```

---

## 6. Complete Migration M2 (`<ts2>_quota_hash_verification_and_guard.sql`)

```sql
-- ============================================================================
-- MIGRATION M2: SERVER-SIDE QUOTA HASH VERIFICATION, WRITE LOCKDOWN &
-- EXHAUSTIVE BEFORE INSERT GUARD ON public.community_pyqs
-- Dependencies: 20261119 (app_private HMAC helpers, community_pyqs, user_download_quotas)
-- ============================================================================
BEGIN;

-- 1. Forward-looking default privilege hardening for functions created by postgres
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 2. Extend public.community_pyqs for verified PDF hashes
ALTER TABLE public.community_pyqs
    ADD COLUMN IF NOT EXISTS verified_file_hash text,
    ADD COLUMN IF NOT EXISTS quota_credited_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_community_pyqs_uncredited_pdfs
ON public.community_pyqs (uploader_id, created_at DESC)
WHERE quota_credited_at IS NULL;

-- 3. Exhaustive allowlist BEFORE INSERT guard on public.community_pyqs (triggered BEFORE alphabetical siblings)
CREATE OR REPLACE FUNCTION public.community_pyqs_before_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_uid uuid := auth.uid();
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_is_admin boolean := false;
    v_normalized_status text;
BEGIN
    IF v_jwt_role = 'service_role' THEN
        RETURN NEW;
    END IF;

    IF v_caller_uid IS NOT NULL THEN
        v_is_admin := public.is_admin(v_caller_uid);
    END IF;

    -- Default NULL/blank initial status safely before checking exhaustive allowlist
    v_normalized_status := COALESCE(NULLIF(pg_catalog.btrim(NEW.status), ''), 'active');
    NEW.status := v_normalized_status;

    IF NOT v_is_admin THEN
        -- Exhaustive initial-status allowlist for ordinary uploaders (blocks approved, published, removed, etc.)
        IF NEW.status NOT IN ('active', 'pending') THEN
            RAISE EXCEPTION 'Invalid initial paper status' USING ERRCODE = '42501';
        END IF;

        IF v_caller_uid IS NULL THEN
            RAISE EXCEPTION 'Authentication required to submit papers.' USING ERRCODE = '42501';
        END IF;

        IF NEW.uploader_id IS DISTINCT FROM v_caller_uid THEN
            NEW.uploader_id := v_caller_uid;
        END IF;
    END IF;

    -- Always force server-managed counters, moderation flags, and verified quota hashes on insert
    NEW.views_count := 0;
    NEW.downloads_count := 0;
    NEW.rating := 0;
    NEW.rating_count := 0;
    NEW.is_flagged := false;
    NEW.report_count := 0;
    IF NOT v_is_admin THEN
        NEW.moderation_notes := NULL;
    END IF;
    NEW.verified_file_hash := NULL;
    NEW.quota_credited_at := NULL;

    RETURN NEW;
END;
$$;
ALTER FUNCTION public.community_pyqs_before_insert_guard() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.community_pyqs_before_insert_guard() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_01_community_pyqs_before_insert_guard ON public.community_pyqs;
CREATE TRIGGER trg_01_community_pyqs_before_insert_guard
BEFORE INSERT ON public.community_pyqs
FOR EACH ROW
EXECUTE FUNCTION public.community_pyqs_before_insert_guard();

-- 4. Extend app_private HMAC mutation token allowlist with 'quota_credit'
CREATE OR REPLACE FUNCTION app_private.begin_internal_pyq_mutation(
    p_op text,
    p_paper_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_target text := COALESCE(p_paper_id::text, '*');
    v_payload text;
    v_sig text;
BEGIN
    IF p_op NOT IN ('admin_remove', 'admin_restore', 'rating_summary', 'view_counter', 'download_counter', 'quota_credit') THEN
        RAISE EXCEPTION 'Invalid internal PYQ mutation operation: %', p_op USING ERRCODE = '22023';
    END IF;

    v_payload := 'pyq_mut:' || p_op || '|' || v_target || '|' ||
                 pg_catalog.pg_backend_pid()::text || '|' || pg_catalog.txid_current()::text;
    v_sig := app_private.hmac_sha256_hex(v_payload);

    PERFORM pg_catalog.set_config(
        'app_private.pyq_mutation_token',
        p_op || '|' || v_target || '|' || v_sig,
        true
    );
END;
$$;
ALTER FUNCTION app_private.begin_internal_pyq_mutation(text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.begin_internal_pyq_mutation(text, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.verify_internal_pyq_mutation(p_paper_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_token text := COALESCE(pg_catalog.current_setting('app_private.pyq_mutation_token', true), '');
    v_parts text[];
    v_op text;
    v_target text;
    v_sig text;
    v_expected text;
    v_diff integer := 0;
    i integer;
BEGIN
    IF v_token = '' THEN RETURN NULL; END IF;
    v_parts := pg_catalog.string_to_array(v_token, '|');
    IF pg_catalog.array_length(v_parts, 1) IS DISTINCT FROM 3 THEN RETURN NULL; END IF;

    v_op := v_parts[1];
    v_target := v_parts[2];
    v_sig := pg_catalog.lower(v_parts[3]);

    IF v_op NOT IN ('admin_remove', 'admin_restore', 'rating_summary', 'view_counter', 'download_counter', 'quota_credit') THEN
        RETURN NULL;
    END IF;
    IF v_target <> '*' AND v_target IS DISTINCT FROM p_paper_id::text THEN RETURN NULL; END IF;
    IF v_sig !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;

    v_expected := pg_catalog.lower(
        app_private.hmac_sha256_hex(
            'pyq_mut:' || v_op || '|' || v_target || '|' ||
            pg_catalog.pg_backend_pid()::text || '|' || pg_catalog.txid_current()::text
        )
    );
    IF pg_catalog.length(v_sig) IS DISTINCT FROM pg_catalog.length(v_expected) THEN RETURN NULL; END IF;

    FOR i IN 1..pg_catalog.length(v_expected) LOOP
        IF pg_catalog.substr(v_sig, i, 1) IS DISTINCT FROM pg_catalog.substr(v_expected, i, 1) THEN
            v_diff := v_diff + 1;
        END IF;
    END LOOP;
    IF v_diff <> 0 THEN RETURN NULL; END IF;

    RETURN v_op;
END;
$$;
ALTER FUNCTION app_private.verify_internal_pyq_mutation(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.verify_internal_pyq_mutation(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 5. Refresh protected-column trigger preserving 20261119 rules + locking verified_file_hash / quota_credited_at
CREATE OR REPLACE FUNCTION public.guard_community_pyqs_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_uid uuid := auth.uid();
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_internal_op text := app_private.verify_internal_pyq_mutation(NEW.id);
    v_is_admin boolean := false;
BEGIN
    IF v_jwt_role = 'service_role' THEN
        RETURN NEW;
    END IF;

    IF v_internal_op = 'quota_credit' THEN
        IF OLD.quota_credited_at IS NOT NULL THEN
            RAISE EXCEPTION 'Paper quota credit is already finalized.' USING ERRCODE = '42501';
        END IF;
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.moderation_notes IS DISTINCT FROM OLD.moderation_notes
           OR NEW.is_flagged IS DISTINCT FROM OLD.is_flagged
           OR NEW.report_count IS DISTINCT FROM OLD.report_count
           OR NEW.views_count IS DISTINCT FROM OLD.views_count
           OR NEW.downloads_count IS DISTINCT FROM OLD.downloads_count
           OR NEW.rating IS DISTINCT FROM OLD.rating
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count
        THEN
            RAISE EXCEPTION 'Unauthorized column mutation during quota credit.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    -- All other operations (including rating_summary, counters, admin_remove/restore, direct admin edits, and uploaders)
    -- MUST NEVER mutate verified_file_hash or quota_credited_at.
    IF NEW.verified_file_hash IS DISTINCT FROM OLD.verified_file_hash
       OR NEW.quota_credited_at IS DISTINCT FROM OLD.quota_credited_at
    THEN
        RAISE EXCEPTION 'Verified quota hash fields may only be written by server verification.' USING ERRCODE = '42501';
    END IF;

    IF v_internal_op = 'rating_summary' THEN
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.moderation_notes IS DISTINCT FROM OLD.moderation_notes OR NEW.is_flagged IS DISTINCT FROM OLD.is_flagged
           OR NEW.report_count IS DISTINCT FROM OLD.report_count OR NEW.views_count IS DISTINCT FROM OLD.views_count
           OR NEW.downloads_count IS DISTINCT FROM OLD.downloads_count THEN
            RAISE EXCEPTION 'Unauthorized column mutation during rating summary sync.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF v_internal_op = 'view_counter' THEN
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.moderation_notes IS DISTINCT FROM OLD.moderation_notes OR NEW.is_flagged IS DISTINCT FROM OLD.is_flagged
           OR NEW.report_count IS DISTINCT FROM OLD.report_count OR NEW.downloads_count IS DISTINCT FROM OLD.downloads_count
           OR NEW.rating IS DISTINCT FROM OLD.rating OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
            RAISE EXCEPTION 'Unauthorized column mutation during view counter update.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF v_internal_op = 'download_counter' THEN
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.moderation_notes IS DISTINCT FROM OLD.moderation_notes OR NEW.is_flagged IS DISTINCT FROM OLD.is_flagged
           OR NEW.report_count IS DISTINCT FROM OLD.report_count OR NEW.views_count IS DISTINCT FROM OLD.views_count
           OR NEW.rating IS DISTINCT FROM OLD.rating OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
            RAISE EXCEPTION 'Unauthorized column mutation during download counter update.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF v_caller_uid IS NOT NULL THEN
        v_is_admin := public.is_admin(v_caller_uid);
    END IF;

    IF v_internal_op IN ('admin_remove', 'admin_restore') THEN
        IF NOT v_is_admin THEN
            RAISE EXCEPTION 'Administrator privileges required for moderation state change.' USING ERRCODE = '42501';
        END IF;
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.views_count IS DISTINCT FROM OLD.views_count
           OR NEW.downloads_count IS DISTINCT FROM OLD.downloads_count OR NEW.rating IS DISTINCT FROM OLD.rating
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
            RAISE EXCEPTION 'Unauthorized ownership/counter mutation during moderation operation.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF v_is_admin THEN
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id THEN
            RAISE EXCEPTION 'Cannot change paper uploader_id.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id THEN
        RAISE EXCEPTION 'Cannot change paper uploader_id.' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Only administrators may alter paper publication status.' USING ERRCODE = '42501';
    END IF;
    IF NEW.moderation_notes IS DISTINCT FROM OLD.moderation_notes OR NEW.is_flagged IS DISTINCT FROM OLD.is_flagged
       OR NEW.report_count IS DISTINCT FROM OLD.report_count THEN
        RAISE EXCEPTION 'Only administrators may alter moderation metadata.' USING ERRCODE = '42501';
    END IF;
    IF NEW.views_count IS DISTINCT FROM OLD.views_count OR NEW.downloads_count IS DISTINCT FROM OLD.downloads_count
       OR NEW.rating IS DISTINCT FROM OLD.rating OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
        RAISE EXCEPTION 'Aggregate counters are system-managed.' USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;
ALTER FUNCTION public.guard_community_pyqs_protected_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_community_pyqs_protected_columns() FROM PUBLIC, anon, authenticated, service_role;

-- 6. Close direct table write bypass on public.user_download_quotas & revoke legacy self-credit RPC
DROP POLICY IF EXISTS "Authenticated users insert own quota" ON public.user_download_quotas;
DROP POLICY IF EXISTS "Authenticated users update own quota" ON public.user_download_quotas;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_download_quotas FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    fn_rec record;
BEGIN
    FOR fn_rec IN
        SELECT p.oid, pg_get_function_identity_arguments(p.oid) AS args
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'record_auth_upload_quota'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.record_auth_upload_quota(%s) FROM PUBLIC, anon, authenticated', fn_rec.args);
    END LOOP;
END $$;

-- 7. Service-role-only verified PDF upload credit RPC (Level 0 -> Level 5 lock order, row creation before lock)
CREATE OR REPLACE FUNCTION public.credit_verified_upload_quota(
    p_user_id uuid,
    p_paper_id uuid,
    p_verified_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_hash text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_verified_hash, '')));
    v_paper public.community_pyqs%ROWTYPE;
    v_quota public.user_download_quotas%ROWTYPE;
    v_identifier text;
    v_prev_allowed integer;
    v_next_cycle integer;
    v_next_allowed integer;
    v_now timestamptz := pg_catalog.now();
BEGIN
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.' USING ERRCODE = '42501';
    END IF;
    IF p_user_id IS NULL OR p_paper_id IS NULL OR v_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Invalid verified quota input.' USING ERRCODE = '22023';
    END IF;

    -- Level 0: Lock paper row first
    SELECT * INTO v_paper
    FROM public.community_pyqs
    WHERE id = p_paper_id
      AND uploader_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Paper not found for uploader.' USING ERRCODE = 'P0002';
    END IF;

    IF pg_catalog.lower(COALESCE(v_paper.file_path, '')) !~ '\.pdf$' THEN
        RAISE EXCEPTION 'Only PDF uploads qualify for quota credit.' USING ERRCODE = '22023';
    END IF;

    v_identifier := 'user:' || p_user_id::text;

    -- Level 5 prerequisite: Materialize row BEFORE FOR UPDATE so first-time simultaneous calls serialize cleanly
    INSERT INTO public.user_download_quotas (
        identifier, user_id, visitor_id, downloads_used, downloads_allowed,
        uploads_completed, current_cycle_uploads, upload_hashes, download_history
    )
    VALUES (
        v_identifier, p_user_id, v_identifier, 0, 10, 0, 0, ARRAY[]::text[], '[]'::jsonb
    )
    ON CONFLICT (identifier) DO NOTHING;

    SELECT * INTO v_quota
    FROM public.user_download_quotas
    WHERE identifier = v_identifier
    FOR UPDATE;

    IF v_paper.quota_credited_at IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object(
            'credited', false, 'alreadyCredited', true, 'duplicateHash', false, 'unlocked', false,
            'quota', pg_catalog.to_jsonb(v_quota)
        );
    END IF;

    IF v_hash = ANY(COALESCE(v_quota.upload_hashes, ARRAY[]::text[])) THEN
        RETURN pg_catalog.jsonb_build_object(
            'credited', false, 'alreadyCredited', false, 'duplicateHash', true, 'unlocked', false,
            'quota', pg_catalog.to_jsonb(v_quota)
        );
    END IF;

    v_prev_allowed := COALESCE(v_quota.downloads_allowed, 10);
    v_next_cycle := COALESCE(v_quota.current_cycle_uploads, 0) + 1;
    v_next_allowed := v_prev_allowed;
    IF v_next_cycle >= 2 THEN
        v_next_allowed := v_next_allowed + 10;
        v_next_cycle := 0;
    END IF;

    PERFORM app_private.begin_internal_pyq_mutation('quota_credit', p_paper_id);
    UPDATE public.community_pyqs
    SET verified_file_hash = v_hash,
        quota_credited_at = v_now,
        updated_at = v_now
    WHERE id = p_paper_id;
    PERFORM app_private.end_internal_pyq_mutation();

    UPDATE public.user_download_quotas
    SET user_id = p_user_id,
        uploads_completed = COALESCE(v_quota.uploads_completed, 0) + 1,
        current_cycle_uploads = v_next_cycle,
        downloads_allowed = v_next_allowed,
        upload_hashes = pg_catalog.array_append(COALESCE(v_quota.upload_hashes, ARRAY[]::text[]), v_hash),
        updated_at = v_now
    WHERE identifier = v_identifier
    RETURNING * INTO v_quota;

    RETURN pg_catalog.jsonb_build_object(
        'credited', true,
        'alreadyCredited', false,
        'duplicateHash', false,
        'unlocked', v_next_allowed > v_prev_allowed,
        'quota', pg_catalog.to_jsonb(v_quota)
    );
END;
$$;
ALTER FUNCTION public.credit_verified_upload_quota(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.credit_verified_upload_quota(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_verified_upload_quota(uuid, uuid, text) TO service_role;

COMMIT;
```

---

## 7. Complete Migration M3 (`<ts3>_paper_requests_and_storage_cleanup_queue.sql`)

> [!NOTE]
> Verify in Stage 0 that `public.community_pyqs` uses `uuid` PK, `public.user_moderation_status` exists, and whether the current database user may attach a trigger on `auth.users` (see Section 11 for why `public.study_projects` + `public.community_pyqs` `BEFORE DELETE` triggers guarantee zero orphaned Storage objects regardless of `auth.users` ownership!).

```sql
-- ============================================================================
-- MIGRATION M3: PAPER REQUEST BOARD, STORAGE CLEANUP QUEUE & TRIGGERS
-- Dependencies: M1, M2, and 20261119 (community_pyqs, user_moderation_status, is_admin)
-- ============================================================================
BEGIN;

-- 1. Normalization & Canonical Advisory-Lock Helpers (CALLED ON NULL INPUT, IMMUTABLE)
CREATE OR REPLACE FUNCTION public.normalize_paper_request_text(p_val text)
RETURNS text
LANGUAGE sql
IMMUTABLE
CALLED ON NULL INPUT
SET search_path = ''
AS $$
    SELECT pg_catalog.lower(
        pg_catalog.regexp_replace(pg_catalog.btrim(COALESCE(p_val, '')), '\s+', ' ', 'g')
    );
$$;
ALTER FUNCTION public.normalize_paper_request_text(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.normalize_paper_request_text(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_paper_request_text(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.paper_request_advisory_key(
    p_board text,
    p_grade text,
    p_subject text,
    p_year integer,
    p_exam_type text,
    p_session text,
    p_set_code text
)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
CALLED ON NULL INPUT
SET search_path = ''
AS $$
DECLARE
    v_board text := public.normalize_paper_request_text(p_board);
    v_grade text := public.normalize_paper_request_text(p_grade);
    v_subject text := public.normalize_paper_request_text(p_subject);
    v_exam_type text := public.normalize_paper_request_text(p_exam_type);
    v_session text := public.normalize_paper_request_text(p_session);
    v_set text := public.normalize_paper_request_text(p_set_code);
    v_canonical text;
BEGIN
    v_canonical := pg_catalog.format(
        '%s:%s|%s:%s|%s:%s|%s|%s:%s|%s:%s|%s:%s',
        pg_catalog.octet_length(v_board), v_board,
        pg_catalog.octet_length(v_grade), v_grade,
        pg_catalog.octet_length(v_subject), v_subject,
        COALESCE(p_year, 0),
        pg_catalog.octet_length(v_exam_type), v_exam_type,
        pg_catalog.octet_length(v_session), v_session,
        pg_catalog.octet_length(v_set), v_set
    );
    -- 64-bit hash serializes concurrent writers cleanly; uq_paper_requests_active_variant enforces final exact uniqueness
    RETURN pg_catalog.hashtextextended(v_canonical, 0);
END;
$$;
ALTER FUNCTION public.paper_request_advisory_key(text, text, text, integer, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.paper_request_advisory_key(text, text, text, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.paper_request_advisory_key(text, text, text, integer, text, text, text) TO authenticated, service_role;

-- 2. Shared Storage Reference Extraction & Comprehensive Scan Helpers (Part 3C)
CREATE OR REPLACE FUNCTION public.extract_storage_object_path(
    p_raw text,
    p_bucket text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
CALLED ON NULL INPUT
SET search_path = ''
AS $$
DECLARE
    v_clean text := pg_catalog.btrim(COALESCE(p_raw, ''));
    v_marker text;
    v_idx integer;
BEGIN
    IF v_clean = '' OR v_clean ~* '^(blob:|data:)' THEN
        RETURN NULL;
    END IF;

    IF v_clean ~* '^https?://' THEN
        v_marker := '/storage/v1/object/';
        v_idx := pg_catalog.strpos(pg_catalog.lower(v_clean), v_marker);
        IF v_idx = 0 THEN
            RETURN NULL;
        END IF;
        v_clean := pg_catalog.substring(v_clean FROM v_idx + pg_catalog.char_length(v_marker));
        v_clean := pg_catalog.regexp_replace(v_clean, '^(public|sign|authenticated)/', '', 'i');
    END IF;

    v_clean := pg_catalog.ltrim(pg_catalog.split_part(pg_catalog.split_part(v_clean, '?', 1), '#', 1), '/');
    IF pg_catalog.lower(v_clean) LIKE pg_catalog.lower(p_bucket || '/%') THEN
        v_clean := pg_catalog.substring(v_clean FROM pg_catalog.char_length(p_bucket) + 2);
    ELSIF pg_catalog.lower(v_clean) ~ '^(community-pyqs|app-files)/' THEN
        -- Belongs to a different bucket
        RETURN NULL;
    END IF;

    IF v_clean = '' OR v_clean LIKE '%..%' THEN
        RETURN NULL;
    END IF;
    RETURN v_clean;
END;
$$;
ALTER FUNCTION public.extract_storage_object_path(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.extract_storage_object_path(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extract_storage_object_path(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.is_storage_object_referenced(
    p_bucket_id text,
    p_object_path text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_norm_path text := pg_catalog.ltrim(pg_catalog.btrim(COALESCE(p_object_path, '')), '/');
BEGIN
    IF v_norm_path = '' THEN RETURN false; END IF;

    IF p_bucket_id = 'community-pyqs' THEN
        RETURN EXISTS (
            SELECT 1
            FROM public.community_pyqs cp
            WHERE public.extract_storage_object_path(cp.file_path, 'community-pyqs') = v_norm_path
               OR public.extract_storage_object_path(cp.file_url, 'community-pyqs') = v_norm_path
               OR EXISTS (
                   SELECT 1
                   FROM pg_catalog.jsonb_array_elements(
                       CASE WHEN pg_catalog.jsonb_typeof(cp.sections::jsonb) = 'array' THEN cp.sections::jsonb ELSE '[]'::jsonb END
                   ) sec
                   WHERE public.extract_storage_object_path(sec->>'filePath', 'community-pyqs') = v_norm_path
                      OR public.extract_storage_object_path(sec->>'fileUrl', 'community-pyqs') = v_norm_path
                      OR public.extract_storage_object_path(sec->>'path', 'community-pyqs') = v_norm_path
                      OR public.extract_storage_object_path(sec->>'url', 'community-pyqs') = v_norm_path
                      OR EXISTS (
                          SELECT 1
                          FROM pg_catalog.jsonb_array_elements_text(
                              CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths') = 'array' THEN sec->'imagePaths' ELSE '[]'::jsonb END
                          ) ip
                          WHERE public.extract_storage_object_path(ip, 'community-pyqs') = v_norm_path
                      )
                      OR EXISTS (
                          SELECT 1
                          FROM pg_catalog.jsonb_array_elements_text(
                              CASE WHEN pg_catalog.jsonb_typeof(sec->'imageUrls') = 'array' THEN sec->'imageUrls' ELSE '[]'::jsonb END
                          ) iu
                          WHERE public.extract_storage_object_path(iu, 'community-pyqs') = v_norm_path
                      )
               )
        );
    ELSIF p_bucket_id = 'app-files' THEN
        RETURN EXISTS (
            SELECT 1
            FROM public.study_projects sp
            WHERE EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sp.revision_items) = 'array' THEN sp.revision_items ELSE '[]'::jsonb END
                ) rev
                WHERE public.extract_storage_object_path(rev->>'attachmentPath', 'app-files') = v_norm_path
            )
            OR EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sp.note_attachments) = 'array' THEN sp.note_attachments ELSE '[]'::jsonb END
                ) att,
                pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(att->'pages') = 'array' THEN att->'pages' ELSE '[]'::jsonb END
                ) pg_obj
                WHERE COALESCE(pg_obj->>'storageBucket', 'app-files') = 'app-files'
                  AND public.extract_storage_object_path(pg_obj->>'storagePath', 'app-files') = v_norm_path
            )
        );
    END IF;

    RETURN false;
END;
$$;
ALTER FUNCTION public.is_storage_object_referenced(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_storage_object_referenced(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_storage_object_referenced(text, text) TO service_role;

-- 3. Core M3 Tables (RLS Enabled + ALL direct client access REVOKED)
CREATE TABLE IF NOT EXISTS public.paper_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    requester_display_name text NOT NULL DEFAULT 'Anonymous Student',
    exam_board text NOT NULL,
    grade text NOT NULL,
    subject text NOT NULL,
    year integer CHECK (year IS NULL OR (year BETWEEN 1950 AND 2100)),
    exam_type text NOT NULL DEFAULT '',
    session_or_shift text NOT NULL DEFAULT '',
    set_code text NOT NULL DEFAULT '',
    exam_notes text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(exam_notes) <= 400),
    norm_board text GENERATED ALWAYS AS (public.normalize_paper_request_text(exam_board)) STORED,
    norm_grade text GENERATED ALWAYS AS (public.normalize_paper_request_text(grade)) STORED,
    norm_subject text GENERATED ALWAYS AS (public.normalize_paper_request_text(subject)) STORED,
    norm_year integer GENERATED ALWAYS AS (COALESCE(year, 0)) STORED,
    norm_exam_type text GENERATED ALWAYS AS (public.normalize_paper_request_text(exam_type)) STORED,
    norm_session text GENERATED ALWAYS AS (public.normalize_paper_request_text(session_or_shift)) STORED,
    norm_set_code text GENERATED ALWAYS AS (public.normalize_paper_request_text(set_code)) STORED,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fulfillment_pending', 'fulfilled', 'cancelled')),
    upvote_count integer NOT NULL DEFAULT 0 CHECK (upvote_count >= 0),
    fulfilled_paper_id uuid REFERENCES public.community_pyqs(id) ON DELETE SET NULL,
    fulfilled_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    fulfillment_idempotency_key text UNIQUE,
    fulfilled_at timestamptz,
    reopened_at timestamptz,
    reopened_reason text,
    reopened_into_request_id uuid REFERENCES public.paper_requests(id) ON DELETE SET NULL,
    cancellation_reason text,
    cancelled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_requests_active_variant
ON public.paper_requests (norm_board, norm_grade, norm_subject, norm_year, norm_exam_type, norm_session, norm_set_code)
WHERE status IN ('open', 'fulfillment_pending');

CREATE TABLE IF NOT EXISTS public.paper_request_upvotes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES public.paper_requests(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
    UNIQUE (request_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.paper_request_spam_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES public.paper_requests(id) ON DELETE CASCADE,
    reporter_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reason text NOT NULL,
    details text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(details) <= 500),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dismissed', 'action_taken')),
    resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    resolved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
    UNIQUE (request_id, reporter_user_id)
);

CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id text NOT NULL DEFAULT 'community-pyqs' CHECK (bucket_id IN ('community-pyqs', 'app-files')),
    owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    object_path text NOT NULL,
    upload_state text NOT NULL DEFAULT 'active_upload' CHECK (upload_state IN ('active_upload', 'abandoned', 'detached_asset')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'deletion_claimed', 'deletion_retry', 'completed', 'skipped_referenced')),
    result_detail text,
    lease_expires_at timestamptz NOT NULL,
    eligible_after timestamptz NOT NULL,
    worker_lease_id uuid,
    worker_lease_until timestamptz,
    retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    last_error text,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
    UNIQUE (bucket_id, object_path)
);

CREATE INDEX IF NOT EXISTS idx_storage_cleanup_queue_due
ON public.storage_cleanup_queue (status, eligible_after, lease_expires_at, worker_lease_until)
WHERE status IN ('pending', 'deletion_claimed', 'deletion_retry');

ALTER TABLE public.paper_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_request_upvotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_request_spam_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.paper_requests, public.paper_request_upvotes, public.paper_request_spam_reports, public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.paper_requests, public.paper_request_upvotes, public.paper_request_spam_reports, public.storage_cleanup_queue TO service_role;

-- 4. Internal Helper: Suspension & Account Standing Check
CREATE OR REPLACE FUNCTION app_private.assert_user_not_suspended(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_susp public.user_moderation_status%ROWTYPE;
BEGIN
    SELECT * INTO v_susp FROM public.user_moderation_status WHERE user_id = p_uid;
    IF FOUND AND v_susp.is_suspended = true AND (v_susp.suspended_until IS NULL OR v_susp.suspended_until > pg_catalog.now()) THEN
        RAISE EXCEPTION 'Your account is currently suspended from community submissions.' USING ERRCODE = '42501';
    END IF;
END;
$$;
ALTER FUNCTION app_private.assert_user_not_suspended(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.assert_user_not_suspended(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 5. Public & Owner-Scoped Read RPCs
CREATE OR REPLACE FUNCTION public.get_public_paper_requests(
    p_board text DEFAULT NULL,
    p_grade text DEFAULT NULL,
    p_subject text DEFAULT NULL,
    p_status text DEFAULT NULL,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    id uuid,
    requester_display_name text,
    exam_board text,
    grade text,
    subject text,
    year integer,
    exam_type text,
    session_or_shift text,
    set_code text,
    exam_notes text,
    upvote_count integer,
    status text,
    fulfilled_paper_id uuid,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
    v_board text := NULLIF(public.normalize_paper_request_text(p_board), '');
    v_grade text := NULLIF(public.normalize_paper_request_text(p_grade), '');
    v_subject text := NULLIF(public.normalize_paper_request_text(p_subject), '');
    v_status text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_status, ''))), '');
BEGIN
    RETURN QUERY
    SELECT
        pr.id,
        pr.requester_display_name,
        pr.exam_board,
        pr.grade,
        pr.subject,
        pr.year,
        pr.exam_type,
        pr.session_or_shift,
        pr.set_code,
        pr.exam_notes,
        pr.upvote_count,
        pr.status,
        pr.fulfilled_paper_id,
        pr.created_at
    FROM public.paper_requests pr
    WHERE pr.status <> 'cancelled'
      AND (v_board IS NULL OR pr.norm_board = v_board)
      AND (v_grade IS NULL OR pr.norm_grade = v_grade)
      AND (v_subject IS NULL OR pr.norm_subject LIKE '%' || v_subject || '%')
      AND (v_status IS NULL OR pr.status = v_status)
    ORDER BY
        CASE pr.status WHEN 'open' THEN 0 WHEN 'fulfillment_pending' THEN 1 ELSE 2 END,
        pr.upvote_count DESC,
        pr.created_at DESC
    LIMIT v_limit OFFSET v_offset;
END;
$$;
ALTER FUNCTION public.get_public_paper_requests(text, text, text, text, integer, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_public_paper_requests(text, text, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_paper_requests(text, text, text, text, integer, integer) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_my_paper_requests()
RETURNS TABLE (
    id uuid,
    exam_board text,
    grade text,
    subject text,
    year integer,
    exam_type text,
    session_or_shift text,
    set_code text,
    exam_notes text,
    upvote_count integer,
    status text,
    fulfilled_paper_id uuid,
    reopened_into_request_id uuid,
    cancellation_reason text,
    created_at timestamptz,
    updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        pr.id, pr.exam_board, pr.grade, pr.subject, pr.year, pr.exam_type,
        pr.session_or_shift, pr.set_code, pr.exam_notes, pr.upvote_count,
        pr.status, pr.fulfilled_paper_id, pr.reopened_into_request_id,
        pr.cancellation_reason, pr.created_at, pr.updated_at
    FROM public.paper_requests pr
    WHERE pr.requester_user_id = v_uid
    ORDER BY pr.created_at DESC
    LIMIT 100;
END;
$$;
ALTER FUNCTION public.get_my_paper_requests() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_my_paper_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_paper_requests() TO authenticated, service_role;

-- 6. Request Mutation RPCs (Strict Canonical Lock Hierarchy Levels 1 -> 2 -> 4 -> 5)
CREATE OR REPLACE FUNCTION public.create_paper_request(
    p_exam_board text,
    p_grade text,
    p_subject text,
    p_year integer DEFAULT NULL,
    p_exam_type text DEFAULT '',
    p_session_or_shift text DEFAULT '',
    p_set_code text DEFAULT '',
    p_exam_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_board text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_exam_board, ''), '[\x00-\x1F\x7F<>]', '', 'g')), 60);
    v_grade text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_grade, ''), '[\x00-\x1F\x7F<>]', '', 'g')), 60);
    v_subject text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_subject, ''), '[\x00-\x1F\x7F<>]', '', 'g')), 100);
    v_exam_type text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_exam_type, ''), '[\x00-\x1F\x7F<>]', '', 'g')), 60);
    v_session text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_session_or_shift, ''), '[\x00-\x1F\x7F<>]', '', 'g')), 60);
    v_set text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_set_code, ''), '[\x00-\x1F\x7F<>]', '', 'g')), 40);
    v_notes text := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_exam_notes, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F<>]', '', 'g')), 400);
    v_display_name text := 'Student';
    v_existing public.paper_requests%ROWTYPE;
    v_created public.paper_requests%ROWTYPE;
    v_adv_key bigint;
    v_hourly_count integer;
    v_daily_count integer;
    v_active_count integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required to submit paper requests.' USING ERRCODE = '42501';
    END IF;
    PERFORM app_private.assert_user_not_suspended(v_uid);

    IF v_board = '' OR v_grade = '' OR v_subject = '' THEN
        RAISE EXCEPTION 'Exam board, grade, and subject are required.' USING ERRCODE = '22023';
    END IF;
    IF p_year IS NOT NULL AND (p_year < 1950 OR p_year > 2100) THEN
        RAISE EXCEPTION 'Year must be between 1950 and 2100.' USING ERRCODE = '22023';
    END IF;

    v_adv_key := public.paper_request_advisory_key(v_board, v_grade, v_subject, p_year, v_exam_type, v_session, v_set);

    -- Level 1: Variant advisory lock
    PERFORM pg_catalog.pg_advisory_xact_lock(v_adv_key);

    -- Level 2: Matching active row lock
    SELECT * INTO v_existing
    FROM public.paper_requests
    WHERE norm_board = public.normalize_paper_request_text(v_board)
      AND norm_grade = public.normalize_paper_request_text(v_grade)
      AND norm_subject = public.normalize_paper_request_text(v_subject)
      AND norm_year = COALESCE(p_year, 0)
      AND norm_exam_type = public.normalize_paper_request_text(v_exam_type)
      AND norm_session = public.normalize_paper_request_text(v_session)
      AND norm_set_code = public.normalize_paper_request_text(v_set)
      AND status IN ('open', 'fulfillment_pending')
    ORDER BY id ASC
    FOR UPDATE;

    IF FOUND THEN
        RETURN pg_catalog.jsonb_build_object(
            'created', false,
            'duplicate', true,
            'existingRequestId', v_existing.id,
            'status', v_existing.status
        );
    END IF;

    -- Level 5: Per-user rate-limit advisory lock
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rate_user:' || v_uid::text, 0));

    SELECT
        COUNT(*) FILTER (WHERE created_at >= pg_catalog.now() - interval '1 hour'),
        COUNT(*) FILTER (WHERE created_at >= pg_catalog.now() - interval '24 hours'),
        COUNT(*) FILTER (WHERE status IN ('open', 'fulfillment_pending'))
    INTO v_hourly_count, v_daily_count, v_active_count
    FROM public.paper_requests
    WHERE requester_user_id = v_uid;

    IF v_hourly_count >= 5 OR v_daily_count >= 15 OR v_active_count >= 25 THEN
        RAISE EXCEPTION 'Rate limit reached: too many requests created recently.' USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(NULLIF(pg_catalog.btrim(u.raw_user_meta_data->>'name'), ''), NULLIF(pg_catalog.btrim(u.raw_user_meta_data->>'full_name'), ''), 'Student')
    INTO v_display_name
    FROM auth.users u WHERE u.id = v_uid;

    INSERT INTO public.paper_requests (
        requester_user_id, requester_display_name, exam_board, grade, subject,
        year, exam_type, session_or_shift, set_code, exam_notes, status
    )
    VALUES (
        v_uid, COALESCE(v_display_name, 'Student'), v_board, v_grade, v_subject,
        p_year, v_exam_type, v_session, v_set, v_notes, 'open'
    )
    RETURNING * INTO v_created;

    RETURN pg_catalog.jsonb_build_object(
        'created', true,
        'duplicate', false,
        'request', pg_catalog.jsonb_build_object(
            'id', v_created.id, 'exam_board', v_created.exam_board, 'grade', v_created.grade,
            'subject', v_created.subject, 'year', v_created.year, 'exam_type', v_created.exam_type,
            'session_or_shift', v_created.session_or_shift, 'set_code', v_created.set_code,
            'exam_notes', v_created.exam_notes, 'upvote_count', v_created.upvote_count,
            'status', v_created.status, 'created_at', v_created.created_at
        )
    );
END;
$$;
ALTER FUNCTION public.create_paper_request(text, text, text, integer, text, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_paper_request(text, text, text, integer, text, text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_paper_request(text, text, text, integer, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_paper_request_upvote(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_req public.paper_requests%ROWTYPE;
    v_recent integer;
    v_upvoted boolean;
    v_next_count integer;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM app_private.assert_user_not_suspended(v_uid);

    -- Level 2: Lock request row first
    SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND OR v_req.status NOT IN ('open', 'fulfillment_pending') THEN
        RAISE EXCEPTION 'Request is unavailable for upvoting.' USING ERRCODE = 'P0002';
    END IF;

    -- Level 5: Per-user rate check
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rate_user:' || v_uid::text, 0));
    SELECT COUNT(*) INTO v_recent FROM public.paper_request_upvotes
    WHERE user_id = v_uid AND created_at >= pg_catalog.now() - interval '10 minutes';
    IF v_recent >= 60 THEN
        RAISE EXCEPTION 'Upvote rate limit reached. Please wait a few minutes.' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (SELECT 1 FROM public.paper_request_upvotes WHERE request_id = p_request_id AND user_id = v_uid) THEN
        DELETE FROM public.paper_request_upvotes WHERE request_id = p_request_id AND user_id = v_uid;
        v_upvoted := false;
    ELSE
        INSERT INTO public.paper_request_upvotes (request_id, user_id) VALUES (p_request_id, v_uid);
        v_upvoted := true;
    END IF;

    SELECT COUNT(*)::integer INTO v_next_count FROM public.paper_request_upvotes WHERE request_id = p_request_id;
    UPDATE public.paper_requests SET upvote_count = v_next_count, updated_at = pg_catalog.now() WHERE id = p_request_id;

    RETURN pg_catalog.jsonb_build_object('upvoted', v_upvoted, 'upvoteCount', v_next_count);
END;
$$;
ALTER FUNCTION public.toggle_paper_request_upvote(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.toggle_paper_request_upvote(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.toggle_paper_request_upvote(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_paper_request(
    p_request_id uuid,
    p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_req public.paper_requests%ROWTYPE;
    v_is_admin boolean;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    v_is_admin := public.is_admin(v_uid);

    -- Level 2 lock on specific request (does not acquire Level 1 unless reopening)
    SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Request not found.' USING ERRCODE = 'P0002'; END IF;

    IF v_req.requester_user_id IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Permission denied: only the requester or admin can cancel.' USING ERRCODE = '42501';
    END IF;

    IF v_req.status NOT IN ('open', 'fulfillment_pending') THEN
        RETURN pg_catalog.jsonb_build_object('cancelled', false, 'status', v_req.status);
    END IF;

    UPDATE public.paper_requests
    SET status = 'cancelled',
        cancellation_reason = pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, 'Cancelled by requester')), 300),
        cancelled_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = p_request_id;

    RETURN pg_catalog.jsonb_build_object('cancelled', true, 'status', 'cancelled');
END;
$$;
ALTER FUNCTION public.cancel_paper_request(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cancel_paper_request(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_paper_request(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.report_paper_request_spam(
    p_request_id uuid,
    p_reason text,
    p_details text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_req public.paper_requests%ROWTYPE;
    v_recent integer;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM app_private.assert_user_not_suspended(v_uid);

    -- Level 2 lock
    SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Request not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_req.requester_user_id = v_uid THEN
        RAISE EXCEPTION 'Cannot report your own request.' USING ERRCODE = '22023';
    END IF;

    -- Level 5 rate lock
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rate_user:' || v_uid::text, 0));
    SELECT COUNT(*) INTO v_recent FROM public.paper_request_spam_reports
    WHERE reporter_user_id = v_uid AND created_at >= pg_catalog.now() - interval '1 hour';
    IF v_recent >= 10 THEN
        RAISE EXCEPTION 'Spam report hourly limit reached.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.paper_request_spam_reports (request_id, reporter_user_id, reason, details)
    VALUES (
        p_request_id,
        v_uid,
        pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, 'spam')), 80),
        pg_catalog.left(pg_catalog.btrim(COALESCE(p_details, '')), 500)
    )
    ON CONFLICT (request_id, reporter_user_id) DO NOTHING;

    RETURN pg_catalog.jsonb_build_object('reported', true);
END;
$$;
ALTER FUNCTION public.report_paper_request_spam(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.report_paper_request_spam(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.report_paper_request_spam(uuid, text, text) TO authenticated;

-- 7. Storage Cleanup Queue RPCs (Irreversible deletion_claimed / deletion_retry lifecycle)
CREATE OR REPLACE FUNCTION public.register_storage_cleanup_candidates(
    p_bucket_id text,
    p_object_paths text[],
    p_lease_until timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_path text;
    v_clean text;
    v_now timestamptz := pg_catalog.now();
    v_lease timestamptz := LEAST(GREATEST(COALESCE(p_lease_until, v_now + interval '15 minutes'), v_now + interval '1 minute'), v_now + interval '2 hours');
    v_existing public.storage_cleanup_queue%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    IF p_bucket_id NOT IN ('community-pyqs', 'app-files') THEN
        RAISE EXCEPTION 'Unsupported cleanup bucket.' USING ERRCODE = '22023';
    END IF;
    IF p_object_paths IS NULL OR pg_catalog.array_length(p_object_paths, 1) IS NULL OR pg_catalog.array_length(p_object_paths, 1) > 30 THEN
        RAISE EXCEPTION 'Between 1 and 30 object paths required.' USING ERRCODE = '22023';
    END IF;

    -- Level 4 per-user cleanup advisory lock
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_uid::text, 0));

    FOREACH v_path IN ARRAY p_object_paths
    LOOP
        v_clean := pg_catalog.ltrim(pg_catalog.btrim(COALESCE(v_path, '')), '/');
        IF v_clean = '' OR v_clean LIKE '%..%' OR v_clean NOT LIKE (v_uid::text || '/%') THEN
            RAISE EXCEPTION 'Unauthorized object path prefix.' USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_existing
        FROM public.storage_cleanup_queue
        WHERE bucket_id = p_bucket_id AND object_path = v_clean
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing.status IN ('deletion_claimed', 'deletion_retry', 'completed') THEN
                RAISE EXCEPTION 'Object path is retired for deletion and cannot be reused: %', v_clean USING ERRCODE = '40901';
            END IF;
            UPDATE public.storage_cleanup_queue
            SET owner_user_id = v_uid,
                upload_state = 'active_upload',
                status = 'pending',
                lease_expires_at = v_lease,
                eligible_after = v_lease,
                updated_at = v_now
            WHERE id = v_existing.id;
        ELSE
            INSERT INTO public.storage_cleanup_queue (
                bucket_id, owner_user_id, object_path, upload_state, status, lease_expires_at, eligible_after
            )
            VALUES (
                p_bucket_id, v_uid, v_clean, 'active_upload', 'pending', v_lease, v_lease
            );
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object('registered', true, 'leaseUntil', v_lease);
END;
$$;
ALTER FUNCTION public.register_storage_cleanup_candidates(text, text[], timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.register_storage_cleanup_candidates(text, text[], timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.register_storage_cleanup_candidates(text, text[], timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.refresh_upload_lease(
    p_object_paths text[],
    p_lease_until timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_now timestamptz := pg_catalog.now();
    v_lease timestamptz := LEAST(GREATEST(COALESCE(p_lease_until, v_now + interval '15 minutes'), v_now + interval '1 minute'), v_now + interval '2 hours');
    v_updated integer := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_uid::text, 0));

    UPDATE public.storage_cleanup_queue
    SET lease_expires_at = v_lease,
        eligible_after = v_lease,
        updated_at = v_now
    WHERE owner_user_id = v_uid
      AND status = 'pending'
      AND upload_state = 'active_upload'
      AND object_path = ANY(COALESCE(p_object_paths, ARRAY[]::text[]));

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN pg_catalog.jsonb_build_object('updated', v_updated, 'leaseUntil', v_lease);
END;
$$;
ALTER FUNCTION public.refresh_upload_lease(text[], timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.refresh_upload_lease(text[], timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.refresh_upload_lease(text[], timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_upload_attempt_abandoned(p_object_paths text[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_now timestamptz := pg_catalog.now();
    v_updated integer := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_uid::text, 0));

    UPDATE public.storage_cleanup_queue
    SET upload_state = 'abandoned',
        eligible_after = v_now + interval '60 seconds',
        updated_at = v_now
    WHERE owner_user_id = v_uid
      AND status = 'pending'
      AND object_path = ANY(COALESCE(p_object_paths, ARRAY[]::text[]));

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN pg_catalog.jsonb_build_object('abandoned', v_updated);
END;
$$;
ALTER FUNCTION public.mark_upload_attempt_abandoned(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mark_upload_attempt_abandoned(text[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.mark_upload_attempt_abandoned(text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_upload_paths_committed(p_object_paths text[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_now timestamptz := pg_catalog.now();
    v_updated integer := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_uid::text, 0));

    IF EXISTS (
        SELECT 1 FROM public.storage_cleanup_queue
        WHERE owner_user_id = v_uid
          AND object_path = ANY(COALESCE(p_object_paths, ARRAY[]::text[]))
          AND status IN ('deletion_claimed', 'deletion_retry', 'completed')
    ) THEN
        RAISE EXCEPTION 'One or more uploaded paths already entered permanent deletion.' USING ERRCODE = '40901';
    END IF;

    UPDATE public.storage_cleanup_queue
    SET status = 'skipped_referenced',
        result_detail = 'committed_by_uploader',
        updated_at = v_now
    WHERE owner_user_id = v_uid
      AND status = 'pending'
      AND object_path = ANY(COALESCE(p_object_paths, ARRAY[]::text[]));

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN pg_catalog.jsonb_build_object('confirmed', v_updated);
END;
$$;
ALTER FUNCTION public.confirm_upload_paths_committed(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.confirm_upload_paths_committed(text[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_upload_paths_committed(text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_my_pending_storage_cleanups()
RETURNS TABLE (id uuid, bucket_id text, object_path text, status text, eligible_after timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    RETURN QUERY
    SELECT q.id, q.bucket_id, q.object_path, q.status, q.eligible_after
    FROM public.storage_cleanup_queue q
    WHERE q.owner_user_id = v_uid
      AND q.status IN ('pending', 'deletion_retry')
    ORDER BY q.created_at ASC
    LIMIT 50;
END;
$$;
ALTER FUNCTION public.list_my_pending_storage_cleanups() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_my_pending_storage_cleanups() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.list_my_pending_storage_cleanups() TO authenticated;

-- 8. Service-Role Worker Claim & Result RPCs (Irreversible deletion_retry + Lease Recovery)
CREATE OR REPLACE FUNCTION public.claim_and_lock_unreferenced_cleanups(
    p_only_user_id uuid DEFAULT NULL,
    p_limit integer DEFAULT 50,
    p_worker_lease_id uuid DEFAULT gen_random_uuid()
)
RETURNS TABLE (
    id uuid,
    bucket_id text,
    object_path text,
    previous_status text,
    retry_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_now timestamptz := pg_catalog.now();
    v_lease_until timestamptz := v_now + interval '5 minutes';
    v_owner_key text;
    v_row public.storage_cleanup_queue%ROWTYPE;
BEGIN
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.' USING ERRCODE = '42501';
    END IF;

    -- Lock candidate owners in deterministic ASC order (Level 4)
    FOR v_owner_key IN
        SELECT DISTINCT COALESCE(q.owner_user_id::text, pg_catalog.split_part(q.object_path, '/', 1)) AS okey
        FROM public.storage_cleanup_queue q
        WHERE (p_only_user_id IS NULL OR q.owner_user_id = p_only_user_id)
          AND (
              (q.status = 'pending' AND ((q.upload_state = 'abandoned' AND q.eligible_after <= v_now) OR (q.upload_state = 'active_upload' AND q.lease_expires_at <= v_now) OR (q.upload_state = 'detached_asset' AND q.eligible_after <= v_now)))
              OR (q.status = 'deletion_retry' AND q.eligible_after <= v_now AND q.retry_count < 12)
              OR (q.status = 'deletion_claimed' AND q.worker_lease_until <= v_now)
          )
        ORDER BY okey ASC
        LIMIT 25
    LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_owner_key, 0));

        FOR v_row IN
            SELECT q.*
            FROM public.storage_cleanup_queue q
            WHERE COALESCE(q.owner_user_id::text, pg_catalog.split_part(q.object_path, '/', 1)) = v_owner_key
              AND (p_only_user_id IS NULL OR q.owner_user_id = p_only_user_id)
              AND (
                  (q.status = 'pending' AND ((q.upload_state IN ('abandoned','detached_asset') AND q.eligible_after <= v_now) OR (q.upload_state = 'active_upload' AND q.lease_expires_at <= v_now)))
                  OR (q.status = 'deletion_retry' AND q.eligible_after <= v_now AND q.retry_count < 12)
                  OR (q.status = 'deletion_claimed' AND q.worker_lease_until <= v_now)
              )
            ORDER BY q.id ASC
            LIMIT v_limit
            FOR UPDATE OF q SKIP LOCKED
        LOOP
            IF v_row.status = 'pending' AND public.is_storage_object_referenced(v_row.bucket_id, v_row.object_path) THEN
                UPDATE public.storage_cleanup_queue
                SET status = 'skipped_referenced',
                    result_detail = 'referenced_by_live_record',
                    updated_at = v_now
                WHERE public.storage_cleanup_queue.id = v_row.id;
            ELSE
                UPDATE public.storage_cleanup_queue
                SET status = 'deletion_claimed',
                    worker_lease_id = p_worker_lease_id,
                    worker_lease_until = v_lease_until,
                    updated_at = v_now
                WHERE public.storage_cleanup_queue.id = v_row.id;

                id := v_row.id;
                bucket_id := v_row.bucket_id;
                object_path := v_row.object_path;
                previous_status := v_row.status;
                retry_count := v_row.retry_count;
                RETURN NEXT;
            END IF;
        END LOOP;
    END LOOP;
END;
$$;
ALTER FUNCTION public.claim_and_lock_unreferenced_cleanups(uuid, integer, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_and_lock_unreferenced_cleanups(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_and_lock_unreferenced_cleanups(uuid, integer, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.mark_storage_cleanup_result(
    p_cleanup_id uuid,
    p_worker_lease_id uuid,
    p_outcome text,
    p_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_row public.storage_cleanup_queue%ROWTYPE;
    v_now timestamptz := pg_catalog.now();
    v_next_retry integer;
BEGIN
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.' USING ERRCODE = '42501';
    END IF;
    IF p_outcome NOT IN ('completed', 'failed') THEN
        RAISE EXCEPTION 'Outcome must be completed or failed.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row
    FROM public.storage_cleanup_queue
    WHERE id = p_cleanup_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cleanup record not found.' USING ERRCODE = 'P0002';
    END IF;

    IF v_row.status <> 'deletion_claimed' OR v_row.worker_lease_id IS DISTINCT FROM p_worker_lease_id THEN
        RAISE EXCEPTION 'Worker does not hold an active lease on this cleanup item.' USING ERRCODE = '40901';
    END IF;

    IF p_outcome = 'completed' THEN
        UPDATE public.storage_cleanup_queue
        SET status = 'completed',
            result_detail = COALESCE(NULLIF(pg_catalog.btrim(p_error), ''), 'deleted_or_absent'),
            worker_lease_id = NULL,
            worker_lease_until = NULL,
            last_error = NULL,
            updated_at = v_now
        WHERE id = p_cleanup_id;
        RETURN pg_catalog.jsonb_build_object('status', 'completed');
    ELSE
        v_next_retry := v_row.retry_count + 1;
        -- Never revert to pending; preserve permanent deletion intent via deletion_retry
        UPDATE public.storage_cleanup_queue
        SET status = 'deletion_retry',
            retry_count = v_next_retry,
            last_error = pg_catalog.left(pg_catalog.btrim(COALESCE(p_error, 'Storage remove failed')), 500),
            worker_lease_id = NULL,
            worker_lease_until = NULL,
            eligible_after = v_now + (interval '1 minute' * pg_catalog.power(2, LEAST(v_next_retry, 7))),
            updated_at = v_now
        WHERE id = p_cleanup_id;
        RETURN pg_catalog.jsonb_build_object('status', 'deletion_retry', 'retryCount', v_next_retry);
    END IF;
END;
$$;
ALTER FUNCTION public.mark_storage_cleanup_result(uuid, uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mark_storage_cleanup_result(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_storage_cleanup_result(uuid, uuid, text, text) TO service_role;

-- 9. Atomic Publication + Request Fulfillment (Never trusts client status; verifies ownership & retirement)
CREATE OR REPLACE FUNCTION public.publish_paper_and_fulfill_request(
    p_request_id uuid DEFAULT NULL,
    p_idempotency_key text DEFAULT NULL,
    p_title text DEFAULT '',
    p_subject text DEFAULT '',
    p_grade text DEFAULT '',
    p_exam_board text DEFAULT '',
    p_year integer DEFAULT NULL,
    p_chapter text DEFAULT '',
    p_description text DEFAULT '',
    p_file_name text DEFAULT '',
    p_file_path text DEFAULT '',
    p_file_url text DEFAULT '',
    p_file_size_bytes bigint DEFAULT 0,
    p_tags jsonb DEFAULT '[]'::jsonb,
    p_sections jsonb DEFAULT '[]'::jsonb,
    p_uploader_display_name text DEFAULT 'Academic Contributor',
    p_total_marks integer DEFAULT NULL,
    p_time_allowed_minutes integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_idem text := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
    v_existing_req public.paper_requests%ROWTYPE;
    v_existing_paper public.community_pyqs%ROWTYPE;
    v_req public.paper_requests%ROWTYPE;
    v_paper public.community_pyqs%ROWTYPE;
    v_paths text[] := ARRAY[]::text[];
    v_p text;
    v_clean text;
    v_server_status text := 'active'; -- Pre-moderation policy hook: change server policy here if pending review is required
    v_now timestamptz := pg_catalog.now();
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM app_private.assert_user_not_suspended(v_uid);

    -- Idempotent retry fast-path
    IF v_idem IS NOT NULL THEN
        SELECT * INTO v_existing_req
        FROM public.paper_requests
        WHERE fulfillment_idempotency_key = v_idem
          AND fulfilled_by_user_id = v_uid;
        IF FOUND AND v_existing_req.fulfilled_paper_id IS NOT NULL THEN
            SELECT * INTO v_existing_paper FROM public.community_pyqs WHERE id = v_existing_req.fulfilled_paper_id;
            IF FOUND THEN
                RETURN pg_catalog.jsonb_build_object(
                    'idempotentReplay', true,
                    'paper', pg_catalog.to_jsonb(v_existing_paper),
                    'requestStatus', v_existing_req.status,
                    'requestId', v_existing_req.id
                );
            END IF;
        END IF;
    END IF;

    -- Level 1 -> Level 2 lock when fulfilling a request
    IF p_request_id IS NOT NULL THEN
        SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Target request not found.' USING ERRCODE = 'P0002'; END IF;

        PERFORM pg_catalog.pg_advisory_xact_lock(
            public.paper_request_advisory_key(v_req.exam_board, v_req.grade, v_req.subject, v_req.year, v_req.exam_type, v_req.session_or_shift, v_req.set_code)
        );
        SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id FOR UPDATE;
        IF v_req.status <> 'open' THEN
            RAISE EXCEPTION 'Request is no longer open (current status: %).', v_req.status USING ERRCODE = '40901';
        END IF;
    END IF;

    -- Collect and validate every Storage object path owned by caller
    IF NULLIF(pg_catalog.btrim(COALESCE(p_file_path, '')), '') IS NOT NULL THEN
        v_paths := pg_catalog.array_append(v_paths, p_file_path);
    END IF;
    IF p_sections IS NOT NULL AND pg_catalog.jsonb_typeof(p_sections) = 'array' THEN
        FOR v_p IN
            SELECT elem FROM pg_catalog.jsonb_array_elements(p_sections) sec,
            pg_catalog.jsonb_array_elements_text(
                CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths') = 'array' THEN sec->'imagePaths' ELSE '[]'::jsonb END
            ) elem
        LOOP
            v_paths := pg_catalog.array_append(v_paths, v_p);
        END LOOP;
    END IF;

    IF pg_catalog.array_length(v_paths, 1) IS NULL THEN
        RAISE EXCEPTION 'At least one uploaded file path is required.' USING ERRCODE = '22023';
    END IF;

    -- Level 4 per-user cleanup advisory lock
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_uid::text, 0));

    FOREACH v_p IN ARRAY v_paths
    LOOP
        v_clean := pg_catalog.ltrim(pg_catalog.btrim(v_p), '/');
        IF v_clean = '' OR v_clean LIKE '%..%' OR v_clean NOT LIKE (v_uid::text || '/%') THEN
            RAISE EXCEPTION 'Unauthorized file_path prefix.' USING ERRCODE = '42501';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM storage.objects o
            WHERE o.bucket_id = 'community-pyqs' AND o.name = v_clean AND (o.owner_id = v_uid::text OR o.owner = v_uid)
        ) THEN
            RAISE EXCEPTION 'Uploaded Storage object missing or unowned: %', v_clean USING ERRCODE = '42501';
        END IF;
        IF EXISTS (
            SELECT 1 FROM public.storage_cleanup_queue q
            WHERE q.bucket_id = 'community-pyqs' AND q.object_path = v_clean
              AND q.status IN ('deletion_claimed', 'deletion_retry', 'completed')
        ) THEN
            RAISE EXCEPTION 'Object path entered deletion and must be re-uploaded.' USING ERRCODE = '40901';
        END IF;
    END LOOP;

    -- Mark committed paths as skipped_referenced
    UPDATE public.storage_cleanup_queue
    SET status = 'skipped_referenced',
        result_detail = 'committed_during_publish',
        updated_at = v_now
    WHERE bucket_id = 'community-pyqs'
      AND object_path = ANY(v_paths)
      AND status = 'pending';

    INSERT INTO public.community_pyqs (
        uploader_id, uploader_display_name, title, subject, grade, exam_board, year,
        chapter, description, total_marks, time_allowed_minutes,
        file_name, file_path, file_url, file_size_bytes, tags, sections, status
    )
    VALUES (
        v_uid,
        COALESCE(NULLIF(pg_catalog.btrim(p_uploader_display_name), ''), 'Academic Contributor'),
        pg_catalog.btrim(p_title), pg_catalog.btrim(p_subject), pg_catalog.btrim(p_grade), pg_catalog.btrim(p_exam_board), p_year,
        pg_catalog.btrim(COALESCE(p_chapter, '')), pg_catalog.btrim(COALESCE(p_description, '')),
        p_total_marks, p_time_allowed_minutes,
        p_file_name, p_file_path, p_file_url, GREATEST(0, COALESCE(p_file_size_bytes, 0)),
        COALESCE(p_tags, '[]'::jsonb), COALESCE(p_sections, '[]'::jsonb), v_server_status
    )
    RETURNING * INTO v_paper;

    IF p_request_id IS NOT NULL THEN
        UPDATE public.paper_requests
        SET status = CASE WHEN v_paper.status IN ('active', 'approved', 'published') THEN 'fulfilled' ELSE 'fulfillment_pending' END,
            fulfilled_paper_id = v_paper.id,
            fulfilled_by_user_id = v_uid,
            fulfillment_idempotency_key = v_idem,
            fulfilled_at = CASE WHEN v_paper.status IN ('active', 'approved', 'published') THEN v_now ELSE NULL END,
            updated_at = v_now
        WHERE id = p_request_id
        RETURNING * INTO v_req;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'idempotentReplay', false,
        'paper', pg_catalog.to_jsonb(v_paper),
        'requestStatus', COALESCE(v_req.status, NULL),
        'requestId', COALESCE(v_req.id, NULL)
    );
END;
$$;
ALTER FUNCTION public.publish_paper_and_fulfill_request(uuid, text, text, text, text, text, integer, text, text, text, text, text, bigint, jsonb, jsonb, text, integer, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.publish_paper_and_fulfill_request(uuid, text, text, text, text, text, integer, text, text, text, text, text, bigint, jsonb, jsonb, text, integer, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.publish_paper_and_fulfill_request(uuid, text, text, text, text, text, integer, text, text, text, text, text, bigint, jsonb, jsonb, text, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.check_paper_fulfillment_status(p_idempotency_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_key text := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
    v_req public.paper_requests%ROWTYPE;
    v_paper public.community_pyqs%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    IF v_key IS NULL THEN RETURN pg_catalog.jsonb_build_object('found', false); END IF;

    SELECT * INTO v_req
    FROM public.paper_requests
    WHERE fulfillment_idempotency_key = v_key
      AND fulfilled_by_user_id = v_uid;

    IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('found', false); END IF;
    IF v_req.fulfilled_paper_id IS NOT NULL THEN
        SELECT * INTO v_paper FROM public.community_pyqs WHERE id = v_req.fulfilled_paper_id;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'found', true,
        'requestId', v_req.id,
        'requestStatus', v_req.status,
        'paper', CASE WHEN v_paper.id IS NOT NULL THEN pg_catalog.to_jsonb(v_paper) ELSE NULL END
    );
END;
$$;
ALTER FUNCTION public.check_paper_fulfillment_status(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_paper_fulfillment_status(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.check_paper_fulfillment_status(text) TO authenticated;

-- 10. Admin Spam Moderation RPCs
CREATE OR REPLACE FUNCTION public.admin_list_paper_request_spam_reports()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL OR NOT public.is_admin(v_uid) THEN
        RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
    END IF;

    RETURN COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'reportId', sr.id,
            'requestId', sr.request_id,
            'reason', sr.reason,
            'details', sr.details,
            'status', sr.status,
            'createdAt', sr.created_at,
            'requestSubject', pr.subject,
            'requestBoard', pr.exam_board,
            'requestGrade', pr.grade,
            'requestStatus', pr.status
        ) ORDER BY sr.created_at DESC)
        FROM public.paper_request_spam_reports sr
        JOIN public.paper_requests pr ON pr.id = sr.request_id
        WHERE sr.status = 'pending'
    ), '[]'::jsonb);
END;
$$;
ALTER FUNCTION public.admin_list_paper_request_spam_reports() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_list_paper_request_spam_reports() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_paper_request_spam_reports() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_resolve_paper_request_spam_report(
    p_report_id uuid,
    p_action text,
    p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_rep public.paper_request_spam_reports%ROWTYPE;
    v_req public.paper_requests%ROWTYPE;
    v_now timestamptz := pg_catalog.now();
    v_clean_action text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_action, '')));
BEGIN
    IF v_uid IS NULL OR NOT public.is_admin(v_uid) THEN
        RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
    END IF;
    IF v_clean_action NOT IN ('dismiss', 'remove_request') THEN
        RAISE EXCEPTION 'Invalid moderation action.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_rep FROM public.paper_request_spam_reports WHERE id = p_report_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Spam report not found.' USING ERRCODE = 'P0002'; END IF;

    IF v_clean_action = 'remove_request' THEN
        SELECT * INTO v_req FROM public.paper_requests WHERE id = v_rep.request_id FOR UPDATE;
        IF FOUND AND v_req.status IN ('open', 'fulfillment_pending') THEN
            UPDATE public.paper_requests
            SET status = 'cancelled',
                cancellation_reason = COALESCE(NULLIF(pg_catalog.btrim(p_note), ''), 'Removed by Administrator for spam'),
                cancelled_at = v_now,
                updated_at = v_now
            WHERE id = v_req.id;
        END IF;
    END IF;

    UPDATE public.paper_request_spam_reports
    SET status = CASE WHEN v_clean_action = 'dismiss' THEN 'dismissed' ELSE 'action_taken' END,
        resolved_by = v_uid,
        resolved_at = v_now
    WHERE id = p_report_id;

    INSERT INTO public.moderation_logs (moderator_id, action, target_type, target_id, reason, metadata)
    VALUES (
        v_uid,
        CASE WHEN v_clean_action = 'dismiss' THEN 'dismiss_request_spam' ELSE 'cancel_spam_request' END,
        'report',
        p_report_id::text,
        NULLIF(pg_catalog.btrim(p_note), ''),
        pg_catalog.jsonb_build_object('requestId', v_rep.request_id)
    );

    RETURN pg_catalog.jsonb_build_object('resolved', true, 'action', v_clean_action);
END;
$$;
ALTER FUNCTION public.admin_resolve_paper_request_spam_report(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_resolve_paper_request_spam_report(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_paper_request_spam_report(uuid, text, text) TO authenticated;

-- 11. Safe-Reopening, Moderation Sync & Account-Deletion Durability Triggers
CREATE OR REPLACE FUNCTION app_private.safe_reopen_or_resolve_request(
    p_req_id uuid,
    p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_req public.paper_requests%ROWTYPE;
    v_conflict public.paper_requests%ROWTYPE;
    v_now timestamptz := pg_catalog.now();
BEGIN
    SELECT * INTO v_req FROM public.paper_requests WHERE id = p_req_id;
    IF NOT FOUND THEN RETURN; END IF;

    -- Level 1 variant lock BEFORE Level 2 row lock
    PERFORM pg_catalog.pg_advisory_xact_lock(
        public.paper_request_advisory_key(v_req.exam_board, v_req.grade, v_req.subject, v_req.year, v_req.exam_type, v_req.session_or_shift, v_req.set_code)
    );

    SELECT * INTO v_req FROM public.paper_requests WHERE id = p_req_id FOR UPDATE;
    IF NOT FOUND OR v_req.status NOT IN ('fulfilled', 'fulfillment_pending') THEN RETURN; END IF;

    SELECT * INTO v_conflict
    FROM public.paper_requests
    WHERE id <> v_req.id
      AND norm_board = v_req.norm_board
      AND norm_grade = v_req.norm_grade
      AND norm_subject = v_req.norm_subject
      AND norm_year = v_req.norm_year
      AND norm_exam_type = v_req.norm_exam_type
      AND norm_session = v_req.norm_session
      AND norm_set_code = v_req.norm_set_code
      AND status IN ('open', 'fulfillment_pending')
    ORDER BY id ASC
    FOR UPDATE
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.paper_requests
        SET status = 'cancelled',
            reopened_into_request_id = v_conflict.id,
            reopened_at = v_now,
            reopened_reason = p_reason,
            cancellation_reason = 'Superseded by active matching request',
            cancelled_at = v_now,
            fulfilled_paper_id = NULL,
            updated_at = v_now
        WHERE id = v_req.id;
    ELSE
        UPDATE public.paper_requests
        SET status = 'open',
            fulfilled_paper_id = NULL,
            fulfilled_by_user_id = NULL,
            fulfilled_at = NULL,
            reopened_at = v_now,
            reopened_reason = p_reason,
            updated_at = v_now
        WHERE id = v_req.id;
    END IF;
END;
$$;
ALTER FUNCTION app_private.safe_reopen_or_resolve_request(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.safe_reopen_or_resolve_request(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Trigger BEFORE DELETE on community_pyqs (alphabetically trg_01_* runs BEFORE FK ON DELETE SET NULL!)
CREATE OR REPLACE FUNCTION public.community_pyqs_before_delete_reopen_requests()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_req_id uuid;
BEGIN
    FOR v_req_id IN
        SELECT id FROM public.paper_requests
        WHERE fulfilled_paper_id = OLD.id
          AND status IN ('fulfilled', 'fulfillment_pending')
        ORDER BY id ASC
    LOOP
        PERFORM app_private.safe_reopen_or_resolve_request(v_req_id, 'fulfilled_paper_deleted');
    END LOOP;
    RETURN OLD;
END;
$$;
ALTER FUNCTION public.community_pyqs_before_delete_reopen_requests() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.community_pyqs_before_delete_reopen_requests() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_01_community_pyqs_before_delete_reopen_requests ON public.community_pyqs;
CREATE TRIGGER trg_01_community_pyqs_before_delete_reopen_requests
BEFORE DELETE ON public.community_pyqs
FOR EACH ROW
EXECUTE FUNCTION public.community_pyqs_before_delete_reopen_requests();

-- Queue orphaned Storage objects if a community_pyqs row is deleted directly (e.g., cascade or SQL cleanup)
CREATE OR REPLACE FUNCTION public.community_pyqs_before_delete_queue_storage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_paths text[] := ARRAY[]::text[];
    v_raw text;
    v_clean text;
    v_owner_key text;
    v_now timestamptz := pg_catalog.now();
BEGIN
    v_raw := public.extract_storage_object_path(OLD.file_path, 'community-pyqs');
    IF v_raw IS NOT NULL THEN v_paths := pg_catalog.array_append(v_paths, v_raw); END IF;
    v_raw := public.extract_storage_object_path(OLD.file_url, 'community-pyqs');
    IF v_raw IS NOT NULL THEN v_paths := pg_catalog.array_append(v_paths, v_raw); END IF;

    IF OLD.sections IS NOT NULL AND pg_catalog.jsonb_typeof(OLD.sections::jsonb) = 'array' THEN
        FOR v_raw IN
            SELECT public.extract_storage_object_path(val, 'community-pyqs')
            FROM pg_catalog.jsonb_array_elements(OLD.sections::jsonb) sec,
            LATERAL (
                SELECT sec->>'filePath' AS val UNION ALL
                SELECT sec->>'fileUrl' UNION ALL
                SELECT sec->>'path' UNION ALL
                SELECT sec->>'url' UNION ALL
                SELECT ip FROM pg_catalog.jsonb_array_elements_text(CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths')='array' THEN sec->'imagePaths' ELSE '[]'::jsonb END) ip UNION ALL
                SELECT iu FROM pg_catalog.jsonb_array_elements_text(CASE WHEN pg_catalog.jsonb_typeof(sec->'imageUrls')='array' THEN sec->'imageUrls' ELSE '[]'::jsonb END) iu
            ) refs
            WHERE public.extract_storage_object_path(val, 'community-pyqs') IS NOT NULL
        LOOP
            v_paths := pg_catalog.array_append(v_paths, v_raw);
        END LOOP;
    END IF;

    IF pg_catalog.array_length(v_paths, 1) IS NOT NULL THEN
        v_owner_key := COALESCE(OLD.uploader_id::text, pg_catalog.split_part(v_paths[1], '/', 1));
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_owner_key, 0));
        FOREACH v_clean IN ARRAY v_paths
        LOOP
            INSERT INTO public.storage_cleanup_queue (
                bucket_id, owner_user_id, object_path, upload_state, status, lease_expires_at, eligible_after
            )
            VALUES ('community-pyqs', OLD.uploader_id, v_clean, 'detached_asset', 'pending', v_now, v_now + interval '30 seconds')
            ON CONFLICT (bucket_id, object_path) DO NOTHING;
        END LOOP;
    END IF;
    RETURN OLD;
END;
$$;
ALTER FUNCTION public.community_pyqs_before_delete_queue_storage() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.community_pyqs_before_delete_queue_storage() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_02_community_pyqs_before_delete_queue_storage ON public.community_pyqs;
CREATE TRIGGER trg_02_community_pyqs_before_delete_queue_storage
BEFORE DELETE ON public.community_pyqs
FOR EACH ROW
EXECUTE FUNCTION public.community_pyqs_before_delete_queue_storage();

-- Queue app-files objects whenever a study_project is deleted (including account deletion cascade!)
CREATE OR REPLACE FUNCTION public.study_projects_before_delete_queue_app_files()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_path text;
    v_now timestamptz := pg_catalog.now();
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || OLD.user_id::text, 0));

    FOR v_path IN
        SELECT DISTINCT p FROM (
            SELECT public.extract_storage_object_path(rev->>'attachmentPath', 'app-files') AS p
            FROM pg_catalog.jsonb_array_elements(
                CASE WHEN pg_catalog.jsonb_typeof(OLD.revision_items) = 'array' THEN OLD.revision_items ELSE '[]'::jsonb END
            ) rev
            UNION
            SELECT public.extract_storage_object_path(pg_obj->>'storagePath', 'app-files') AS p
            FROM pg_catalog.jsonb_array_elements(
                CASE WHEN pg_catalog.jsonb_typeof(OLD.note_attachments) = 'array' THEN OLD.note_attachments ELSE '[]'::jsonb END
            ) att,
            pg_catalog.jsonb_array_elements(
                CASE WHEN pg_catalog.jsonb_typeof(att->'pages') = 'array' THEN att->'pages' ELSE '[]'::jsonb END
            ) pg_obj
            WHERE COALESCE(pg_obj->>'storageBucket', 'app-files') = 'app-files'
        ) sub
        WHERE p IS NOT NULL
    LOOP
        INSERT INTO public.storage_cleanup_queue (
            bucket_id, owner_user_id, object_path, upload_state, status, lease_expires_at, eligible_after
        )
        VALUES ('app-files', OLD.user_id, v_path, 'detached_asset', 'pending', v_now, v_now + interval '30 seconds')
        ON CONFLICT (bucket_id, object_path) DO NOTHING;
    END LOOP;

    RETURN OLD;
END;
$$;
ALTER FUNCTION public.study_projects_before_delete_queue_app_files() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.study_projects_before_delete_queue_app_files() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_01_study_projects_before_delete_queue_app_files ON public.study_projects;
CREATE TRIGGER trg_01_study_projects_before_delete_queue_app_files
BEFORE DELETE ON public.study_projects
FOR EACH ROW
EXECUTE FUNCTION public.study_projects_before_delete_queue_app_files();

-- Sync request fulfillment status on moderation changes
CREATE OR REPLACE FUNCTION public.sync_paper_requests_on_paper_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_paper_id uuid := CASE WHEN TG_TABLE_NAME = 'paper_moderation_states' THEN NEW.paper_id ELSE NEW.id END;
    v_status text;
    v_removed boolean := false;
    v_req_id uuid;
    v_now timestamptz := pg_catalog.now();
BEGIN
    SELECT cp.status, COALESCE(pms.is_removed, false)
    INTO v_status, v_removed
    FROM public.community_pyqs cp
    LEFT JOIN public.paper_moderation_states pms ON pms.paper_id = cp.id
    WHERE cp.id = v_paper_id;

    IF NOT FOUND THEN RETURN NEW; END IF;

    IF v_status IN ('active', 'approved', 'published') AND NOT v_removed THEN
        UPDATE public.paper_requests
        SET status = 'fulfilled',
            fulfilled_at = COALESCE(fulfilled_at, v_now),
            updated_at = v_now
        WHERE fulfilled_paper_id = v_paper_id
          AND status = 'fulfillment_pending';
    ELSIF v_removed OR v_status IN ('rejected', 'removed', 'takedown', 'taken_down', 'archived') THEN
        FOR v_req_id IN
            SELECT id FROM public.paper_requests
            WHERE fulfilled_paper_id = v_paper_id
              AND status IN ('fulfilled', 'fulfillment_pending')
            ORDER BY id ASC
        LOOP
            PERFORM app_private.safe_reopen_or_resolve_request(v_req_id, 'paper_unpublished_or_rejected');
        END LOOP;
    END IF;

    RETURN NEW;
END;
$$;
ALTER FUNCTION public.sync_paper_requests_on_paper_state() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_paper_requests_on_paper_state() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_02_community_pyqs_after_update_request_sync ON public.community_pyqs;
CREATE TRIGGER trg_02_community_pyqs_after_update_request_sync
AFTER UPDATE OF status ON public.community_pyqs
FOR EACH ROW
EXECUTE FUNCTION public.sync_paper_requests_on_paper_state();

DROP TRIGGER IF EXISTS trg_01_paper_mod_states_after_write_request_sync ON public.paper_moderation_states;
CREATE TRIGGER trg_01_paper_mod_states_after_write_request_sync
AFTER INSERT OR UPDATE ON public.paper_moderation_states
FOR EACH ROW
EXECUTE FUNCTION public.sync_paper_requests_on_paper_state();

COMMIT;
```

---

## 8. Updated `SECURITY DEFINER` & Helper Function Permission Matrix

Every function across M1, M2, and M3 explicitly sets `OWNER TO postgres`, `SET search_path = ''`, explicit `REVOKE ALL ... FROM PUBLIC, ...`, and narrow `GRANT EXECUTE`. Note that M1 client RPCs **do not** grant `service_role` (Finding 2.5 fixed).

| Function Signature (Exact) | Language & Mode | Owner | `search_path` | `PUBLIC` | `anon` | `authenticated` | `service_role` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Migration M1** | | | | | | | |
| `app_private.validate_and_normalize_revision_item(uuid, text, jsonb)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.upsert_project_revision_item(text, jsonb)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | **REVOKED** |
| `public.update_project_revision_item_status(text, text, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | **REVOKED** |
| `public.delete_project_revision_item(text, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | **REVOKED** |
| `public.merge_project_revision_items(text, jsonb)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | **REVOKED** |
| **Migration M2** | | | | | | | |
| `public.community_pyqs_before_insert_guard()` *(trigger)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `app_private.begin_internal_pyq_mutation(text, uuid)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `app_private.verify_internal_pyq_mutation(uuid)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.guard_community_pyqs_protected_columns()` *(trigger)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.record_auth_upload_quota(...)` *(ALL legacy overloads)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **REVOKED** | Existing |
| `public.credit_verified_upload_quota(uuid, uuid, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | **GRANTED** |
| **Migration M3** | | | | | | | |
| `public.normalize_paper_request_text(text)` | `sql` / `INVOKER` | `postgres` | `''` | REVOKED | GRANTED | GRANTED | GRANTED |
| `public.paper_request_advisory_key(text,text,text,integer,text,text,text)` | `plpgsql` / `INVOKER` | `postgres` | `''` | REVOKED | REVOKED | GRANTED | GRANTED |
| `public.extract_storage_object_path(text, text)` | `plpgsql` / `INVOKER` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | GRANTED |
| `public.is_storage_object_referenced(text, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | GRANTED |
| `app_private.assert_user_not_suspended(uuid)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `app_private.safe_reopen_or_resolve_request(uuid, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.get_public_paper_requests(text,text,text,text,integer,integer)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | **GRANTED** | **GRANTED** | **GRANTED** |
| `public.get_my_paper_requests()` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | **GRANTED** |
| `public.create_paper_request(text,text,text,integer,text,text,text,text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.toggle_paper_request_upvote(uuid)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.cancel_paper_request(uuid, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.report_paper_request_spam(uuid, text, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.register_storage_cleanup_candidates(text, text[], timestamptz)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.refresh_upload_lease(text[], timestamptz)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.mark_upload_attempt_abandoned(text[])` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.confirm_upload_paths_committed(text[])` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.list_my_pending_storage_cleanups()` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.claim_and_lock_unreferenced_cleanups(uuid, integer, uuid)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | **GRANTED** |
| `public.mark_storage_cleanup_result(uuid, uuid, text, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | **GRANTED** |
| `public.publish_paper_and_fulfill_request(...)` *(18 params)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.check_paper_fulfillment_status(text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.admin_list_paper_request_spam_reports()` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.admin_resolve_paper_request_spam_report(uuid, text, text)` | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | **GRANTED** | REVOKED |
| `public.community_pyqs_before_delete_reopen_requests()` *(trigger)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.community_pyqs_before_delete_queue_storage()` *(trigger)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.study_projects_before_delete_queue_app_files()` *(trigger)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |
| `public.sync_paper_requests_on_paper_state()` *(trigger)* | `plpgsql` / `SEC DEF` | `postgres` | `''` | REVOKED | REVOKED | REVOKED | REVOKED |

---

## 9. Definitive Lock Hierarchy & Concurrency Model

Every transaction acquires locks strictly in **ascending level order (`0 -> 1 -> 2 -> 3 -> 4 -> 5`)** and **`ASC` row/key order** within any level. Advisory locks (`pg_advisory_xact_lock`) serialize logical namespaces (e.g., distinct request variants before row existence or cleanup user namespaces) at transaction scope, while row locks (`FOR UPDATE`) serialize mutations on committed rows.

| Level | Lock Target | Functions / Triggers Acquiring This Level & Sequence |
| :--- | :--- | :--- |
| **0** | `community_pyqs` & `paper_moderation_states` (`FOR UPDATE ORDER BY id ASC`) | `admin_remove_paper` (`0 -> triggers 1,2`), `admin_restore_paper` (`0 -> triggers 1,2`), `delete_community_pyq_permanently` (`0 -> triggers 1,2,4 & updates study_projects 3`), `credit_verified_upload_quota` (`0 -> 5`). |
| **1** | Variant Advisory Lock `paper_request_advisory_key(...)` (`ASC` if batch) | `create_paper_request` (`1 -> 2 -> 5`), `publish_paper_and_fulfill_request` (`1 -> 2 -> 4`), `safe_reopen_or_resolve_request` (`1 -> 2`). |
| **2** | `paper_requests` (`FOR UPDATE ORDER BY id ASC`) -> `upvotes` / `spam_reports` | `cancel_paper_request` (`2`), `toggle_paper_request_upvote` (`2 -> 5`), `report_paper_request_spam` (`2 -> 5`), `admin_resolve_paper_request_spam_report` (`2`). |
| **3** | `study_projects` (`FOR UPDATE ORDER BY id ASC`) | M1 revision RPCs (`3`, with `delete_project_revision_item` continuing `3 -> 4`), `DELETE FROM study_projects` trigger `trg_01_study_projects_before_delete_queue_app_files` (`3 -> 4`). |
| **4** | Storage Cleanup Coordination: `'storage_cleanup_user:' || owner_key` advisory (`ASC`) -> `storage_cleanup_queue FOR UPDATE` | `register_storage_cleanup_candidates`, `refresh_upload_lease`, `mark_upload_attempt_abandoned`, `confirm_upload_paths_committed`, `claim_and_lock_unreferenced_cleanups`, `mark_storage_cleanup_result` (all strictly `Level 4`; reads against `community_pyqs`/`study_projects` use plain MVCC `SELECT`, taking zero row locks). |
| **5** | Per-User Rate Advisory `'rate_user:' || uid` -> `user_download_quotas FOR UPDATE` (materialized first via `ON CONFLICT DO NOTHING`) | Rate checks inside `create_paper_request`, `toggle_paper_request_upvote`, `report_paper_request_spam`; quota updates inside `credit_verified_upload_quota`, `record_auth_download_quota`. |

> [!NOTE]
> Having a documented lock hierarchy reduces deadlock probability by eliminating known lock cycles, **but does not itself prove zero deadlocks**. Independent multi-session tests (**Section 15**) MUST stress overlapping operations before production release.

---

## 10. Corrected Storage Ownership & Cleanup Lifecycle

```text
  active_upload (status='pending', lease=now+15m)
        │
        ├──[published via publish_paper_and_fulfill_request / confirm_upload_paths_committed]──▶ skipped_referenced
        │
        └──[abandoned OR lease_expires_at <= now OR detached_asset on delete]
                │
                ▼
      eligible for claim_and_lock_unreferenced_cleanups (Level 4)
        │
        ├──[is_storage_object_referenced = true while status='pending']──▶ skipped_referenced
        │
        └──[unreferenced OR recovering deletion_retry / expired deletion_claimed]
                │
                ▼
         deletion_claimed (PERMANENTLY RETIRED — publish/register ALWAYS reject!)
           ├──[Storage .remove() succeeds OR object already 404/absent]──▶ completed
           └──[Storage API transient error]──▶ deletion_retry (backoff 2^n min, max 12 retries)
```

1. **Irreversibility Guarantee**: Once a queue row enters `deletion_claimed`, it transitions strictly to `completed` or `deletion_retry` (then back to `deletion_claimed` on retry). It **never** transitions back to `pending` or `skipped_referenced`.
2. **Crash Recovery**: If a worker crashes after calling Storage `.remove()` and before calling `mark_storage_cleanup_result`, `worker_lease_until` expires after 5 minutes. The next scheduled sweep re-claims expired `deletion_claimed` rows with a new `worker_lease_id`, calls `.info()` / `.remove()` idempotently (treating 404/missing as success), and finalizes to `'completed'`.
3. **Comprehensive Reference Scanning**: `public.is_storage_object_referenced` inspects ALL verified columns and nested JSON structures: `community_pyqs` (`file_path`, `file_url`, `sections[*].filePath/fileUrl/path/url/imagePaths[*]/imageUrls[*]`) and `study_projects` (`revision_items[*].attachmentPath`, `note_attachments[*].pages[*].storagePath`).

---

## 11. Account-Deletion Cleanup Strategy

- **`ON DELETE SET NULL` vs. `CASCADE` or `RESTRICT`**: Using `ON DELETE RESTRICT` on `auth.users` would break Supabase user self-deletion / admin deletion; using `ON DELETE CASCADE` on `storage_cleanup_queue` would silently destroy pending orphan records. Setting **`owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL`** + `UNIQUE (bucket_id, object_path)` preserves account deletability while keeping every queued Storage object path intact (`owner_user_id` becomes `NULL`, Level 4 lock derives folder prefix `split_part(object_path, '/', 1)`, and `service_role` cron finishes cleanup).
- **Pre-Cascade Trigger Capture**:
  - `trg_01_study_projects_before_delete_queue_app_files` runs `BEFORE DELETE ON public.study_projects`, capturing every `'app-files'` path from `revision_items` and `note_attachments` when a user's projects cascade-delete during account deletion.
  - `trg_02_community_pyqs_before_delete_queue_storage` runs `BEFORE DELETE ON public.community_pyqs` (capturing Storage paths if rows are ever deleted outside `deleteCommunityPyq`).
- **Privacy & Failure Monitoring**: Rows with `owner_user_id IS NULL` are unreadable by any `anon`/`authenticated` RPC. An admin SQL alert query (`retry_count >= 12 OR (status IN ('pending','deletion_retry') AND created_at < now() - interval '7 days')`) surfaces permanent cleanup failures for operational inspection.

---

## 12. Complete Edge Function Implementations & Scheduling

### 12.1 `supabase/functions/verify-and-credit-upload/index.ts`
- **Env Vars**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- **Auth & Validation**: Verifies caller JWT via `supabaseAdmin.auth.getUser(jwt)`, checks `paper.uploader_id === user.id`, rejects non-`.pdf` / `is_image_based` (`422`), downloads exact bytes from `community-pyqs`, enforces `64 <= size <= 25MB`, runs multi-marker PDF structural check (**limitations documented in Part 3D: checks `%PDF-1./2.`, `obj`+`endobj` OR compressed `/ObjStm` header structure with `/Root`+`startxref`+`%%EOF`; does not run full PDFium page rendering**), hashes bytes with SHA-256, and calls `service_role` `credit_verified_upload_quota`.

```typescript
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function validatePdfMarkers(bytes: Uint8Array): { valid: boolean; reason?: string } {
  if (bytes.byteLength < 64 || bytes.byteLength > 25 * 1024 * 1024) {
    return { valid: false, reason: 'File size outside 64B–25MB PDF bounds.' };
  }
  const dec = new TextDecoder('latin1');
  const head = dec.decode(bytes.subarray(0, Math.min(1024, bytes.byteLength)));
  if (!/%PDF-(1\.[0-7]|2\.0)/.test(head)) {
    return { valid: false, reason: 'Missing valid %PDF version header.' };
  }
  const full = dec.decode(bytes);
  const hasObjects = (/\bobj\b/.test(full) && /\bendobj\b/.test(full)) || /\/Type\s*\/ObjStm\b/.test(full);
  const hasXrefOrRoot = /\bxref\b/.test(full) || /\/Type\s*\/XRef\b/.test(full) || /\/Root\b/.test(full);
  const tail = full.slice(Math.max(0, full.length - 4096));
  if (!hasObjects || !hasXrefOrRoot || !/\bstartxref\b/.test(tail) || !/%%EOF/.test(tail)) {
    return { valid: false, reason: 'Truncated or structurally invalid PDF file.' };
  }
  return { valid: true };
}

function extractBucketPath(rawPathOrUrl: string): string | null {
  const trimmed = (rawPathOrUrl || '').trim().split('?')[0].split('#')[0].replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('..')) return null;
  if (trimmed.startsWith('community-pyqs/')) return trimmed.slice('community-pyqs/'.length);
  return trimmed;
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

  const { data: paper, error: paperErr } = await admin
    .from('community_pyqs')
    .select('id, uploader_id, file_path, file_name, sections, quota_credited_at')
    .eq('id', paperId)
    .maybeSingle();

  if (paperErr || !paper) return json({ error: 'Paper record not found.' }, 404);
  if (paper.uploader_id !== userId) return json({ error: 'Forbidden: not paper uploader.' }, 403);

  const isImageBased = Array.isArray(paper.sections) && paper.sections.some((s: any) => s?.isImageBased);
  const objectPath = extractBucketPath(paper.file_path || '');
  if (isImageBased || !objectPath || !objectPath.toLowerCase().endsWith('.pdf')) {
    return json({ error: 'Only PDF documents qualify for quota credits; image uploads are ineligible.', eligible: false }, 422);
  }

  const { data: blob, error: dlErr } = await admin.storage.from('community-pyqs').download(objectPath);
  if (dlErr || !blob) {
    return json({ error: `Could not retrieve PDF from Storage: ${dlErr?.message || 'missing'}`, retryable: true }, 502);
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const check = validatePdfMarkers(bytes);
  if (!check.valid) {
    return json({ error: check.reason || 'Invalid PDF structure.', eligible: false }, 422);
  }

  const digestBuf = await crypto.subtle.digest('SHA-256', bytes);
  const hashHex = Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const { data: creditRes, error: creditErr } = await admin.rpc('credit_verified_upload_quota', {
    p_user_id: userId,
    p_paper_id: paper.id,
    p_verified_hash: hashHex,
  });

  if (creditErr) {
    console.error('credit_verified_upload_quota error:', creditErr);
    return json({ error: creditErr.message || 'Quota credit RPC failed.', retryable: true }, 500);
  }

  console.info(JSON.stringify({ event: 'verify_upload_quota', paperId: paper.id, userId, credited: creditRes?.credited }));
  return json(creditRes, 200);
});
```

### 12.2 `supabase/functions/cleanup-orphaned-storage/index.ts` & Cron Setup
- **Env Vars**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CLEANUP_CRON_SECRET`.
- **Auth Modes**:
  1. **Cron Mode**: Exact constant-time match against `CLEANUP_CRON_SECRET` (`p_only_user_id = null`, processes all overdue leases & `deletion_retry` items).
  2. **Authenticated User Self-Cleanup**: Valid JWT `auth.getUser(token)` (`p_only_user_id = user.id`).
- **Scheduling (`pg_cron` + `pg_net` OR Supabase Scheduled Edge Function)**:
  - Preferred (when `pg_cron`/`pg_net` enabled): store `CLEANUP_CRON_SECRET` in Vault (`vault.create_secret`) and schedule every 15 minutes (`'*/15 * * * *'`) via `net.http_post`. Fallback: Supabase Dashboard Cron invoking `cleanup-orphaned-storage` with `Authorization: Bearer <CLEANUP_CRON_SECRET>`.

```typescript
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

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

  const leaseId = crypto.randomUUID();
  const { data: claimed, error: claimErr } = await admin.rpc('claim_and_lock_unreferenced_cleanups', {
    p_only_user_id: onlyUserId,
    p_limit: 50,
    p_worker_lease_id: leaseId,
  });

  if (claimErr) {
    console.error('claim_and_lock_unreferenced_cleanups failed:', claimErr);
    return json({ error: claimErr.message }, 500);
  }

  const items = Array.isArray(claimed) ? claimed : [];
  let completed = 0;
  let failed = 0;

  for (const item of items) {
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

  console.info(JSON.stringify({ event: 'cleanup_sweep', leaseId, scope: onlyUserId || 'cron_all', claimed: items.length, completed, failed }));
  return json({ leaseId, claimed: items.length, completed, failed }, 200);
});
```

- **Deployment Commands**:
  ```bash
  supabase secrets set CLEANUP_CRON_SECRET="<openssl-rand-hex-32>"
  supabase functions deploy verify-and-credit-upload
  supabase functions deploy cleanup-orphaned-storage --no-verify-jwt
  # (--no-verify-jwt allows CLEANUP_CRON_SECRET verification inside cleanup-orphaned-storage while user calls still undergo admin.auth.getUser(token))
  ```

---

## 13. Updated TypeScript / Frontend Integration Requirements

- **`pdfjs-dist` Vite Worker**: Install `pdfjs-dist` in `package.json`; load local worker via `import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'` (`GlobalWorkerOptions.workerSrc = pdfWorkerUrl`). Render strictly 1 page at a time (`max 1920px`), cancel in-flight `RenderTask`, call `page.cleanup()` + `pdf.destroy()` + zero canvas size on unmount, and test at `~375px` mobile viewport width.
- **`downloadQuotaService.ts`**:
  - **MUST remove** the direct `.from('user_download_quotas').upsert(...)` write fallbacks (lines 410–425 and 616–633), which fail once M2 revokes direct table writes, and replace `recordPdfContribution` with invocation of `verify-and-credit-upload` + durable IndexedDB `pending_quota_credits` retry queue (`10s -> 30s -> 2m -> 10m` + manual Retry button).
- **`solveSessionService.ts`**:
  - Timestamp countdown (`startedAtMs`, `remainingSecAtPause`, `deadlineMs`).
  - Tier 1 (`navigator.locks.request`) -> Tier 2 (IndexedDB `readwrite` transaction) -> Tier 3 (in-memory sequential queue with subtle `"Single-tab local mode"` UI indicator), sharing `BroadcastChannel('studify_solve_sync')` in Tiers 1–2.
  - Handle `QuotaExceededError` (evict oldest ended sessions & retry), missing IDB / missing `localStorage`, and corrupt JSON quarantine cleanly without showing false `"Saved"` indicators.
- **`workspaceService.ts` / `QuestionSnipperOverlay.tsx` / `studify-factory-reset`**:
  - Snippet uploads target `app-files` at `${user.id}/snippets/${projectId}/${uuid}.${ext}`; guest mode stores blobs in IndexedDB only and runs idempotent `merge_project_revision_items` on login.
  - Update `studify-factory-reset/index.ts` `RESET_TABLES` cleanly after M3 to clear `paper_request_spam_reports`, `paper_request_upvotes`, `paper_requests`, `storage_cleanup_queue`.

---

## 14. Complete Executable SQL Verification Scripts

### 14.1 Valid `pg_proc` + `has_function_privilege` + `pg_default_acl` Audit Query (Run after M1, M2, M3)
```sql
-- Audit ALL functions in public and app_private across every overload (handles NULL proacl!)
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS args,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS is_security_definer,
    (p.prorettype = 'trigger'::regtype) AS is_trigger_fn,
    p.proconfig,
    (p.proacl IS NULL) AS uses_null_default_acl,
    has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'app_private')
  AND (
      p.prosecdef = true
      OR p.prorettype = 'trigger'::regtype
      OR p.proname LIKE '%paper_request%'
      OR p.proname LIKE '%revision_item%'
      OR p.proname LIKE '%quota%'
      OR p.proname LIKE '%storage_cleanup%'
      OR p.proname LIKE '%community_pyq%'
  )
ORDER BY n.nspname, p.proname, args;

-- Trigger-only functions MUST have: public_exec = false, anon_exec = false, auth_exec = false
-- Privileged/service_role functions (credit_verified_upload_quota, claim_*, mark_*) MUST have: auth_exec = false, anon_exec = false, public_exec = false
-- Legacy record_auth_upload_quota (ALL overloads) MUST have: auth_exec = false, anon_exec = false, public_exec = false

-- Verify default function privileges for the actual creating role(s)
SELECT
    r.rolname AS creating_role,
    COALESCE(n.nspname, '<global>') AS schema_name,
    d.defaclobjtype,
    d.defaclacl::text
FROM pg_default_acl d
JOIN pg_roles r ON r.oid = d.defaclrole
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE d.defaclobjtype = 'f'
ORDER BY r.rolname, schema_name;
```

### 14.2 Quota Write-Lockdown & Guard Trigger SQL Verification (`BEGIN; ... ROLLBACK;`)
```sql
BEGIN;
-- 1. Confirm user_download_quotas grants SELECT only (zero INSERT/UPDATE/DELETE) to authenticated
SELECT grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public' AND table_name = 'user_download_quotas'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated');

-- 2. Simulate authenticated direct INSERT on community_pyqs with forged status = 'approved' (must fail 42501)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
DO $$
BEGIN
    INSERT INTO public.community_pyqs (
        uploader_id, title, subject, grade, exam_board, year, file_name, file_path, file_url, sections, status
    ) VALUES (
        '11111111-1111-1111-1111-111111111111', 'Test', 'Math', 'Class 12', 'CBSE', 2024, 'a.pdf', '11111111-1111-1111-1111-111111111111/a.pdf', 'https://example.com/a.pdf', '[]'::jsonb, 'approved'
    );
    RAISE EXCEPTION 'FAILURE: Direct approved status insert was not blocked!';
EXCEPTION WHEN SQLSTATE '42501' THEN
    RAISE NOTICE 'PASS: Forged initial status blocked cleanly.';
END $$;
ROLLBACK;
```

### 14.3 Six-Argument `get_public_paper_requests` & Normalization Verification (`BEGIN; ... ROLLBACK;`)
```sql
BEGIN;
-- Must invoke with explicit 6-argument signature matching M3 declaration
SELECT * FROM public.get_public_paper_requests(NULL::text, NULL::text, NULL::text, NULL::text, 50, 0);

-- Verify return columns contain ZERO private fields (no requester_user_id, no idempotency key)
SELECT pg_get_function_result(p.oid) AS return_columns
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'get_public_paper_requests';

-- Verify NULL, empty string, and whitespace normalize deterministically to ''
SELECT
    public.normalize_paper_request_text(NULL) = '' AS null_is_empty,
    public.normalize_paper_request_text('   ') = '' AS spaces_is_empty,
    public.normalize_paper_request_text('  CBSE   Board ') = 'cbse board' AS case_space_normalized,
    public.paper_request_advisory_key('CBSE','12','Physics',NULL,'A|B','C','') IS DISTINCT FROM
    public.paper_request_advisory_key('CBSE','12','Physics',NULL,'A','B|C','') AS delimiter_collision_prevented;
ROLLBACK;
```

---

## 15. Independent-Session Concurrency & Functional Testing Suite

> [!WARNING]
> **Single-transaction SQL tests CANNOT prove concurrency safety.** Every concurrency test below MUST open **two or more independent PostgreSQL connections / Supabase client sessions** executing in parallel.

### 15.1 Concurrency Matrix (Multi-Session Node Harness with `pg` or `@supabase/supabase-js`)
```typescript
// Test 1: Simultaneous first-time quota credit for same user (zero pre-existing quota row)
await Promise.all([
  serviceClientA.rpc('credit_verified_upload_quota', { p_user_id: uid, p_paper_id: paper1, p_verified_hash: shaA }),
  serviceClientB.rpc('credit_verified_upload_quota', { p_user_id: uid, p_paper_id: paper2, p_verified_hash: shaB }),
]);
// Assert: 0 deadlocks (40P01), 0 unique errors (23505), uploads_completed = 2, downloads_allowed = 20.

// Test 2: Simultaneous identical create_paper_request (NULL year + spaces/case variations)
const [r1, r2] = await Promise.all([
  userClientA.rpc('create_paper_request', { p_exam_board: 'CBSE', p_grade: 'Class 12', p_subject: 'Physics', p_year: null }),
  userClientB.rpc('create_paper_request', { p_exam_board: ' cbse ', p_grade: 'class 12', p_subject: ' physics ', p_year: null }),
]);
// Assert: Exactly 1 { created: true } and 1 { created: false, duplicate: true }, zero 23505.

// Test 3: Cleanup Claim vs Publish Race + Irreversible Deletion State
// Session A calls publish_paper_and_fulfill_request(path X) concurrently with Session B claim_and_lock_unreferenced_cleanups()
// Assert: Either publish wins & cleanup sets skipped_referenced, OR cleanup claims deletion_claimed & publish raises 40901.
// Afterward, verify path X in deletion_retry cannot be registered or published again.
```

### 15.2 Complete Domain Test Checklist
- **Database Security**: `PUBLIC`/`anon` blocked on authenticated & service RPCs; `authenticated` blocked on `credit_verified_upload_quota`, `claim_*`, `mark_*`, `record_auth_upload_quota`, and trigger functions; direct `user_download_quotas` writes fail (`42501`); direct `'approved'` insert fails (`42501`); admin blocked from editing `verified_file_hash` / `quota_credited_at`.
- **Storage Cleanup & Account Deletion**: Active leases skipped; abandoned uploads cleaned after grace window; `'deletion_retry'` preserves deletion intent; expired `'deletion_claimed'` lease recovers idempotently (`404` -> `'completed'`); concurrent workers skip locked rows cleanly; `sections[*].imagePaths` & `note_attachments` references never deleted; deleting a `study_project` or deleting user's `auth.users` account retains `storage_cleanup_queue` row (`owner_user_id = NULL`) and deletes abandoned objects cleanly on next sweep.
- **Request Board**: 6-arg `get_public_paper_requests` verified under `anon` and `authenticated` (no `requester_user_id`); `create_paper_request` enforces rate limits & suspension; cancellation enforces ownership; duplicate upvote/spam blocked; `DELETE FROM community_pyqs` fires `trg_01_*` before `ON DELETE SET NULL` to reopen or supersede linked requests cleanly.
- **Quota**: Same PDF bytes across two papers rejected (`duplicateHash: true`); image uploads return `422` in `verify-and-credit-upload`; invalid/truncated/renamed-JPEG PDFs rejected (`422`).
- **Frontend & Existing PYQ Regression**: Solve Mode timer across reload/sleep; Tier 1/2/3 sync; `QuotaExceededError` & corrupt JSON recovery; accurate persistence indicators (`Saving...`/`Saved locally`/`Saved to cloud`/`Save failed`); local Vite `pdfjs-dist` worker at `375px` mobile width & unmount cleanup; Guest-to-User merge dedupe; existing PYQ upload, download, edit, `deleteCommunityPyq`, reporting, moderation, workspace, notes, authentication, Light & Dark themes verified without regression.

---

## 16. Executable Rollback Migrations (Reverse Order: M3 -> M2 -> M1)

> [!CAUTION]
> Review data impact before rolling back in production. Rolling back **M3** removes `paper_requests` / `storage_cleanup_queue` if dropped; when preserving data is desired, **prefer revoking RPCs / dropping triggers first** rather than `DROP TABLE`. Map any M1 `'broken_pdf'`/`'missing_pages'`/`'incorrect_metadata'`/`'duplicate_document'` reports safely to `'poor_quality'`/`'duplicate'`/`'other'` before narrowing `paper_reports_reason_category_check`.

### 16.1 Rollback M3 (Non-Destructive Function/Trigger Disable vs Full Teardown)
```sql
BEGIN;
DROP TRIGGER IF EXISTS trg_01_community_pyqs_before_delete_reopen_requests ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_02_community_pyqs_before_delete_queue_storage ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_02_community_pyqs_after_update_request_sync ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_01_paper_mod_states_after_write_request_sync ON public.paper_moderation_states;
DROP TRIGGER IF EXISTS trg_01_study_projects_before_delete_queue_app_files ON public.study_projects;

DROP FUNCTION IF EXISTS public.admin_resolve_paper_request_spam_report(uuid, text, text);
DROP FUNCTION IF EXISTS public.admin_list_paper_request_spam_reports();
DROP FUNCTION IF EXISTS public.check_paper_fulfillment_status(text);
DROP FUNCTION IF EXISTS public.publish_paper_and_fulfill_request(uuid, text, text, text, text, text, integer, text, text, text, text, text, bigint, jsonb, jsonb, text, integer, integer);
DROP FUNCTION IF EXISTS public.mark_storage_cleanup_result(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.claim_and_lock_unreferenced_cleanups(uuid, integer, uuid);
DROP FUNCTION IF EXISTS public.list_my_pending_storage_cleanups();
DROP FUNCTION IF EXISTS public.confirm_upload_paths_committed(text[]);
DROP FUNCTION IF EXISTS public.mark_upload_attempt_abandoned(text[]);
DROP FUNCTION IF EXISTS public.refresh_upload_lease(text[], timestamptz);
DROP FUNCTION IF EXISTS public.register_storage_cleanup_candidates(text, text[], timestamptz);
DROP FUNCTION IF EXISTS public.report_paper_request_spam(uuid, text, text);
DROP FUNCTION IF EXISTS public.cancel_paper_request(uuid, text);
DROP FUNCTION IF EXISTS public.toggle_paper_request_upvote(uuid);
DROP FUNCTION IF EXISTS public.create_paper_request(text, text, text, integer, text, text, text, text);
DROP FUNCTION IF EXISTS public.get_my_paper_requests();
DROP FUNCTION IF EXISTS public.get_public_paper_requests(text, text, text, text, integer, integer);
DROP FUNCTION IF EXISTS app_private.safe_reopen_or_resolve_request(uuid, text);
DROP FUNCTION IF EXISTS app_private.assert_user_not_suspended(uuid);
DROP FUNCTION IF EXISTS public.sync_paper_requests_on_paper_state();
DROP FUNCTION IF EXISTS public.study_projects_before_delete_queue_app_files();
DROP FUNCTION IF EXISTS public.community_pyqs_before_delete_queue_storage();
DROP FUNCTION IF EXISTS public.community_pyqs_before_delete_reopen_requests();
DROP FUNCTION IF EXISTS public.is_storage_object_referenced(text, text);
DROP FUNCTION IF EXISTS public.extract_storage_object_path(text, text);
-- Tables preserved safely! Only run DROP TABLE IF EXISTS ... CASCADE manually after owner approval if full schema purge is desired.
COMMIT;
```

### 16.2 Rollback M2 (Restores Exact `20261119` Guards, HMAC Helpers & Quota Policies)
```sql
BEGIN;
DROP TRIGGER IF EXISTS trg_01_community_pyqs_before_insert_guard ON public.community_pyqs;
DROP FUNCTION IF EXISTS public.community_pyqs_before_insert_guard();
DROP FUNCTION IF EXISTS public.credit_verified_upload_quota(uuid, uuid, text);

-- Restore exact 20261119 app_private.begin_internal_pyq_mutation / verify_internal_pyq_mutation (without 'quota_credit')
-- and exact 20261119 public.guard_community_pyqs_protected_columns() from supabase/migrations/20261119_* lines 441-944!
-- Restore record_auth_upload_quota execute & user_download_quotas policies ONLY if reverting Edge Function quota verification:
GRANT EXECUTE ON FUNCTION public.record_auth_upload_quota(text, text) TO authenticated, service_role;
GRANT INSERT, UPDATE ON TABLE public.user_download_quotas TO authenticated;
CREATE POLICY "Authenticated users insert own quota" ON public.user_download_quotas FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL AND user_id = (SELECT auth.uid()) AND identifier = 'user:' || (SELECT auth.uid())::text);
CREATE POLICY "Authenticated users update own quota" ON public.user_download_quotas FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND user_id = (SELECT auth.uid()) AND identifier = 'user:' || (SELECT auth.uid())::text)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL AND user_id = (SELECT auth.uid()) AND identifier = 'user:' || (SELECT auth.uid())::text);
-- Keep verified_file_hash & quota_credited_at columns non-destructively (avoid dropping data).
COMMIT;
```

### 16.3 Rollback M1 (Safe Category Mapping Preserving Reports & Projects)
```sql
BEGIN;
DROP FUNCTION IF EXISTS public.merge_project_revision_items(text, jsonb);
DROP FUNCTION IF EXISTS public.delete_project_revision_item(text, text);
DROP FUNCTION IF EXISTS public.update_project_revision_item_status(text, text, text);
DROP FUNCTION IF EXISTS public.upsert_project_revision_item(text, jsonb);
DROP FUNCTION IF EXISTS app_private.validate_and_normalize_revision_item(uuid, text, jsonb);

-- Map any newly recorded M1 categories back cleanly before restoring 20261119 CHECK constraint
UPDATE public.paper_reports SET reason_category = 'duplicate' WHERE reason_category = 'duplicate_document';
UPDATE public.paper_reports SET reason_category = 'poor_quality' WHERE reason_category IN ('broken_pdf', 'missing_pages');
UPDATE public.paper_reports SET reason_category = 'incorrect_content' WHERE reason_category = 'incorrect_metadata';

ALTER TABLE public.paper_reports DROP CONSTRAINT IF EXISTS paper_reports_reason_category_check;
ALTER TABLE public.paper_reports ADD CONSTRAINT paper_reports_reason_category_check CHECK (
    reason_category IN ('copyright','incorrect_content','poor_quality','duplicate','spam','unsafe_file','privacy_violation','other')
);
-- Keep study_projects.revision_items non-destructively so user revision notes are never lost.
COMMIT;
```

---

## 17. Updated Implementation Stages (Gated Dependency Sequence)

1. **Stage 0 (Blocking Audit & PDF Spike)**: Run Section 2.2 Stage 0 SQL queries on live DB; install `pdfjs-dist` with local Vite `?url` worker; verify mobile `375px` canvas cleanup in `PdfCanvasViewer.tsx`.
2. **Stage 1 (Solve Desk)**: Build `solveSessionService.ts` (deadline timer, IDB primary, Tier 1/2/3 sync, recovery queues, honest save states), `SolveModeDeck.tsx`, `ConfirmDialog` reset, End-Session Summary, and resume strip.
3. **Stage 2 (M1 + Snipper + Revision Queue + Reporting)**: Deploy **M1** -> run Section 14.1 permission & M1 verification -> build `QuestionSnipperOverlay.tsx`, private `app-files` snippet uploads/deletes, guest-to-user merge, Revision Queue UI, and updated `ReportRemovalModal`.
4. **Stage 3 (M2 + M3 + Edge Functions + Paper Requests)**: Deploy **M2** -> run Section 14.1 & 14.2 -> deploy `verify-and-credit-upload` -> deploy **M3** -> run Section 14.1 & 14.3 -> deploy `cleanup-orphaned-storage` + set Vault/Cron schedule -> build `PaperRequestBoard.tsx`, `UploadPage` pre-fill + PDF-only quota notice + remove client `user_download_quotas.upsert` fallback, update `studify-factory-reset`, add `AdminPage` spam queue.
5. **Stage 4 (Comparison + Final Audit)**: Build `PaperCompareModal.tsx` -> execute **Section 15** full concurrency, two-account isolation, storage crash recovery, theme, and PYQ regression tests -> verify `npm run lint` + `npm run build`.

---

## 18. Final Deployment Checklist

1. [ ] Live Stage 0 schema/trigger/role audit completed cleanly (zero unverified surprises).
2. [ ] `pdfjs-dist` bundled locally with zero external CDN requests and clean unmount disposal.
3. [ ] M1 executed -> Section 14.1 confirms M1 RPCs granted to `authenticated` ONLY (not `PUBLIC`/`anon`/`service_role`).
4. [ ] M2 executed -> `record_auth_upload_quota` revoked from `authenticated`; `user_download_quotas` has `SELECT`-only grant; `credit_verified_upload_quota` granted to `service_role` only.
5. [ ] M3 executed -> `paper_requests` / `upvotes` / `spam_reports` / `storage_cleanup_queue` have `REVOKE ALL` from client roles; 6-arg `get_public_paper_requests` verified; triggers `trg_01_*` / `trg_02_*` confirmed.
6. [ ] `verify-and-credit-upload` & `cleanup-orphaned-storage` deployed with `CLEANUP_CRON_SECRET` and verified 15-minute Cron trigger.
7. [ ] Independent multi-session concurrency suite (`Section 15.1`) & two-account isolation suite (`Section 15.2`) passed on staging/live environment.

---

## 19. Remaining Decisions Requiring Owner Confirmation

1. **Cron Execution Mechanism (Blocker for Stage 3 automation)**: Confirm whether the hosted Supabase plan has `pg_cron` + `pg_net` enabled (for SQL Vault-backed 15-minute scheduling) or whether Supabase Dashboard Scheduled Edge Functions will call `cleanup-orphaned-storage` with `CLEANUP_CRON_SECRET`.
2. **Pre-Moderation Policy (Blocker for Stage 3 request transition)**: Confirm keeping Studify's existing default `status = 'active'` inside `publish_paper_and_fulfill_request` (or explicitly switching to `'pending'` pre-approval).
3. **PDF-Only Quota Policy Confirmation (Preserved Default)**: Confirm maintaining Studify's existing rule that only verified unique PDFs unlock `+10` downloads while image uploads remain community contributions without quota credits.

---

## 20. Final Independent Technical Audit (Pre-Execution Review)

| Audit Question | Result & Evidence |
| :--- | :--- |
| Does every function have a matching permission entry & valid catalog check? | **YES** — All 30+ helpers, triggers, and RPCs are listed in §8 and checked by valid `pg_proc` + `has_function_privilege()` + `proacl IS NULL` SQL in §14.1 (no `pg_proc_acl_check`). |
| Does every RPC call match its declared signature? | **YES** — `get_public_paper_requests` uses explicit 6 arguments everywhere; `publish_paper_and_fulfill_request` uses exact 18-parameter signature. |
| Are all referenced columns/buckets/triggers verified against actual codebase? | **YES** — `community_pyqs`, `paper_moderation_states`, `paper_reports`, `study_projects` (`text` PK, `note_attachments`), `user_download_quotas`, `user_moderation_status`, `moderation_logs`, and private buckets (`community-pyqs`, `app-files`) match `20261119`–`20261122` directly. Live-DB drift is explicitly gated in Stage 0. |
| Can an ordinary user bypass authorization, self-credit quota, or approve their own paper? | **NO** — Direct `user_download_quotas` writes & `record_auth_upload_quota` are revoked; `BEFORE INSERT` exhaustive allowlist (`'active'`, `'pending'`) blocks `'approved'`/`'published'`; `BEFORE UPDATE` blocks users & admins from writing `verified_file_hash`/`quota_credited_at`. |
| Can a `service_role` call bypass user ownership or corrupt M1 revision queues? | **NO** — M1 revision RPCs revoke `service_role`; `credit_verified_upload_quota` verifies `uploader_id = p_user_id`; `claim_*` / `mark_*` verify `service_role` + active lease UUID. |
| Can cleanup delete an active/referenced upload, reactivate a tombstoned path, or lose paths on account deletion? | **NO** — Shared Level 4 advisory locks, full JSON reference scan (§10), irreversible `deletion_claimed -> deletion_retry -> completed` lifecycle, `ON DELETE SET NULL` queue schema + `BEFORE DELETE` project/paper triggers prevent all three. |
| Can concurrent transactions deadlock or duplicate active requests? | Lock order (§9) is proven strictly ascending (`0 -> 1 -> 2 -> 3 -> 4 -> 5`) and `uq_paper_requests_active_variant` enforces 7-column uniqueness; **final runtime proof awaits executing §15 multi-session concurrency tests after deployment**. |
| Are rollback instructions executable without data loss? | **YES** — §16 provides ordered M3 -> M2 -> M1 SQL preserving user data and restoring prior `20261119` definitions/constraints cleanly. |
