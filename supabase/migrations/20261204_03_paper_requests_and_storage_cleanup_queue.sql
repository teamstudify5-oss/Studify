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

-- 2. Tri-State Storage Path Parser & Fail-Closed Reference Scanner
CREATE OR REPLACE FUNCTION public.extract_storage_object_path_status(
    p_raw text,
    p_bucket text
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
CALLED ON NULL INPUT
SET search_path = ''
AS $$
DECLARE
    v_clean text := pg_catalog.btrim(COALESCE(p_raw, ''));
    v_marker text := '/storage/v1/object/';
    v_idx integer;
BEGIN
    IF v_clean = '' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'empty', 'path', NULL, 'reason', 'empty_value');
    END IF;
    IF v_clean ~* '^(blob:|data:)' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'local_ephemeral', 'path', NULL, 'reason', 'ephemeral_client_url');
    END IF;
    IF v_clean ~* '^javascript:' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'unsafe_url_scheme');
    END IF;

    IF v_clean ~* '^https?://' THEN
        v_idx := pg_catalog.strpos(pg_catalog.lower(v_clean), v_marker);
        IF v_idx = 0 THEN
            -- Unknown/legacy HTTP URL format that might wrap or proxy a Storage asset fails closed during cleanup sweeps
            RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'unrecognized_http_url');
        END IF;
        v_clean := pg_catalog.substring(v_clean FROM v_idx + pg_catalog.char_length(v_marker));
        IF v_clean !~* '^(public|sign|authenticated)/' THEN
            RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'unrecognized_storage_url_mode');
        END IF;
        v_clean := pg_catalog.regexp_replace(v_clean, '^(public|sign|authenticated)/', '', 'i');
    ELSIF v_clean ~* '/storage/v1/' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'partial_storage_api_url');
    END IF;

    IF v_clean ~ '%[0-9a-fA-F]{2}' THEN
        -- Percent-encoded path/traversal cannot be safely compared lexically -> fail closed
        RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'percent_encoded_storage_ref');
    END IF;

    v_clean := pg_catalog.ltrim(pg_catalog.split_part(pg_catalog.split_part(v_clean, '?', 1), '#', 1), '/');
    IF pg_catalog.lower(v_clean) LIKE pg_catalog.lower(p_bucket || '/%') THEN
        v_clean := pg_catalog.substring(v_clean FROM pg_catalog.char_length(p_bucket) + 2);
    ELSIF pg_catalog.lower(v_clean) ~ '^(community-pyqs|app-files)/' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'other_bucket', 'path', NULL, 'reason', 'different_bucket_prefix');
    END IF;

    v_clean := pg_catalog.ltrim(v_clean, '/');
    IF v_clean = '' OR v_clean LIKE '%..%' OR v_clean LIKE '%\%' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'malformed_or_traversal_path');
    END IF;

    RETURN pg_catalog.jsonb_build_object('state', 'resolved', 'path', v_clean, 'reason', 'ok');
EXCEPTION WHEN OTHERS THEN
    RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'path', NULL, 'reason', 'parse_exception:' || SQLERRM);
