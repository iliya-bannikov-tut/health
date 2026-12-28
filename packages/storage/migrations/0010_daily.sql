ALTER TABLE profiles ALTER COLUMN day_boundary SET DEFAULT '00:00';
--> statement-breakpoint
CREATE TABLE daily_metrics (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 day date NOT NULL,
 zone text NOT NULL,
 day_boundary time NOT NULL,
 metric_key text NOT NULL,
 value numeric NOT NULL,
 unit text NOT NULL,
 n integer NOT NULL CHECK(n>0),
 coverage numeric CHECK(coverage BETWEEN 0 AND 1),
 quality text NOT NULL,
 source_refs uuid[] NOT NULL,
 version integer NOT NULL DEFAULT 1,
 computed_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,metric_key,day)
);
--> statement-breakpoint
SELECT secure_owner_table('daily_metrics');
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON daily_metrics TO hub_app;
--> statement-breakpoint
ALTER TABLE health_metric_types ADD COLUMN refresh_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
GRANT UPDATE(refresh_at) ON health_metric_types TO hub_app;
--> statement-breakpoint
CREATE FUNCTION dirty_samples() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE health_metric_types SET refresh_at=now() WHERE (user_id,key) IN (SELECT DISTINCT user_id,metric_key FROM changed);
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER dirty_new AFTER INSERT ON health_samples REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION dirty_samples();
--> statement-breakpoint
CREATE TRIGGER dirty_old AFTER DELETE ON health_samples REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION dirty_samples();
--> statement-breakpoint
CREATE TRIGGER dirty_before AFTER UPDATE ON health_samples REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION dirty_samples();
--> statement-breakpoint
CREATE TRIGGER dirty_after AFTER UPDATE ON health_samples REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION dirty_samples();
--> statement-breakpoint
CREATE FUNCTION dirty_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE health_metric_types SET refresh_at=now() WHERE user_id=NEW.user_id;
 DELETE FROM daily_metrics WHERE user_id=NEW.user_id;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER dirty_profile AFTER INSERT OR UPDATE OF timezone,day_boundary ON profiles FOR EACH ROW EXECUTE FUNCTION dirty_settings();
