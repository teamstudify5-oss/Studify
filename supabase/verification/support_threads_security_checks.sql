-- ============================================================================
-- STUDIFY PRIVATE TEAM SUPPORT DATABASE SECURITY & PRIVACY VERIFICATION SUITE
-- Run inside Supabase SQL Editor AFTER applying:
--   20261216_01_support_threads_and_team_messaging.sql
--
-- Wrapped in BEGIN; ... ROLLBACK; so all simulated test users/threads/messages
-- leave zero persistent footprint on your database.
-- Covers:
--   1. Catalog privilege & RLS audit (FORCE RLS, zero PUBLIC/anon grants,
--      SELECT-only authenticated grants, SET search_path = '').
--   2. Anonymous access denial on tables & RPCs.
--   3. User-to-user isolation (direct SELECT & RPC reads/replies).
--   4. Unauthorized message reading/sending & sender-role spoofing prevention.
--   5. Unauthorized status modification & automatic reopen on resolved reply.
--   6. mark_support_thread_read() single-column permission & immutability check.
--   7. Authorized administrator & Studify owner access verification.
--   8. Metadata spoofing (user_metadata) denial check.
--   9. Server-side anti-spam throttle verification (thread & reply caps).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. CATALOG PRIVILEGE, RLS & SEARCH_PATH AUDIT
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl text;
    v_rls boolean;
    v_force_rls boolean;
    v_bad_grants integer;
    v_fn_count integer;
    v_bad_fn integer;
    v_pol_count integer;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY['support_threads', 'support_messages']
    LOOP
        SELECT c.relrowsecurity, c.relforcerowsecurity
        INTO v_rls, v_force_rls
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = v_tbl;

        IF NOT COALESCE(v_rls, false) OR NOT COALESCE(v_force_rls, false) THEN
            RAISE EXCEPTION 'FAIL: public.% must have RLS enabled AND forced (rls=%, force=%)', v_tbl, v_rls, v_force_rls;
        END IF;

        -- Ensure zero PUBLIC or anon grants, and zero INSERT/UPDATE/DELETE grants for authenticated
        SELECT COUNT(*)
        INTO v_bad_grants
        FROM information_schema.table_privileges
        WHERE table_schema = 'public'
          AND table_name = v_tbl
          AND (
              grantee IN ('PUBLIC', 'anon')
              OR (grantee = 'authenticated' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'))
          );

        IF v_bad_grants > 0 THEN
            RAISE EXCEPTION 'FAIL: public.% has excessive table privileges (% violations)', v_tbl, v_bad_grants;
        END IF;
    END LOOP;

    -- Confirm two separate SELECT policies exist
    SELECT COUNT(*)
    INTO v_pol_count
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('support_threads', 'support_messages')
      AND cmd = 'SELECT';

    IF v_pol_count <> 2 THEN
        RAISE EXCEPTION 'FAIL: Expected exactly 2 SELECT RLS policies on support_threads/support_messages, found %', v_pol_count;
    END IF;

    -- Audit all 4 RPCs: SECURITY DEFINER, search_path='', no PUBLIC/anon EXECUTE
    SELECT COUNT(*)
    INTO v_fn_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
          'create_support_thread',
          'post_support_message',
          'update_support_thread_status',
          'mark_support_thread_read'
      );

    IF v_fn_count <> 4 THEN
        RAISE EXCEPTION 'FAIL: Expected 4 support RPC functions, found %', v_fn_count;
    END IF;

    SELECT COUNT(*)
    INTO v_bad_fn
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
          'create_support_thread',
          'post_support_message',
          'update_support_thread_status',
          'mark_support_thread_read'
      )
      AND (
          NOT p.prosecdef
          OR NOT ('search_path=' = ANY(COALESCE(p.proconfig, ARRAY[]::text[])))
          OR EXISTS (
              SELECT 1
              FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              LEFT JOIN pg_roles r ON r.oid = a.grantee
              WHERE (a.grantee = 0 OR r.rolname = 'anon')
                AND a.privilege_type = 'EXECUTE'
          )
      );

    IF v_bad_fn > 0 THEN
        RAISE EXCEPTION 'FAIL: % support RPC(s) failed SECURITY DEFINER / search_path="" / PUBLIC-anon revoke audit', v_bad_fn;
    END IF;

    RAISE NOTICE 'PASS [1/9]: Catalog RLS, table privileges, and RPC hardening audit passed.';
