CREATE TABLE source_checks (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 checked_at timestamptz NOT NULL DEFAULT now(),
 pending integer NOT NULL,
 dead integer NOT NULL,
 stale integer NOT NULL,
 errors integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT secure_owner_table('source_checks');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON source_checks TO hub_app;
