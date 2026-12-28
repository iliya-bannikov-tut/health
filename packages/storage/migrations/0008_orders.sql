CREATE TABLE orders (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 provider text NOT NULL DEFAULT 'grab',
 external_id varchar(64) NOT NULL,
 kind text NOT NULL CHECK(kind IN ('grabfood','grabmart')),
 status text NOT NULL CHECK(status IN ('delivered','cancelled','refunded','partial_refund')),
 merchant varchar(180),
 ordered_at timestamptz,
 local_date date,
 original_offset smallint,
 item_digest bytea,
 review_required boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,provider,external_id)
);
--> statement-breakpoint
CREATE INDEX order_history ON orders(user_id,ordered_at);
--> statement-breakpoint
CREATE TABLE order_items (
 user_id uuid NOT NULL,
 order_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 position integer NOT NULL,
 name varchar(180) NOT NULL,
 size varchar(180),
 modifiers text[] NOT NULL,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 price numeric(10,2) NOT NULL CHECK(price>=0),
 currency text NOT NULL CHECK(currency='THB'),
 consumption_status text NOT NULL DEFAULT 'unknown' CHECK(consumption_status IN ('unknown','consumed','skipped','partial')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,order_id,position),
 FOREIGN KEY(user_id,order_id) REFERENCES orders ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE mail_messages (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 message_id varchar(128) NOT NULL,
 order_id uuid,
 parser_version integer NOT NULL DEFAULT 1,
 result text NOT NULL DEFAULT 'ignored' CHECK(result IN ('ignored','processed','review')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,message_id),
 FOREIGN KEY(user_id,order_id) REFERENCES orders ON DELETE CASCADE
);
--> statement-breakpoint
CREATE VIEW eligible_orders WITH (security_invoker=true) AS
 SELECT * FROM orders WHERE kind='grabfood' AND status='delivered' AND NOT review_required;
--> statement-breakpoint
SELECT secure_owner_table('orders'),secure_owner_table('order_items'),secure_owner_table('mail_messages');
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON orders,order_items,mail_messages TO hub_app;
--> statement-breakpoint
GRANT SELECT ON eligible_orders TO hub_app;