END;
$$;
ALTER FUNCTION public.extract_storage_object_path_status(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.extract_storage_object_path_status(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extract_storage_object_path_status(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.check_storage_object_reference(
    p_bucket_id text,
    p_object_path text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_norm_path text := pg_catalog.ltrim(pg_catalog.btrim(COALESCE(p_object_path, '')), '/');
    v_papers_exists boolean := (pg_catalog.to_regclass('public.papers') IS NOT NULL);
    v_unmapped_cols text;
    v_paper_ref_state text;
    v_has_unresolved boolean := false;
BEGIN
    IF p_bucket_id NOT IN ('community-pyqs', 'app-files') OR v_norm_path = '' OR v_norm_path LIKE '%..%' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'invalid_cleanup_target');
    END IF;

    -- Comprehensive fail-closed legacy public.papers scan across BOTH buckets
    IF v_papers_exists THEN
        SELECT pg_catalog.string_agg(c.column_name, ', ' ORDER BY c.ordinal_position)
        INTO v_unmapped_cols
        FROM information_schema.columns c
        WHERE c.table_schema = 'public'
          AND c.table_name = 'papers'
          AND c.column_name NOT IN (
              'id', 'user_id', 'title', 'subject', 'grade', 'exam_board', 'year', 'chapter', 'description',
              'total_marks', 'time_allowed_minutes', 'file_name', 'file_size_bytes',
              'file_path', 'file_url', 'storage_path', 'pdf_url', 'attachment_url',
              'tags', 'status', 'submitted_by', 'sections', 'attachments', 'images',
              'note_attachments', 'revision_items', 'views_count', 'downloads_count',
              'rating', 'rating_count', 'reviews', 'comments', 'created_at', 'updated_at'
          )
          AND (
              c.column_name ~* '(path|url|file|image|attach|section|media|asset|bucket)'
              OR c.data_type IN ('json', 'jsonb', 'ARRAY')
          );

        IF v_unmapped_cols IS NOT NULL THEN
            RETURN pg_catalog.jsonb_build_object(
                'state', 'unresolved',
                'reason', 'unmapped_public_papers_columns:' || v_unmapped_cols
            );
        END IF;

        EXECUTE $dyn$
            WITH RECURSIVE legacy_scalar_refs AS (
                SELECT (public.extract_storage_object_path_status(col_val, $2)) AS st
                FROM public.papers p,
                LATERAL (
                    SELECT pg_catalog.to_jsonb(p)->>'file_path' AS col_val UNION ALL
                    SELECT pg_catalog.to_jsonb(p)->>'file_url' AS col_val UNION ALL
                    SELECT pg_catalog.to_jsonb(p)->>'storage_path' AS col_val UNION ALL
                    SELECT pg_catalog.to_jsonb(p)->>'pdf_url' AS col_val UNION ALL
                    SELECT pg_catalog.to_jsonb(p)->>'attachment_url' AS col_val
                ) s
                WHERE col_val IS NOT NULL AND pg_catalog.btrim(col_val) <> ''
            ),
            legacy_json_nodes AS (
                SELECT container AS val, NULL::text AS obj_key, NULL::text AS bucket_hint
                FROM public.papers p,
                LATERAL (
                    SELECT CASE WHEN pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(p)->col_name) IN ('array', 'object')
                                THEN pg_catalog.to_jsonb(p)->col_name ELSE NULL::jsonb END AS container
                    FROM pg_catalog.unnest(ARRAY['sections', 'attachments', 'images', 'note_attachments', 'revision_items']) AS col_name
                ) roots
                WHERE roots.container IS NOT NULL
                UNION ALL
                SELECT
                    CASE WHEN pg_catalog.jsonb_typeof(n.val) = 'array' THEN elem.value ELSE obj.value END AS val,
                    CASE WHEN pg_catalog.jsonb_typeof(n.val) = 'object' THEN obj.key ELSE n.obj_key END AS obj_key,
                    COALESCE(
                        CASE WHEN pg_catalog.jsonb_typeof(n.val) = 'object'
                             THEN COALESCE(
                                 NULLIF(pg_catalog.btrim(n.val->>'storageBucket'), ''),
                                 NULLIF(pg_catalog.btrim(n.val->>'attachmentBucket'), ''),
                                 NULLIF(pg_catalog.btrim(n.val->>'bucket'), '')
                             )
                        END,
                        n.bucket_hint
                    ) AS bucket_hint
                FROM legacy_json_nodes n
                LEFT JOIN LATERAL pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(n.val) = 'array' THEN n.val ELSE '[]'::jsonb END
                ) elem ON pg_catalog.jsonb_typeof(n.val) = 'array'
                LEFT JOIN LATERAL pg_catalog.jsonb_each(
                    CASE WHEN pg_catalog.jsonb_typeof(n.val) = 'object' THEN n.val ELSE '{}'::jsonb END
                ) obj ON pg_catalog.jsonb_typeof(n.val) = 'object'
                WHERE pg_catalog.jsonb_typeof(n.val) IN ('array', 'object')
            ),
            legacy_json_refs AS (
                SELECT (public.extract_storage_object_path_status(pg_catalog.jsonb_build_array(n.val)->>0, $2)) AS st
                FROM legacy_json_nodes n
                WHERE pg_catalog.jsonb_typeof(n.val) = 'string'
                  AND (n.bucket_hint IS NULL OR n.bucket_hint = $2)
                  AND (n.obj_key IS NULL OR n.obj_key ~* '(path|url|file|image|attach|src|href|thumb|cover|pdf)')
            ),
            all_legacy_refs AS (
                SELECT st FROM legacy_scalar_refs
                UNION ALL
                SELECT st FROM legacy_json_refs
            )
            SELECT
                CASE
                    WHEN EXISTS (
                        SELECT 1 FROM all_legacy_refs
                        WHERE st->>'state' = 'resolved' AND st->>'path' = $1
                    ) THEN 'referenced'
                    WHEN EXISTS (
                        SELECT 1 FROM all_legacy_refs
                        WHERE st->>'state' = 'unresolved'
                    ) THEN 'unresolved'
                    ELSE 'unreferenced'
                END
        $dyn$ INTO v_paper_ref_state USING v_norm_path, p_bucket_id;

        IF v_paper_ref_state IN ('referenced', 'unresolved') THEN
            RETURN pg_catalog.jsonb_build_object('state', v_paper_ref_state, 'reason', 'legacy_papers_scan:' || v_paper_ref_state);
        END IF;
    END IF;

    IF p_bucket_id = 'community-pyqs' THEN
        IF EXISTS (
            SELECT 1 FROM public.community_pyqs cp
            WHERE cp.sections IS NOT NULL AND pg_catalog.jsonb_typeof(cp.sections::jsonb) <> 'array'
        ) THEN
            RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'corrupt_community_pyqs_sections_container');
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.community_pyqs cp
            WHERE (public.extract_storage_object_path_status(cp.file_path, 'community-pyqs')->>'state' = 'resolved'
                   AND public.extract_storage_object_path_status(cp.file_path, 'community-pyqs')->>'path' = v_norm_path)
               OR (public.extract_storage_object_path_status(cp.file_url, 'community-pyqs')->>'state' = 'resolved'
                   AND public.extract_storage_object_path_status(cp.file_url, 'community-pyqs')->>'path' = v_norm_path)
               OR EXISTS (
                   SELECT 1
                   FROM pg_catalog.jsonb_array_elements(COALESCE(cp.sections::jsonb, '[]'::jsonb)) sec,
                   LATERAL (
                       SELECT sec->>'filePath' AS val UNION ALL
                       SELECT sec->>'fileUrl' UNION ALL
                       SELECT sec->>'path' UNION ALL
                       SELECT sec->>'url' UNION ALL
                       SELECT ip FROM pg_catalog.jsonb_array_elements_text(
                           CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths') = 'array' THEN sec->'imagePaths' ELSE '[]'::jsonb END
                       ) ip UNION ALL
                       SELECT iu FROM pg_catalog.jsonb_array_elements_text(
                           CASE WHEN pg_catalog.jsonb_typeof(sec->'imageUrls') = 'array' THEN sec->'imageUrls' ELSE '[]'::jsonb END
                       ) iu
                   ) refs
                   WHERE public.extract_storage_object_path_status(refs.val, 'community-pyqs')->>'state' = 'resolved'
                     AND public.extract_storage_object_path_status(refs.val, 'community-pyqs')->>'path' = v_norm_path
               )
        ) THEN
            RETURN pg_catalog.jsonb_build_object('state', 'referenced', 'reason', 'referenced_in_community_pyqs');
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.community_pyqs cp
            WHERE public.extract_storage_object_path_status(cp.file_path, 'community-pyqs')->>'state' = 'unresolved'
               OR public.extract_storage_object_path_status(cp.file_url, 'community-pyqs')->>'state' = 'unresolved'
               OR EXISTS (
                   SELECT 1
                   FROM pg_catalog.jsonb_array_elements(COALESCE(cp.sections::jsonb, '[]'::jsonb)) sec
                   WHERE (sec ? 'imagePaths' AND sec->'imagePaths' IS NOT NULL AND pg_catalog.jsonb_typeof(sec->'imagePaths') <> 'array')
                      OR (sec ? 'imageUrls' AND sec->'imageUrls' IS NOT NULL AND pg_catalog.jsonb_typeof(sec->'imageUrls') <> 'array')
                      OR EXISTS (
                          SELECT 1 FROM (
                              SELECT sec->>'filePath' AS val UNION ALL
                              SELECT sec->>'fileUrl' UNION ALL
                              SELECT sec->>'path' UNION ALL
                              SELECT sec->>'url' UNION ALL
                              SELECT ip FROM pg_catalog.jsonb_array_elements_text(
                                  CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths') = 'array' THEN sec->'imagePaths' ELSE '[]'::jsonb END
                              ) ip UNION ALL
                              SELECT iu FROM pg_catalog.jsonb_array_elements_text(
                                  CASE WHEN pg_catalog.jsonb_typeof(sec->'imageUrls') = 'array' THEN sec->'imageUrls' ELSE '[]'::jsonb END
                              ) iu
                          ) refs
                          WHERE public.extract_storage_object_path_status(refs.val, 'community-pyqs')->>'state' = 'unresolved'
                      )
               )
        ) INTO v_has_unresolved;

        IF v_has_unresolved THEN
            RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'unresolved_community_pyqs_reference');
        END IF;

        RETURN pg_catalog.jsonb_build_object('state', 'unreferenced', 'reason', 'verified_unreferenced');

    ELSIF p_bucket_id = 'app-files' THEN
        IF EXISTS (
            SELECT 1 FROM public.study_projects sp
            WHERE (sp.revision_items IS NOT NULL AND pg_catalog.jsonb_typeof(sp.revision_items) <> 'array')
               OR (sp.note_attachments IS NOT NULL AND pg_catalog.jsonb_typeof(sp.note_attachments) <> 'array')
               OR EXISTS (
                   SELECT 1
                   FROM pg_catalog.jsonb_array_elements(
                       CASE WHEN pg_catalog.jsonb_typeof(sp.note_attachments) = 'array' THEN sp.note_attachments ELSE '[]'::jsonb END
                   ) att
                   WHERE att ? 'pages' AND att->'pages' IS NOT NULL AND pg_catalog.jsonb_typeof(att->'pages') <> 'array'
               )
        ) THEN
            RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'corrupt_study_projects_json_container');
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.study_projects sp
            WHERE EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(COALESCE(sp.revision_items, '[]'::jsonb)) rev
                WHERE (public.extract_storage_object_path_status(rev->>'attachmentPath', 'app-files')->>'state' = 'resolved'
                       AND public.extract_storage_object_path_status(rev->>'attachmentPath', 'app-files')->>'path' = v_norm_path)
                   OR (public.extract_storage_object_path_status(rev->>'attachmentUrl', 'app-files')->>'state' = 'resolved'
                       AND public.extract_storage_object_path_status(rev->>'attachmentUrl', 'app-files')->>'path' = v_norm_path)
            )
            OR EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(COALESCE(sp.note_attachments, '[]'::jsonb)) att,
                     pg_catalog.jsonb_array_elements(COALESCE(att->'pages', '[]'::jsonb)) pg_obj
                WHERE COALESCE(NULLIF(pg_catalog.btrim(pg_obj->>'storageBucket'), ''), 'app-files') = 'app-files'
                  AND (
                      (public.extract_storage_object_path_status(pg_obj->>'storagePath', 'app-files')->>'state' = 'resolved'
                       AND public.extract_storage_object_path_status(pg_obj->>'storagePath', 'app-files')->>'path' = v_norm_path)
                      OR (public.extract_storage_object_path_status(pg_obj->>'url', 'app-files')->>'state' = 'resolved'
                          AND public.extract_storage_object_path_status(pg_obj->>'url', 'app-files')->>'path' = v_norm_path)
                  )
            )
        ) THEN
            RETURN pg_catalog.jsonb_build_object('state', 'referenced', 'reason', 'referenced_in_study_projects');
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.study_projects sp
            WHERE EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(COALESCE(sp.revision_items, '[]'::jsonb)) rev
                WHERE public.extract_storage_object_path_status(rev->>'attachmentPath', 'app-files')->>'state' = 'unresolved'
                   OR public.extract_storage_object_path_status(rev->>'attachmentUrl', 'app-files')->>'state' = 'unresolved'
            )
            OR EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(COALESCE(sp.note_attachments, '[]'::jsonb)) att,
                     pg_catalog.jsonb_array_elements(COALESCE(att->'pages', '[]'::jsonb)) pg_obj
                WHERE COALESCE(NULLIF(pg_catalog.btrim(pg_obj->>'storageBucket'), ''), 'app-files') = 'app-files'
                  AND (
                      public.extract_storage_object_path_status(pg_obj->>'storagePath', 'app-files')->>'state' = 'unresolved'
                      OR public.extract_storage_object_path_status(pg_obj->>'url', 'app-files')->>'state' = 'unresolved'
                  )
            )
        ) INTO v_has_unresolved;

        IF v_has_unresolved THEN
            RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'unresolved_study_projects_reference');
        END IF;

        RETURN pg_catalog.jsonb_build_object('state', 'unreferenced', 'reason', 'verified_unreferenced');
    END IF;

    RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'unsupported_bucket');
