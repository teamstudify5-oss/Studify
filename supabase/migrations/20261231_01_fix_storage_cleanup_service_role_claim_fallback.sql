-- Only the service-role claim detection fix for the two storage cleanup RPCs.
-- The Edge Function continues to enforce JWT/cron-secret authentication.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_and_lock_unreferenced_cleanups(p_only_user_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_worker_lease_id uuid DEFAULT gen_random_uuid())
 RETURNS TABLE(id uuid, bucket_id text, object_path text, previous_status text, retry_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_jwt_role text := COALESCE(auth.role(), '');

    v_remaining integer :=
        LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

    v_now timestamptz := pg_catalog.now();
    v_lease_until timestamptz := v_now + interval '5 minutes';

    v_owner_key text;
    v_row public.storage_cleanup_queue%ROWTYPE;
    v_ref jsonb;
    v_ref_state text;

BEGIN
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_worker_lease_id IS NULL THEN
        RAISE EXCEPTION 'Worker lease ID is required.'
            USING ERRCODE = '22023';
    END IF;

    -- Deterministic owner lock order with global batch limit.
    <<owner_loop>>
    FOR v_owner_key IN

        SELECT DISTINCT
            COALESCE(
                q.owner_user_id::text,
                pg_catalog.split_part(q.object_path, '/', 1)
            ) AS okey

        FROM public.storage_cleanup_queue q

        WHERE (p_only_user_id IS NULL OR q.owner_user_id = p_only_user_id)

          AND (
              (
                  q.status = 'pending'
                  AND (
                      (q.upload_state = 'abandoned'
                       AND q.eligible_after <= v_now)

                      OR (q.upload_state = 'active_upload'
                          AND q.lease_expires_at <= v_now)

                      OR (q.upload_state = 'detached_asset'
                          AND q.eligible_after <= v_now)
                  )
              )

              OR (
                  q.status = 'deletion_retry'
                  AND q.eligible_after <= v_now
                  AND q.retry_count < 12
              )

              OR (
                  q.status = 'deletion_claimed'
                  AND q.worker_lease_until <= v_now
              )
          )

        ORDER BY okey ASC
        LIMIT 25

    LOOP

        EXIT owner_loop WHEN v_remaining <= 0;

        PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtextextended(
                'storage_cleanup_user:' || v_owner_key,
                0
            )
        );

        FOR v_row IN

            SELECT q.*
            FROM public.storage_cleanup_queue q

            WHERE COALESCE(
                q.owner_user_id::text,
                pg_catalog.split_part(q.object_path, '/', 1)
            ) = v_owner_key

              AND (
                  p_only_user_id IS NULL
                  OR q.owner_user_id = p_only_user_id
              )

              AND (
                  (
                      q.status = 'pending'
                      AND (
                          (q.upload_state IN ('abandoned', 'detached_asset')
                           AND q.eligible_after <= v_now)

                          OR (q.upload_state = 'active_upload'
                              AND q.lease_expires_at <= v_now)
                      )
                  )

                  OR (
                      q.status = 'deletion_retry'
                      AND q.eligible_after <= v_now
                      AND q.retry_count < 12
                  )

                  OR (
                      q.status = 'deletion_claimed'
                      AND q.worker_lease_until <= v_now
                  )
              )

            ORDER BY q.id ASC
            LIMIT v_remaining
            FOR UPDATE OF q SKIP LOCKED

        LOOP

            -- Count every inspected candidate.
            v_remaining := v_remaining - 1;

            -- ALWAYS recheck live references before claiming.
            v_ref := public.check_storage_object_reference(
                v_row.bucket_id,
                v_row.object_path
            );

            v_ref_state := COALESCE(
                v_ref->>'state',
                'unresolved'
            );

            IF v_ref_state = 'referenced' THEN

                IF v_row.status = 'pending' THEN

                    UPDATE public.storage_cleanup_queue
                    SET
                        status = 'skipped_referenced',
                        result_detail = COALESCE(
                            v_ref->>'reason',
                            'referenced_by_live_record'
                        ),
                        worker_lease_id = NULL,
                        worker_lease_until = NULL,
                        updated_at = v_now

                    WHERE public.storage_cleanup_queue.id = v_row.id;

                ELSE

                    -- Never reactivate previously retired records.
                    -- Quarantine them instead.
                    UPDATE public.storage_cleanup_queue
                    SET
                        status = 'blocked_referenced',
                        result_detail = COALESCE(
                            v_ref->>'reason',
                            'post_retire_live_reference'
                        ),
                        last_error =
                            'Quarantined: live reference detected on retired cleanup row',
                        worker_lease_id = NULL,
                        worker_lease_until = NULL,
                        updated_at = v_now

                    WHERE public.storage_cleanup_queue.id = v_row.id;

                END IF;

            ELSIF v_ref_state <> 'unreferenced' THEN

                -- Fail closed whenever reference scanning is uncertain.
                UPDATE public.storage_cleanup_queue
                SET
                    status = 'unresolved_reference',
                    result_detail = COALESCE(
                        v_ref->>'reason',
                        'unresolved_reference_scan'
                    ),
                    last_error =
                        'Fail-closed: unable to prove zero references',
                    worker_lease_id = NULL,
                    worker_lease_until = NULL,
                    updated_at = v_now

                WHERE public.storage_cleanup_queue.id = v_row.id;

            ELSE

                -- Claim only verified unreferenced objects.
                UPDATE public.storage_cleanup_queue
                SET
                    status = 'deletion_claimed',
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
$function$;

