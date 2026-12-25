-- ============================================================================
-- Studify Verification & Rollback Script: Strict Reverse Rollback (M3 -> M2 -> M1)
-- ============================================================================
-- Mandatory Pre-Rollback Rule:
--   Always execute Section 16.1 -> 16.2 -> 16.3 strictly in reverse order (M3 -> M2 -> M1).
--   Never drop normalize_paper_request_text(text) while public.paper_requests remains
--   (GENERATED ALWAYS AS dependency), never bypass persisted snapshots in
--   app_private.migration_baseline_snapshots, and note PostgreSQL's grantor caveat
--   during superuser ACL replay.
-- ============================================================================

-- ============================================================================
-- SECTION 16.1: Rollback M3 (20261204_03 -> Restores M1-Safe Revision RPCs & 20261119 Delete RPC)
-- ============================================================================
BEGIN;
-- 1. Drop ALL M3 triggers BEFORE trigger functions
DROP TRIGGER IF EXISTS trg_01_study_projects_before_write_guard_and_cleanup_app_files ON public.study_projects;
DROP TRIGGER IF EXISTS trg_zz_community_pyqs_before_write_cleanup_guard ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_01_community_pyqs_before_delete_reopen_requests ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_02_community_pyqs_before_delete_queue_storage ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_02_community_pyqs_after_update_request_sync ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_01_paper_mod_states_after_write_request_sync ON public.paper_moderation_states;
DROP TRIGGER IF EXISTS trg_01_study_projects_before_delete_queue_app_files ON public.study_projects;

-- 2. Restore M1-safe app_private.validate_and_normalize_revision_item & public.delete_project_revision_item
--    (removing all references to public.storage_cleanup_queue while preserving M1 5-state ownership check!)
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
    v_page_raw jsonb;
    v_page_type text;
    v_page_txt text;
    v_page_num integer;
    v_note text;
    v_status text;
    v_attachment_path text;
    v_own_status text;
    v_now_iso text := to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    v_created_at text;
    v_updated_at text;
BEGIN
    IF p_raw_item IS NULL OR pg_catalog.jsonb_typeof(p_raw_item) <> 'object' THEN
        RAISE EXCEPTION 'Revision item must be a JSON object.' USING ERRCODE = '22023';
    END IF;
    v_id := pg_catalog.left(pg_catalog.btrim(COALESCE(p_raw_item->>'id', '')), 120);
    IF v_id = '' THEN v_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''); END IF;
    v_source_type := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'sourceType'), ''), 'snip');
    IF v_source_type NOT IN ('snip', 'omr_revisit') THEN
        RAISE EXCEPTION 'Invalid revision item sourceType: %', v_source_type USING ERRCODE = '22023';
    END IF;
    v_status := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'status'), ''), 'needs_revision');
    IF v_status NOT IN ('needs_revision', 'resolved') THEN
        RAISE EXCEPTION 'Invalid revision item status: %', v_status USING ERRCODE = '22023';
    END IF;
    v_paper_id := pg_catalog.left(pg_catalog.btrim(COALESCE(p_raw_item->>'paperId', '')), 120);
    IF v_paper_id = '' THEN RAISE EXCEPTION 'Revision item paperId is required.' USING ERRCODE = '22023'; END IF;
    v_paper_title := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_raw_item->>'paperTitle', 'Question Paper'), '[\x00-\x1F\x7F<>]', '', 'g')), 200);
    v_question_label := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_raw_item->>'questionLabel', 'Question'), '[\x00-\x1F\x7F<>]', '', 'g')), 120);
    IF v_question_label = '' THEN v_question_label := 'Question'; END IF;
    IF p_raw_item ? 'pageNumber' THEN
        v_page_raw := p_raw_item->'pageNumber';
        v_page_type := pg_catalog.jsonb_typeof(v_page_raw);
        IF v_page_type = 'null' THEN
            v_page_num := 1;
        ELSIF v_page_type = 'string' AND pg_catalog.btrim(v_page_raw #>> '{}') = '' THEN
            v_page_num := 1;
        ELSIF v_page_type IN ('number', 'string') THEN
            v_page_txt := pg_catalog.btrim(v_page_raw #>> '{}');
            IF v_page_txt !~ '^[1-9][0-9]*$' OR pg_catalog.char_length(v_page_txt) > 4 THEN
                RAISE EXCEPTION 'pageNumber must be a positive integer between 1 and 5000.' USING ERRCODE = '22023';
            END IF;
            v_page_num := v_page_txt::integer;
            IF v_page_num < 1 OR v_page_num > 5000 THEN
                RAISE EXCEPTION 'pageNumber must be between 1 and 5000.' USING ERRCODE = '22023';
            END IF;
        ELSE
            RAISE EXCEPTION 'pageNumber must be a positive integer between 1 and 5000.' USING ERRCODE = '22023';
        END IF;
    ELSE
        v_page_num := 1;
    END IF;
    v_note := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_raw_item->>'note', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F<>]', '', 'g')), 1000);
    v_dedupe_key := pg_catalog.left(pg_catalog.btrim(COALESCE(p_raw_item->>'dedupeKey', '')), 200);
    IF v_dedupe_key = '' THEN
        v_dedupe_key := v_source_type || ':' || v_paper_id || ':' || pg_catalog.lower(v_question_label) || ':p' || v_page_num::text;
    END IF;
    v_attachment_path := NULLIF(pg_catalog.btrim(COALESCE(p_raw_item->>'attachmentPath', '')), '');
    IF v_attachment_path IS NOT NULL THEN
        IF pg_catalog.char_length(v_attachment_path) > 512
           OR v_attachment_path ~* '^(https?:|data:|blob:|javascript:)'
           OR v_attachment_path LIKE '%..%' OR v_attachment_path LIKE '/%' OR v_attachment_path LIKE '%\%'
        THEN
            RAISE EXCEPTION 'Invalid attachment path format.' USING ERRCODE = '22023';
        END IF;
        IF v_attachment_path NOT LIKE (p_uid::text || '/snippets/' || p_project_id || '/%') THEN
            RAISE EXCEPTION 'Unauthorized attachment prefix for user/project.' USING ERRCODE = '42501';
        END IF;
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || p_uid::text, 0));
        v_own_status := app_private.check_storage_object_ownership('app-files', v_attachment_path, p_uid);
        IF v_own_status <> 'owned' THEN
            RAISE EXCEPTION 'Attachment object not found, unowned, or metadata unreadable for caller (%).', v_own_status USING ERRCODE = '42501';
        END IF;
    END IF;
    v_created_at := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'createdAt'), ''), v_now_iso);
    v_updated_at := COALESCE(NULLIF(pg_catalog.btrim(p_raw_item->>'updatedAt'), ''), v_now_iso);
    RETURN pg_catalog.jsonb_build_object(
        'id', v_id, 'dedupeKey', v_dedupe_key, 'sourceType', v_source_type, 'paperId', v_paper_id,
        'paperTitle', v_paper_title, 'questionLabel', v_question_label, 'pageNumber', v_page_num,
        'note', v_note, 'status', v_status,
        'attachmentBucket', CASE WHEN v_attachment_path IS NOT NULL THEN 'app-files' ELSE NULL END,
        'attachmentPath', v_attachment_path, 'createdAt', v_created_at, 'updatedAt', v_updated_at
    );
