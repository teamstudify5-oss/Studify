-- ============================================================================
-- MIGRATION M2: SERVER-SIDE QUOTA HASH & OBJECT-VERSION BINDING, WRITE LOCKDOWN,
-- STORAGE OBJECT IMMUTABILITY & EXHAUSTIVE BEFORE INSERT GUARD
-- Dependencies: M1 (app_private.migration_baseline_snapshots & 5-state ownership) + 20261119
-- ============================================================================
BEGIN;

-- 0. Persist live pre-M2 ACLs, global + public pg_default_acl, user_download_quotas policies,
--    storage.objects UPDATE policies, and 20261119 function DDL BEFORE mutating privileges
CREATE TABLE IF NOT EXISTS app_private.migration_baseline_snapshots (
    snapshot_key text PRIMARY KEY,
    migration_tag text NOT NULL,
    migration_run_id uuid NOT NULL,
    snapshot_scope text NOT NULL,
    object_kind text NOT NULL CHECK (
        object_kind IN ('schema', 'column', 'check_constraint', 'function', 'default_acl', 'table_acl', 'rls_policy')
    ),
    object_schema text NOT NULL,
    object_name text NOT NULL,
    identity_args text,
    owner_name text,
    catalog_row_existed boolean NOT NULL DEFAULT true,
    raw_acl aclitem[],
    constraint_def text,
    column_type text,
    column_default text,
    column_nullable boolean,
    policy_cmd text,
    policy_roles name[],
    policy_qual text,
    policy_with_check text,
    policy_permissive boolean,
    function_ddl text,
    is_active boolean NOT NULL DEFAULT true,
    captured_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
REVOKE ALL ON TABLE app_private.migration_baseline_snapshots FROM PUBLIC, anon, authenticated, service_role;

DO $m2_snap$
DECLARE
    v_run_id uuid := pg_catalog.gen_random_uuid();
    v_has_active_m2 boolean;
    v_post_m2_exists boolean;
    fn_rec record;
    pol_rec record;
    v_rel_acl aclitem[];
    v_rel_owner text;
    v_def_acl aclitem[];
    v_def_found boolean := false;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true
    ) INTO v_has_active_m2;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'community_pyqs'
          AND column_name IN ('verified_file_hash', 'verified_object_path', 'verified_object_version', 'quota_credited_at')
    ) OR EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'credit_verified_upload_quota'
    ) INTO v_post_m2_exists;

    -- Prevent partial/post-M2 re-runs from overwriting baseline with post-M2 state
    IF NOT v_has_active_m2 AND v_post_m2_exists THEN
        RAISE EXCEPTION 'Post-M2 columns or RPCs already exist without an active M2 baseline snapshot; aborting to avoid baseline drift.';
    END IF;

    IF NOT v_has_active_m2 THEN
        -- A1. Pre-M2 GLOBAL pg_default_acl (defaclnamespace = 0) for functions created by postgres
        v_def_acl := NULL;
        SELECT d.defaclacl INTO v_def_acl
        FROM pg_default_acl d
        JOIN pg_roles r ON r.oid = d.defaclrole
        WHERE r.rolname = 'postgres' AND d.defaclnamespace = 0 AND d.defaclobjtype = 'f'
        LIMIT 1;
        v_def_found := FOUND;

        INSERT INTO app_private.migration_baseline_snapshots (
            snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
            object_schema, object_name, owner_name, catalog_row_existed, raw_acl
        )
        VALUES (
            'm2:default_acl:postgres:global:f', 'M2', v_run_id, 'pre_m2_default_acl', 'default_acl',
            'global', 'FUNCTIONS', 'postgres', v_def_found, v_def_acl
        )
        ON CONFLICT (snapshot_key) DO NOTHING;

        -- A2. Pre-M2 schema-specific pg_default_acl (public) for functions created by postgres
        v_def_acl := NULL;
        SELECT d.defaclacl INTO v_def_acl
        FROM pg_default_acl d
        JOIN pg_roles r ON r.oid = d.defaclrole
        JOIN pg_namespace n ON n.oid = d.defaclnamespace
        WHERE r.rolname = 'postgres' AND n.nspname = 'public' AND d.defaclobjtype = 'f'
        LIMIT 1;
        v_def_found := FOUND;

        INSERT INTO app_private.migration_baseline_snapshots (
            snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
            object_schema, object_name, owner_name, catalog_row_existed, raw_acl
        )
        VALUES (
            'm2:default_acl:postgres:public:f', 'M2', v_run_id, 'pre_m2_default_acl', 'default_acl',
            'public', 'FUNCTIONS', 'postgres', v_def_found, v_def_acl
        )
        ON CONFLICT (snapshot_key) DO NOTHING;

        -- B. Pre-M2 ACL & policies on public.user_download_quotas (handles OID 0 = PUBLIC safely)
        SELECT pg_get_userbyid(c.relowner), c.relacl INTO v_rel_owner, v_rel_acl
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'user_download_quotas';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Required table public.user_download_quotas missing before M2.';
        END IF;

        INSERT INTO app_private.migration_baseline_snapshots (
            snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
            object_schema, object_name, owner_name, catalog_row_existed, raw_acl
        )
        VALUES (
            'm2:table_acl:public.user_download_quotas', 'M2', v_run_id, 'pre_m2_table_acl', 'table_acl',
            'public', 'user_download_quotas', v_rel_owner, true, v_rel_acl
        )
        ON CONFLICT (snapshot_key) DO NOTHING;

        FOR pol_rec IN
            SELECT p.polname,
                   CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
                   p.polpermissive,
                   CASE
                       WHEN COALESCE(pg_catalog.array_length(p.polroles, 1), 0) = 0 THEN ARRAY['public']::name[]
                       ELSE COALESCE(
                           (
                               SELECT pg_catalog.array_agg(
                                   CASE WHEN u.role_oid = 0::oid THEN 'public'::name ELSE r.rolname END
                                   ORDER BY u.ord
                               )
                               FROM pg_catalog.unnest(p.polroles) WITH ORDINALITY AS u(role_oid, ord)
                               LEFT JOIN pg_roles r ON r.oid = u.role_oid
                           ),
                           ARRAY['public']::name[]
                       )
                   END AS roles,
                   pg_get_expr(p.polqual, p.polrelid) AS qual,
                   pg_get_expr(p.polwithcheck, p.polrelid) AS with_check
            FROM pg_policy p
            JOIN pg_class c ON c.oid = p.polrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = 'user_download_quotas'
        LOOP
            IF EXISTS (
                SELECT 1 FROM pg_catalog.unnest(pol_rec.roles) rname WHERE rname IS NULL
            ) THEN
                RAISE EXCEPTION 'Unresolvable role OID in pg_policy % on public.user_download_quotas.', pol_rec.polname;
            END IF;

            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, catalog_row_existed,
                policy_cmd, policy_roles, policy_qual, policy_with_check, policy_permissive
            )
            VALUES (
                'm2:rls_policy:public.user_download_quotas:' || pol_rec.polname, 'M2', v_run_id, 'pre_m2_rls_policy', 'rls_policy',
                'public', pol_rec.polname, 'user_download_quotas', true,
                pol_rec.cmd, pol_rec.roles, pol_rec.qual, pol_rec.with_check, pol_rec.polpermissive
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END LOOP;

        -- C. Capture pre-M2 storage.objects UPDATE policies for community-pyqs dropped in Step 2b
        FOR pol_rec IN
            SELECT p.polname,
                   CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
                   p.polpermissive,
                   CASE
                       WHEN COALESCE(pg_catalog.array_length(p.polroles, 1), 0) = 0 THEN ARRAY['public']::name[]
                       ELSE COALESCE(
                           (
                               SELECT pg_catalog.array_agg(
                                   CASE WHEN u.role_oid = 0::oid THEN 'public'::name ELSE r.rolname END
                                   ORDER BY u.ord
                               )
                               FROM pg_catalog.unnest(p.polroles) WITH ORDINALITY AS u(role_oid, ord)
                               LEFT JOIN pg_roles r ON r.oid = u.role_oid
                           ),
                           ARRAY['public']::name[]
                       )
                   END AS roles,
                   pg_get_expr(p.polqual, p.polrelid) AS qual,
                   pg_get_expr(p.polwithcheck, p.polrelid) AS with_check
            FROM pg_policy p
            JOIN pg_class c ON c.oid = p.polrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'storage'
              AND c.relname = 'objects'
              AND p.polname IN ('Community PYQs Owner Update', 'Community PYQs Restrict Owner Only Update')
        LOOP
            IF EXISTS (
                SELECT 1 FROM pg_catalog.unnest(pol_rec.roles) rname WHERE rname IS NULL
            ) THEN
                RAISE EXCEPTION 'Unresolvable role OID in pg_policy % on storage.objects.', pol_rec.polname;
            END IF;

            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, catalog_row_existed,
                policy_cmd, policy_roles, policy_qual, policy_with_check, policy_permissive
            )
            VALUES (
                'm2:rls_policy:storage.objects:' || pol_rec.polname, 'M2', v_run_id, 'pre_m2_storage_policy', 'rls_policy',
                'storage', pol_rec.polname, 'objects', true,
                pol_rec.cmd, pol_rec.roles, pol_rec.qual, pol_rec.with_check, pol_rec.polpermissive
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END LOOP;

        -- D. Pre-M2 function ACLs & definitions for record_auth_upload_quota (all overloads) and 20261119 PYQ mutation guards
        FOR fn_rec IN
            SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args,
                   pg_get_userbyid(p.proowner) AS owner_name, p.proacl, pg_get_functiondef(p.oid) AS ddl
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE (n.nspname = 'public' AND p.proname IN ('record_auth_upload_quota', 'guard_community_pyqs_protected_columns', 'community_pyqs_before_insert_guard'))
               OR (n.nspname = 'app_private' AND p.proname IN ('begin_internal_pyq_mutation', 'verify_internal_pyq_mutation'))
        LOOP
            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, owner_name, catalog_row_existed, raw_acl, function_ddl
            )
            VALUES (
                'm2:function:' || fn_rec.nspname || '.' || fn_rec.proname || '(' || fn_rec.args || ')',
                'M2', v_run_id, 'pre_m2_function', 'function',
                fn_rec.nspname, fn_rec.proname, fn_rec.args, fn_rec.owner_name, true, fn_rec.proacl, fn_rec.ddl
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END LOOP;

        IF NOT EXISTS (
            SELECT 1 FROM app_private.migration_baseline_snapshots
            WHERE migration_tag = 'M2' AND is_active = true
              AND object_kind = 'function' AND object_name = 'guard_community_pyqs_protected_columns'
        ) THEN
            RAISE EXCEPTION 'Missing baseline function public.guard_community_pyqs_protected_columns() before M2.';
        END IF;
    END IF;
END $m2_snap$;

-- 1. Forward-looking default privilege hardening for functions created by postgres
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 2. Extend public.community_pyqs for verified PDF hash + exact Storage object path & version binding
ALTER TABLE public.community_pyqs
    ADD COLUMN IF NOT EXISTS verified_file_hash text,
    ADD COLUMN IF NOT EXISTS verified_object_path text,
    ADD COLUMN IF NOT EXISTS verified_object_version text,
    ADD COLUMN IF NOT EXISTS quota_credited_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_community_pyqs_uncredited_pdfs
ON public.community_pyqs (uploader_id, created_at DESC)
WHERE quota_credited_at IS NULL;

-- 2b. Enforce Storage object immutability for ordinary community-pyqs uploaders (no in-place overwrite after upload)
--     Exact policies were captured in M2 Step 0 above for full restoration on rollback.
DROP POLICY IF EXISTS "Community PYQs Owner Update" ON storage.objects;
DROP POLICY IF EXISTS "Community PYQs Restrict Owner Only Update" ON storage.objects;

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

    -- Always force server-managed counters, moderation flags, and verified quota attestations on insert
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
    NEW.verified_object_path := NULL;
    NEW.verified_object_version := NULL;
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

-- 5. Refresh protected-column trigger preserving 20261119 rules + locking verified quota attestations
--    + Admin Replacement Policy (preserving OLD.quota_credited_at while auto-clearing stale hash/path/version)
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
    v_quota_fields_touched boolean := false;
BEGIN
    IF v_jwt_role = 'service_role' THEN
        RETURN NEW;
    END IF;

    v_quota_fields_touched := (
        NEW.verified_file_hash IS DISTINCT FROM OLD.verified_file_hash
        OR NEW.verified_object_path IS DISTINCT FROM OLD.verified_object_path
        OR NEW.verified_object_version IS DISTINCT FROM OLD.verified_object_version
        OR NEW.quota_credited_at IS DISTINCT FROM OLD.quota_credited_at
    );

    IF v_internal_op = 'quota_credit' THEN
        IF OLD.quota_credited_at IS NOT NULL THEN
            RAISE EXCEPTION 'Paper quota credit is already finalized.' USING ERRCODE = '42501';
        END IF;
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.file_path IS DISTINCT FROM OLD.file_path
           OR NEW.file_url IS DISTINCT FROM OLD.file_url
           OR NEW.file_name IS DISTINCT FROM OLD.file_name
           OR NEW.sections IS DISTINCT FROM OLD.sections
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

    IF v_caller_uid IS NOT NULL THEN
        v_is_admin := public.is_admin(v_caller_uid);
    END IF;

    -- Verified quota fields may NEVER be edited manually by any non-quota_credit operation.
    IF v_quota_fields_touched THEN
        RAISE EXCEPTION 'Verified quota hash, object, and version fields may only be written by server verification.' USING ERRCODE = '42501';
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

    IF v_internal_op IN ('admin_remove', 'admin_restore') THEN
        IF NOT v_is_admin THEN
            RAISE EXCEPTION 'Administrator privileges required for moderation state change.' USING ERRCODE = '42501';
        END IF;
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.views_count IS DISTINCT FROM OLD.views_count
           OR NEW.downloads_count IS DISTINCT FROM OLD.downloads_count OR NEW.rating IS DISTINCT FROM OLD.rating
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
            RAISE EXCEPTION 'Unauthorized ownership/counter mutation during moderation operation.' USING ERRCODE = '42501';
        END IF;
        IF NEW.file_path IS DISTINCT FROM OLD.file_path AND OLD.quota_credited_at IS NOT NULL THEN
            NEW.quota_credited_at := OLD.quota_credited_at;
            NEW.verified_file_hash := NULL;
            NEW.verified_object_path := NULL;
            NEW.verified_object_version := NULL;
        END IF;
        RETURN NEW;
    END IF;

    IF v_is_admin THEN
        IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id THEN
            RAISE EXCEPTION 'Cannot change paper uploader_id.' USING ERRCODE = '42501';
        END IF;
        -- Post-credit Admin File-Replacement Policy: preserve quota_credited_at (blocks double credit)
        -- while clearing stale file hash/object/version attestations from the replaced PDF.
        IF NEW.file_path IS DISTINCT FROM OLD.file_path AND OLD.quota_credited_at IS NOT NULL THEN
            NEW.quota_credited_at := OLD.quota_credited_at;
            NEW.verified_file_hash := NULL;
            NEW.verified_object_path := NULL;
            NEW.verified_object_version := NULL;
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.uploader_id IS DISTINCT FROM OLD.uploader_id THEN
        RAISE EXCEPTION 'Cannot change paper uploader_id.' USING ERRCODE = '42501';
    END IF;
    IF NEW.file_path IS DISTINCT FROM OLD.file_path
       OR NEW.file_url IS DISTINCT FROM OLD.file_url
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
    THEN
        RAISE EXCEPTION 'Storage file references cannot be altered directly after upload.' USING ERRCODE = '42501';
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

-- 7. Service-role-only pre-download Storage ownership & object-version verification RPC
--    Enforces ownership/bucket/prefix/path checks AND extracts canonical objectVersion BEFORE download.
CREATE OR REPLACE FUNCTION public.verify_community_pyq_storage_ownership(
    p_user_id uuid,
    p_paper_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_paper public.community_pyqs%ROWTYPE;
    v_sections_json jsonb;
    v_sec jsonb;
    v_is_img_type text;
    v_is_img_text text;
    v_is_image boolean := false;
    v_raw_path text;
    v_clean_path text;
    v_url_path text;
    v_own_status text;
    v_object_version text;
BEGIN
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.' USING ERRCODE = '42501';
    END IF;
    IF p_user_id IS NULL OR p_paper_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 400, 'reason', 'Missing paper or user identifier.');
    END IF;

    SELECT * INTO v_paper
    FROM public.community_pyqs
    WHERE id = p_paper_id;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 404, 'reason', 'Paper record not found.');
    END IF;

    IF v_paper.uploader_id IS DISTINCT FROM p_user_id THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Forbidden: not paper uploader.');
    END IF;

    -- Safely parse and validate sections JSON before evaluating isImageBased (RC-25 fail-closed)
    BEGIN
        v_sections_json := v_paper.sections::jsonb;
    EXCEPTION WHEN OTHERS THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Paper sections metadata contains invalid JSON.');
    END;

    IF v_sections_json IS NOT NULL AND pg_catalog.jsonb_typeof(v_sections_json) <> 'null' THEN
        IF pg_catalog.jsonb_typeof(v_sections_json) <> 'array' THEN
            RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Paper sections metadata must be a JSON array.');
        END IF;

        FOR v_sec IN SELECT elem FROM pg_catalog.jsonb_array_elements(v_sections_json) AS elem LOOP
            IF v_sec IS NULL OR pg_catalog.jsonb_typeof(v_sec) <> 'object' THEN
                RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Paper sections entries must be JSON objects.');
            END IF;

            IF v_sec ? 'isImageBased' AND pg_catalog.jsonb_typeof(v_sec->'isImageBased') <> 'null' THEN
                v_is_img_type := pg_catalog.jsonb_typeof(v_sec->'isImageBased');
                IF v_is_img_type = 'boolean' THEN
                    IF (v_sec->>'isImageBased')::boolean = true THEN
                        v_is_image := true;
                    END IF;
                ELSIF v_is_img_type = 'string' THEN
                    v_is_img_text := pg_catalog.lower(pg_catalog.btrim(v_sec->>'isImageBased'));
                    IF v_is_img_text NOT IN ('true', 'false') THEN
                        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Malformed section isImageBased flag; expected boolean.');
                    END IF;
                    IF v_is_img_text::boolean = true THEN
                        v_is_image := true;
                    END IF;
                ELSE
                    RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Malformed section isImageBased type; expected boolean.');
                END IF;
            END IF;
        END LOOP;
    END IF;

    v_raw_path := pg_catalog.btrim(COALESCE(v_paper.file_path, ''));
    IF v_raw_path = '' OR v_raw_path ~* '^(https?:|blob:|data:)' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Paper file_path is not a managed Storage object.');
    END IF;

    v_raw_path := pg_catalog.ltrim(pg_catalog.split_part(pg_catalog.split_part(v_raw_path, '?', 1), '#', 1), '/');
    IF pg_catalog.lower(v_raw_path) LIKE 'app-files/%' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Unexpected bucket: app-files is ineligible for community-pyqs verification.');
    END IF;

    IF pg_catalog.lower(v_raw_path) LIKE 'community-pyqs/%' THEN
        v_clean_path := pg_catalog.substring(v_raw_path FROM pg_catalog.char_length('community-pyqs/') + 1);
    ELSE
        v_clean_path := v_raw_path;
    END IF;

    IF v_is_image OR v_clean_path = '' OR v_clean_path LIKE '%..%' OR pg_catalog.lower(v_clean_path) !~ '\.pdf$' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 422, 'eligible', false, 'reason', 'Only PDF documents qualify for quota credits; image uploads are ineligible.');
    END IF;

    IF v_clean_path NOT LIKE (p_user_id::text || '/%') THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Storage path outside authenticated uploader prefix.');
    END IF;

    -- Verify file_url consistency when file_url points to Supabase Storage
    IF COALESCE(v_paper.file_url, '') ~* '/storage/v1/object/' THEN
        IF v_paper.file_url !~* '/storage/v1/object/(public|sign|authenticated)/community-pyqs/' THEN
            RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Storage URL points to an unexpected bucket.');
        END IF;
        v_url_path := pg_catalog.ltrim(
            pg_catalog.split_part(
                pg_catalog.split_part(
                    pg_catalog.regexp_replace(v_paper.file_url, '^.*?/storage/v1/object/(public|sign|authenticated)/community-pyqs/', '', 'i'),
                    '?', 1
                ),
                '#', 1
            ),
            '/'
        );
        IF v_url_path <> '' AND v_url_path IS DISTINCT FROM v_clean_path THEN
            RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Database file_path and file_url object paths do not match.');
        END IF;
    END IF;

    -- Adaptive 5-state storage.objects ownership verification compiled in M1
    v_own_status := app_private.check_storage_object_ownership('community-pyqs', v_clean_path, p_user_id);
    IF v_own_status = 'not_found' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 404, 'reason', 'Uploaded PDF object not found in community-pyqs bucket.');
    END IF;
    IF v_own_status IN ('metadata_conflict', 'ownership_unverifiable') THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Storage object ownership failed closed (' || v_own_status || ').');
    END IF;
    IF v_own_status <> 'owned' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'statusCode', 403, 'reason', 'Storage object ownership does not match authenticated uploader.');
    END IF;

    SELECT o.id::text || '|' ||
           COALESCE(o.metadata->>'eTag', '') || '|' ||
           COALESCE(o.metadata->>'size', '') || '|' ||
           COALESCE(to_char(o.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '')
    INTO v_object_version
    FROM storage.objects o
    WHERE o.bucket_id = 'community-pyqs'
      AND o.name = v_clean_path
    LIMIT 1;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'bucketId', 'community-pyqs',
        'objectPath', v_clean_path,
        'objectVersion', v_object_version,
        'alreadyCredited', (v_paper.quota_credited_at IS NOT NULL),
        'verifiedFileHash', v_paper.verified_file_hash,
        'verifiedObjectPath', v_paper.verified_object_path,
        'verifiedObjectVersion', v_paper.verified_object_version
    );
