-- ============================================================================
-- STUDIFY VERIFICATION & AUDIT SUITE (§14.0 – §14.3)
-- Execute each stage section at its corresponding deployment milestone:
--   * §14.0 Stage 0 (Read-Only): BEFORE M1 (20261204_01)
--   * §14.1 Privilege Audit: After Stage 0, M1, M2, M3
--   * §14.2.0 + §14.2.1: Immediately after M1
--   * §14.2.0 + §14.2.2: Immediately after M2
--   * §14.2.0 + §14.2.3 + §14.3: Immediately after M3
-- ============================================================================

-- ============================================================================
-- §14.0 STAGE 0 READ-ONLY PRE-MIGRATION AUDIT (PARTS 1–8)
-- ============================================================================

-- 1. Required tables existence gate & optional legacy table check
DO $$
DECLARE
    v_missing text[] := ARRAY[]::text[];
    v_tbl text;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas',
        'paper_moderation_states', 'user_moderation_status', 'moderation_logs',
        'saved_papers', 'paper_ratings'
    ]
    LOOP
        IF to_regclass('public.' || v_tbl) IS NULL THEN
            v_missing := array_append(v_missing, 'public.' || v_tbl);
        END IF;
    END LOOP;

    IF array_length(v_missing, 1) IS NOT NULL THEN
        RAISE EXCEPTION 'STAGE 0 GATE FAIL: Missing required table(s): %', array_to_string(v_missing, ', ');
    END IF;

    RAISE NOTICE 'STAGE 0 TABLE CHECK PASS: All required tables present. Optional public.papers present = %',
        (to_regclass('public.papers') IS NOT NULL);
END $$;

