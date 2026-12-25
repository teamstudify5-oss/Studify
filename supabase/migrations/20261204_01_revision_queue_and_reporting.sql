-- ============================================================================
-- MIGRATION M1: REVISION QUEUE (study_projects.revision_items) & REPORTING
-- Dependencies: 20261121 & 20261122 (study_projects & paper_reports must exist)
-- ============================================================================
BEGIN;

-- 0. Pre-M1 Baseline Snapshot Capture (captures pre-M1 schema/ACL, columns, constraints & functions BEFORE edits)
CREATE TEMP TABLE _m1_pre_schema_check ON COMMIT DROP AS
SELECT
    EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'app_private') AS existed,
    (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'app_private') AS owner_name,
    (SELECT nspacl FROM pg_namespace WHERE nspname = 'app_private') AS raw_acl;

CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated, service_role;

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

DO $m1_snap$
DECLARE
    v_run_id uuid := pg_catalog.gen_random_uuid();
    v_pre record;
    v_has_active_m1 boolean;
    v_col_existed boolean := false;
    v_col_type text;
    v_col_default text;
    v_col_nullable boolean;
    con_rec record;
    fn_rec record;
BEGIN
    IF pg_catalog.to_regclass('public.study_projects') IS NULL THEN
        RAISE EXCEPTION 'Required table public.study_projects does not exist before M1.';
    END IF;
    IF pg_catalog.to_regclass('public.paper_reports') IS NULL THEN
        RAISE EXCEPTION 'Required table public.paper_reports does not exist before M1.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM app_private.migration_baseline_snapshots
        WHERE migration_tag = 'M1' AND is_active = true
    ) INTO v_has_active_m1;

    -- Guard against overwriting baseline if post-M1 artifacts already exist without an active M1 baseline
    IF NOT v_has_active_m1 AND EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = 'upsert_project_revision_item'
    ) THEN
        RAISE EXCEPTION 'M1 appears partially or previously applied without active M1 baseline snapshots; aborting to prevent baseline drift.';
    END IF;

    IF NOT v_has_active_m1 THEN
        -- A. Capture pre-M1 app_private schema state (20261119 may already own app_private!)
        SELECT existed, owner_name, raw_acl INTO v_pre FROM _m1_pre_schema_check LIMIT 1;
        INSERT INTO app_private.migration_baseline_snapshots (
            snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
            object_schema, object_name, owner_name, catalog_row_existed, raw_acl
        )
        VALUES (
            'm1:schema:app_private', 'M1', v_run_id, 'pre_m1_schema', 'schema',
            'pg_catalog', 'app_private', v_pre.owner_name, COALESCE(v_pre.existed, false), v_pre.raw_acl
        )
        ON CONFLICT (snapshot_key) DO NOTHING;

        -- B. Capture pre-M1 study_projects.revision_items column metadata (whether absent or already present)
        SELECT pg_catalog.format_type(a.atttypid, a.atttypmod),
               pg_catalog.pg_get_expr(d.adbin, d.adrelid),
               NOT a.attnotnull
        INTO v_col_type, v_col_default, v_col_nullable
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = 'public'
          AND c.relname = 'study_projects'
          AND a.attname = 'revision_items'
          AND a.attnum > 0
          AND NOT a.attisdropped
        LIMIT 1;
        v_col_existed := FOUND;

        INSERT INTO app_private.migration_baseline_snapshots (
            snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
            object_schema, object_name, catalog_row_existed, column_type, column_default, column_nullable
        )
        VALUES (
            'm1:column:public.study_projects.revision_items', 'M1', v_run_id, 'pre_m1_column', 'column',
            'public', 'study_projects.revision_items', v_col_existed, v_col_type, v_col_default, v_col_nullable
        )
        ON CONFLICT (snapshot_key) DO NOTHING;

        -- C. Capture any pre-M1 study_projects CHECK constraints referencing revision_items
        FOR con_rec IN
            SELECT c.conname, pg_get_constraintdef(c.oid, true) AS condef
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public'
              AND t.relname = 'study_projects'
              AND c.contype = 'c'
              AND pg_get_constraintdef(c.oid, true) ~* 'revision_items'
        LOOP
            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, catalog_row_existed, constraint_def
            )
            VALUES (
                'm1:check_constraint:public.study_projects:' || con_rec.conname, 'M1', v_run_id, 'pre_m1_constraint',
                'check_constraint', 'public', con_rec.conname, 'study_projects', true, con_rec.condef
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END LOOP;

        -- D. Capture exact pre-M1 public.paper_reports CHECK constraints on reason_category
        FOR con_rec IN
            SELECT c.conname, pg_get_constraintdef(c.oid, true) AS condef
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public'
              AND t.relname = 'paper_reports'
              AND c.contype = 'c'
              AND pg_get_constraintdef(c.oid, true) ~* 'reason_category'
        LOOP
            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, catalog_row_existed, constraint_def
            )
            VALUES (
                'm1:check_constraint:public.paper_reports:' || con_rec.conname, 'M1', v_run_id, 'pre_m1_constraint',
                'check_constraint', 'public', con_rec.conname, 'paper_reports', true, con_rec.condef
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END LOOP;

        -- Record marker when paper_reports had zero pre-M1 reason_category CHECK constraints so M1 rollback still has an authoritative record
        IF NOT EXISTS (
            SELECT 1 FROM app_private.migration_baseline_snapshots
            WHERE migration_tag = 'M1' AND object_kind = 'check_constraint' AND identity_args = 'paper_reports'
        ) THEN
            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, catalog_row_existed, constraint_def
            )
            VALUES (
                'm1:check_constraint:public.paper_reports:__none__', 'M1', v_run_id, 'pre_m1_constraint',
                'check_constraint', 'public', '__none__', 'paper_reports', false, NULL
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END IF;

        -- E. Capture any pre-existing functions matching M1 targets (normally empty pre-M1)
        FOR fn_rec IN
            SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args,
                   pg_get_userbyid(p.proowner) AS owner_name, p.proacl, pg_get_functiondef(p.oid) AS ddl
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE (n.nspname = 'app_private' AND p.proname IN ('check_storage_object_ownership', 'validate_and_normalize_revision_item'))
               OR (n.nspname = 'public' AND p.proname IN (
                   'upsert_project_revision_item', 'update_project_revision_item_status',
                   'delete_project_revision_item', 'merge_project_revision_items'
               ))
        LOOP
            INSERT INTO app_private.migration_baseline_snapshots (
                snapshot_key, migration_tag, migration_run_id, snapshot_scope, object_kind,
                object_schema, object_name, identity_args, owner_name, catalog_row_existed, raw_acl, function_ddl
            )
            VALUES (
                'm1:function:' || fn_rec.nspname || '.' || fn_rec.proname || '(' || fn_rec.args || ')',
                'M1', v_run_id, 'pre_m1_function', 'function',
                fn_rec.nspname, fn_rec.proname, fn_rec.args, fn_rec.owner_name, true, fn_rec.proacl, fn_rec.ddl
            )
            ON CONFLICT (snapshot_key) DO NOTHING;
        END LOOP;
    END IF;
END $m1_snap$;

-- 1. Safe non-destructive schema extensions on public.study_projects
--    Defensive pre-migration type gate (independent of Stage 0; RC-28):
--    - Absent: M1 adds jsonb column below.
--    - Already jsonb: preserved non-destructively (no conversion/loss of existing array data).
--    - Any non-jsonb type: aborts safely BEFORE ALTER TABLE / UPDATE / jsonb_typeof().
DO $m1_rev_type_guard$
DECLARE
    v_rev_col_data_type text;
BEGIN
    SELECT c.data_type
    INTO v_rev_col_data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'study_projects'
      AND c.column_name = 'revision_items'
    LIMIT 1;

    IF FOUND AND v_rev_col_data_type IS DISTINCT FROM 'jsonb' THEN
        RAISE EXCEPTION 'M1 ABORT: public.study_projects.revision_items already exists with incompatible data_type "%" (expected "jsonb"). Aborting before modification without converting or discarding existing data.',
            v_rev_col_data_type;
    END IF;
END $m1_rev_type_guard$;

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
          AND pg_get_constraintdef(c.oid, true) ~* 'revision_items'
    LOOP
        EXECUTE format('ALTER TABLE public.study_projects DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
    END LOOP;

    ALTER TABLE public.study_projects
        ADD CONSTRAINT study_projects_revision_items_valid_check CHECK (
            CASE
                WHEN pg_catalog.jsonb_typeof(revision_items) = 'array' THEN
                    pg_catalog.jsonb_array_length(revision_items) <= 500
                    AND pg_catalog.octet_length(revision_items::text) <= 262144
                ELSE FALSE
            END
        );
END $$;

-- 2. Adaptive 5-state storage.objects ownership compiler (fails closed on metadata conflicts & unverifiable NULLs)
--    Supabase Storage migration rule: during owner -> owner_id rollouts, either column may be NULL on transitional rows.
--    Single-side NULL is accepted ONLY when unambiguous; if BOTH owner_id and owner are populated and disagree,
--    this helper fails closed with 'metadata_conflict'; if all present owner columns are NULL, it returns 'ownership_unverifiable'.
DO $m1_own$
DECLARE
    v_has_owner_id boolean;
    v_has_owner boolean;
    v_body text;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'storage' AND table_name = 'objects' AND column_name = 'owner_id'
    ) INTO v_has_owner_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'storage' AND table_name = 'objects' AND column_name = 'owner'
    ) INTO v_has_owner;

    IF v_has_owner_id AND v_has_owner THEN
        v_body := $b$
            SELECT NULLIF(pg_catalog.btrim(o.owner_id), ''), o.owner::text
            INTO v_owner_id_txt, v_owner_txt
            FROM storage.objects o
            WHERE o.bucket_id = p_bucket_id
              AND o.name = p_object_path
            LIMIT 1;

            IF NOT FOUND THEN
                RETURN 'not_found';
            END IF;

            IF v_owner_id_txt IS NOT NULL AND v_owner_txt IS NOT NULL AND v_owner_id_txt IS DISTINCT FROM v_owner_txt THEN
                RETURN 'metadata_conflict';
            END IF;

            IF v_owner_id_txt IS NULL AND v_owner_txt IS NULL THEN
                RETURN 'ownership_unverifiable';
            END IF;

            IF COALESCE(v_owner_id_txt, v_owner_txt) = p_user_id::text THEN
                RETURN 'owned';
            END IF;
            RETURN 'not_owned';
        $b$;
    ELSIF v_has_owner_id THEN
        v_body := $b$
            SELECT NULLIF(pg_catalog.btrim(o.owner_id), '')
            INTO v_owner_id_txt
            FROM storage.objects o
            WHERE o.bucket_id = p_bucket_id
              AND o.name = p_object_path
            LIMIT 1;

            IF NOT FOUND THEN
                RETURN 'not_found';
            END IF;
            IF v_owner_id_txt IS NULL THEN
                RETURN 'ownership_unverifiable';
            END IF;
            IF v_owner_id_txt = p_user_id::text THEN
                RETURN 'owned';
            END IF;
            RETURN 'not_owned';
        $b$;
    ELSIF v_has_owner THEN
        v_body := $b$
            SELECT o.owner::text
            INTO v_owner_txt
            FROM storage.objects o
            WHERE o.bucket_id = p_bucket_id
              AND o.name = p_object_path
            LIMIT 1;

            IF NOT FOUND THEN
                RETURN 'not_found';
            END IF;
            IF v_owner_txt IS NULL THEN
                RETURN 'ownership_unverifiable';
            END IF;
            IF v_owner_txt = p_user_id::text THEN
                RETURN 'owned';
            END IF;
            RETURN 'not_owned';
        $b$;
    ELSE
        RAISE EXCEPTION 'Cannot compile storage ownership helper: storage.objects has neither owner_id nor owner column.';
    END IF;

    EXECUTE format($dyn$
        CREATE OR REPLACE FUNCTION app_private.check_storage_object_ownership(
            p_bucket_id text,
            p_object_path text,
            p_user_id uuid
        )
        RETURNS text
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = ''
        AS $fn$
        DECLARE
            v_owner_id_txt text;
            v_owner_txt text;
        BEGIN
            IF p_bucket_id IS NULL OR p_object_path IS NULL OR p_user_id IS NULL THEN
                RETURN 'not_owned';
            END IF;
            %s
        END;
        $fn$;
    $dyn$, v_body);
END $m1_own$;
ALTER FUNCTION app_private.check_storage_object_ownership(text, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.check_storage_object_ownership(text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Private internal normalizer/validator helper for M1 revision items (NOT client-callable; upgraded in M3 for cleanup queue checks)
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

        -- Level 4 coordination lock (caller already holds Level 3 study_projects row lock)
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || p_uid::text, 0));

        v_own_status := app_private.check_storage_object_ownership('app-files', v_attachment_path, p_uid);
        IF v_own_status <> 'owned' THEN
            RAISE EXCEPTION 'Attachment ownership check failed (%).', v_own_status USING ERRCODE = '42501';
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

-- 4. Authenticated-only M1 Revision Queue RPCs (NO service_role grant; caller verified via auth.uid())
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

    IF NOT FOUND OR NOT v_found THEN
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

    -- Note: M3 explicitly upgrades this RPC + study_projects BEFORE UPDATE trigger
    -- to atomically enqueue/reactivate removedAttachmentPath in public.storage_cleanup_queue.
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

-- 5. Expand public.paper_reports.reason_category CHECK non-destructively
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
          AND pg_get_constraintdef(c.oid, true) ~* 'reason_category'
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