END;
$$;
ALTER FUNCTION public.verify_community_pyq_storage_ownership(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.verify_community_pyq_storage_ownership(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_community_pyq_storage_ownership(uuid, uuid) TO service_role;

-- 8. Service-role-only verified PDF upload credit RPC (5-arg binding: Level 0 -> Level 5 lock order)
--    Re-verifies live file_path, Storage ownership, and canonical objectVersion BEFORE committing quota credit.
CREATE OR REPLACE FUNCTION public.credit_verified_upload_quota(
    p_user_id uuid,
    p_paper_id uuid,
    p_object_path text,
    p_object_version text,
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
    v_req_path text := pg_catalog.btrim(COALESCE(p_object_path, ''));
    v_req_version text := pg_catalog.btrim(COALESCE(p_object_version, ''));
    v_paper public.community_pyqs%ROWTYPE;
    v_clean_path text;
    v_own_status text;
    v_live_version text;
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
    IF p_user_id IS NULL OR p_paper_id IS NULL OR v_req_path = '' OR v_req_version = '' OR v_hash !~ '^[a-f0-9]{64}$' THEN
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

    v_clean_path := pg_catalog.ltrim(pg_catalog.split_part(pg_catalog.split_part(pg_catalog.btrim(COALESCE(v_paper.file_path, '')), '?', 1), '#', 1), '/');
    IF pg_catalog.lower(v_clean_path) LIKE 'community-pyqs/%' THEN
        v_clean_path := pg_catalog.substring(v_clean_path FROM pg_catalog.char_length('community-pyqs/') + 1);
    END IF;

    IF v_clean_path = '' OR pg_catalog.lower(v_clean_path) !~ '\.pdf$' THEN
        RAISE EXCEPTION 'Only PDF uploads qualify for quota credit.' USING ERRCODE = '22023';
    END IF;

    -- Re-verify exact object path and live object version against Storage BEFORE Level 5 lock/credit
    IF v_clean_path IS DISTINCT FROM v_req_path THEN
        RAISE EXCEPTION 'Paper file_path changed concurrently during quota verification.' USING ERRCODE = '40901';
    END IF;

    v_own_status := app_private.check_storage_object_ownership('community-pyqs', v_clean_path, p_user_id);
    IF v_own_status <> 'owned' THEN
        RAISE EXCEPTION 'Storage object missing, conflict-flagged, or no longer owned by uploader (%).', v_own_status USING ERRCODE = '40901';
    END IF;

    SELECT o.id::text || '|' ||
           COALESCE(o.metadata->>'eTag', '') || '|' ||
           COALESCE(o.metadata->>'size', '') || '|' ||
           COALESCE(to_char(o.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '')
    INTO v_live_version
    FROM storage.objects o
    WHERE o.bucket_id = 'community-pyqs'
      AND o.name = v_clean_path
    LIMIT 1;

    IF v_live_version IS DISTINCT FROM v_req_version THEN
        RAISE EXCEPTION 'Storage object version changed concurrently during quota verification.' USING ERRCODE = '40901';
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
            'objectPath', v_clean_path, 'objectVersion', v_live_version,
            'quota', pg_catalog.to_jsonb(v_quota)
        );
    END IF;

    IF v_hash = ANY(COALESCE(v_quota.upload_hashes, ARRAY[]::text[])) THEN
        RETURN pg_catalog.jsonb_build_object(
            'credited', false, 'alreadyCredited', false, 'duplicateHash', true, 'unlocked', false,
            'objectPath', v_clean_path, 'objectVersion', v_live_version,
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
        verified_object_path = v_clean_path,
        verified_object_version = v_live_version,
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
        'objectPath', v_clean_path,
        'objectVersion', v_live_version,
        'quota', pg_catalog.to_jsonb(v_quota)
    );
END;
$$;
ALTER FUNCTION public.credit_verified_upload_quota(uuid, uuid, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.credit_verified_upload_quota(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_verified_upload_quota(uuid, uuid, text, text, text) TO service_role;

COMMIT;
