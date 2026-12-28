ALTER TABLE nutrition_versions ADD UNIQUE (user_id,catalog_id,id);
--> statement-breakpoint
CREATE TABLE nutrition_cache (
 user_id uuid NOT NULL,
 catalog_id uuid NOT NULL,
 provider varchar(64) NOT NULL,
 menu varchar(128) NOT NULL,
 version_id uuid,
 expires_at timestamptz,
 lease uuid,
 retry_at timestamptz,
 failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,catalog_id,provider),
 FOREIGN KEY(user_id,catalog_id) REFERENCES nutrition_catalog ON DELETE CASCADE,
 FOREIGN KEY(user_id,catalog_id,version_id) REFERENCES nutrition_versions(user_id,catalog_id,id) ON DELETE CASCADE,
 CHECK ((version_id IS NULL) = (expires_at IS NULL))
);
--> statement-breakpoint
CREATE TABLE nutrition_budget (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 provider varchar(64) NOT NULL,
 used integer NOT NULL DEFAULT 1 CHECK(used BETWEEN 1 AND 1000),
 window_end timestamptz NOT NULL DEFAULT now()+interval '1 hour',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,provider)
);
--> statement-breakpoint
SELECT secure_owner_table('nutrition_cache'), secure_owner_table('nutrition_budget');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON nutrition_cache,nutrition_budget TO hub_app;