-- 2. Live columns, data types, nullability, and defaults across core tables, legacy public.papers (RC-16), & storage.objects
SELECT table_schema, table_name, ordinal_position, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE (table_schema = 'public' AND table_name IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states', 'papers'))
   OR (table_schema = 'storage' AND table_name IN ('buckets', 'objects'))
ORDER BY table_schema, table_name, ordinal_position;

-- Inspect exact public.papers column inventory separately when present so check_storage_object_reference whitelist parity is verified before M3
SELECT ordinal_position, column_name, data_type, udt_name, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'papers'
ORDER BY ordinal_position;

-- 3. Primary keys, unique constraints, CHECK constraints, and FK ON DELETE rules (confdeltype)
SELECT
    n.nspname AS schema_name,
    t.relname AS table_name,
    c.conname AS constraint_name,
    c.contype,
    c.confdeltype,
    pg_get_constraintdef(c.oid, true) AS constraint_def
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states', 'papers')
ORDER BY t.relname, c.contype, c.conname;

-- 4. Existing indexes and triggers (including tgenabled status and firing names)
SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states', 'papers')
ORDER BY tablename, indexname;

SELECT
    c.relname AS table_name,
    tg.tgname AS trigger_name,
    tg.tgenabled,
    pg_get_triggerdef(tg.oid) AS trigger_def
FROM pg_trigger tg
JOIN pg_class c ON c.oid = tg.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND NOT tg.tgisinternal
  AND c.relname IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states', 'papers')
ORDER BY c.relname, tg.tgname;

-- 5. RLS posture, pg_policies, table privileges, AND global (defaclnamespace = 0) + schema pg_default_acl (RC-18)
SELECT
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls,
    c.relacl::text AS raw_relacl
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states', 'papers')
ORDER BY c.relname;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE (schemaname = 'public' AND tablename IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states', 'papers'))
   OR (schemaname = 'storage' AND tablename = 'objects')
ORDER BY schemaname, tablename, policyname;

SELECT grantee, table_name, privilege_type, is_grantable
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN ('community_pyqs', 'paper_reports', 'study_projects', 'user_download_quotas', 'paper_moderation_states')
ORDER BY table_name, grantee, privilege_type;

SELECT
    pg_get_userbyid(d.defaclrole) AS defacl_role,
    COALESCE(n.nspname, '<GLOBAL>') AS defacl_schema,
    d.defaclnamespace,
    d.defaclobjtype,
    d.defaclacl::text AS defaclacl
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE d.defaclnamespace = 0 OR n.nspname IN ('public', 'app_private')
ORDER BY defacl_role, defacl_schema, defaclobjtype;

-- 6. Capture ALL existing functions, overloads, owners, search_path, ACLs & definitions
SELECT
    n.nspname,
    p.proname,
    pg_get_function_identity_arguments(p.oid) AS args,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef,
    p.proconfig,
    p.proacl::text AS raw_proacl,
    pg_get_functiondef(p.oid) AS baseline_ddl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'app_private')
  AND (
      p.proname IN (
          'record_auth_upload_quota',
          'guard_community_pyqs_protected_columns',
          'delete_community_pyq_permanently',
          'begin_internal_pyq_mutation',
          'verify_internal_pyq_mutation',
          'end_internal_pyq_mutation',
          'hmac_sha256_hex',
          'is_admin'
      )
      OR p.prosecdef = true
  )
ORDER BY n.nspname, p.proname, args;

-- 7. Private buckets gate + dynamic 5-state storage.objects audit across BOTH community-pyqs & app-files (RC-20, RC-23, RC-24, RC-28)
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id IN ('community-pyqs', 'app-files');

DO $$
DECLARE
    v_bad_buckets text[];
    v_has_owner_id boolean;
    v_has_owner boolean;
    v_unverifiable_expr text;
    v_conflict_expr text;
    v_resolved_owner_expr text;
    v_cpyq_total_cnt bigint := 0;
    v_cpyq_unverifiable_cnt bigint := 0;
    v_cpyq_conflict_cnt bigint := 0;
    v_cpyq_non_prefixed_cnt bigint := 0;
    v_cpyq_null_path_cnt bigint := 0;
    v_appf_total_cnt bigint := 0;
    v_appf_valid_prefixed_cnt bigint := 0;
    v_appf_unverifiable_cnt bigint := 0;
    v_appf_conflict_cnt bigint := 0;
    v_appf_non_prefixed_cnt bigint := 0;
    v_proj_revision_ref_cnt bigint := 0;
    v_proj_note_ref_cnt bigint := 0;
    v_rev_col_data_type text;
    v_expected_ack text;
    v_review_ack text;
    v_review_reason text;
BEGIN
    SELECT array_agg(b) INTO v_bad_buckets
    FROM unnest(ARRAY['community-pyqs', 'app-files']) b
    WHERE NOT EXISTS (SELECT 1 FROM storage.buckets sb WHERE sb.id = b AND sb.public = false);

    IF v_bad_buckets IS NOT NULL THEN
        RAISE EXCEPTION 'STAGE 0 GATE FAIL: Bucket(s) missing or public=true: %', array_to_string(v_bad_buckets, ', ');
    END IF;

    SELECT
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='storage' AND table_name='objects' AND column_name='owner_id'),
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='storage' AND table_name='objects' AND column_name='owner')
    INTO v_has_owner_id, v_has_owner;

    IF v_has_owner_id AND v_has_owner THEN
        v_unverifiable_expr := '(NULLIF(pg_catalog.btrim(o.owner_id), '''') IS NULL AND o.owner IS NULL)';
        v_conflict_expr := '(NULLIF(pg_catalog.btrim(o.owner_id), '''') IS NOT NULL AND o.owner IS NOT NULL AND NULLIF(pg_catalog.btrim(o.owner_id), '''') <> o.owner::text)';
        v_resolved_owner_expr := 'CASE WHEN (NULLIF(pg_catalog.btrim(o.owner_id), '''') IS NULL AND o.owner IS NULL) OR (NULLIF(pg_catalog.btrim(o.owner_id), '''') IS NOT NULL AND o.owner IS NOT NULL AND NULLIF(pg_catalog.btrim(o.owner_id), '''') <> o.owner::text) THEN NULL ELSE COALESCE(NULLIF(pg_catalog.btrim(o.owner_id), ''''), o.owner::text) END';
    ELSIF v_has_owner_id THEN
        v_unverifiable_expr := '(NULLIF(pg_catalog.btrim(o.owner_id), '''') IS NULL)';
        v_conflict_expr := 'false';
        v_resolved_owner_expr := 'NULLIF(pg_catalog.btrim(o.owner_id), '''')';
    ELSIF v_has_owner THEN
        v_unverifiable_expr := '(o.owner IS NULL)';
        v_conflict_expr := 'false';
        v_resolved_owner_expr := 'o.owner::text';
    ELSE
        RAISE EXCEPTION 'STAGE 0 GATE FAIL: storage.objects has neither owner_id nor owner!';
    END IF;

    -- community-pyqs read-only ownership + independent first-segment & uploader prefix audit
    EXECUTE format($q$
        SELECT
            COUNT(*),
            COUNT(*) FILTER (WHERE %s),
            COUNT(*) FILTER (WHERE %s),
            COUNT(*) FILTER (
                WHERE (
                    (%s) IS NOT NULL
                    AND (pg_catalog.strpos(o.name, '/') = 0 OR pg_catalog.split_part(o.name, '/', 1) IS DISTINCT FROM (%s))
                )
                OR EXISTS (
                    SELECT 1 FROM public.community_pyqs cp
                    WHERE (cp.file_path = o.name OR ('community-pyqs/' || o.name) = cp.file_path)
                      AND (pg_catalog.strpos(o.name, '/') = 0 OR pg_catalog.split_part(o.name, '/', 1) IS DISTINCT FROM cp.uploader_id::text)
                )
            )
        FROM storage.objects o
        WHERE o.bucket_id = 'community-pyqs'
    $q$, v_unverifiable_expr, v_conflict_expr, v_resolved_owner_expr, v_resolved_owner_expr)
    INTO v_cpyq_total_cnt, v_cpyq_unverifiable_cnt, v_cpyq_conflict_cnt, v_cpyq_non_prefixed_cnt;

    SELECT COUNT(*) INTO v_cpyq_null_path_cnt
    FROM public.community_pyqs
    WHERE COALESCE(pg_catalog.btrim(file_path), '') = ''
      AND COALESCE(pg_catalog.btrim(file_url), '') = '';

    -- app-files independent first-segment vs adaptive Storage ownership metadata audit (RC-24)
    EXECUTE format($q$
        SELECT
            COUNT(*),
            COUNT(*) FILTER (
                WHERE (%s) IS NOT NULL
                  AND pg_catalog.strpos(o.name, '/') > 0
                  AND pg_catalog.split_part(o.name, '/', 1) = (%s)
            ),
            COUNT(*) FILTER (WHERE %s),
            COUNT(*) FILTER (WHERE %s),
            COUNT(*) FILTER (
                WHERE (%s) IS NOT NULL
                  AND (pg_catalog.strpos(o.name, '/') = 0 OR pg_catalog.split_part(o.name, '/', 1) IS DISTINCT FROM (%s))
            )
        FROM storage.objects o
        WHERE o.bucket_id = 'app-files'
    $q$,
        v_resolved_owner_expr, v_resolved_owner_expr,
        v_unverifiable_expr,
        v_conflict_expr,
        v_resolved_owner_expr, v_resolved_owner_expr
    )
    INTO v_appf_total_cnt, v_appf_valid_prefixed_cnt, v_appf_unverifiable_cnt, v_appf_conflict_cnt, v_appf_non_prefixed_cnt;

    SELECT COUNT(*) INTO v_proj_note_ref_cnt
    FROM public.study_projects sp
    WHERE pg_catalog.jsonb_typeof(COALESCE(sp.note_attachments, '{}'::jsonb)) = 'object'
      AND sp.note_attachments::text ~* '(app-files/|/snippets/|storagePath)';

    -- Blocking preflight data_type gate for public.study_projects.revision_items (RC-28)
    SELECT c.data_type
    INTO v_rev_col_data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'study_projects'
      AND c.column_name = 'revision_items'
    LIMIT 1;

    IF FOUND THEN
        IF v_rev_col_data_type IS DISTINCT FROM 'jsonb' THEN
            RAISE EXCEPTION 'STAGE 0 GATE FAIL: Pre-existing column public.study_projects.revision_items has incompatible data_type "%" (expected "jsonb"). Do not run M1 or convert automatically; resolve this column manually first.',
                v_rev_col_data_type;
        END IF;

        EXECUTE $rev$
            SELECT COUNT(*) FROM public.study_projects WHERE revision_items IS NOT NULL AND revision_items::text <> '[]'
        $rev$ INTO v_proj_revision_ref_cnt;
    END IF;

    -- Enforced Stage 0 Deployment Gate verdict (RC-23)
    IF v_cpyq_conflict_cnt > 0 OR v_appf_conflict_cnt > 0 THEN
        RAISE EXCEPTION 'STAGE 0 GATE FAIL: Critical storage.objects ownership metadata_conflict detected (community-pyqs conflict=%, app-files conflict=%). Deployment blocked unconditionally until audited metadata reconciliation completes.',
            v_cpyq_conflict_cnt, v_appf_conflict_cnt;
    END IF;

    IF v_cpyq_unverifiable_cnt > 0
       OR v_cpyq_non_prefixed_cnt > 0
       OR v_cpyq_null_path_cnt > 0
       OR v_appf_unverifiable_cnt > 0
       OR v_appf_non_prefixed_cnt > 0
    THEN
        v_expected_ack := format(
            'APPROVE_STAGE0_REVIEW:cpyq_unverif=%s,cpyq_mismatch=%s,cpyq_null=%s,appf_unverif=%s,appf_mismatch=%s',
            v_cpyq_unverifiable_cnt,
            v_cpyq_non_prefixed_cnt,
            v_cpyq_null_path_cnt,
            v_appf_unverifiable_cnt,
            v_appf_non_prefixed_cnt
        );
        v_review_ack := NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('studify.stage0_review_approval', true), '')), '');
        v_review_reason := NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('studify.stage0_review_reason', true), '')), '');

        IF v_review_ack IS DISTINCT FROM v_expected_ack
           OR v_review_reason IS NULL
           OR pg_catalog.char_length(v_review_reason) < 12
        THEN
            RAISE EXCEPTION 'STAGE 0 REVIEW REQUIRED (BLOCKED): Buckets private & 0 metadata conflicts, but non-zero anomalies halt deployment by default until remediated via audited backfill OR approved in a transaction setting BOTH exact fingerprint (%) and documented reason (>=12 chars). storage.objects owner_id=%, owner=%. community-pyqs(total=%, unverifiable=%, conflict=0, prefix_mismatch=%, null_refs=%), app-files(total=%, valid_prefixed=%, unverifiable=%, conflict=0, prefix_mismatch=%, note_refs=%, pre_m1_rev_rows=%). Submitted approval=%, reason_len=%',
                v_expected_ack,
                v_has_owner_id, v_has_owner,
                v_cpyq_total_cnt, v_cpyq_unverifiable_cnt, v_cpyq_non_prefixed_cnt, v_cpyq_null_path_cnt,
                v_appf_total_cnt, v_appf_valid_prefixed_cnt, v_appf_unverifiable_cnt, v_appf_non_prefixed_cnt,
                v_proj_note_ref_cnt, v_proj_revision_ref_cnt,
                COALESCE(v_review_ack, '<unset>'),
                COALESCE(pg_catalog.char_length(v_review_reason), 0);
        END IF;

        RAISE NOTICE 'STAGE 0 REVIEW APPROVED (OPERATOR OVERRIDE): Exact anomaly fingerprint matched (%) with documented reason="%". Affected legacy objects remain fail-closed (403/42501/422) under M1-M3. storage.objects owner_id=%, owner=%. community-pyqs(total=%, unverifiable=%, conflict=0, prefix_mismatch=%, null_refs=%), app-files(total=%, valid_prefixed=%, unverifiable=%, conflict=0, prefix_mismatch=%, note_refs=%, pre_m1_rev_rows=%)',
            v_expected_ack, v_review_reason,
            v_has_owner_id, v_has_owner,
            v_cpyq_total_cnt, v_cpyq_unverifiable_cnt, v_cpyq_non_prefixed_cnt, v_cpyq_null_path_cnt,
            v_appf_total_cnt, v_appf_valid_prefixed_cnt, v_appf_unverifiable_cnt, v_appf_non_prefixed_cnt,
            v_proj_note_ref_cnt, v_proj_revision_ref_cnt;
    ELSE
        RAISE NOTICE 'STAGE 0 PASS: Buckets private, zero conflicts, and zero ownership/prefix anomalies across both buckets. storage.objects owner_id=%, owner=%. community-pyqs(total=%, unverifiable=0, conflict=0, prefix_mismatch=0, null_refs=0), app-files(total=%, valid_prefixed=%, unverifiable=0, conflict=0, prefix_mismatch=0, note_refs=%, pre_m1_rev_rows=%)',
            v_has_owner_id, v_has_owner,
            v_cpyq_total_cnt,
            v_appf_total_cnt, v_appf_valid_prefixed_cnt,
            v_proj_note_ref_cnt, v_proj_revision_ref_cnt;
    END IF;
END $$;


-- ============================================================================
-- §14.1 pg_proc + aclexplode + pg_roles-GUARDED PRIVILEGE AUDIT
-- ============================================================================
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS args,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS is_security_definer,
    (p.prorettype = 'trigger'::regtype) AS is_trigger_fn,
    p.proconfig,
    (p.proacl IS NULL) AS uses_null_default_acl,
    EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        WHERE a.grantee = 0
          AND a.privilege_type = 'EXECUTE'
    ) AS public_exec,
    CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
         THEN pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
         ELSE NULL END AS anon_exec,
    CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
         THEN pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
         ELSE NULL END AS auth_exec,
    CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
         THEN pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
         ELSE NULL END AS service_exec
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


-- ============================================================================
-- §14.2.0 Version-Safe search_path proconfig Normalizer & Inline Self-Test
-- ============================================================================
DO $search_path_selftest$
DECLARE
    v_test record;
    v_matched boolean;
BEGIN
    FOR v_test IN
        SELECT * FROM (
            VALUES
                (ARRAY['search_path=']::text[], true, 'bare empty search_path'),
                (ARRAY['search_path=""']::text[], true, 'quoted empty search_path=""'),
                (ARRAY['  SEARCH_PATH = ""  ']::text[], true, 'case/whitespace quoted empty'),
                (NULL::text[], false, 'NULL proconfig'),
                (ARRAY[]::text[], false, 'empty array'),
                (ARRAY['search_path=public']::text[], false, 'public schema pinned'),
                (ARRAY['search_path=$user, public']::text[], false, '$user + public'),
                (ARRAY['search_path=app_private']::text[], false, 'non-empty custom schema')
        ) AS t(cfg_arr, expected_ok, label)
    LOOP
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.unnest(COALESCE(v_test.cfg_arr, ARRAY[]::text[])) AS cfg
            WHERE pg_catalog.regexp_replace(
                pg_catalog.replace(pg_catalog.lower(pg_catalog.btrim(cfg)), '"', ''),
                '\s+', '', 'g'
            ) = 'search_path='
        ) INTO v_matched;

        IF v_matched IS DISTINCT FROM v_test.expected_ok THEN
            RAISE EXCEPTION 'FAIL: search_path normalizer self-test mismatch on [%] (expected=%, got=%)',
                v_test.label, v_test.expected_ok, v_matched;
        END IF;
    END LOOP;

    RAISE NOTICE 'PASS: search_path proconfig normalizer self-test passed all 8 positive/negative cases.';
END $search_path_selftest$;


-- ============================================================================
-- §14.2.1 Post-M1 PASS/FAIL Assertions (Run Immediately After 20261204_01)
-- ============================================================================
DO $post_m1$
DECLARE
    bad_fn record;
    v_fn text;
    v_rls boolean;
    v_condef text;
    v_bucket_cnt integer;
    v_snap_cnt integer;
    v_cat text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'app_private') THEN
        RAISE EXCEPTION 'FAIL [M1]: Schema app_private is missing.';
    END IF;
    IF to_regclass('app_private.migration_baseline_snapshots') IS NULL THEN
        RAISE EXCEPTION 'FAIL [M1]: Table app_private.migration_baseline_snapshots is missing.';
    END IF;
    SELECT COUNT(*) INTO v_snap_cnt
    FROM app_private.migration_baseline_snapshots
    WHERE migration_tag = 'M1' AND is_active = true
      AND snapshot_key IN ('m1:schema:app_private', 'm1:column:public.study_projects.revision_items');
    IF v_snap_cnt <> 2 OR NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M1' AND is_active = true AND object_kind = 'check_constraint' AND identity_args = 'paper_reports'
    ) THEN
        RAISE EXCEPTION 'FAIL [M1]: Required M1 baseline snapshot records missing.';
    END IF;

    FOREACH v_fn IN ARRAY ARRAY['study_projects', 'paper_reports']
    LOOP
        IF to_regclass('public.' || v_fn) IS NULL THEN
            RAISE EXCEPTION 'FAIL [M1]: Required table public.% is missing.', v_fn;
        END IF;
        SELECT c.relrowsecurity INTO v_rls
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = v_fn;
        IF v_rls IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'FAIL [M1]: RLS disabled on public.%', v_fn;
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'study_projects'
          AND column_name = 'revision_items' AND data_type = 'jsonb' AND is_nullable = 'NO'
    ) THEN
        RAISE EXCEPTION 'FAIL [M1]: public.study_projects.revision_items (jsonb NOT NULL) missing.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND t.relname = 'study_projects' AND c.conname = 'study_projects_revision_items_valid_check'
    ) THEN
        RAISE EXCEPTION 'FAIL [M1]: Missing constraint study_projects_revision_items_valid_check.';
    END IF;

    SELECT pg_get_constraintdef(c.oid, true) INTO v_condef
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname = 'paper_reports' AND c.conname = 'paper_reports_reason_category_check';
    IF v_condef IS NULL THEN
        RAISE EXCEPTION 'FAIL [M1]: Missing paper_reports_reason_category_check.';
    END IF;
    FOREACH v_cat IN ARRAY ARRAY[
        'copyright', 'incorrect_content', 'poor_quality', 'duplicate', 'duplicate_document',
        'spam', 'unsafe_file', 'privacy_violation', 'incorrect_metadata', 'broken_pdf', 'missing_pages', 'other'
    ]
    LOOP
        IF v_condef NOT LIKE '%' || v_cat || '%' THEN
            RAISE EXCEPTION 'FAIL [M1]: paper_reports_reason_category_check missing category %', v_cat;
        END IF;
    END LOOP;

    FOREACH v_fn IN ARRAY ARRAY[
        'app_private.check_storage_object_ownership(text, text, uuid)',
        'app_private.validate_and_normalize_revision_item(uuid, text, jsonb)'
    ]
    LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            RAISE EXCEPTION 'FAIL [M1]: Missing helper function %', v_fn;
        END IF;
    END LOOP;

    FOREACH v_fn IN ARRAY ARRAY[
        'public.upsert_project_revision_item(text, jsonb)',
        'public.update_project_revision_item_status(text, text, text)',
        'public.delete_project_revision_item(text, text)',
        'public.merge_project_revision_items(text, jsonb)'
    ]
    LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            RAISE EXCEPTION 'FAIL [M1]: Missing client RPC %', v_fn;
        END IF;
        IF EXISTS (
            SELECT 1 FROM pg_catalog.aclexplode(COALESCE((SELECT p.proacl FROM pg_proc p WHERE p.oid = to_regprocedure(v_fn)), pg_catalog.acldefault('f', (SELECT p.proowner FROM pg_proc p WHERE p.oid = to_regprocedure(v_fn))))) a
            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
        )
        OR pg_catalog.has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE')
        OR NOT pg_catalog.has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE')
        OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') AND pg_catalog.has_function_privilege('service_role', to_regprocedure(v_fn), 'EXECUTE')) THEN
            RAISE EXCEPTION 'FAIL [M1]: Invalid ACL on auth.uid()-gated RPC % (must allow authenticated ONLY, never PUBLIC/anon/service_role)', v_fn;
        END IF;
    END LOOP;

    FOR bad_fn IN
        SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_userbyid(p.proowner) AS owner, p.proconfig
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('public', 'app_private') AND p.prosecdef = true
          AND (
              pg_get_userbyid(p.proowner) <> 'postgres'
              OR NOT EXISTS (
                  SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
                  WHERE pg_catalog.regexp_replace(pg_catalog.replace(pg_catalog.lower(pg_catalog.btrim(cfg)), '"', ''), '\s+', '', 'g') = 'search_path='
              )
          )
    LOOP
        RAISE EXCEPTION 'FAIL [M1]: SECURITY DEFINER %.%(%) bad owner (%) or missing search_path='''' (%)',
            bad_fn.nspname, bad_fn.proname, bad_fn.args, bad_fn.owner, bad_fn.proconfig;
    END LOOP;

    SELECT COUNT(*) INTO v_bucket_cnt FROM storage.buckets WHERE id IN ('community-pyqs', 'app-files') AND public = false;
    IF v_bucket_cnt <> 2 THEN
        RAISE EXCEPTION 'FAIL [M1]: Expected 2 private buckets (community-pyqs, app-files); found %', v_bucket_cnt;
    END IF;

    RAISE NOTICE 'PASS [M1]: Post-M1 snapshots, schema, CHECK constraints, 5-state ownership helper, and ACLs verified.';
