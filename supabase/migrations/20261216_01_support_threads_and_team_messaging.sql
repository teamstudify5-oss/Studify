-- ============================================================================
-- STUDIFY PRIVATE 1-TO-1 TEAM SUPPORT MESSAGING MIGRATION
-- Filename: 20261216_01_support_threads_and_team_messaging.sql
--
-- Non-Destructive & Self-Contained (Track A: run alone on existing Studify DB):
--   1. Creates public.support_threads & public.support_messages with strict
--      constraints and indexes for user history, admin triage, & rate limiting.
--   2. Locks down direct table writes: enables & forces RLS, revokes ALL from
--      PUBLIC/anon/authenticated, grants SELECT ONLY to authenticated, and
--      creates two explicitly separate SELECT policies (user ownership vs
--      EXISTS parent-thread check) reusing existing 1-arg helpers:
--        - public.is_admin(uuid)
--        - public.is_studify_owner(uuid)
--   3. Adds four hardened SECURITY DEFINER RPCs (SET search_path = '',
--      100% schema-qualified, REVOKE ALL FROM PUBLIC, anon, GRANT EXECUTE
--      ONLY to authenticated):
--        - public.create_support_thread(text, text, text)
--        - public.post_support_message(uuid, text, boolean, text)
--        - public.update_support_thread_status(uuid, text)
--        - public.mark_support_thread_read(uuid, text)
--   4. Enforces deterministic bigint advisory locks via hashtextextended()
--      plus server-side sliding-window & duplicate-payload spam throttling,
--      explicit status lifecycle rules (user reply auto-reopens resolved
--      threads to 'open'), and single-column read-receipt updates.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. PREFLIGHT DEPENDENCY CHECK
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.user_roles') IS NULL THEN
        RAISE EXCEPTION 'Missing prerequisite table public.user_roles. Apply 20261119 consolidated security migration first.' USING ERRCODE = 'P0001';
    END IF;

    IF to_regprocedure('public.is_admin(uuid)') IS NULL THEN
        RAISE EXCEPTION 'Missing prerequisite function public.is_admin(uuid). Apply 20261119 consolidated security migration first.' USING ERRCODE = 'P0001';
    END IF;

    IF to_regprocedure('public.is_studify_owner(uuid)') IS NULL THEN
        RAISE EXCEPTION 'Missing prerequisite function public.is_studify_owner(uuid). Apply 20261122 feedback replies migration first.' USING ERRCODE = 'P0001';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. TABLES & INDEXES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.support_threads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    user_email text NOT NULL DEFAULT '',
    user_name text NOT NULL DEFAULT 'Student',
    subject text NOT NULL,
    category text NOT NULL DEFAULT 'general',
    status text NOT NULL DEFAULT 'open',
    last_message_preview text NOT NULL DEFAULT '',
    last_message_sender_role text NOT NULL DEFAULT 'user',
    last_message_at timestamptz NOT NULL DEFAULT now(),
    user_last_read_at timestamptz NOT NULL DEFAULT now(),
    team_last_read_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    CONSTRAINT support_threads_subject_length_check CHECK (
        pg_catalog.char_length(pg_catalog.btrim(subject)) BETWEEN 3 AND 140
    ),
    CONSTRAINT support_threads_category_check CHECK (
        category IN ('general', 'account_quota', 'upload_moderation', 'workspace', 'bug_report')
    ),
    CONSTRAINT support_threads_status_check CHECK (
        status IN ('open', 'in_progress', 'awaiting_user', 'resolved')
    ),
    CONSTRAINT support_threads_last_sender_role_check CHECK (
        last_message_sender_role IN ('user', 'team')
    )
);

CREATE TABLE IF NOT EXISTS public.support_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id uuid NOT NULL REFERENCES public.support_threads(id) ON DELETE CASCADE,
    sender_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    sender_role text NOT NULL,
    sender_name text NOT NULL DEFAULT 'Student',
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT support_messages_sender_role_check CHECK (
        sender_role IN ('user', 'team')
    ),
    CONSTRAINT support_messages_body_length_check CHECK (
        pg_catalog.char_length(pg_catalog.btrim(body)) BETWEEN 1 AND 4000
    )
);