CREATE OR REPLACE FUNCTION public.mark_storage_cleanup_result(p_cleanup_id uuid, p_worker_lease_id uuid, p_outcome text, p_error text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

DECLARE
    v_jwt_role text := COALESCE(auth.role(), '');

    v_row public.storage_cleanup_queue%ROWTYPE;
    v_now timestamptz;
    v_next_retry integer;

BEGIN
    -- Only the trusted cleanup worker may report results.
    IF v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_outcome IS NULL
       OR p_outcome NOT IN ('completed', 'failed')
    THEN
        RAISE EXCEPTION 'Outcome must be completed or failed.'
            USING ERRCODE = '22023';
    END IF;

    IF p_cleanup_id IS NULL
       OR p_worker_lease_id IS NULL
    THEN
        RAISE EXCEPTION 'Cleanup ID and worker lease ID are required.'
            USING ERRCODE = '22023';
    END IF;

    -- Lock the cleanup record.
    SELECT *
    INTO v_row
    FROM public.storage_cleanup_queue
    WHERE id = p_cleanup_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cleanup record not found.'
            USING ERRCODE = 'P0002';
    END IF;

    -- Obtain actual wall-clock time AFTER acquiring the lock.
    v_now := pg_catalog.clock_timestamp();

    -- Require matching status, lease identity and an unexpired lease.
    IF v_row.status <> 'deletion_claimed'
       OR v_row.worker_lease_id IS DISTINCT FROM p_worker_lease_id
       OR v_row.worker_lease_until IS NULL
       OR v_row.worker_lease_until <= v_now
    THEN
        RAISE EXCEPTION
            'Worker lease is invalid, expired, or no longer active.'
            USING ERRCODE = '40901';
    END IF;

    IF p_outcome = 'completed' THEN

        UPDATE public.storage_cleanup_queue
        SET
            status = 'completed',
            result_detail = COALESCE(
                NULLIF(pg_catalog.btrim(p_error), ''),
                'deleted_or_absent'
            ),
            worker_lease_id = NULL,
            worker_lease_until = NULL,
            last_error = NULL,
            updated_at = v_now
        WHERE id = p_cleanup_id;

        RETURN pg_catalog.jsonb_build_object(
            'status', 'completed'
        );

    ELSE

        v_next_retry := v_row.retry_count + 1;

        -- Never return failed deletions to pending.
        UPDATE public.storage_cleanup_queue
        SET
            status = 'deletion_retry',
            retry_count = v_next_retry,
            last_error = pg_catalog.left(
                pg_catalog.btrim(
                    COALESCE(p_error, 'Storage remove failed')
                ),
                500
            ),
            worker_lease_id = NULL,
            worker_lease_until = NULL,
            eligible_after = v_now + (
                interval '1 minute'
                * pg_catalog.power(2, LEAST(v_next_retry, 7))
            ),
            updated_at = v_now
        WHERE id = p_cleanup_id;

        RETURN pg_catalog.jsonb_build_object(
            'status', 'deletion_retry',
            'retryCount', v_next_retry
        );

    END IF;
END;

$function$;

COMMIT;
