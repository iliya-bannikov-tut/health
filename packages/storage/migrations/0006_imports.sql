CREATE TABLE health_imports (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 id uuid NOT NULL,
 digest bytea CHECK(octet_length(digest)=32),
 size_bytes integer NOT NULL DEFAULT 0,
 accepted integer NOT NULL DEFAULT 0,
 skipped integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,digest)
);
--> statement-breakpoint
CREATE TABLE import_chunks (
 user_id uuid NOT NULL,
 import_id uuid NOT NULL,
 part integer NOT NULL CHECK(part>=0),
 data bytea NOT NULL CHECK(octet_length(data) BETWEEN 1 AND 262144),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,import_id,part),
 FOREIGN KEY(user_id,import_id) REFERENCES health_imports ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE activity_summaries (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 day date NOT NULL,
 active_kcal numeric CHECK(active_kcal>=0),
 exercise_minutes numeric CHECK(exercise_minutes>=0),
 stand_hours numeric CHECK(stand_hours>=0),
 import_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,day),
 FOREIGN KEY(user_id,import_id) REFERENCES health_imports ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN birth_date date, ADD COLUMN biological_sex text;
--> statement-breakpoint
SELECT secure_owner_table('health_imports'), secure_owner_table('import_chunks'), secure_owner_table('activity_summaries');
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON health_imports,import_chunks,activity_summaries TO hub_app;