EXCEPTION WHEN OTHERS THEN
    RETURN pg_catalog.jsonb_build_object('state', 'unresolved', 'reason', 'scan_exception:' || SQLERRM);
END;
$$;
ALTER FUNCTION public.check_storage_object_reference(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_storage_object_reference(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_storage_object_reference(text, text) TO service_role;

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
    upload_attempt_id uuid,
    upload_state text NOT NULL DEFAULT 'active_upload' CHECK (upload_state IN ('active_upload', 'abandoned', 'detached_asset')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN (
        'pending',
        'deletion_claimed',
        'deletion_retry',
        'completed',
        'skipped_referenced',
        'blocked_referenced',
        'unresolved_reference'
    )),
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

CREATE INDEX IF NOT EXISTS idx_storage_cleanup_queue_attention
ON public.storage_cleanup_queue (status, updated_at)
WHERE status IN ('blocked_referenced', 'unresolved_reference') OR retry_count >= 12;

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
      AND (
          v_subject IS NULL
          OR pr.norm_subject LIKE '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_subject, '\', '\\'), '%', '\%'), '_', '\_') || '%' ESCAPE '\'
      )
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
REVOKE ALL ON FUNCTION public.get_my_paper_requests() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_paper_requests() TO authenticated;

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

-- 7. Shared Cleanup Reactivation Helper & Client/Worker Queue RPCs
--    (Guarded DO UPDATE reactivates ONLY skipped_referenced/pending; never touches deletion_claimed/deletion_retry/completed/quarantined rows)
CREATE OR REPLACE FUNCTION app_private.enqueue_detached_storage_cleanup(
    p_bucket_id text,
    p_owner_user_id uuid,
    p_object_paths text[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now timestamptz := pg_catalog.now();
    v_owner_key text;
    v_clean text;
    v_queued integer := 0;
BEGIN
    IF p_bucket_id NOT IN ('community-pyqs', 'app-files') OR p_object_paths IS NULL THEN
        RETURN 0;
    END IF;

    -- Acquire Level 4 per-owner advisory locks in deterministic okey ASC order before UPSERT
    FOR v_owner_key IN
        SELECT DISTINCT COALESCE(p_owner_user_id::text, pg_catalog.split_part(clean_p, '/', 1)) AS okey
        FROM (
            SELECT pg_catalog.ltrim(pg_catalog.btrim(p), '/') AS clean_p
            FROM pg_catalog.unnest(p_object_paths) AS p
            WHERE p IS NOT NULL AND pg_catalog.btrim(p) <> ''
        ) s
        WHERE clean_p <> '' AND clean_p NOT LIKE '%..%' AND COALESCE(p_owner_user_id::text, pg_catalog.split_part(clean_p, '/', 1)) <> ''
        ORDER BY okey ASC
    LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_owner_key, 0));
    END LOOP;

    FOR v_clean IN
        SELECT DISTINCT pg_catalog.ltrim(pg_catalog.btrim(p), '/') AS clean_p
        FROM pg_catalog.unnest(p_object_paths) AS p
        WHERE p IS NOT NULL AND pg_catalog.btrim(p) <> ''
          AND pg_catalog.ltrim(pg_catalog.btrim(p), '/') NOT LIKE '%..%'
        ORDER BY clean_p ASC
    LOOP
        INSERT INTO public.storage_cleanup_queue (
            bucket_id, owner_user_id, object_path, upload_state, status, result_detail, lease_expires_at, eligible_after
        )
        VALUES (
            p_bucket_id, p_owner_user_id, v_clean, 'detached_asset', 'pending', 'detached_asset_queued', v_now, v_now + interval '30 seconds'
        )
        ON CONFLICT (bucket_id, object_path) DO UPDATE
        SET owner_user_id = COALESCE(EXCLUDED.owner_user_id, public.storage_cleanup_queue.owner_user_id),
            upload_state = 'detached_asset',
            status = 'pending',
            result_detail = 'reactivated_after_detach',
            lease_expires_at = EXCLUDED.lease_expires_at,
            eligible_after = LEAST(public.storage_cleanup_queue.eligible_after, EXCLUDED.eligible_after),
            last_error = NULL,
            updated_at = v_now
        WHERE public.storage_cleanup_queue.status IN ('skipped_referenced', 'pending');

        IF FOUND THEN
            v_queued := v_queued + 1;
        END IF;
    END LOOP;

    RETURN v_queued;
END;
$$;
ALTER FUNCTION app_private.enqueue_detached_storage_cleanup(text, uuid, text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.enqueue_detached_storage_cleanup(text, uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_storage_cleanup_candidates(
    p_bucket_id text,
    p_object_paths text[],
    p_lease_until timestamptz,
    p_upload_attempt_id uuid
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
    IF p_upload_attempt_id IS NULL THEN
        RAISE EXCEPTION 'p_upload_attempt_id is required.' USING ERRCODE = '22023';
    END IF;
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
            IF v_existing.status IN ('deletion_claimed', 'deletion_retry', 'completed', 'blocked_referenced', 'unresolved_reference', 'skipped_referenced') THEN
                RAISE EXCEPTION 'Object path is committed, retired, or quarantined and cannot be reused: %', v_clean USING ERRCODE = '40901';
            END IF;
            IF v_existing.upload_state IN ('detached_asset', 'abandoned') THEN
                RAISE EXCEPTION 'Object path was detached or abandoned and requires a fresh path: %', v_clean USING ERRCODE = '40901';
            END IF;
            IF v_existing.owner_user_id IS DISTINCT FROM v_uid OR v_existing.upload_attempt_id IS DISTINCT FROM p_upload_attempt_id THEN
                RAISE EXCEPTION 'Object path belongs to another upload attempt or owner: %', v_clean USING ERRCODE = '40901';
            END IF;

            -- Idempotent lease renewal permitted ONLY when active_upload + pending + same owner + same upload_attempt_id
            UPDATE public.storage_cleanup_queue
            SET lease_expires_at = GREATEST(v_existing.lease_expires_at, v_lease),
                eligible_after = GREATEST(v_existing.eligible_after, v_lease),
                result_detail = 'same_attempt_lease_renewed',
                updated_at = v_now
            WHERE id = v_existing.id
              AND status = 'pending'
              AND upload_state = 'active_upload'
              AND owner_user_id = v_uid
              AND upload_attempt_id IS NOT DISTINCT FROM p_upload_attempt_id;
        ELSE
            INSERT INTO public.storage_cleanup_queue (
                bucket_id, owner_user_id, object_path, upload_attempt_id, upload_state, status, lease_expires_at, eligible_after
            )
            VALUES (
                p_bucket_id, v_uid, v_clean, p_upload_attempt_id, 'active_upload', 'pending', v_lease, v_lease
            );
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object('registered', true, 'uploadAttemptId', p_upload_attempt_id, 'leaseUntil', v_lease);
END;
$$;
ALTER FUNCTION public.register_storage_cleanup_candidates(text, text[], timestamptz, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.register_storage_cleanup_candidates(text, text[], timestamptz, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.register_storage_cleanup_candidates(text, text[], timestamptz, uuid) TO authenticated;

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
          AND status IN ('deletion_claimed', 'deletion_retry', 'completed', 'blocked_referenced', 'unresolved_reference')
    ) THEN
        RAISE EXCEPTION 'One or more uploaded paths already entered permanent deletion or quarantine.' USING ERRCODE = '40901';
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

-- 8. Service-Role Worker Claim & Result RPCs (Unconditional Fail-Closed Ref Scan + Quarantine)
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
    v_remaining integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_now timestamptz := pg_catalog.now();
    v_lease_until timestamptz := v_now + interval '5 minutes';
    v_owner_key text;
    v_row public.storage_cleanup_queue%ROWTYPE;
    v_ref jsonb;
    v_ref_state text;
BEGIN
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.' USING ERRCODE = '42501';
    END IF;

    -- Lock candidate owners in deterministic ASC order (Level 4) while enforcing strict GLOBAL batch limit (v_remaining)
    <<owner_loop>>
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
        EXIT owner_loop WHEN v_remaining <= 0;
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
            LIMIT v_remaining
            FOR UPDATE OF q SKIP LOCKED
        LOOP
            v_remaining := v_remaining - 1;

            -- Unconditional live reference check BEFORE claiming ANY row (pending, deletion_retry, or expired deletion_claimed)
            v_ref := public.check_storage_object_reference(v_row.bucket_id, v_row.object_path);
            v_ref_state := COALESCE(v_ref->>'state', 'unresolved');

            IF v_ref_state = 'referenced' THEN
                IF v_row.status = 'pending' THEN
                    UPDATE public.storage_cleanup_queue
                    SET status = 'skipped_referenced',
                        result_detail = COALESCE(v_ref->>'reason', 'referenced_by_live_record'),
                        worker_lease_id = NULL,
                        worker_lease_until = NULL,
                        updated_at = v_now
                    WHERE public.storage_cleanup_queue.id = v_row.id;
                ELSE
                    UPDATE public.storage_cleanup_queue
                    SET status = 'blocked_referenced',
                        result_detail = COALESCE(v_ref->>'reason', 'post_retire_live_reference'),
                        last_error = 'Quarantined: live reference detected on retired cleanup row',
                        worker_lease_id = NULL,
                        worker_lease_until = NULL,
                        updated_at = v_now
                    WHERE public.storage_cleanup_queue.id = v_row.id;
                END IF;
            ELSIF v_ref_state <> 'unreferenced' THEN
                UPDATE public.storage_cleanup_queue
                SET status = 'unresolved_reference',
                    result_detail = COALESCE(v_ref->>'reason', 'unresolved_reference_scan'),
                    last_error = 'Fail-closed: unable to prove zero references',
                    worker_lease_id = NULL,
                    worker_lease_until = NULL,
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
    END LOOP owner_loop;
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
    v_clean_paths text[] := ARRAY[]::text[];
    v_p text;
    v_clean text;
    v_clean_file_path text;
    v_own_status text;
    v_server_status text := 'active';
    v_now timestamptz := pg_catalog.now();
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    PERFORM app_private.assert_user_not_suspended(v_uid);

    IF pg_catalog.btrim(COALESCE(p_title, '')) = ''
       OR pg_catalog.btrim(COALESCE(p_subject, '')) = ''
       OR pg_catalog.btrim(COALESCE(p_grade, '')) = ''
       OR pg_catalog.btrim(COALESCE(p_exam_board, '')) = ''
       OR pg_catalog.btrim(COALESCE(p_file_name, '')) = ''
       OR pg_catalog.btrim(COALESCE(p_file_path, '')) = ''
    THEN
        RAISE EXCEPTION 'Required paper metadata and file path must be provided.' USING ERRCODE = '22023';
    END IF;
    IF p_year IS NOT NULL AND (p_year < 1950 OR p_year > 2100) THEN
        RAISE EXCEPTION 'Paper year must be between 1950 and 2100.' USING ERRCODE = '22023';
    END IF;
    IF p_total_marks IS NOT NULL AND p_total_marks <= 0 THEN
        RAISE EXCEPTION 'Total marks must be a positive integer.' USING ERRCODE = '22023';
    END IF;
    IF p_time_allowed_minutes IS NOT NULL AND p_time_allowed_minutes <= 0 THEN
        RAISE EXCEPTION 'Time allowed must be a positive integer.' USING ERRCODE = '22023';
    END IF;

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

    IF p_request_id IS NOT NULL THEN
        SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Target request not found.' USING ERRCODE = 'P0002'; END IF;

        PERFORM pg_catalog.pg_advisory_xact_lock(
            public.paper_request_advisory_key(v_req.exam_board, v_req.grade, v_req.subject, v_req.year, v_req.exam_type, v_req.session_or_shift, v_req.set_code)
        );
        SELECT * INTO v_req FROM public.paper_requests WHERE id = p_request_id FOR UPDATE;

        IF v_idem IS NOT NULL
           AND v_req.fulfillment_idempotency_key = v_idem
           AND v_req.fulfilled_by_user_id = v_uid
           AND v_req.fulfilled_paper_id IS NOT NULL
        THEN
            SELECT * INTO v_existing_paper FROM public.community_pyqs WHERE id = v_req.fulfilled_paper_id;
            IF FOUND THEN
                RETURN pg_catalog.jsonb_build_object(
                    'idempotentReplay', true,
                    'paper', pg_catalog.to_jsonb(v_existing_paper),
                    'requestStatus', v_req.status,
                    'requestId', v_req.id
                );
            END IF;
        END IF;

        IF v_req.status <> 'open' THEN
            RAISE EXCEPTION 'Request is no longer open (current status: %).', v_req.status USING ERRCODE = '40901';
        END IF;
    END IF;

    v_clean_file_path := pg_catalog.ltrim(pg_catalog.btrim(p_file_path), '/');
    v_paths := pg_catalog.array_append(v_paths, v_clean_file_path);

    IF p_sections IS NOT NULL AND pg_catalog.jsonb_typeof(p_sections) = 'array' THEN
        FOR v_p IN
            SELECT elem FROM pg_catalog.jsonb_array_elements(p_sections) sec,
            pg_catalog.jsonb_array_elements_text(
                CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths') = 'array' THEN sec->'imagePaths' ELSE '[]'::jsonb END
            ) elem
        LOOP
            v_paths := pg_catalog.array_append(v_paths, pg_catalog.ltrim(pg_catalog.btrim(v_p), '/'));
        END LOOP;
    END IF;

    SELECT pg_catalog.array_agg(DISTINCT p ORDER BY p ASC)
    INTO v_clean_paths
    FROM pg_catalog.unnest(v_paths) AS p
    WHERE p IS NOT NULL AND p <> '';

    IF v_clean_paths IS NULL OR pg_catalog.array_length(v_clean_paths, 1) IS NULL THEN
        RAISE EXCEPTION 'At least one uploaded file path is required.' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_uid::text, 0));

    FOREACH v_clean IN ARRAY v_clean_paths
    LOOP
        IF v_clean = '' OR v_clean LIKE '%..%' OR v_clean NOT LIKE (v_uid::text || '/%') THEN
            RAISE EXCEPTION 'Unauthorized file_path prefix.' USING ERRCODE = '42501';
        END IF;
        v_own_status := app_private.check_storage_object_ownership('community-pyqs', v_clean, v_uid);
        IF v_own_status <> 'owned' THEN
            RAISE EXCEPTION 'Storage object ownership failed (%): %', v_own_status, v_clean USING ERRCODE = '42501';
        END IF;
        IF EXISTS (
            SELECT 1 FROM public.storage_cleanup_queue q
            WHERE q.bucket_id = 'community-pyqs' AND q.object_path = v_clean
              AND q.status IN ('deletion_claimed', 'deletion_retry', 'completed', 'blocked_referenced', 'unresolved_reference')
        ) THEN
            RAISE EXCEPTION 'Object path entered deletion or quarantine and must be re-uploaded.' USING ERRCODE = '40901';
        END IF;
    END LOOP;

    UPDATE public.storage_cleanup_queue
    SET status = 'skipped_referenced',
        result_detail = 'committed_during_publish',
        updated_at = v_now
    WHERE bucket_id = 'community-pyqs'
      AND object_path = ANY(v_clean_paths)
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
        pg_catalog.btrim(p_file_name), v_clean_file_path, pg_catalog.btrim(COALESCE(p_file_url, '')), GREATEST(0, COALESCE(p_file_size_bytes, 0)),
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
    v_request_id uuid;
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

    SELECT request_id INTO v_request_id
    FROM public.paper_request_spam_reports
    WHERE id = p_report_id;

    IF NOT FOUND THEN RAISE EXCEPTION 'Spam report not found.' USING ERRCODE = 'P0002'; END IF;

    IF v_clean_action = 'remove_request' THEN
        SELECT * INTO v_req FROM public.paper_requests WHERE id = v_request_id FOR UPDATE;
        SELECT * INTO v_rep FROM public.paper_request_spam_reports WHERE id = p_report_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Spam report not found.' USING ERRCODE = 'P0002'; END IF;

        IF v_req.id IS NOT NULL AND v_req.status IN ('open', 'fulfillment_pending') THEN
            UPDATE public.paper_requests
            SET status = 'cancelled',
                cancellation_reason = COALESCE(NULLIF(pg_catalog.btrim(p_note), ''), 'Removed by Administrator for spam'),
                cancelled_at = v_now,
                updated_at = v_now
            WHERE id = v_req.id;
        END IF;
    ELSE
        SELECT * INTO v_rep FROM public.paper_request_spam_reports WHERE id = p_report_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Spam report not found.' USING ERRCODE = 'P0002'; END IF;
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

-- 11. Upgrade M1 Revision Queue Validation & Deletion in M3 for Cleanup Queue Coordination + Write Triggers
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
    v_now timestamptz := pg_catalog.now();
    v_now_iso text := to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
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

        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || p_uid::text, 0));

        v_own_status := app_private.check_storage_object_ownership('app-files', v_attachment_path, p_uid);
        IF v_own_status <> 'owned' THEN
            RAISE EXCEPTION 'Attachment ownership check failed (%).', v_own_status USING ERRCODE = '42501';
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.storage_cleanup_queue q
            WHERE q.bucket_id = 'app-files'
              AND q.object_path = v_attachment_path
              AND q.status IN ('deletion_claimed', 'deletion_retry', 'completed', 'blocked_referenced', 'unresolved_reference')
        ) THEN
            RAISE EXCEPTION 'Attachment path entered deletion or quarantine and must be re-uploaded.' USING ERRCODE = '40901';
        END IF;

        UPDATE public.storage_cleanup_queue
        SET status = 'skipped_referenced',
            result_detail = 'committed_by_revision_item',
            updated_at = v_now
        WHERE bucket_id = 'app-files'
          AND object_path = v_attachment_path
          AND status = 'pending';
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
    v_still_used boolean := false;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
    IF v_clean_id = '' THEN RAISE EXCEPTION 'Item identifier is required.' USING ERRCODE = '22023'; END IF;

    SELECT * INTO v_proj
    FROM public.study_projects
    WHERE id = p_project_id AND user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Project not found or access denied.' USING ERRCODE = '42501'; END IF;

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
    WHERE id = p_project_id AND user_id = v_uid;

    IF v_removed_path IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(v_next_items) e
            WHERE NULLIF(pg_catalog.btrim(e->>'attachmentPath'), '') = v_removed_path
        ) INTO v_still_used;

        IF NOT v_still_used THEN
            PERFORM app_private.enqueue_detached_storage_cleanup('app-files', v_uid, ARRAY[v_removed_path]);
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'success', true, 'removedAttachmentPath', v_removed_path, 'items', v_next_items
    );
