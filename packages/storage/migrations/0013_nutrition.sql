CREATE FUNCTION public.nutrition_label(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT lower(btrim(regexp_replace(value, '[[:space:]]+', ' ', 'g')))
$$;
--> statement-breakpoint
CREATE FUNCTION nutrition_key(merchant text, region text, dish text, portion text, modifiers text[])
RETURNS bytea LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT sha256(convert_to(jsonb_build_array(
   public.nutrition_label(merchant), public.nutrition_label(region), public.nutrition_label(dish),
   public.nutrition_label(portion), ARRAY(
     SELECT public.nutrition_label(m) FROM unnest(modifiers) AS m
     ORDER BY public.nutrition_label(m) COLLATE "C"
   )
 )::text, 'UTF8'))
$$;
--> statement-breakpoint
CREATE TABLE nutrition_catalog (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 merchant varchar(180) NOT NULL CHECK(public.nutrition_label(merchant) <> ''),
 region varchar(80) NOT NULL CHECK(public.nutrition_label(region) <> ''),
 dish varchar(180) NOT NULL CHECK(public.nutrition_label(dish) <> ''),
 portion varchar(180) NOT NULL CHECK(public.nutrition_label(portion) <> ''),
 modifiers text[] NOT NULL DEFAULT '{}' CHECK(cardinality(modifiers)<=64 AND array_position(modifiers,NULL) IS NULL),
 canonical_key bytea GENERATED ALWAYS AS (nutrition_key(merchant,region,dish,portion,modifiers)) STORED,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,canonical_key)
);
--> statement-breakpoint
CREATE TABLE nutrition_versions (
 user_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 catalog_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 quantity_basis text NOT NULL CHECK(quantity_basis IN ('serving','100g')),
 nutrients_json jsonb NOT NULL CHECK(jsonb_typeof(nutrients_json)='object'),
 ranges_json jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(ranges_json)='object'),
 quality text NOT NULL CHECK(quality IN ('verified','matched','estimated','unknown')),
 source_url varchar(2048),
 retrieved_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,catalog_id,version),
 FOREIGN KEY(user_id,catalog_id) REFERENCES nutrition_catalog ON DELETE CASCADE,
 CHECK(quality <> 'verified' OR (source_url IS NOT NULL AND source_url ~ '^https://[^[:space:]/]+(/[^[:space:]]*)?$')),
 CHECK(quality <> 'unknown' OR (nutrients_json='{}' AND ranges_json='{}'))
);
--> statement-breakpoint
CREATE TABLE item_nutrition (
 user_id uuid NOT NULL,
 order_item_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 nutrition_version_id uuid NOT NULL,
 matching_method varchar(80) NOT NULL CHECK(btrim(matching_method)<>''),
 assumptions text[] NOT NULL DEFAULT '{}',
 provenance jsonb NOT NULL CHECK(jsonb_typeof(provenance)='object' AND provenance<>'{}'),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,order_item_id,revision),
 FOREIGN KEY(user_id,order_item_id) REFERENCES order_items ON DELETE CASCADE,
 FOREIGN KEY(user_id,nutrition_version_id) REFERENCES nutrition_versions ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX nutrition_references ON item_nutrition(user_id,nutrition_version_id);
--> statement-breakpoint
SELECT secure_owner_table('nutrition_catalog'), secure_owner_table('nutrition_versions'), secure_owner_table('item_nutrition');
--> statement-breakpoint
GRANT SELECT, INSERT ON nutrition_catalog,nutrition_versions,item_nutrition TO hub_app;