END $$;

-- ----------------------------------------------------------------------------
-- 2. SEED ISOLATED TEST IDENTITIES IN auth.users / public.user_roles (ROLLED BACK)
-- ----------------------------------------------------------------------------
CREATE TEMP TABLE _support_test_ids (
    key text PRIMARY KEY,
    uid uuid NOT NULL
) ON COMMIT DROP;

DO $$
DECLARE
    v_user_a uuid := gen_random_uuid();
    v_user_b uuid := gen_random_uuid();
    v_admin uuid := gen_random_uuid();
    v_owner uuid;
BEGIN
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    VALUES
        (v_user_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'support_test_a@example.test', '{"full_name":"Student Alpha"}'::jsonb, '{}'::jsonb, now(), now()),
        -- User B intentionally has spoofed role claims in raw_user_meta_data to verify metadata is never trusted for auth
        (v_user_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'support_test_b@example.test', '{"full_name":"Student Beta","role":"owner","is_admin":true}'::jsonb, '{}'::jsonb, now(), now()),
        (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'support_test_admin@example.test', '{"full_name":"Support Admin"}'::jsonb, '{}'::jsonb, now(), now());

    INSERT INTO public.user_roles (user_id, role)
    VALUES
        (v_user_a, 'student'),
        (v_user_b, 'student'),
        (v_admin, 'admin');

    SELECT id INTO v_owner
    FROM auth.users
    WHERE lower(btrim(email)) = 'teamstudify5@gmail.com'
    LIMIT 1;

    IF v_owner IS NULL THEN
        v_owner := gen_random_uuid();
        INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
        VALUES (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teamstudify5@gmail.com', '{"full_name":"Studify Owner"}'::jsonb, '{}'::jsonb, now(), now());
    END IF;

    INSERT INTO _support_test_ids (key, uid)
    VALUES
        ('user_a', v_user_a),
        ('user_b', v_user_b),
        ('admin', v_admin),
        ('owner', v_owner);
END $$;

-- ----------------------------------------------------------------------------
-- 3. ANONYMOUS DENIAL & DIRECT WRITE LOCKDOWN
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_dummy uuid := gen_random_uuid();
BEGIN
    SET LOCAL ROLE anon;
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('request.jwt.claim.role', 'anon', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);

    BEGIN
        PERFORM 1 FROM public.support_threads;
        RAISE EXCEPTION 'FAIL: anon was allowed to SELECT public.support_threads';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM 1 FROM public.support_messages;
        RAISE EXCEPTION 'FAIL: anon was allowed to SELECT public.support_messages';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.create_support_thread('Anon attempt', 'general', 'Should fail');
        RAISE EXCEPTION 'FAIL: anon was allowed to EXECUTE create_support_thread';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.post_support_message(v_dummy, 'Anon reply', false, NULL);
        RAISE EXCEPTION 'FAIL: anon was allowed to EXECUTE post_support_message';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS [2/9]: Anonymous access strictly denied on tables and RPCs.';
END $$;

-- ----------------------------------------------------------------------------
-- 4. USER A CREATES CONVERSATION; DIRECT TABLE WRITES BLOCKED; USER B ISOLATED
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_user_a uuid := (SELECT uid FROM _support_test_ids WHERE key = 'user_a');
    v_user_b uuid := (SELECT uid FROM _support_test_ids WHERE key = 'user_b');
    v_res jsonb;
    v_thread_a uuid;
    v_count integer;
BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);

    -- Direct INSERT into support_threads/support_messages must fail even for authenticated owner of row
    BEGIN
        INSERT INTO public.support_threads (user_id, subject) VALUES (v_user_a, 'Direct bypass');
        RAISE EXCEPTION 'FAIL: authenticated could directly INSERT into support_threads';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        INSERT INTO public.support_messages (thread_id, sender_id, sender_role, body)
        VALUES (gen_random_uuid(), v_user_a, 'team', 'Spoofed direct insert');
        RAISE EXCEPTION 'FAIL: authenticated could directly INSERT into support_messages';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    v_res := public.create_support_thread('Need upload quota help', 'account_quota', 'My second paper upload finished.');
    v_thread_a := (v_res->'thread'->>'id')::uuid;
    INSERT INTO _support_test_ids (key, uid) VALUES ('thread_a', v_thread_a);

    IF (v_res->'thread'->>'status') <> 'open' OR (v_res->'message'->>'sender_role') <> 'user' THEN
        RAISE EXCEPTION 'FAIL: Unexpected initial thread/message state: %', v_res;
    END IF;

    -- Ordinary User A cannot spoof team role or set status on post_support_message
    BEGIN
        PERFORM public.post_support_message(v_thread_a, 'Impersonating team', true, NULL);
        RAISE EXCEPTION 'FAIL: Ordinary user A spoofed p_as_team=true';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.post_support_message(v_thread_a, 'Trying status change', false, 'resolved');
        RAISE EXCEPTION 'FAIL: Ordinary user A passed p_next_status';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.update_support_thread_status(v_thread_a, 'resolved');
        RAISE EXCEPTION 'FAIL: Ordinary user A called update_support_thread_status';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    -- Switch to User B (with spoofed user_metadata!)
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);

    SELECT COUNT(*) INTO v_count FROM public.support_threads WHERE id = v_thread_a;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'FAIL: User B could SELECT User A thread';
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.support_messages WHERE thread_id = v_thread_a;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'FAIL: User B could SELECT User A messages';
    END IF;

    BEGIN
        PERFORM public.post_support_message(v_thread_a, 'Cross-user intrusion', false, NULL);
        RAISE EXCEPTION 'FAIL: User B could reply to User A thread';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.mark_support_thread_read(v_thread_a, 'user');
        RAISE EXCEPTION 'FAIL: User B could mark User A thread read as user';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.mark_support_thread_read(v_thread_a, 'team');
        RAISE EXCEPTION 'FAIL: User B with spoofed metadata could mark thread read as team';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS [3–5/9]: Isolation, direct write lockdown, role-spoof prevention, & metadata rejection passed.';