END;
$$;
ALTER FUNCTION public.delete_project_revision_item(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_project_revision_item(text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_project_revision_item(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION app_private.extract_study_project_app_files_paths(
    p_revision_items jsonb,
    p_note_attachments jsonb
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT p ORDER BY p ASC), ARRAY[]::text[])
    FROM (
        SELECT (public.extract_storage_object_path_status(rev->>'attachmentPath', 'app-files'))->>'path' AS p
        FROM pg_catalog.jsonb_array_elements(
            CASE WHEN pg_catalog.jsonb_typeof(p_revision_items) = 'array' THEN p_revision_items ELSE '[]'::jsonb END
        ) rev
        WHERE (public.extract_storage_object_path_status(rev->>'attachmentPath', 'app-files'))->>'state' = 'resolved'
        UNION ALL
        SELECT (public.extract_storage_object_path_status(pg_obj->>'storagePath', 'app-files'))->>'path' AS p
        FROM pg_catalog.jsonb_array_elements(
            CASE WHEN pg_catalog.jsonb_typeof(p_note_attachments) = 'array' THEN p_note_attachments ELSE '[]'::jsonb END
        ) att,
        pg_catalog.jsonb_array_elements(
            CASE WHEN pg_catalog.jsonb_typeof(att->'pages') = 'array' THEN att->'pages' ELSE '[]'::jsonb END
        ) pg_obj
        WHERE COALESCE(NULLIF(pg_catalog.btrim(pg_obj->>'storageBucket'), ''), 'app-files') = 'app-files'
          AND (public.extract_storage_object_path_status(pg_obj->>'storagePath', 'app-files'))->>'state' = 'resolved'
    ) sub
    WHERE p IS NOT NULL AND p <> '';
$$;
ALTER FUNCTION app_private.extract_study_project_app_files_paths(jsonb, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.extract_study_project_app_files_paths(jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.study_projects_before_write_guard_and_cleanup_app_files()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_old_paths text[] := ARRAY[]::text[];
    v_new_paths text[] := ARRAY[]::text[];
    v_added_paths text[] := ARRAY[]::text[];
    v_detached_paths text[] := ARRAY[]::text[];
    v_p text;
    v_own_status text;
    v_now timestamptz := pg_catalog.now();
BEGIN
    v_new_paths := app_private.extract_study_project_app_files_paths(NEW.revision_items, NEW.note_attachments);
    IF TG_OP = 'UPDATE' THEN
        v_old_paths := app_private.extract_study_project_app_files_paths(OLD.revision_items, OLD.note_attachments);
    END IF;

    SELECT COALESCE(pg_catalog.array_agg(p ORDER BY p ASC), ARRAY[]::text[])
    INTO v_added_paths
    FROM pg_catalog.unnest(v_new_paths) AS p
    WHERE NOT (p = ANY(v_old_paths));

    SELECT COALESCE(pg_catalog.array_agg(p ORDER BY p ASC), ARRAY[]::text[])
    INTO v_detached_paths
    FROM pg_catalog.unnest(v_old_paths) AS p
    WHERE NOT (p = ANY(v_new_paths));

    IF pg_catalog.array_length(v_added_paths, 1) IS NULL AND pg_catalog.array_length(v_detached_paths, 1) IS NULL THEN
        RETURN NEW;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || NEW.user_id::text, 0));

    IF pg_catalog.array_length(v_added_paths, 1) IS NOT NULL THEN
        IF v_jwt_role <> 'service_role' THEN
            FOREACH v_p IN ARRAY v_added_paths
            LOOP
                IF v_p NOT LIKE (NEW.user_id::text || '/%') THEN
                    RAISE EXCEPTION 'Unauthorized app-files path prefix: %', v_p USING ERRCODE = '42501';
                END IF;
                v_own_status := app_private.check_storage_object_ownership('app-files', v_p, NEW.user_id);
                IF v_own_status <> 'owned' THEN
                    RAISE EXCEPTION 'App-files ownership check failed (%): %', v_own_status, v_p USING ERRCODE = '42501';
                END IF;
            END LOOP;
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.storage_cleanup_queue q
            WHERE q.bucket_id = 'app-files'
              AND q.object_path = ANY(v_added_paths)
              AND q.status IN ('deletion_claimed', 'deletion_retry', 'completed', 'blocked_referenced', 'unresolved_reference')
        ) THEN
            RAISE EXCEPTION 'Referenced app-files path entered deletion or quarantine and must be re-uploaded.' USING ERRCODE = '40901';
        END IF;

        UPDATE public.storage_cleanup_queue
        SET status = 'skipped_referenced',
            result_detail = 'committed_by_project_write',
            updated_at = v_now
        WHERE bucket_id = 'app-files'
          AND object_path = ANY(v_added_paths)
          AND status = 'pending';
    END IF;

    IF pg_catalog.array_length(v_detached_paths, 1) IS NOT NULL THEN
        PERFORM app_private.enqueue_detached_storage_cleanup('app-files', OLD.user_id, v_detached_paths);
    END IF;

    RETURN NEW;
END;
$$;
ALTER FUNCTION public.study_projects_before_write_guard_and_cleanup_app_files() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.study_projects_before_write_guard_and_cleanup_app_files() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_01_study_projects_before_write_guard_and_cleanup_app_files ON public.study_projects;
CREATE TRIGGER trg_01_study_projects_before_write_guard_and_cleanup_app_files
BEFORE INSERT OR UPDATE OF revision_items, note_attachments ON public.study_projects
FOR EACH ROW
EXECUTE FUNCTION public.study_projects_before_write_guard_and_cleanup_app_files();

CREATE OR REPLACE FUNCTION app_private.extract_community_pyq_paths(
    p_file_path text,
    p_file_url text,
    p_sections jsonb
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT p ORDER BY p ASC), ARRAY[]::text[])
    FROM (
        SELECT (public.extract_storage_object_path_status(p_file_path, 'community-pyqs'))->>'path' AS p
        WHERE (public.extract_storage_object_path_status(p_file_path, 'community-pyqs'))->>'state' = 'resolved'
        UNION ALL
        SELECT (public.extract_storage_object_path_status(p_file_url, 'community-pyqs'))->>'path' AS p
        WHERE (public.extract_storage_object_path_status(p_file_url, 'community-pyqs'))->>'state' = 'resolved'
        UNION ALL
        SELECT (public.extract_storage_object_path_status(refs.val, 'community-pyqs'))->>'path' AS p
        FROM pg_catalog.jsonb_array_elements(
            CASE WHEN pg_catalog.jsonb_typeof(p_sections) = 'array' THEN p_sections ELSE '[]'::jsonb END
        ) sec,
        LATERAL (
            SELECT sec->>'filePath' AS val UNION ALL
            SELECT sec->>'fileUrl' UNION ALL
            SELECT sec->>'path' UNION ALL
            SELECT sec->>'url' UNION ALL
            SELECT ip FROM pg_catalog.jsonb_array_elements_text(
                CASE WHEN pg_catalog.jsonb_typeof(sec->'imagePaths') = 'array' THEN sec->'imagePaths' ELSE '[]'::jsonb END
            ) ip UNION ALL
            SELECT iu FROM pg_catalog.jsonb_array_elements_text(
                CASE WHEN pg_catalog.jsonb_typeof(sec->'imageUrls') = 'array' THEN sec->'imageUrls' ELSE '[]'::jsonb END
            ) iu
        ) refs
        WHERE (public.extract_storage_object_path_status(refs.val, 'community-pyqs'))->>'state' = 'resolved'
    ) sub
    WHERE p IS NOT NULL AND p <> '';
