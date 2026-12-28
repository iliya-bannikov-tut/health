\set ON_ERROR_STOP on
BEGIN;
INSERT INTO users(user_id) VALUES (:'owner') ON CONFLICT DO NOTHING;
INSERT INTO profiles(user_id) VALUES (:'owner') ON CONFLICT DO NOTHING;
SELECT replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','') AS code \gset
INSERT INTO owner_keys(user_id,ticket,deadline)
VALUES (:'owner',sha256(convert_to(:'code','UTF8')),now()+interval '10 minutes')
ON CONFLICT(user_id) DO UPDATE SET ticket=excluded.ticket,deadline=excluded.deadline;
COMMIT;
\echo :code