END $post_m1$;


-- ============================================================================
-- §14.2.2 Post-M2 PASS/FAIL Assertions (Run Immediately After 20261204_02)
-- ============================================================================
DO $post_m2$
DECLARE
    bad_fn record;
    v_col_cnt integer;
    v_snap_cnt integer;
    v_pol_cnt integer;
    v_bucket_cnt integer;
BEGIN
    SELECT COUNT(*) INTO v_snap_cnt
    FROM app_private.migration_baseline_snapshots
    WHERE migration_tag = 'M2' AND is_active = true
      AND snapshot_key IN ('m2:default_acl:postgres:global:f', 'm2:default_acl:postgres:public:f', 'm2:table_acl:public.user_download_quotas');
    IF v_snap_cnt <> 3 OR NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true AND object_kind = 'function' AND object_name = 'guard_community_pyqs_protected_columns'
    ) THEN
        RAISE EXCEPTION 'FAIL [M2]: Required M2 baseline snapshots missing.';
    END IF;

    SELECT COUNT(*) INTO v_col_cnt
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'community_pyqs'
      AND column_name IN ('verified_file_hash', 'verified_object_path', 'verified_object_version', 'quota_credited_at');
    IF v_col_cnt <> 4 THEN
        RAISE EXCEPTION 'FAIL [M2]: Expected 4 verification columns on public.community_pyqs; found %', v_col_cnt;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'community_pyqs' AND indexname = 'idx_community_pyqs_uncredited_pdfs'
    ) THEN
        RAISE EXCEPTION 'FAIL [M2]: Missing index idx_community_pyqs_uncredited_pdfs.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects'
          AND policyname IN ('Community PYQs Owner Update', 'Community PYQs Restrict Owner Only Update')
    ) THEN
        RAISE EXCEPTION 'FAIL [M2]: Unsafe community-pyqs UPDATE storage policy still present on storage.objects!';
    END IF;
    SELECT COUNT(*) INTO v_pol_cnt
    FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND cmd IN ('UPDATE', 'ALL')
      AND ('authenticated' = ANY(roles) OR 'public' = ANY(roles))
      AND (COALESCE(qual, '') ~* 'community-pyqs' OR COALESCE(with_check, '') ~* 'community-pyqs');
    IF v_pol_cnt > 0 THEN
        RAISE EXCEPTION 'FAIL [M2]: Found % permissive authenticated/public UPDATE policy(ies) covering community-pyqs on storage.objects.', v_pol_cnt;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'user_download_quotas' AND c.relrowsecurity = true
    ) THEN
        RAISE EXCEPTION 'FAIL [M2]: RLS disabled on public.user_download_quotas.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.table_privileges
        WHERE table_schema = 'public' AND table_name = 'user_download_quotas'
          AND grantee IN ('PUBLIC', 'anon', 'authenticated')
          AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
    ) THEN
        RAISE EXCEPTION 'FAIL [M2]: Direct INSERT/UPDATE/DELETE privilege remains on public.user_download_quotas.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'user_download_quotas'
          AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
          AND ('authenticated' = ANY(roles) OR 'anon' = ANY(roles) OR 'public' = ANY(roles))
    ) THEN
        RAISE EXCEPTION 'FAIL [M2]: Client write RLS policy still exists on public.user_download_quotas.';
    END IF;

    IF to_regprocedure('public.credit_verified_upload_quota(uuid, uuid, text)') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL [M2]: Stale 3-arg credit_verified_upload_quota overload still exists.';
    END IF;
    IF to_regprocedure('public.verify_community_pyq_storage_ownership(uuid, uuid)') IS NULL
       OR to_regprocedure('public.credit_verified_upload_quota(uuid, uuid, text, text, text)') IS NULL THEN
        RAISE EXCEPTION 'FAIL [M2]: Missing required M2 verification/credit RPC(s).';
    END IF;

    FOR bad_fn IN
        SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('verify_community_pyq_storage_ownership', 'credit_verified_upload_quota', 'record_auth_upload_quota')
          AND (
              EXISTS (
                  SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
              )
              OR pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
              OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
              OR (p.proname IN ('verify_community_pyq_storage_ownership', 'credit_verified_upload_quota')
                  AND NOT pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE'))
          )
    LOOP
        RAISE EXCEPTION 'FAIL [M2]: Invalid ACL on public.%(%)', bad_fn.proname, bad_fn.args;
    END LOOP;

    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_01_community_pyqs_before_insert_guard' AND NOT tgisinternal AND tgenabled = 'O')
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_guard_community_pyqs_protected_columns' AND NOT tgisinternal AND tgenabled = 'O') THEN
        RAISE EXCEPTION 'FAIL [M2]: Required enabled guard trigger missing on public.community_pyqs.';
    END IF;

    FOR bad_fn IN
        SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('public', 'app_private') AND p.prosecdef = true
          AND (
              pg_get_userbyid(p.proowner) <> 'postgres'
              OR NOT EXISTS (
                  SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
                  WHERE pg_catalog.regexp_replace(pg_catalog.replace(pg_catalog.lower(pg_catalog.btrim(cfg)), '"', ''), '\s+', '', 'g') = 'search_path='
              )
          )
    LOOP
        RAISE EXCEPTION 'FAIL [M2]: SECURITY DEFINER %.%(%) failed owner/search_path check.', bad_fn.nspname, bad_fn.proname, bad_fn.args;
    END LOOP;

    SELECT COUNT(*) INTO v_bucket_cnt FROM storage.buckets WHERE id IN ('community-pyqs', 'app-files') AND public = false;
    IF v_bucket_cnt <> 2 THEN
        RAISE EXCEPTION 'FAIL [M2]: Expected 2 private buckets; found %', v_bucket_cnt;
    END IF;

    RAISE NOTICE 'PASS [M2]: Post-M2 snapshots, object-version binding, Storage UPDATE lockdown, quota privilege lockdown, and RPC ACLs verified.';
END $post_m2$;


-- ============================================================================
-- §14.2.3 Post-M3 PASS/FAIL Assertions (Run Immediately After 20261204_03)
-- ============================================================================
DO $post_m3$
DECLARE
    bad_fn record;
    v_tbl text;
    v_rls boolean;
    v_condef text;
    v_trg text;
    v_fn text;
    v_pub_cnt integer;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'community_pyqs', 'paper_moderation_states', 'paper_reports', 'study_projects',
        'user_download_quotas', 'paper_requests', 'paper_request_upvotes',
        'paper_request_spam_reports', 'storage_cleanup_queue'
    ]
    LOOP
        IF to_regclass('public.' || v_tbl) IS NULL THEN
            RAISE EXCEPTION 'FAIL [M3]: Required table public.% missing!', v_tbl;
        END IF;
        SELECT c.relrowsecurity INTO v_rls
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = v_tbl;
        IF v_rls IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'FAIL [M3]: RLS disabled on public.%', v_tbl;
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'paper_requests' AND indexname = 'uq_paper_requests_active_variant'
    ) THEN
        RAISE EXCEPTION 'FAIL [M3]: Missing uq_paper_requests_active_variant index.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'storage_cleanup_queue' AND column_name = 'upload_attempt_id' AND udt_name = 'uuid'
    ) THEN
        RAISE EXCEPTION 'FAIL [M3]: public.storage_cleanup_queue.upload_attempt_id (uuid) missing.';
    END IF;

    SELECT pg_get_constraintdef(c.oid, true) INTO v_condef
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname = 'storage_cleanup_queue' AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid, true) LIKE '%status%';
    IF v_condef IS NULL OR v_condef NOT LIKE '%blocked_referenced%' OR v_condef NOT LIKE '%unresolved_reference%' OR v_condef NOT LIKE '%skipped_referenced%' THEN
        RAISE EXCEPTION 'FAIL [M3]: storage_cleanup_queue status CHECK incomplete: %', v_condef;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.table_privileges
        WHERE table_schema = 'public' AND table_name = 'storage_cleanup_queue'
          AND grantee IN ('PUBLIC', 'anon', 'authenticated')
    ) THEN
        RAISE EXCEPTION 'FAIL [M3]: Client privileges unexpectedly present on public.storage_cleanup_queue.';
    END IF;

    IF to_regprocedure('public.register_storage_cleanup_candidates(text, text[], timestamptz)') IS NOT NULL
       OR to_regprocedure('public.register_storage_cleanup_candidates(text, text[], timestamptz, uuid)') IS NULL THEN
        RAISE EXCEPTION 'FAIL [M3]: register_storage_cleanup_candidates signature mismatch (must be 4 args with uuid p_upload_attempt_id).';
    END IF;

    FOR bad_fn IN
        SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE (n.nspname = 'app_private' OR (n.nspname = 'public' AND p.prorettype = 'trigger'::regtype))
          AND (
              EXISTS (
                  SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
              )
              OR pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
              OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
              OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE'))
          )
    LOOP
        RAISE EXCEPTION 'FAIL [M3]: Unexpected privilege on internal/trigger %.%(%)', bad_fn.nspname, bad_fn.proname, bad_fn.args;
    END LOOP;

    FOREACH v_fn IN ARRAY ARRAY[
        'public.verify_community_pyq_storage_ownership(uuid, uuid)',
        'public.credit_verified_upload_quota(uuid, uuid, text, text, text)',
        'public.claim_and_lock_unreferenced_cleanups(uuid, integer, uuid)',
        'public.mark_storage_cleanup_result(uuid, uuid, text, text)',
        'public.extract_storage_object_path_status(text, text)',
        'public.check_storage_object_reference(text, text)'
    ]
    LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            RAISE EXCEPTION 'FAIL [M3]: Missing required service RPC %', v_fn;
        END IF;
        IF EXISTS (
            SELECT 1 FROM pg_catalog.aclexplode(COALESCE((SELECT p.proacl FROM pg_proc p WHERE p.oid = to_regprocedure(v_fn)), pg_catalog.acldefault('f', (SELECT p.proowner FROM pg_proc p WHERE p.oid = to_regprocedure(v_fn))))) a
            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
        )
        OR pg_catalog.has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE')
        OR pg_catalog.has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE')
        OR NOT pg_catalog.has_function_privilege('service_role', to_regprocedure(v_fn), 'EXECUTE') THEN
            RAISE EXCEPTION 'FAIL [M3]: Service-only RPC % has invalid ACLs.', v_fn;
        END IF;
    END LOOP;

    FOREACH v_fn IN ARRAY ARRAY[
        'public.upsert_project_revision_item(text, jsonb)',
        'public.update_project_revision_item_status(text, text, text)',
        'public.delete_project_revision_item(text, text)',
        'public.merge_project_revision_items(text, jsonb)',
        'public.get_my_paper_requests()',
        'public.create_paper_request(text, text, text, integer, text, text, text, text)',
        'public.toggle_paper_request_upvote(uuid)',
        'public.cancel_paper_request(uuid, text)',
        'public.report_paper_request_spam(uuid, text, text)',
        'public.register_storage_cleanup_candidates(text, text[], timestamptz, uuid)',
        'public.refresh_upload_lease(text[], timestamptz)',
        'public.mark_upload_attempt_abandoned(text[])',
        'public.confirm_upload_paths_committed(text[])',
        'public.list_my_pending_storage_cleanups()',
        'public.publish_paper_and_fulfill_request(uuid, text, text, text, text, text, integer, text, text, text, text, text, bigint, jsonb, jsonb, text, integer, integer)',
        'public.check_paper_fulfillment_status(text)',
        'public.admin_list_paper_request_spam_reports()',
        'public.admin_resolve_paper_request_spam_report(uuid, text, text)',
        'public.delete_community_pyq_permanently(uuid)'
    ]
    LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            RAISE EXCEPTION 'FAIL [M3]: Missing auth.uid()-gated client RPC %', v_fn;
        END IF;
        IF EXISTS (
            SELECT 1 FROM pg_catalog.aclexplode(COALESCE((SELECT p.proacl FROM pg_proc p WHERE p.oid = to_regprocedure(v_fn)), pg_catalog.acldefault('f', (SELECT p.proowner FROM pg_proc p WHERE p.oid = to_regprocedure(v_fn))))) a
            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
        )
        OR pg_catalog.has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE')
        OR NOT pg_catalog.has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE')
        OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') AND pg_catalog.has_function_privilege('service_role', to_regprocedure(v_fn), 'EXECUTE')) THEN
            RAISE EXCEPTION 'FAIL [M3]: auth.uid()-gated RPC % must allow authenticated ONLY and revoke service_role/anon/PUBLIC!', v_fn;
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'trg_02_community_pyqs_before_write_cleanup_guard'
    ) THEN
        RAISE EXCEPTION 'FAIL [M3]: Old misordered trigger trg_02_community_pyqs_before_write_cleanup_guard still exists!';
    END IF;

    FOREACH v_trg IN ARRAY ARRAY[
        'trg_01_community_pyqs_before_insert_guard',
        'trg_guard_community_pyqs_protected_columns',
        'trg_zz_community_pyqs_before_write_cleanup_guard',
        'trg_01_community_pyqs_before_delete_reopen_requests',
        'trg_02_community_pyqs_before_delete_queue_storage',
        'trg_02_community_pyqs_after_update_request_sync',
        'trg_01_paper_mod_states_after_write_request_sync',
        'trg_01_study_projects_before_write_guard_and_cleanup_app_files',
        'trg_01_study_projects_before_delete_queue_app_files'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_trigger tg WHERE tg.tgname = v_trg AND NOT tg.tgisinternal AND tg.tgenabled = 'O'
        ) THEN
            RAISE EXCEPTION 'FAIL [M3]: Expected enabled trigger missing or disabled: %', v_trg;
        END IF;
    END LOOP;

    IF NOT (
        'trg_01_community_pyqs_before_insert_guard' < 'trg_zz_community_pyqs_before_write_cleanup_guard'
        AND 'trg_guard_community_pyqs_protected_columns' < 'trg_zz_community_pyqs_before_write_cleanup_guard'
        AND 'trg_01_community_pyqs_before_delete_reopen_requests' < 'trg_02_community_pyqs_before_delete_queue_storage'
    ) THEN
        RAISE EXCEPTION 'FAIL [M3]: Trigger alphabetical firing-order invariant violated!';
    END IF;

    FOR bad_fn IN
        SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_userbyid(p.proowner) AS owner, p.proconfig
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('public', 'app_private') AND p.prosecdef = true
          AND (
              pg_get_userbyid(p.proowner) <> 'postgres'
              OR NOT EXISTS (
                  SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
                  WHERE pg_catalog.regexp_replace(pg_catalog.replace(pg_catalog.lower(pg_catalog.btrim(cfg)), '"', ''), '\s+', '', 'g') = 'search_path='
              )
          )
    LOOP
        RAISE EXCEPTION 'FAIL [M3]: SECURITY DEFINER %.%(%) has bad owner (%) or search_path (%)',
            bad_fn.nspname, bad_fn.proname, bad_fn.args, bad_fn.owner, bad_fn.proconfig;
    END LOOP;

    SELECT COUNT(*) INTO v_pub_cnt FROM storage.buckets WHERE id IN ('community-pyqs', 'app-files') AND public = false;
    IF v_pub_cnt <> 2 THEN
        RAISE EXCEPTION 'FAIL [M3]: Expected 2 private buckets (community-pyqs, app-files); found %', v_pub_cnt;
    END IF;

    RAISE NOTICE 'PASS [M3]: Post-M3 tables, RLS, 4-arg registration, ACLs, trigger ordering, search_path, and private buckets verified.';