$$;
ALTER FUNCTION app_private.extract_community_pyq_paths(text, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.extract_community_pyq_paths(text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.community_pyqs_before_write_cleanup_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_jwt_role text := COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '');
    v_old_paths text[] := ARRAY[]::text[];
    v_new_paths text[] := ARRAY[]::text[];
    v_added_paths text[] := ARRAY[]::text[];
    v_detached_paths text[] := ARRAY[]::text[];
    v_owner_key text;
    v_p text;
    v_own_status text;
    v_now timestamptz := pg_catalog.now();
BEGIN
    v_new_paths := app_private.extract_community_pyq_paths(NEW.file_path, NEW.file_url, NEW.sections::jsonb);
    IF TG_OP = 'UPDATE' THEN
        v_old_paths := app_private.extract_community_pyq_paths(OLD.file_path, OLD.file_url, OLD.sections::jsonb);
    END IF;

    SELECT COALESCE(pg_catalog.array_agg(p ORDER BY p ASC), ARRAY[]::text[])
    INTO v_added_paths
    FROM pg_catalog.unnest(v_new_paths) AS p
    WHERE NOT (p = ANY(v_old_paths));

    SELECT COALESCE(pg_catalog.array_agg(p ORDER BY p ASC), ARRAY[]::text[])
    INTO v_detached_paths
    FROM pg_catalog.unnest(v_old_paths) AS p
    WHERE NOT (p = ANY(v_new_paths));

    IF pg_catalog.array_length(v_added_paths, 1) IS NULL AND pg_catalog.array_length(v_detached_paths, 1) IS NULL THEN
        RETURN NEW;
    END IF;

    FOR v_owner_key IN
        SELECT DISTINCT COALESCE(NEW.uploader_id::text, OLD.uploader_id::text, pg_catalog.split_part(p, '/', 1)) AS okey
        FROM pg_catalog.unnest(v_added_paths || v_detached_paths) AS p
        WHERE COALESCE(NEW.uploader_id::text, OLD.uploader_id::text, pg_catalog.split_part(p, '/', 1)) <> ''
        ORDER BY okey ASC
    LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_cleanup_user:' || v_owner_key, 0));
    END LOOP;

    IF pg_catalog.array_length(v_added_paths, 1) IS NOT NULL THEN
        IF v_jwt_role <> 'service_role' AND NOT COALESCE(public.is_admin(auth.uid()), false) THEN
            FOREACH v_p IN ARRAY v_added_paths
            LOOP
                IF NEW.uploader_id IS NULL OR v_p NOT LIKE (NEW.uploader_id::text || '/%') THEN
                    RAISE EXCEPTION 'Unauthorized community-pyqs path prefix: %', v_p USING ERRCODE = '42501';
                END IF;
                v_own_status := app_private.check_storage_object_ownership('community-pyqs', v_p, NEW.uploader_id);
                IF v_own_status <> 'owned' THEN
                    RAISE EXCEPTION 'Community-pyqs ownership check failed (%): %', v_own_status, v_p USING ERRCODE = '42501';
                END IF;
            END LOOP;
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.storage_cleanup_queue q
            WHERE q.bucket_id = 'community-pyqs'
              AND q.object_path = ANY(v_added_paths)
              AND q.status IN ('deletion_claimed', 'deletion_retry', 'completed', 'blocked_referenced', 'unresolved_reference')
        ) THEN
            RAISE EXCEPTION 'Referenced community-pyqs path entered deletion or quarantine and must be re-uploaded.' USING ERRCODE = '40901';
        END IF;

        UPDATE public.storage_cleanup_queue
        SET status = 'skipped_referenced',
            result_detail = 'committed_by_paper_write',
            updated_at = v_now
        WHERE bucket_id = 'community-pyqs'
          AND object_path = ANY(v_added_paths)
          AND status = 'pending';
    END IF;

    IF pg_catalog.array_length(v_detached_paths, 1) IS NOT NULL THEN
        PERFORM app_private.enqueue_detached_storage_cleanup(
            'community-pyqs',
            COALESCE(OLD.uploader_id, NEW.uploader_id),
            v_detached_paths
        );
    END IF;

    RETURN NEW;
