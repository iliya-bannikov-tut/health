CREATE TABLE owner_sessions (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    digest bytea NOT NULL CHECK (octet_length(digest) = 32),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, digest)
);
--> statement-breakpoint
CREATE INDEX session_expiry ON owner_sessions (user_id, expires_at);
--> statement-breakpoint
CREATE TABLE device_tokens (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    device uuid NOT NULL,
    digest bytea NOT NULL CHECK (octet_length(digest) = 32),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, device),
    UNIQUE (user_id, digest)
);
--> statement-breakpoint
SELECT secure_owner_table('owner_sessions'), secure_owner_table('device_tokens');
--> statement-breakpoint
-- Row locks require UPDATE on one column. RLS prevents changing the owner.
GRANT UPDATE (user_id) ON owner_sessions TO hub_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON owner_sessions TO hub_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON device_tokens TO hub_app;
--> statement-breakpoint
CREATE TABLE passkey_counters (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    credential_id text NOT NULL,
    counter bigint NOT NULL CHECK (counter >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, credential_id)
);
--> statement-breakpoint
SELECT secure_owner_table('passkey_counters');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON passkey_counters TO hub_app;
