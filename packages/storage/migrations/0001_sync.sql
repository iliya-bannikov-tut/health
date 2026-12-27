CREATE TABLE connectors (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    type text NOT NULL,
    provider text NOT NULL,
    status text NOT NULL DEFAULT 'not_available'
        CHECK (status IN ('connected','stale','error','not_available','no_data','needs_action')),
    token_ref uuid,
    scopes text[] NOT NULL DEFAULT '{}',
    last_success timestamptz,
    last_error varchar(64) CHECK (last_error ~ '^[a-z0-9_]+$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, type, provider)
);
--> statement-breakpoint
CREATE TABLE sync_cursors (
    user_id uuid NOT NULL,
    connector_id uuid NOT NULL,
    device uuid NOT NULL,
    cursor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, connector_id, device),
    FOREIGN KEY (user_id, connector_id) REFERENCES connectors ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE sync_runs (
    user_id uuid NOT NULL,
    connector_id uuid NOT NULL,
    device uuid NOT NULL,
    correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
    sync_range tstzrange,
    counts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(counts) = 'object'),
    status text NOT NULL CHECK (status IN ('queued','running','success','failed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, correlation_id),
    FOREIGN KEY (user_id, connector_id) REFERENCES connectors ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX runs_history ON sync_runs (user_id, connector_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE audit_events (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    actor text NOT NULL CHECK (actor IN ('owner','worker','device','system')),
    action varchar(64) NOT NULL CHECK (action ~ '^[a-z0-9_.]+$'),
    object uuid,
    redacted_metadata jsonb NOT NULL DEFAULT '{}' CHECK (redacted_metadata = '{}'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
--> statement-breakpoint
CREATE INDEX audit_history ON audit_events (user_id, created_at DESC);
--> statement-breakpoint
SELECT secure_owner_table('connectors'), secure_owner_table('sync_cursors'),
       secure_owner_table('sync_runs'), secure_owner_table('audit_events');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON connectors, sync_cursors, sync_runs TO hub_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO hub_app;
