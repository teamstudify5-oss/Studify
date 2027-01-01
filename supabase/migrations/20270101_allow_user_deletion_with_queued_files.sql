-- Persist the live Auth-user deletion cleanup fix.
-- This records the already-applied database change; it does not need to be
-- executed again on the current production database.

BEGIN;

CREATE OR REPLACE FUNCTION public.storage_cleanup_clear_deleted_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF NEW.owner_user_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = NEW.owner_user_id) THEN
        NEW.owner_user_id := NULL;
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_00_clear_deleted_owner ON public.storage_cleanup_queue;

CREATE TRIGGER trg_00_clear_deleted_owner BEFORE INSERT OR UPDATE OF owner_user_id ON public.storage_cleanup_queue FOR EACH ROW EXECUTE FUNCTION public.storage_cleanup_clear_deleted_owner();

COMMIT;