END;
$$;
ALTER FUNCTION app_private.validate_and_normalize_revision_item(uuid, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.validate_and_normalize_revision_item(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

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
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    IF v_clean_id = '' THEN RAISE EXCEPTION 'Item identifier is required.' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v_proj FROM public.study_projects WHERE id = p_project_id AND user_id = v_uid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Project not found or access denied.' USING ERRCODE = '42501'; END IF;
    SELECT NULLIF(pg_catalog.btrim(elem->>'attachmentPath'), '') INTO v_removed_path
    FROM pg_catalog.jsonb_array_elements(COALESCE(v_proj.revision_items, '[]'::jsonb)) AS elem
    WHERE elem->>'id' = v_clean_id LIMIT 1;
    SELECT COALESCE(pg_catalog.jsonb_agg(elem ORDER BY ord), '[]'::jsonb) INTO v_next_items
    FROM pg_catalog.jsonb_array_elements(COALESCE(v_proj.revision_items, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
    WHERE elem->>'id' IS DISTINCT FROM v_clean_id;
    UPDATE public.study_projects SET revision_items = v_next_items, updated_at = pg_catalog.now() WHERE id = p_project_id AND user_id = v_uid;
    RETURN pg_catalog.jsonb_build_object('success', true, 'removedAttachmentPath', v_removed_path, 'items', v_next_items);
END;
$$;
ALTER FUNCTION public.delete_project_revision_item(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_project_revision_item(text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_project_revision_item(text, text) TO authenticated;

-- 3. Restore pre-M3 delete_community_pyq_permanently BEFORE dropping M3 helpers
--    (auth.uid()-gated -> GRANT EXECUTE TO authenticated ONLY; service_role REVOKED per RC-14!)
CREATE OR REPLACE FUNCTION public.delete_community_pyq_permanently(p_paper_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_is_admin boolean;
    v_row public.community_pyqs%ROWTYPE;
    v_admin_email text;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    v_is_admin := public.is_admin(v_uid);
    SELECT * INTO v_row FROM public.community_pyqs WHERE id = p_paper_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('deleted', false, 'error', 'Paper not found.'); END IF;
    IF v_row.uploader_id IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Permission denied: only the uploader or a verified admin can delete this paper.' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.saved_papers WHERE paper_id = p_paper_id::text;
    DELETE FROM public.paper_ratings WHERE paper_id = p_paper_id::text;
    DELETE FROM public.paper_reports WHERE paper_id = p_paper_id::text;
    DELETE FROM public.paper_moderation_states WHERE paper_id = p_paper_id;
    IF pg_catalog.to_regclass('public.study_projects') IS NOT NULL THEN
        UPDATE public.study_projects sp
        SET paper_ids = COALESCE((
            SELECT pg_catalog.jsonb_agg(elem)
            FROM pg_catalog.jsonb_array_elements_text(CASE WHEN pg_catalog.jsonb_typeof(sp.paper_ids)='array' THEN sp.paper_ids ELSE '[]'::jsonb END) AS elem
            WHERE elem <> p_paper_id::text
        ), '[]'::jsonb), updated_at = pg_catalog.now()
        WHERE pg_catalog.jsonb_typeof(sp.paper_ids) = 'array' AND sp.paper_ids @> pg_catalog.jsonb_build_array(p_paper_id::text);
    END IF;
    DELETE FROM public.community_pyqs WHERE id = p_paper_id;
    IF pg_catalog.to_regclass('public.papers') IS NOT NULL THEN
        DELETE FROM public.papers WHERE id::text = p_paper_id::text;
    END IF;
    IF v_is_admin THEN
        SELECT COALESCE(NULLIF(pg_catalog.btrim(u.email), ''), 'Studify Administrator') INTO v_admin_email FROM auth.users u WHERE u.id = v_uid;
        INSERT INTO public.moderation_logs (moderator_id, action, target_type, target_id, reason, metadata)
        VALUES (v_uid, 'permanent_delete_paper', 'paper', p_paper_id::text, 'Permanent deletion confirmed after Storage object cleanup',
            jsonb_build_object('moderatorEmail', COALESCE(v_admin_email, 'Studify Administrator'), 'paperTitle', v_row.title, 'uploaderId', v_row.uploader_id));
    END IF;
    RETURN jsonb_build_object('deleted', true, 'id', p_paper_id);
END;
$$;
ALTER FUNCTION public.delete_community_pyq_permanently(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_community_pyq_permanently(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_community_pyq_permanently(uuid) TO authenticated;

-- 4. Drop M3 caller RPCs BEFORE M3 helper functions & trigger functions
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
DROP FUNCTION IF EXISTS public.register_storage_cleanup_candidates(text, text[], timestamptz, uuid);
DROP FUNCTION IF EXISTS public.report_paper_request_spam(uuid, text, text);
DROP FUNCTION IF EXISTS public.cancel_paper_request(uuid, text);
DROP FUNCTION IF EXISTS public.toggle_paper_request_upvote(uuid);
DROP FUNCTION IF EXISTS public.create_paper_request(text, text, text, integer, text, text, text, text);
DROP FUNCTION IF EXISTS public.get_my_paper_requests();
DROP FUNCTION IF EXISTS public.get_public_paper_requests(text, text, text, text, integer, integer);
DROP FUNCTION IF EXISTS public.study_projects_before_write_guard_and_cleanup_app_files();
DROP FUNCTION IF EXISTS public.community_pyqs_before_write_cleanup_guard();
DROP FUNCTION IF EXISTS public.sync_paper_requests_on_paper_state();
DROP FUNCTION IF EXISTS public.study_projects_before_delete_queue_app_files();
DROP FUNCTION IF EXISTS public.community_pyqs_before_delete_queue_storage();
DROP FUNCTION IF EXISTS public.community_pyqs_before_delete_reopen_requests();
DROP FUNCTION IF EXISTS app_private.safe_reopen_or_resolve_request(uuid, text);
DROP FUNCTION IF EXISTS app_private.assert_user_not_suspended(uuid);
DROP FUNCTION IF EXISTS app_private.enqueue_detached_storage_cleanup(text, uuid, text[]);
DROP FUNCTION IF EXISTS app_private.extract_study_project_app_files_paths(jsonb, jsonb);
DROP FUNCTION IF EXISTS app_private.extract_community_pyq_paths(text, text, jsonb);
DROP FUNCTION IF EXISTS public.check_storage_object_reference(text, text);
DROP FUNCTION IF EXISTS public.extract_storage_object_path_status(text, text);
DROP FUNCTION IF EXISTS public.paper_request_advisory_key(text, text, text, integer, text, text, text);
-- NOTE: public.normalize_paper_request_text(text) is RETAINED intentionally while public.paper_requests remains!
-- If M3 tables themselves are empty/being decommissioned completely before Rollback M1:
-- DROP TABLE IF EXISTS public.storage_cleanup_queue, public.paper_request_spam_reports, public.paper_request_upvotes, public.paper_requests;
-- DROP FUNCTION IF EXISTS public.normalize_paper_request_text(text);
COMMIT;

-- ============================================================================
-- SECTION 16.2: Rollback M2 (20261204_02 -> Dynamic Restoration from app_private.migration_baseline_snapshots)
-- ============================================================================
BEGIN;
DROP TRIGGER IF EXISTS trg_01_community_pyqs_before_insert_guard ON public.community_pyqs;
DROP FUNCTION IF EXISTS public.community_pyqs_before_insert_guard();
DROP FUNCTION IF EXISTS public.verify_community_pyq_storage_ownership(uuid, uuid);
DROP FUNCTION IF EXISTS public.credit_verified_upload_quota(uuid, uuid, text, text, text);

DO $m2_rollback$
DECLARE
    snap record;
    acl_row record;
    pol record;
    v_role_name text;
    v_fn_sig text;
    v_roles_sql text;
    v_perm_sql text;
    v_pol_sql text;
    v_expected_pub_pols integer := 0;
    v_expected_stg_pols integer := 0;
    v_actual_pols integer := 0;
    v_now_exists boolean;
BEGIN
    IF to_regclass('app_private.migration_baseline_snapshots') IS NULL THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M2]: app_private.migration_baseline_snapshots missing.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE snapshot_key = 'm2:table_acl:public.user_download_quotas' AND migration_tag = 'M2' AND is_active = true
    ) OR NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE snapshot_key = 'm2:default_acl:postgres:global:f' AND migration_tag = 'M2' AND is_active = true
    ) OR NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE snapshot_key = 'm2:default_acl:postgres:public:f' AND migration_tag = 'M2' AND is_active = true
    ) OR NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true AND object_kind = 'function' AND object_name = 'guard_community_pyqs_protected_columns'
    ) THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M2]: Required active M2 baseline snapshots missing; refuse blind fallback!';
    END IF;

    -- 1. Restore exact pre-M2 DDL, owner, and proacl for ALL captured M2 baseline functions
    FOR snap IN
        SELECT * FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true AND object_kind = 'function'
        ORDER BY snapshot_key
    LOOP
        IF snap.function_ddl IS NULL OR pg_catalog.btrim(snap.function_ddl) = '' THEN
            RAISE EXCEPTION 'ROLLBACK FAIL [M2]: Missing baseline DDL for %', snap.snapshot_key;
        END IF;

        EXECUTE snap.function_ddl;
        v_fn_sig := format('%I.%I(%s)', snap.object_schema, snap.object_name, snap.identity_args);
        IF snap.owner_name IS NOT NULL THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO %I', v_fn_sig, snap.owner_name);
        END IF;

        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_fn_sig);
        FOR v_role_name IN
            SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
        LOOP
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', v_fn_sig, v_role_name);
        END LOOP;

        FOR acl_row IN
            SELECT a.grantee, a.privilege_type, a.is_grantable
            FROM pg_catalog.aclexplode(
                COALESCE(snap.raw_acl, pg_catalog.acldefault('f', (SELECT oid FROM pg_roles WHERE rolname = COALESCE(snap.owner_name, 'postgres'))))
            ) a
        LOOP
            IF acl_row.privilege_type = 'EXECUTE' THEN
                IF acl_row.grantee = 0 THEN
                    EXECUTE format(
                        'GRANT EXECUTE ON FUNCTION %s TO PUBLIC%s',
                        v_fn_sig, CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
                    );
                ELSE
                    SELECT rolname INTO v_role_name FROM pg_roles WHERE oid = acl_row.grantee;
                    IF v_role_name IS NOT NULL THEN
                        EXECUTE format(
                            'GRANT EXECUTE ON FUNCTION %s TO %I%s',
                            v_fn_sig, v_role_name, CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
                        );
                    END IF;
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    -- 2a. Restore pre-M2 GLOBAL pg_default_acl (defaclnamespace = 0) for role postgres (FUNCTIONS)
    SELECT * INTO snap FROM app_private.migration_baseline_snapshots
    WHERE snapshot_key = 'm2:default_acl:postgres:global:f' AND is_active = true;
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON FUNCTIONS FROM PUBLIC';
    FOR v_role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON FUNCTIONS FROM %I', v_role_name);
    END LOOP;

    IF NOT snap.catalog_row_existed OR snap.raw_acl IS NULL THEN
        EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC';
    ELSE
        FOR acl_row IN SELECT grantee, privilege_type, is_grantable FROM pg_catalog.aclexplode(snap.raw_acl) LOOP
            IF acl_row.privilege_type = 'EXECUTE' THEN
                IF acl_row.grantee = 0 THEN
                    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC%s',
                        CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                ELSE
                    SELECT rolname INTO v_role_name FROM pg_roles WHERE oid = acl_row.grantee;
                    IF v_role_name IS NOT NULL THEN
                        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO %I%s',
                            v_role_name, CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                    END IF;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- 2b. Restore pre-M2 SCHEMA public pg_default_acl for role postgres (FUNCTIONS)
    SELECT * INTO snap FROM app_private.migration_baseline_snapshots
    WHERE snapshot_key = 'm2:default_acl:postgres:public:f' AND is_active = true;
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC';
    FOR v_role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', v_role_name);
    END LOOP;

    IF NOT snap.catalog_row_existed OR snap.raw_acl IS NULL THEN
        EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC';
    ELSE
        FOR acl_row IN SELECT grantee, privilege_type, is_grantable FROM pg_catalog.aclexplode(snap.raw_acl) LOOP
            IF acl_row.privilege_type = 'EXECUTE' THEN
                IF acl_row.grantee = 0 THEN
                    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC%s',
                        CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                ELSE
                    SELECT rolname INTO v_role_name FROM pg_roles WHERE oid = acl_row.grantee;
                    IF v_role_name IS NOT NULL THEN
                        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO %I%s',
                            v_role_name, CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                    END IF;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- 3. Restore exact pre-M2 table privileges on public.user_download_quotas
    SELECT * INTO snap FROM app_private.migration_baseline_snapshots
    WHERE snapshot_key = 'm2:table_acl:public.user_download_quotas' AND is_active = true;
    EXECUTE 'REVOKE ALL ON TABLE public.user_download_quotas FROM PUBLIC';
    FOR v_role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.user_download_quotas FROM %I', v_role_name);
    END LOOP;

    FOR acl_row IN
        SELECT grantee, array_agg(DISTINCT privilege_type) AS privs
        FROM pg_catalog.aclexplode(
            COALESCE(snap.raw_acl, pg_catalog.acldefault('r', (SELECT oid FROM pg_roles WHERE rolname = COALESCE(snap.owner_name, 'postgres'))))
        )
        GROUP BY grantee
    LOOP
        SELECT string_agg(p, ', ') INTO v_roles_sql FROM unnest(acl_row.privs) AS p;
        IF acl_row.grantee = 0 THEN
            EXECUTE format('GRANT %s ON TABLE public.user_download_quotas TO PUBLIC', v_roles_sql);
        ELSE
            SELECT rolname INTO v_role_name FROM pg_roles WHERE oid = acl_row.grantee;
            IF v_role_name IS NOT NULL THEN
                EXECUTE format('GRANT %s ON TABLE public.user_download_quotas TO %I', v_roles_sql, v_role_name);
            END IF;
        END IF;
    END LOOP;

    -- 4. Restore exact pre-M2 RLS policies on public.user_download_quotas (OID 0 -> PUBLIC)
    FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_download_quotas' LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.user_download_quotas', pol.policyname);
    END LOOP;

    FOR snap IN
        SELECT * FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true AND object_kind = 'rls_policy'
          AND object_schema = 'public' AND identity_args = 'user_download_quotas'
        ORDER BY object_name
    LOOP
        v_expected_pub_pols := v_expected_pub_pols + 1;
        v_perm_sql := CASE WHEN COALESCE(snap.policy_permissive, true) THEN 'AS PERMISSIVE' ELSE 'AS RESTRICTIVE' END;
        SELECT string_agg(CASE WHEN r = 'public' THEN 'PUBLIC' ELSE quote_ident(r::text) END, ', ')
        INTO v_roles_sql
        FROM unnest(COALESCE(snap.policy_roles, ARRAY['public']::name[])) AS r;

        v_pol_sql := format(
            'CREATE POLICY %I ON public.user_download_quotas %s FOR %s TO %s',
            snap.object_name, v_perm_sql, COALESCE(snap.policy_cmd, 'ALL'), COALESCE(v_roles_sql, 'PUBLIC')
        );
        IF snap.policy_qual IS NOT NULL THEN
            v_pol_sql := v_pol_sql || ' USING (' || snap.policy_qual || ')';
        END IF;
        IF snap.policy_with_check IS NOT NULL THEN
            v_pol_sql := v_pol_sql || ' WITH CHECK (' || snap.policy_with_check || ')';
        END IF;
        EXECUTE v_pol_sql;
    END LOOP;

    -- 5. Restore M2-dropped storage.objects UPDATE policies from snapshots (RC-15 / RC-18)
    FOR snap IN
        SELECT * FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true AND object_kind = 'rls_policy'
          AND object_schema = 'storage' AND identity_args = 'objects'
        ORDER BY object_name
    LOOP
        v_expected_stg_pols := v_expected_stg_pols + 1;
        EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', snap.object_name);
        v_perm_sql := CASE WHEN COALESCE(snap.policy_permissive, true) THEN 'AS PERMISSIVE' ELSE 'AS RESTRICTIVE' END;
        SELECT string_agg(CASE WHEN r = 'public' THEN 'PUBLIC' ELSE quote_ident(r::text) END, ', ')
        INTO v_roles_sql
        FROM unnest(COALESCE(snap.policy_roles, ARRAY['public']::name[])) AS r;

        v_pol_sql := format(
            'CREATE POLICY %I ON storage.objects %s FOR %s TO %s',
            snap.object_name, v_perm_sql, COALESCE(snap.policy_cmd, 'ALL'), COALESCE(v_roles_sql, 'PUBLIC')
        );
        IF snap.policy_qual IS NOT NULL THEN
            v_pol_sql := v_pol_sql || ' USING (' || snap.policy_qual || ')';
        END IF;
        IF snap.policy_with_check IS NOT NULL THEN
            v_pol_sql := v_pol_sql || ' WITH CHECK (' || snap.policy_with_check || ')';
        END IF;
        EXECUTE v_pol_sql;
    END LOOP;

    -- 6. Post-rollback verification against M2 snapshots
    IF to_regprocedure('public.guard_community_pyqs_protected_columns()') IS NULL THEN
        RAISE EXCEPTION 'ROLLBACK VERIFY FAIL [M2]: guard_community_pyqs_protected_columns() missing after restore.';
    END IF;
    SELECT COUNT(*) INTO v_actual_pols FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_download_quotas';
    IF v_actual_pols <> v_expected_pub_pols THEN
        RAISE EXCEPTION 'ROLLBACK VERIFY FAIL [M2]: user_download_quotas policy count mismatch (expected=%, got=%)', v_expected_pub_pols, v_actual_pols;
    END IF;
    SELECT COUNT(*) INTO v_actual_pols
    FROM pg_policies p
    WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
      AND EXISTS (
          SELECT 1 FROM app_private.migration_baseline_snapshots s
          WHERE s.migration_tag = 'M2' AND s.is_active = true AND s.object_kind = 'rls_policy'
            AND s.object_schema = 'storage' AND s.identity_args = 'objects' AND s.object_name = p.policyname
      );
    IF v_actual_pols <> v_expected_stg_pols THEN
        RAISE EXCEPTION 'ROLLBACK VERIFY FAIL [M2]: storage.objects restored policy count mismatch (expected=%, got=%)', v_expected_stg_pols, v_actual_pols;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_default_acl d JOIN pg_roles r ON r.oid = d.defaclrole
        WHERE r.rolname = 'postgres' AND d.defaclnamespace = 0 AND d.defaclobjtype = 'f'
    ) INTO v_now_exists;
    RAISE NOTICE 'ROLLBACK PASS [M2]: Functions, global/public default ACLs (global_row_present=%), user_download_quotas, and storage policies restored.', v_now_exists;

    -- 7. Retire M2 baseline snapshot rows cleanly without discarding M1 snapshots
    UPDATE app_private.migration_baseline_snapshots
    SET is_active = false
    WHERE migration_tag = 'M2' AND is_active = true;