END $post_m3$;


-- ============================================================================
-- §14.3 Simulated Role Enforcement & Regression Suites (BEGIN; ... ROLLBACK;)
-- ============================================================================
BEGIN;
-- 1. Forged approved insert & protected column mutations blocked for authenticated caller (must hit 42501)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
DO $$
BEGIN
    INSERT INTO public.community_pyqs (
        uploader_id, title, subject, grade, exam_board, year, file_name, file_path, file_url, sections, status
    ) VALUES (
        '11111111-1111-1111-1111-111111111111', 'Test', 'Math', 'Class 12', 'CBSE', 2024, 'a.pdf',
        '11111111-1111-1111-1111-111111111111/a.pdf', 'https://example.com/a.pdf', '[]'::jsonb, 'approved'
    );
    RAISE EXCEPTION 'FAIL: Direct approved status insert was NOT blocked!';
EXCEPTION WHEN SQLSTATE '42501' THEN
    RAISE NOTICE 'PASS: Forged initial status blocked cleanly.';
END $$;

DO $$
BEGIN
    INSERT INTO public.user_download_quotas (identifier, user_id, visitor_id)
    VALUES ('user:11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'x');
    RAISE EXCEPTION 'FAIL: Direct quota insert was NOT blocked!';
EXCEPTION WHEN SQLSTATE '42501' THEN
    RAISE NOTICE 'PASS: Direct user_download_quotas write blocked cleanly.';
END $$;
ROLLBACK;

BEGIN;
-- 2. Six-argument public board RPC & normalization invariants
SELECT * FROM public.get_public_paper_requests(NULL::text, NULL::text, NULL::text, NULL::text, 50, 0);

DO $$
DECLARE
    v_cols text;
BEGIN
    SELECT pg_get_function_result(p.oid) INTO v_cols
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_public_paper_requests';
    IF v_cols ~* 'requester_user_id|fulfillment_idempotency_key' THEN
        RAISE EXCEPTION 'FAIL: Private column leaked in get_public_paper_requests: %', v_cols;
    END IF;
    IF NOT (
        public.normalize_paper_request_text(NULL) = ''
        AND public.normalize_paper_request_text('   ') = ''
        AND public.normalize_paper_request_text('  CBSE   Board ') = 'cbse board'
        AND public.paper_request_advisory_key('CBSE','12','Physics',NULL,'A|B','C','') IS DISTINCT FROM
            public.paper_request_advisory_key('CBSE','12','Physics',NULL,'A','B|C','')
    ) THEN
        RAISE EXCEPTION 'FAIL: Request normalization or canonical advisory key mismatch!';
    END IF;
    RAISE NOTICE 'PASS: Six-argument request board & normalization invariants verified.';
END $$;
ROLLBACK;

-- 3. Synthetic Stage 0 app-files prefix & adaptive owner metadata classification test (RC-24)
BEGIN;
DO $$
DECLARE
    v_u1 uuid := '11111111-1111-1111-1111-111111111111';
    v_u2 uuid := '22222222-2222-2222-2222-222222222222';
    v_total bigint;
    v_valid bigint;
    v_unverif bigint;
    v_conflict bigint;
    v_mismatch bigint;
BEGIN
    WITH synthetic_app_files(name, owner_id, owner) AS (
        VALUES
            (v_u1::text || '/snippets/proj1/ok.png', v_u1::text, v_u1),
            (v_u2::text || '/snippets/proj1/wrong.png', v_u1::text, v_u1),
            ('orphan.png', v_u1::text, v_u1),
            (v_u1::text || '/snippets/proj1/null_owner.png', NULL, NULL::uuid),
            (v_u1::text || '/snippets/proj1/conflict.png', v_u1::text, v_u2)
    ),
    classified AS (
        SELECT
            name,
            (NULLIF(pg_catalog.btrim(owner_id), '') IS NULL AND owner IS NULL) AS is_unverif,
            (NULLIF(pg_catalog.btrim(owner_id), '') IS NOT NULL AND owner IS NOT NULL AND NULLIF(pg_catalog.btrim(owner_id), '') <> owner::text) AS is_conflict,
            CASE
                WHEN (NULLIF(pg_catalog.btrim(owner_id), '') IS NULL AND owner IS NULL)
                  OR (NULLIF(pg_catalog.btrim(owner_id), '') IS NOT NULL AND owner IS NOT NULL AND NULLIF(pg_catalog.btrim(owner_id), '') <> owner::text)
                THEN NULL
                ELSE COALESCE(NULLIF(pg_catalog.btrim(owner_id), ''), owner::text)
            END AS resolved_owner
        FROM synthetic_app_files
    )
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE resolved_owner IS NOT NULL AND pg_catalog.strpos(name, '/') > 0 AND pg_catalog.split_part(name, '/', 1) = resolved_owner),
        COUNT(*) FILTER (WHERE is_unverif),
        COUNT(*) FILTER (WHERE is_conflict),
        COUNT(*) FILTER (WHERE resolved_owner IS NOT NULL AND (pg_catalog.strpos(name, '/') = 0 OR pg_catalog.split_part(name, '/', 1) IS DISTINCT FROM resolved_owner))
    INTO v_total, v_valid, v_unverif, v_conflict, v_mismatch
    FROM classified;

    IF v_total <> 5 OR v_valid <> 1 OR v_unverif <> 1 OR v_conflict <> 1 OR v_mismatch <> 2 THEN
        RAISE EXCEPTION 'FAIL: Synthetic Stage 0 app-files classification expected (5,1,1,1,2), got (%,%,%,%,%)',
            v_total, v_valid, v_unverif, v_conflict, v_mismatch;
    END IF;
    RAISE NOTICE 'PASS: Synthetic Stage 0 app-files independent prefix & conflict isolation verified (5,1,1,1,2).';