END $$;

-- ----------------------------------------------------------------------------
-- 5. ADMIN & OWNER ACCESS, STATUS LIFECYCLE, AUTO-REOPEN & READ-RECEIPT ISOLATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_user_a uuid := (SELECT uid FROM _support_test_ids WHERE key = 'user_a');
    v_admin uuid := (SELECT uid FROM _support_test_ids WHERE key = 'admin');
    v_owner uuid := (SELECT uid FROM _support_test_ids WHERE key = 'owner');
    v_thread_a uuid := (SELECT uid FROM _support_test_ids WHERE key = 'thread_a');
    v_res jsonb;
    v_before public.support_threads%ROWTYPE;
    v_after public.support_threads%ROWTYPE;
    v_count integer;
BEGIN
    -- Verified Admin reads thread, sends official team reply, sets resolved
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);

    SELECT COUNT(*) INTO v_count FROM public.support_messages WHERE thread_id = v_thread_a;
    IF v_count < 1 THEN
        RAISE EXCEPTION 'FAIL: Verified admin could not read support thread messages';
    END IF;

    v_res := public.post_support_message(v_thread_a, 'We checked your quota and refreshed it.', true, 'in_progress');
    IF (v_res->'message'->>'sender_role') <> 'team' OR (v_res->'thread'->>'status') <> 'in_progress' THEN
        RAISE EXCEPTION 'FAIL: Admin reply did not record sender_role=team / status=in_progress: %', v_res;
    END IF;

    -- Verified Owner (teamstudify5@gmail.com) marks thread resolved & team read receipt
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    v_res := public.update_support_thread_status(v_thread_a, 'resolved');
    IF (v_res->'thread'->>'status') <> 'resolved' OR (v_res->'thread'->>'resolved_at') IS NULL THEN
        RAISE EXCEPTION 'FAIL: Owner could not resolve thread: %', v_res;
    END IF;

    SELECT * INTO v_before FROM public.support_threads WHERE id = v_thread_a;
    PERFORM pg_sleep(0.01);
    PERFORM public.mark_support_thread_read(v_thread_a, 'team');
    SELECT * INTO v_after FROM public.support_threads WHERE id = v_thread_a;

    IF v_after.team_last_read_at IS NULL
       OR v_after.user_last_read_at IS DISTINCT FROM v_before.user_last_read_at
       OR v_after.status IS DISTINCT FROM v_before.status
       OR v_after.subject IS DISTINCT FROM v_before.subject
    THEN
        RAISE EXCEPTION 'FAIL: team read receipt modified unexpected columns';
    END IF;

    -- User A tries 'team' read scope (must fail 42501), then 'user' scope (only user_last_read_at changes)
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    BEGIN
        PERFORM public.mark_support_thread_read(v_thread_a, 'team');
        RAISE EXCEPTION 'FAIL: User A allowed team read scope';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    SELECT * INTO v_before FROM public.support_threads WHERE id = v_thread_a;
    PERFORM pg_sleep(0.01);
    PERFORM public.mark_support_thread_read(v_thread_a, 'user');
    SELECT * INTO v_after FROM public.support_threads WHERE id = v_thread_a;

    IF v_after.user_last_read_at <= v_before.user_last_read_at
       OR v_after.team_last_read_at IS DISTINCT FROM v_before.team_last_read_at
       OR v_after.status IS DISTINCT FROM v_before.status
    THEN
        RAISE EXCEPTION 'FAIL: user read receipt modified unexpected columns';
    END IF;

    -- User A replies to RESOLVED thread -> must automatically reopen to 'open' & clear resolved_at
    v_res := public.post_support_message(v_thread_a, 'Wait, I still see 0 unlocks left.', false, NULL);
    IF (v_res->'thread'->>'status') <> 'open'
       OR (v_res->'thread'->>'resolved_at') IS NOT NULL
       OR (v_res->'message'->>'sender_role') <> 'user'
    THEN
        RAISE EXCEPTION 'FAIL: User reply on resolved thread did not auto-reopen to open: %', v_res;
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS [6–8/9]: Admin/owner access, status transitions, auto-reopen, & read-receipt immutability passed.';
END $$;

