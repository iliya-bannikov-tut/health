CREATE TABLE gmail_grants (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 flow uuid,
 ciphertext bytea CHECK(octet_length(ciphertext)>28),
 next_poll timestamptz,
 failures int NOT NULL DEFAULT 0 CHECK(failures>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(next_poll IS NULL OR ciphertext IS NOT NULL)
);
--> statement-breakpoint
SELECT secure_owner_table('gmail_grants');
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON gmail_grants TO hub_app;
