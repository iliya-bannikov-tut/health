BEGIN;
DELETE FROM owner_sessions;
DELETE FROM device_tokens;
UPDATE owner_keys SET ticket=NULL,deadline=NULL,credential=NULL,public_key=NULL;
DO $$ BEGIN
 IF (SELECT count(*) FROM drizzle.__drizzle_migrations)<13 OR
    EXISTS(SELECT FROM pg_class WHERE relname='owner_keys' AND NOT relforcerowsecurity)
 THEN RAISE EXCEPTION 'schema check failed'; END IF;
END $$;
COMMIT;