CREATE INDEX IF NOT EXISTS idx_support_threads_user_last_msg
    ON public.support_threads (user_id, last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_threads_user_created
    ON public.support_threads (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_threads_status_last_msg
    ON public.support_threads (status, last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_messages_thread_created
    ON public.support_messages (thread_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_support_messages_sender_created
    ON public.support_messages (sender_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. DIRECT TABLE LOCKDOWN & EXPLICIT SEPARATE SELECT RLS POLICIES
-- ----------------------------------------------------------------------------
ALTER TABLE public.support_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_threads FORCE ROW LEVEL SECURITY;

ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.support_threads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.support_messages FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.support_threads TO authenticated;
GRANT SELECT ON TABLE public.support_messages TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname, tablename
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('support_threads', 'support_messages')
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    END LOOP;
END $$;

CREATE POLICY "support_threads_select_owner_or_team"
    ON public.support_threads
    FOR SELECT
    TO authenticated
    USING (
        user_id = (SELECT auth.uid())
        OR public.is_admin((SELECT auth.uid()))
        OR public.is_studify_owner((SELECT auth.uid()))
    );

CREATE POLICY "support_messages_select_thread_owner_or_team"
    ON public.support_messages
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.support_threads t
            WHERE t.id = support_messages.thread_id
              AND t.user_id = (SELECT auth.uid())
        )
        OR public.is_admin((SELECT auth.uid()))
        OR public.is_studify_owner((SELECT auth.uid()))
    );

-- ----------------------------------------------------------------------------
-- 4. HARDENED SECURITY DEFINER RPCs
-- ----------------------------------------------------------------------------

-- 4A. Create a new private support thread with initial message & anti-spam throttling
CREATE OR REPLACE FUNCTION public.create_support_thread(
    p_subject text,
    p_category text DEFAULT 'general',
    p_body text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_is_team boolean := false;
    v_clean_subject text;
    v_clean_category text;
    v_clean_body text;
    v_preview text;
    v_user_email text := '';
    v_user_name text := 'Student';
    v_now timestamptz := pg_catalog.now();
    v_recent_15m integer := 0;
    v_recent_24h integer := 0;
    v_has_duplicate boolean := false;
    v_thread public.support_threads%ROWTYPE;
    v_message public.support_messages%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Please sign in to message the Studify team.' USING ERRCODE = '42501';
    END IF;

    -- Serialize thread creation per user using PostgreSQL's native (bigint) advisory lock overload
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('support_create:' || v_uid::text, 0)
    );

    v_clean_subject := pg_catalog.btrim(
        pg_catalog.regexp_replace(COALESCE(p_subject, ''), '\s+', ' ', 'g')
    );
    IF pg_catalog.char_length(v_clean_subject) < 3 OR pg_catalog.char_length(v_clean_subject) > 140 THEN
        RAISE EXCEPTION 'Subject must be between 3 and 140 characters.' USING ERRCODE = '22023';
    END IF;

    v_clean_category := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_category, 'general')));
    IF v_clean_category NOT IN ('general', 'account_quota', 'upload_moderation', 'workspace', 'bug_report') THEN
        RAISE EXCEPTION 'Invalid support category: %', v_clean_category USING ERRCODE = '22023';
    END IF;

    v_clean_body := pg_catalog.btrim(COALESCE(p_body, ''));
    IF pg_catalog.char_length(v_clean_body) < 1 OR pg_catalog.char_length(v_clean_body) > 4000 THEN
        RAISE EXCEPTION 'Message body must be between 1 and 4000 characters.' USING ERRCODE = '22023';
    END IF;

    v_is_team := COALESCE(public.is_admin(v_uid), false) OR COALESCE(public.is_studify_owner(v_uid), false);

    -- Server-enforced spam throttling for ordinary users
    IF NOT v_is_team THEN
        SELECT pg_catalog.count(*)::integer
        INTO v_recent_15m
        FROM public.support_threads t
        WHERE t.user_id = v_uid
          AND t.created_at >= (v_now - interval '15 minutes');

        IF v_recent_15m >= 3 THEN
            RAISE EXCEPTION 'You have started several conversations recently. Please wait a few minutes or reply in an existing thread.' USING ERRCODE = '42901';
        END IF;

        SELECT pg_catalog.count(*)::integer
        INTO v_recent_24h
        FROM public.support_threads t
        WHERE t.user_id = v_uid
          AND t.created_at >= (v_now - interval '24 hours');

        IF v_recent_24h >= 10 THEN
            RAISE EXCEPTION 'Daily limit of 10 new support conversations reached. Please continue in an existing thread.' USING ERRCODE = '42901';
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.support_threads t
            JOIN public.support_messages m ON m.thread_id = t.id
            WHERE t.user_id = v_uid
              AND t.created_at >= (v_now - interval '60 seconds')
              AND pg_catalog.lower(t.subject) = pg_catalog.lower(v_clean_subject)
              AND m.sender_id = v_uid
              AND m.body = v_clean_body
        )
        INTO v_has_duplicate;

        IF v_has_duplicate THEN
            RAISE EXCEPTION 'Duplicate support conversation detected. Please wait a moment before submitting again.' USING ERRCODE = '42901';
        END IF;
    END IF;

    -- Display snapshot only (never used for authorization)
    SELECT
        COALESCE(u.email, ''),
        COALESCE(
            NULLIF(pg_catalog.btrim(u.raw_user_meta_data->>'full_name'), ''),
            NULLIF(pg_catalog.btrim(u.raw_user_meta_data->>'name'), ''),
            NULLIF(pg_catalog.split_part(COALESCE(u.email, ''), '@', 1), ''),
            'Student'
        )
    INTO v_user_email, v_user_name
    FROM auth.users u
    WHERE u.id = v_uid;

    v_user_email := COALESCE(v_user_email, '');
    v_user_name := pg_catalog.left(COALESCE(NULLIF(v_user_name, ''), 'Student'), 80);
    v_preview := pg_catalog.left(
        pg_catalog.regexp_replace(v_clean_body, '\s+', ' ', 'g'),
        160
    );

    INSERT INTO public.support_threads (
        user_id,
        user_email,
        user_name,
        subject,
        category,
        status,
        last_message_preview,
        last_message_sender_role,
        last_message_at,
        user_last_read_at,
        team_last_read_at,
        created_at,
        updated_at,
        resolved_at
    )
    VALUES (
        v_uid,
        v_user_email,
        v_user_name,
        v_clean_subject,
        v_clean_category,
        'open',
        v_preview,
        'user',
        v_now,
        v_now,
        NULL,
        v_now,
        v_now,
        NULL
    )
    RETURNING * INTO v_thread;

    INSERT INTO public.support_messages (
        thread_id,
        sender_id,
        sender_role,
        sender_name,
        body,
        created_at
    )
    VALUES (
        v_thread.id,
        v_uid,
        'user',
        v_user_name,
        v_clean_body,
        v_now
    )
    RETURNING * INTO v_message;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'thread', pg_catalog.to_jsonb(v_thread),
        'message', pg_catalog.to_jsonb(v_message)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_support_thread(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_support_thread(text, text, text) TO authenticated;

-- 4B. Post a reply message inside an existing private thread
CREATE OR REPLACE FUNCTION public.post_support_message(
    p_thread_id uuid,
    p_body text,
    p_as_team boolean DEFAULT false,
    p_next_status text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_is_team boolean := false;
    v_is_creator boolean := false;
    v_thread public.support_threads%ROWTYPE;
    v_updated_thread public.support_threads%ROWTYPE;
    v_message public.support_messages%ROWTYPE;
    v_clean_body text;
    v_clean_next_status text;
    v_sender_role text;
    v_sender_name text;
    v_preview text;
    v_now timestamptz := pg_catalog.now();
    v_recent_1m integer := 0;
    v_recent_1h integer := 0;
    v_has_duplicate boolean := false;
    v_new_status text;
    v_new_resolved_at timestamptz;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Please sign in to send support messages.' USING ERRCODE = '42501';
    END IF;

    IF p_thread_id IS NULL THEN
        RAISE EXCEPTION 'Conversation identifier is required.' USING ERRCODE = '22023';
    END IF;

    -- Serialize message replies per user using PostgreSQL's native (bigint) advisory lock overload
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('support_reply:' || v_uid::text, 0)
    );

    SELECT *
    INTO v_thread
    FROM public.support_threads t
    WHERE t.id = p_thread_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Support conversation not found.' USING ERRCODE = 'P0002';
    END IF;

    v_is_team := COALESCE(public.is_admin(v_uid), false) OR COALESCE(public.is_studify_owner(v_uid), false);
    v_is_creator := (v_thread.user_id = v_uid);

    IF NOT v_is_creator AND NOT v_is_team THEN
        RAISE EXCEPTION 'You do not have permission to access this support conversation.' USING ERRCODE = '42501';
    END IF;

    IF COALESCE(p_as_team, false) AND NOT v_is_team THEN
        RAISE EXCEPTION 'Only verified Studify administrators or the owner can send official team replies.' USING ERRCODE = '42501';
    END IF;

    v_clean_next_status := pg_catalog.nullif(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_next_status, ''))), '');
    IF v_clean_next_status IS NOT NULL AND NOT v_is_team THEN
        RAISE EXCEPTION 'Only verified Studify administrators or the owner can change conversation status.' USING ERRCODE = '42501';
    END IF;

    IF v_clean_next_status IS NOT NULL
       AND v_clean_next_status NOT IN ('open', 'in_progress', 'awaiting_user', 'resolved')
    THEN
        RAISE EXCEPTION 'Invalid conversation status: %', v_clean_next_status USING ERRCODE = '22023';
    END IF;

    v_clean_body := pg_catalog.btrim(COALESCE(p_body, ''));
    IF pg_catalog.char_length(v_clean_body) < 1 OR pg_catalog.char_length(v_clean_body) > 4000 THEN
        RAISE EXCEPTION 'Message body must be between 1 and 4000 characters.' USING ERRCODE = '22023';
    END IF;

    -- Derive sender_role strictly on the server
    IF v_is_team AND (COALESCE(p_as_team, false) OR NOT v_is_creator) THEN
        v_sender_role := 'team';
        v_sender_name := 'Studify Team';
    ELSE
        v_sender_role := 'user';
        v_sender_name := COALESCE(NULLIF(pg_catalog.btrim(v_thread.user_name), ''), 'Student');
    END IF;

    -- Server-enforced spam throttling for ordinary users
    IF NOT v_is_team THEN
        SELECT pg_catalog.count(*)::integer
        INTO v_recent_1m
        FROM public.support_messages m
        WHERE m.sender_id = v_uid
          AND m.created_at >= (v_now - interval '1 minute');

        IF v_recent_1m >= 8 THEN
            RAISE EXCEPTION 'You are sending messages too quickly. Please wait a few seconds before replying again.' USING ERRCODE = '42901';
        END IF;

        SELECT pg_catalog.count(*)::integer
        INTO v_recent_1h
        FROM public.support_messages m
        WHERE m.sender_id = v_uid
          AND m.created_at >= (v_now - interval '1 hour');

        IF v_recent_1h >= 40 THEN
            RAISE EXCEPTION 'Hourly support message limit reached (40 per hour). Please wait before sending more messages.' USING ERRCODE = '42901';
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.support_messages m
            WHERE m.thread_id = p_thread_id
              AND m.sender_id = v_uid
              AND m.created_at >= (v_now - interval '15 seconds')
              AND m.body = v_clean_body
        )
        INTO v_has_duplicate;

        IF v_has_duplicate THEN
            RAISE EXCEPTION 'Duplicate message detected. Please wait a moment before sending the same message again.' USING ERRCODE = '42901';
        END IF;
    END IF;

    -- Explicit status transition logic:
    --   - Ordinary user reply on 'resolved' or 'awaiting_user' automatically reopens to 'open'
    --   - Team reply updates status to validated p_next_status (or 'awaiting_user' when replying to 'open')
    IF v_sender_role = 'user' THEN
        IF v_thread.status IN ('resolved', 'awaiting_user') THEN
            v_new_status := 'open';
            v_new_resolved_at := NULL;
        ELSE
            v_new_status := v_thread.status;
            v_new_resolved_at := v_thread.resolved_at;
        END IF;
    ELSE
        v_new_status := COALESCE(
            v_clean_next_status,
            CASE WHEN v_thread.status = 'open' THEN 'awaiting_user' ELSE v_thread.status END
        );
        v_new_resolved_at := CASE
            WHEN v_new_status = 'resolved' THEN COALESCE(v_thread.resolved_at, v_now)
            ELSE NULL
        END;
    END IF;

    v_preview := pg_catalog.left(
        pg_catalog.regexp_replace(v_clean_body, '\s+', ' ', 'g'),
        160
    );

    INSERT INTO public.support_messages (
        thread_id,
        sender_id,
        sender_role,
        sender_name,
        body,
        created_at
    )
    VALUES (
        p_thread_id,
        v_uid,
        v_sender_role,
        v_sender_name,
        v_clean_body,
        v_now
    )
    RETURNING * INTO v_message;

    UPDATE public.support_threads
    SET
        status = v_new_status,
        resolved_at = v_new_resolved_at,
        last_message_preview = v_preview,
        last_message_sender_role = v_sender_role,
        last_message_at = v_now,
        updated_at = v_now,
        user_last_read_at = CASE WHEN v_sender_role = 'user' THEN v_now ELSE user_last_read_at END,
        team_last_read_at = CASE WHEN v_sender_role = 'team' THEN v_now ELSE team_last_read_at END
    WHERE id = p_thread_id
    RETURNING * INTO v_updated_thread;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'thread', pg_catalog.to_jsonb(v_updated_thread),
        'message', pg_catalog.to_jsonb(v_message)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.post_support_message(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_support_message(uuid, text, boolean, text) TO authenticated;

-- 4C. Update support conversation status (verified admins/owner only)
CREATE OR REPLACE FUNCTION public.update_support_thread_status(
    p_thread_id uuid,
    p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_clean_status text;
    v_now timestamptz := pg_catalog.now();
    v_updated_thread public.support_threads%ROWTYPE;
BEGIN
    IF v_uid IS NULL OR NOT (COALESCE(public.is_admin(v_uid), false) OR COALESCE(public.is_studify_owner(v_uid), false)) THEN
        RAISE EXCEPTION 'Only verified Studify administrators or the owner can update support thread status.' USING ERRCODE = '42501';
    END IF;

    IF p_thread_id IS NULL THEN
        RAISE EXCEPTION 'Conversation identifier is required.' USING ERRCODE = '22023';
    END IF;

    v_clean_status := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_status, '')));
    IF v_clean_status NOT IN ('open', 'in_progress', 'awaiting_user', 'resolved') THEN
        RAISE EXCEPTION 'Invalid support thread status: %', v_clean_status USING ERRCODE = '22023';
    END IF;

    UPDATE public.support_threads
    SET
        status = v_clean_status,
        resolved_at = CASE
            WHEN v_clean_status = 'resolved' THEN COALESCE(resolved_at, v_now)
            ELSE NULL
        END,
        updated_at = v_now,
        team_last_read_at = v_now
    WHERE id = p_thread_id
    RETURNING * INTO v_updated_thread;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Support conversation not found.' USING ERRCODE = 'P0002';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'thread', pg_catalog.to_jsonb(v_updated_thread)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.update_support_thread_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_support_thread_status(uuid, text) TO authenticated;