END;
$$;
ALTER FUNCTION public.community_pyqs_before_write_cleanup_guard() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.community_pyqs_before_write_cleanup_guard() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_02_community_pyqs_before_write_cleanup_guard ON public.community_pyqs;
DROP TRIGGER IF EXISTS trg_zz_community_pyqs_before_write_cleanup_guard ON public.community_pyqs;
CREATE TRIGGER trg_zz_community_pyqs_before_write_cleanup_guard
BEFORE INSERT OR UPDATE OF file_path, file_url, sections ON public.community_pyqs
FOR EACH ROW
EXECUTE FUNCTION public.community_pyqs_before_write_cleanup_guard();

-- 12. Safe-Reopening, Moderation Sync & Account-Deletion Durability Triggers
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

CREATE OR REPLACE FUNCTION public.community_pyqs_before_delete_queue_storage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_paths text[];
BEGIN
    v_paths := app_private.extract_community_pyq_paths(OLD.file_path, OLD.file_url, OLD.sections::jsonb);
    IF pg_catalog.array_length(v_paths, 1) IS NOT NULL THEN
        PERFORM app_private.enqueue_detached_storage_cleanup('community-pyqs', OLD.uploader_id, v_paths);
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

CREATE OR REPLACE FUNCTION public.study_projects_before_delete_queue_app_files()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_paths text[];
BEGIN
    v_paths := app_private.extract_study_project_app_files_paths(OLD.revision_items, OLD.note_attachments);
    IF pg_catalog.array_length(v_paths, 1) IS NOT NULL THEN
        PERFORM app_private.enqueue_detached_storage_cleanup('app-files', OLD.user_id, v_paths);
    END IF;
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
    v_req_id uuid;
    v_admin_email text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;

    v_is_admin := public.is_admin(v_uid);

    SELECT * INTO v_row
    FROM public.community_pyqs
    WHERE id = p_paper_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('deleted', false, 'error', 'Paper not found.');
    END IF;

    IF v_row.uploader_id IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Permission denied: only the uploader or a verified admin can delete this paper.' USING ERRCODE = '42501';
    END IF;

    DELETE FROM public.saved_papers WHERE paper_id = p_paper_id::text;
    DELETE FROM public.paper_ratings WHERE paper_id = p_paper_id::text;
    DELETE FROM public.paper_reports WHERE paper_id = p_paper_id::text;
    DELETE FROM public.paper_moderation_states WHERE paper_id = p_paper_id;

    FOR v_req_id IN
        SELECT id FROM public.paper_requests
        WHERE fulfilled_paper_id = p_paper_id
          AND status IN ('fulfilled', 'fulfillment_pending')
        ORDER BY id ASC
    LOOP
        PERFORM app_private.safe_reopen_or_resolve_request(v_req_id, 'fulfilled_paper_deleted');
    END LOOP;

    FOR v_req_id IN
        SELECT id FROM public.paper_requests
        WHERE fulfilled_paper_id = p_paper_id
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        UPDATE public.paper_requests
        SET fulfilled_paper_id = NULL,
            updated_at = pg_catalog.now()
        WHERE id = v_req_id;
    END LOOP;

    IF pg_catalog.to_regclass('public.study_projects') IS NOT NULL THEN
        PERFORM 1
        FROM public.study_projects sp
        WHERE pg_catalog.jsonb_typeof(sp.paper_ids) = 'array'
          AND sp.paper_ids @> pg_catalog.jsonb_build_array(p_paper_id::text)
        ORDER BY sp.id ASC
        FOR UPDATE;

        UPDATE public.study_projects sp
        SET
            paper_ids = COALESCE(
                (
                    SELECT pg_catalog.jsonb_agg(elem)
                    FROM pg_catalog.jsonb_array_elements_text(
                        CASE
                            WHEN pg_catalog.jsonb_typeof(sp.paper_ids) = 'array' THEN sp.paper_ids
                            ELSE '[]'::jsonb
                        END
                    ) AS elem
                    WHERE elem <> p_paper_id::text
                ),
                '[]'::jsonb
            ),
            updated_at = pg_catalog.now()
        WHERE pg_catalog.jsonb_typeof(sp.paper_ids) = 'array'
          AND sp.paper_ids @> pg_catalog.jsonb_build_array(p_paper_id::text);
    END IF;

    DELETE FROM public.community_pyqs WHERE id = p_paper_id;

    IF pg_catalog.to_regclass('public.papers') IS NOT NULL THEN
        DELETE FROM public.papers WHERE id::text = p_paper_id::text;
    END IF;

    IF v_is_admin THEN
        SELECT COALESCE(NULLIF(pg_catalog.btrim(u.email), ''), 'Studify Administrator')
        INTO v_admin_email
        FROM auth.users u
        WHERE u.id = v_uid;

        INSERT INTO public.moderation_logs (
            moderator_id, action, target_type, target_id, reason, metadata
        )
        VALUES (
            v_uid,
            'permanent_delete_paper',
            'paper',
            p_paper_id::text,
            'Permanent deletion confirmed after Storage object cleanup',
            jsonb_build_object(
                'moderatorEmail', COALESCE(v_admin_email, 'Studify Administrator'),
                'paperTitle', v_row.title,
                'uploaderId', v_row.uploader_id
            )
        );
    END IF;

    RETURN jsonb_build_object('deleted', true, 'id', p_paper_id);
END;
$$;
ALTER FUNCTION public.delete_community_pyq_permanently(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_community_pyq_permanently(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_community_pyq_permanently(uuid) TO authenticated;

COMMIT;
