CREATE TABLE owner_keys (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 credential text UNIQUE,
 public_key text,
 ticket bytea CHECK(octet_length(ticket)=32),
 deadline timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((credential IS NULL) = (public_key IS NULL))
);
--> statement-breakpoint
SELECT secure_owner_table('owner_keys');
--> statement-breakpoint
GRANT SELECT, UPDATE ON owner_keys TO hub_app;