-- 4D. Mark support thread read (strict single-column enforcement per caller role)
CREATE OR REPLACE FUNCTION public.mark_support_thread_read(
    p_thread_id uuid,
    p_reader_scope text DEFAULT 'user'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_scope text;
    v_is_team boolean := false;
    v_thread public.support_threads%ROWTYPE;
    v_updated_thread public.support_threads%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Please sign in to mark conversations as read.' USING ERRCODE = '42501';
    END IF;

    IF p_thread_id IS NULL THEN
        RAISE EXCEPTION 'Conversation identifier is required.' USING ERRCODE = '22023';
    END IF;

    v_scope := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_reader_scope, 'user')));
    IF v_scope NOT IN ('user', 'team') THEN
        RAISE EXCEPTION 'Invalid reader scope: %', v_scope USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_thread
    FROM public.support_threads t
    WHERE t.id = p_thread_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Support conversation not found.' USING ERRCODE = 'P0002';
    END IF;

    v_is_team := COALESCE(public.is_admin(v_uid), false) OR COALESCE(public.is_studify_owner(v_uid), false);

    IF v_scope = 'user' THEN
        IF v_thread.user_id IS DISTINCT FROM v_uid THEN
            RAISE EXCEPTION 'Only the conversation creator can mark user read status.' USING ERRCODE = '42501';
        END IF;

        UPDATE public.support_threads
        SET user_last_read_at = pg_catalog.clock_timestamp()
        WHERE id = p_thread_id
        RETURNING * INTO v_updated_thread;
    ELSE
        IF NOT v_is_team THEN
            RAISE EXCEPTION 'Only verified Studify administrators or the owner can mark team read status.' USING ERRCODE = '42501';
        END IF;

        UPDATE public.support_threads
        SET team_last_read_at = pg_catalog.clock_timestamp()
        WHERE id = p_thread_id
        RETURNING * INTO v_updated_thread;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'thread', pg_catalog.to_jsonb(v_updated_thread)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_support_thread_read(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_support_thread_read(uuid, text) TO authenticated;

COMMIT;
