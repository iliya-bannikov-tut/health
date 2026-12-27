CREATE TABLE users (
    user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE profiles (
    user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    timezone text NOT NULL DEFAULT 'UTC',
    day_boundary time NOT NULL DEFAULT '04:00',
    locale text NOT NULL DEFAULT 'ru',
    preferences jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(preferences) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := statement_timestamp();
    RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION secure_owner_table(target regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
    EXECUTE format('CREATE POLICY owner_only ON %s TO hub_app
        USING (user_id = NULLIF(current_setting(''hub.user_id'', true), '''')::uuid)
        WITH CHECK (user_id = NULLIF(current_setting(''hub.user_id'', true), '''')::uuid)', target);
    EXECUTE format('CREATE TRIGGER touch BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', target);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION secure_owner_table(regclass) FROM PUBLIC;
--> statement-breakpoint
SELECT secure_owner_table('users'), secure_owner_table('profiles');
--> statement-breakpoint
GRANT SELECT ON users TO hub_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON profiles TO hub_app;