END $m2_rollback$;
-- verified_file_hash, verified_object_path, verified_object_version, quota_credited_at retained non-destructively.
COMMIT;

-- ============================================================================
-- SECTION 16.3: Rollback M1 (20261204_01 -> Baseline-Driven Constraint & app_private Restoration)
-- ============================================================================
BEGIN;
DO $m1_rollback$
DECLARE
    v_schema_snap record;
    v_col_snap record;
    con_snap record;
    fn_snap record;
    acl_row record;
    v_role_name text;
    v_fn_sig text;
    v_non_empty_rev bigint := 0;
    v_remaining_objs bigint := 0;
    v_active_other_snaps bigint := 0;
    v_restored_cnt integer := 0;
BEGIN
    -- 1. Refuse out-of-order M1 rollback if M2 or M3 artifacts are still active/present
    IF pg_catalog.to_regclass('public.paper_requests') IS NOT NULL
       OR pg_catalog.to_regclass('public.storage_cleanup_queue') IS NOT NULL
       OR pg_catalog.to_regprocedure('public.credit_verified_upload_quota(uuid, uuid, text, text, text)') IS NOT NULL
       OR pg_catalog.to_regprocedure('public.verify_community_pyq_storage_ownership(uuid, uuid)') IS NOT NULL
       OR pg_catalog.to_regprocedure('public.community_pyqs_before_insert_guard()') IS NOT NULL THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M1]: M2 or M3 objects still present. Run §16.1 (M3) and §16.2 (M2) BEFORE §16.3 (M1)!';
    END IF;

    IF pg_catalog.to_regclass('app_private.migration_baseline_snapshots') IS NULL THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M1]: app_private.migration_baseline_snapshots missing.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M2' AND is_active = true
    ) THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M1]: Active M2 baseline snapshots still present. Execute §16.2 Rollback M2 first!';
    END IF;

    SELECT * INTO v_schema_snap FROM app_private.migration_baseline_snapshots
    WHERE snapshot_key = 'm1:schema:app_private' AND migration_tag = 'M1' AND is_active = true;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M1]: Required snapshot m1:schema:app_private missing!';
    END IF;

    SELECT * INTO v_col_snap FROM app_private.migration_baseline_snapshots
    WHERE snapshot_key = 'm1:column:public.study_projects.revision_items' AND migration_tag = 'M1' AND is_active = true;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M1]: Required snapshot m1:column:public.study_projects.revision_items missing!';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M1' AND is_active = true AND object_kind = 'check_constraint' AND identity_args = 'paper_reports'
    ) THEN
        RAISE EXCEPTION 'ROLLBACK FAIL [M1]: Required pre-M1 paper_reports CHECK constraint/marker snapshot missing!';
    END IF;

    -- 2. Drop M1 client RPCs & internal helpers in dependency order
    DROP FUNCTION IF EXISTS public.merge_project_revision_items(text, jsonb);
    DROP FUNCTION IF EXISTS public.delete_project_revision_item(text, text);
    DROP FUNCTION IF EXISTS public.update_project_revision_item_status(text, text, text);
    DROP FUNCTION IF EXISTS public.upsert_project_revision_item(text, jsonb);
    DROP FUNCTION IF EXISTS app_private.validate_and_normalize_revision_item(uuid, text, jsonb);
    DROP FUNCTION IF EXISTS app_private.check_storage_object_ownership(text, text, uuid);

    -- Restore any pre-existing functions captured before M1 (normally empty)
    FOR fn_snap IN
        SELECT * FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M1' AND is_active = true AND object_kind = 'function'
        ORDER BY snapshot_key
    LOOP
        EXECUTE fn_snap.function_ddl;
        v_fn_sig := format('%I.%I(%s)', fn_snap.object_schema, fn_snap.object_name, fn_snap.identity_args);
        IF fn_snap.owner_name IS NOT NULL THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO %I', v_fn_sig, fn_snap.owner_name);
        END IF;
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_fn_sig);
        FOR v_role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', v_fn_sig, v_role_name);
        END LOOP;
        FOR acl_row IN
            SELECT a.grantee, a.privilege_type, a.is_grantable
            FROM pg_catalog.aclexplode(
                COALESCE(fn_snap.raw_acl, pg_catalog.acldefault('f', (SELECT oid FROM pg_roles WHERE rolname = COALESCE(fn_snap.owner_name, 'postgres'))))
            ) a
        LOOP
            IF acl_row.privilege_type = 'EXECUTE' THEN
                IF acl_row.grantee = 0 THEN
                    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC%s', v_fn_sig,
                        CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                ELSE
                    SELECT rolname INTO v_role_name FROM pg_roles WHERE oid = acl_row.grantee;
                    IF v_role_name IS NOT NULL THEN
                        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I%s', v_fn_sig, v_role_name,
                            CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                    END IF;
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    -- 3. Map newly recorded M1 paper_reports categories cleanly & restore EXACT captured pre-M1 constraint(s)
    UPDATE public.paper_reports SET reason_category = 'duplicate' WHERE reason_category = 'duplicate_document';
    UPDATE public.paper_reports SET reason_category = 'poor_quality' WHERE reason_category IN ('broken_pdf', 'missing_pages');
    UPDATE public.paper_reports SET reason_category = 'incorrect_content' WHERE reason_category = 'incorrect_metadata';

    FOR con_snap IN
        SELECT c.conname
        FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND t.relname = 'paper_reports' AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid, true) ~* 'reason_category'
    LOOP
        EXECUTE format('ALTER TABLE public.paper_reports DROP CONSTRAINT IF EXISTS %I', con_snap.conname);
    END LOOP;

    FOR con_snap IN
        SELECT * FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M1' AND is_active = true AND object_kind = 'check_constraint' AND identity_args = 'paper_reports'
        ORDER BY snapshot_key
    LOOP
        IF con_snap.catalog_row_existed AND con_snap.constraint_def IS NOT NULL THEN
            IF con_snap.constraint_def !~* 'privacy_violation' THEN
                UPDATE public.paper_reports SET reason_category = 'other' WHERE reason_category = 'privacy_violation';
            END IF;
            EXECUTE format('ALTER TABLE public.paper_reports ADD CONSTRAINT %I %s', con_snap.object_name, con_snap.constraint_def);
            v_restored_cnt := v_restored_cnt + 1;
        END IF;
    END LOOP;

    -- 4. Drop M1 study_projects CHECK constraint & restore pre-M1 revision_items state safely
    FOR con_snap IN
        SELECT c.conname
        FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND t.relname = 'study_projects' AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid, true) ~* 'revision_items'
    LOOP
        EXECUTE format('ALTER TABLE public.study_projects DROP CONSTRAINT IF EXISTS %I', con_snap.conname);
    END LOOP;

    FOR con_snap IN
        SELECT * FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M1' AND is_active = true AND object_kind = 'check_constraint' AND identity_args = 'study_projects'
        ORDER BY snapshot_key
    LOOP
        IF con_snap.catalog_row_existed AND con_snap.constraint_def IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.study_projects ADD CONSTRAINT %I %s', con_snap.object_name, con_snap.constraint_def);
        END IF;
    END LOOP;

    IF NOT v_col_snap.catalog_row_existed THEN
        SELECT COUNT(*) INTO v_non_empty_rev
        FROM public.study_projects
        WHERE revision_items IS NOT NULL AND revision_items <> '[]'::jsonb;
        IF v_non_empty_rev = 0 THEN
            ALTER TABLE public.study_projects DROP COLUMN IF EXISTS revision_items;
        ELSE
            RAISE NOTICE 'Retaining study_projects.revision_items non-destructively because % project(s) hold revision items.', v_non_empty_rev;
        END IF;
    ELSE
        IF v_col_snap.column_nullable THEN
            ALTER TABLE public.study_projects ALTER COLUMN revision_items DROP NOT NULL;
        ELSE
            ALTER TABLE public.study_projects ALTER COLUMN revision_items SET NOT NULL;
        END IF;
        IF v_col_snap.column_default IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.study_projects ALTER COLUMN revision_items SET DEFAULT %s', v_col_snap.column_default);
        ELSE
            ALTER TABLE public.study_projects ALTER COLUMN revision_items DROP DEFAULT;
        END IF;
    END IF;

    -- 5. Verify restored paper_reports constraints match baseline snapshots, then retire M1 snapshots
    IF (
        SELECT COUNT(*) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND t.relname = 'paper_reports' AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid, true) ~* 'reason_category'
    ) <> v_restored_cnt THEN
        RAISE EXCEPTION 'ROLLBACK VERIFY FAIL [M1]: paper_reports restored CHECK count mismatch!';
    END IF;

    UPDATE app_private.migration_baseline_snapshots
    SET is_active = false
    WHERE migration_tag = 'M1' AND is_active = true;

    -- 6. Safely handle app_private.migration_baseline_snapshots and pre-existing 20261119 app_private schema
    SELECT COUNT(*) INTO v_active_other_snaps
    FROM app_private.migration_baseline_snapshots
    WHERE is_active = true;

    IF v_active_other_snaps = 0 THEN
        DROP TABLE app_private.migration_baseline_snapshots;
    END IF;

    SELECT COALESCE(SUM(cnt), 0) INTO v_remaining_objs
    FROM (
        SELECT COUNT(*) AS cnt FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app_private'
        UNION ALL
        SELECT COUNT(*) AS cnt FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private'
    ) sub;

    IF NOT v_schema_snap.catalog_row_existed AND v_remaining_objs = 0 THEN
        DROP SCHEMA app_private;
    ELSE
        -- Preserve pre-existing 20261119 app_private schema (quota_signing_keys / hmac_sha256_hex) & restore captured owner/ACL
        IF v_schema_snap.owner_name IS NOT NULL THEN
            EXECUTE format('ALTER SCHEMA app_private OWNER TO %I', v_schema_snap.owner_name);
        END IF;
        EXECUTE 'REVOKE ALL ON SCHEMA app_private FROM PUBLIC';
        FOR v_role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
            EXECUTE format('REVOKE ALL ON SCHEMA app_private FROM %I', v_role_name);
        END LOOP;
        IF v_schema_snap.raw_acl IS NOT NULL THEN
            FOR acl_row IN SELECT grantee, privilege_type, is_grantable FROM pg_catalog.aclexplode(v_schema_snap.raw_acl) LOOP
                IF acl_row.grantee = 0 THEN
                    EXECUTE format('GRANT %s ON SCHEMA app_private TO PUBLIC%s', acl_row.privilege_type,
                        CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                ELSE
                    SELECT rolname INTO v_role_name FROM pg_roles WHERE oid = acl_row.grantee;
                    IF v_role_name IS NOT NULL THEN
                        EXECUTE format('GRANT %s ON SCHEMA app_private TO %I%s', acl_row.privilege_type, v_role_name,
                            CASE WHEN acl_row.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
                    END IF;
                END IF;
            END LOOP;
        END IF;
    END IF;

    RAISE NOTICE 'ROLLBACK PASS [M1]: M1 RPCs/constraints reverted from baseline snapshots; app_private preserved safely if pre-existing.';
END $m1_rollback$;
COMMIT;
