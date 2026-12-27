CREATE TABLE outbox (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    kind varchar(48) NOT NULL CHECK (kind ~ '^[a-z_]+$'),
    object_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','dead')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    retry_at timestamptz NOT NULL DEFAULT now(),
    publish_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, kind, object_id)
);
--> statement-breakpoint
CREATE INDEX outbox_due ON outbox (user_id,publish_at) WHERE status='pending';
--> statement-breakpoint
CREATE INDEX outbox_dead ON outbox (user_id,updated_at) WHERE status='dead';
--> statement-breakpoint
SELECT secure_owner_table('outbox');
--> statement-breakpoint
GRANT INSERT, SELECT, UPDATE (status,attempts,retry_at,publish_at) ON outbox TO hub_app;