-- ----------------------------------------------------------------------------
-- 6. SERVER-SIDE ANTI-SPAM THROTTLE CHECK (THREAD & DUPLICATE REPLY)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_user_b uuid := (SELECT uid FROM _support_test_ids WHERE key = 'user_b');
    v_res jsonb;
    v_thread_b uuid;
BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);

    v_res := public.create_support_thread('Thread One', 'general', 'First message');
    v_thread_b := (v_res->'thread'->>'id')::uuid;
    PERFORM public.create_support_thread('Thread Two', 'general', 'Second message');
    PERFORM public.create_support_thread('Thread Three', 'general', 'Third message');

    -- 4th thread within 15 minutes must raise 42901
    BEGIN
        PERFORM public.create_support_thread('Thread Four', 'general', 'Blocked burst');
        RAISE EXCEPTION 'FAIL: 4th thread in 15m was not throttled';
    EXCEPTION WHEN SQLSTATE '42901' THEN
        NULL;
    END;

    -- Duplicate message within 15s must raise 42901
    BEGIN
        PERFORM public.post_support_message(v_thread_b, 'First message', false, NULL);
        RAISE EXCEPTION 'FAIL: Duplicate message within 15s was not throttled';
    EXCEPTION WHEN SQLSTATE '42901' THEN
        NULL;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS [9/9]: Server-side anti-spam throttling & advisory locks passed.';
END $$;

ROLLBACK;