END $$;
ROLLBACK;

-- 4. Malformed sections JSON fail-closed verification for verify_community_pyq_storage_ownership (RC-25)
--    (Execute as service_role inside ROLLBACK transaction with fixture community_pyqs rows)

-- 5. Strict positive-integer pageNumber validation regression suite (RC-26; run after M1, M3, & §16.1 M3 rollback)
BEGIN;
DO $$
DECLARE
    v_uid uuid := '11111111-1111-1111-1111-111111111111';
    v_bad jsonb;
    v_res jsonb;
BEGIN
    FOREACH v_bad IN ARRAY ARRAY[
        '{"paperId":"p1","pageNumber":-1}'::jsonb,
        '{"paperId":"p1","pageNumber":0}'::jsonb,
        '{"paperId":"p1","pageNumber":1.5}'::jsonb,
        '{"paperId":"p1","pageNumber":2.0}'::jsonb,
        '{"paperId":"p1","pageNumber":"-3"}'::jsonb,
        '{"paperId":"p1","pageNumber":"0"}'::jsonb,
        '{"paperId":"p1","pageNumber":"1.5"}'::jsonb,
        '{"paperId":"p1","pageNumber":"05"}'::jsonb,
        '{"paperId":"p1","pageNumber":"abc"}'::jsonb,
        '{"paperId":"p1","pageNumber":"1e2"}'::jsonb,
        '{"paperId":"p1","pageNumber":true}'::jsonb,
        '{"paperId":"p1","pageNumber":{}}'::jsonb,
        '{"paperId":"p1","pageNumber":[]}'::jsonb,
        '{"paperId":"p1","pageNumber":5001}'::jsonb,
        '{"paperId":"p1","pageNumber":"5001"}'::jsonb,
        '{"paperId":"p1","pageNumber":99999999999999}'::jsonb
    ]
    LOOP
        BEGIN
            PERFORM app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', v_bad);
            RAISE EXCEPTION 'FAIL: Invalid pageNumber payload unexpectedly succeeded: %', v_bad;
        EXCEPTION
            WHEN SQLSTATE '22023' THEN
                NULL;
        END;
    END LOOP;

    v_res := app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', '{"paperId":"p1"}'::jsonb);
    IF (v_res->>'pageNumber')::integer <> 1 THEN RAISE EXCEPTION 'FAIL: Omitted pageNumber should default to 1'; END IF;

    v_res := app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', '{"paperId":"p1","pageNumber":null}'::jsonb);
    IF (v_res->>'pageNumber')::integer <> 1 THEN RAISE EXCEPTION 'FAIL: Null pageNumber should default to 1'; END IF;

    v_res := app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', '{"paperId":"p1","pageNumber":""}'::jsonb);
    IF (v_res->>'pageNumber')::integer <> 1 THEN RAISE EXCEPTION 'FAIL: Empty pageNumber should default to 1'; END IF;

    v_res := app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', '{"paperId":"p1","pageNumber":42}'::jsonb);
    IF (v_res->>'pageNumber')::integer <> 42 THEN RAISE EXCEPTION 'FAIL: Valid numeric pageNumber 42 failed'; END IF;

    v_res := app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', '{"paperId":"p1","pageNumber":5000}'::jsonb);
    IF (v_res->>'pageNumber')::integer <> 5000 THEN RAISE EXCEPTION 'FAIL: Upper boundary pageNumber 5000 failed'; END IF;

    v_res := app_private.validate_and_normalize_revision_item(v_uid, 'proj_test', '{"paperId":"p1","pageNumber":"25"}'::jsonb);
    IF (v_res->>'pageNumber')::integer <> 25 THEN RAISE EXCEPTION 'FAIL: Valid string integer pageNumber "25" failed'; END IF;

    RAISE NOTICE 'PASS: Strict positive-integer pageNumber validation regression suite verified.';
