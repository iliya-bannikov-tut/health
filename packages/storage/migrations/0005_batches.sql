CREATE TABLE health_batches (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 device uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 idempotency_key varchar(128) NOT NULL,
 digest bytea NOT NULL CHECK(octet_length(digest)=32),
 inserted integer NOT NULL DEFAULT 0,
 deleted integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,device,idempotency_key)
);
--> statement-breakpoint
CREATE TABLE health_deletions (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 device uuid NOT NULL,
 source varchar(100) NOT NULL,
 external_uuid uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,device,source,external_uuid)
);
--> statement-breakpoint
SELECT secure_owner_table('health_batches'),secure_owner_table('health_deletions');
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE(inserted,deleted) ON health_batches TO hub_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON health_deletions TO hub_app;