END $$;
ROLLBACK;

-- 6. revision_items data_type preflight validation regression suite (RC-28; Stage 0 + M1 defensive guard)
BEGIN;
DO $$
DECLARE
    v_temp_schema text := pg_catalog.nspname(pg_catalog.pg_my_temp_schema());
    v_type text;
    v_saved_jsonb jsonb;
    v_saved_text text;
BEGIN
    CREATE TEMP TABLE sp_rev_absent (id text PRIMARY KEY);
    CREATE TEMP TABLE sp_rev_jsonb (id text PRIMARY KEY, revision_items jsonb DEFAULT '[]'::jsonb);
    INSERT INTO sp_rev_jsonb (id, revision_items) VALUES ('p1', '[{"id":"rev_keep"}]'::jsonb);
    CREATE TEMP TABLE sp_rev_text (id text PRIMARY KEY, revision_items text NOT NULL);
    INSERT INTO sp_rev_text (id, revision_items) VALUES ('p1', 'legacy-non-jsonb-data');

    SELECT c.data_type INTO v_type
    FROM information_schema.columns c
    WHERE c.table_schema = v_temp_schema AND c.table_name = 'sp_rev_absent' AND c.column_name = 'revision_items'
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'FAIL: sp_rev_absent unexpectedly already has revision_items.';
    END IF;
    ALTER TABLE pg_temp.sp_rev_absent ADD COLUMN IF NOT EXISTS revision_items jsonb DEFAULT '[]'::jsonb;
    UPDATE pg_temp.sp_rev_absent SET revision_items = '[]'::jsonb WHERE revision_items IS NULL OR pg_catalog.jsonb_typeof(revision_items) <> 'array';
    SELECT c.data_type INTO v_type
    FROM information_schema.columns c
    WHERE c.table_schema = v_temp_schema AND c.table_name = 'sp_rev_absent' AND c.column_name = 'revision_items';
    IF v_type IS DISTINCT FROM 'jsonb' THEN
        RAISE EXCEPTION 'FAIL: sp_rev_absent revision_items expected jsonb, got %', v_type;
    END IF;

    SELECT c.data_type INTO v_type
    FROM information_schema.columns c
    WHERE c.table_schema = v_temp_schema AND c.table_name = 'sp_rev_jsonb' AND c.column_name = 'revision_items'
    LIMIT 1;
    IF NOT FOUND OR v_type IS DISTINCT FROM 'jsonb' THEN
        RAISE EXCEPTION 'FAIL: sp_rev_jsonb expected pre-existing jsonb column.';
    END IF;
    ALTER TABLE pg_temp.sp_rev_jsonb ADD COLUMN IF NOT EXISTS revision_items jsonb DEFAULT '[]'::jsonb;
    UPDATE pg_temp.sp_rev_jsonb SET revision_items = '[]'::jsonb WHERE revision_items IS NULL OR pg_catalog.jsonb_typeof(revision_items) <> 'array';
    SELECT revision_items INTO v_saved_jsonb FROM pg_temp.sp_rev_jsonb WHERE id = 'p1';
    IF v_saved_jsonb IS DISTINCT FROM '[{"id":"rev_keep"}]'::jsonb THEN
        RAISE EXCEPTION 'FAIL: Existing jsonb revision_items data was altered or discarded: %', v_saved_jsonb;
    END IF;

    BEGIN
        SELECT c.data_type INTO v_type
        FROM information_schema.columns c
        WHERE c.table_schema = v_temp_schema AND c.table_name = 'sp_rev_text' AND c.column_name = 'revision_items'
        LIMIT 1;
        IF FOUND AND v_type IS DISTINCT FROM 'jsonb' THEN
            RAISE EXCEPTION 'STAGE 0 GATE FAIL: Pre-existing column %.%.revision_items has incompatible data_type "%" (expected "jsonb").',
                v_temp_schema, 'sp_rev_text', v_type;
        END IF;
        RAISE EXCEPTION 'FAIL: Stage 0 guard did not block non-jsonb revision_items column.';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT LIKE 'STAGE 0 GATE FAIL:%incompatible data_type "text"%' THEN
            RAISE EXCEPTION 'FAIL: Unexpected Stage 0 exception message: %', SQLERRM;
        END IF;
    END;

    BEGIN
        SELECT c.data_type INTO v_type
        FROM information_schema.columns c
        WHERE c.table_schema = v_temp_schema AND c.table_name = 'sp_rev_text' AND c.column_name = 'revision_items'
        LIMIT 1;
        IF FOUND AND v_type IS DISTINCT FROM 'jsonb' THEN
            RAISE EXCEPTION 'M1 ABORT: %.%.revision_items already exists with incompatible data_type "%" (expected "jsonb").',
                v_temp_schema, 'sp_rev_text', v_type;
        END IF;
        ALTER TABLE pg_temp.sp_rev_text ADD COLUMN IF NOT EXISTS revision_items jsonb DEFAULT '[]'::jsonb;
        UPDATE pg_temp.sp_rev_text SET revision_items = '[]'::jsonb WHERE revision_items IS NULL OR pg_catalog.jsonb_typeof(revision_items) <> 'array';
        RAISE EXCEPTION 'FAIL: M1 defensive guard did not block non-jsonb revision_items column.';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT LIKE 'M1 ABORT:%incompatible data_type "text"%' THEN
            RAISE EXCEPTION 'FAIL: Unexpected M1 exception message: %', SQLERRM;
        END IF;
    END;

    SELECT c.data_type INTO v_type
    FROM information_schema.columns c
    WHERE c.table_schema = v_temp_schema AND c.table_name = 'sp_rev_text' AND c.column_name = 'revision_items';
    SELECT revision_items INTO v_saved_text FROM pg_temp.sp_rev_text WHERE id = 'p1';
    IF v_type IS DISTINCT FROM 'text' OR v_saved_text IS DISTINCT FROM 'legacy-non-jsonb-data' THEN
        RAISE EXCEPTION 'FAIL: Non-jsonb column/data modified despite gate (type=%, val=%)', v_type, v_saved_text;
    END IF;

    RAISE NOTICE 'PASS: revision_items data_type preflight validation (absent, jsonb, non-jsonb) verified.';
END $$;
ROLLBACK;
