BEGIN;
SET LOCAL ROLE hub_app;
SET LOCAL hub.user_id = '00000000-0000-4000-8000-000000000001';
DO $$
DECLARE
 u uuid := current_setting('hub.user_id')::uuid;
 other_id uuid := '00000000-0000-4000-8000-000000000002';
 c uuid;
 v uuid;
 o uuid;
 i uuid;
BEGIN
 INSERT INTO nutrition_catalog(user_id,merchant,region,dish,portion,modifiers)
 VALUES(u,'Fixture','A','Test  dish','S','{one,two}') RETURNING id INTO c;
 BEGIN
  INSERT INTO nutrition_catalog(user_id,merchant,region,dish,portion,modifiers)
  VALUES(u,'fixture','a',' test dish ','s','{Two,ONE}');
  RAISE EXCEPTION 'duplicate accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 INSERT INTO nutrition_catalog(user_id,merchant,region,dish,portion,modifiers) VALUES
 (u,'Fixture','B','Test dish','S','{one,two}'),
 (u,'Fixture','A','Test dish','M','{one,two}'),
 (u,'Fixture','A','Test dish','S','{one}'),
 (u,'Fixture','A','Test dish','S','{one,one,two}');
 BEGIN
  INSERT INTO nutrition_versions(user_id,catalog_id,version,quantity_basis,nutrients_json,quality,retrieved_at)
  VALUES(u,c,1,'serving','{}','verified',now());
  RAISE EXCEPTION 'verified without source';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO nutrition_versions(user_id,catalog_id,version,quantity_basis,nutrients_json,quality,retrieved_at)
 VALUES(u,c,1,'serving','{"kcal":100,"fat_g":0}','matched',now()) RETURNING id INTO v;
 INSERT INTO orders(user_id,external_id,kind,status)
 VALUES(u,'fixture-nutrition','grabfood','delivered') RETURNING id INTO o;
 INSERT INTO order_items(user_id,order_id,position,name,modifiers,quantity,price,currency)
 VALUES(u,o,1,'Test dish','{one,two}',1,1,'THB') RETURNING id INTO i;
 INSERT INTO item_nutrition(user_id,order_item_id,revision,nutrition_version_id,matching_method,provenance)
 VALUES(u,i,1,v,'exact','{"source":"fixture"}');
 INSERT INTO nutrition_versions(user_id,catalog_id,version,quantity_basis,nutrients_json,quality,retrieved_at)
 VALUES(u,c,2,'serving','{"kcal":200}','matched',now());
 IF (SELECT nutrients_json FROM item_nutrition n JOIN nutrition_versions s
     ON (s.user_id,s.id)=(n.user_id,n.nutrition_version_id)
     WHERE n.user_id=u AND n.order_item_id=i AND revision=1)
     IS DISTINCT FROM '{"kcal":100,"fat_g":0}'::jsonb THEN
  RAISE EXCEPTION 'version drift';
 END IF;
 BEGIN
  UPDATE nutrition_versions SET nutrients_json='{}' WHERE id=v;
  RAISE EXCEPTION 'mutable version';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('hub.user_id',other_id::text,true);
 IF EXISTS(SELECT FROM nutrition_catalog WHERE id=c) OR EXISTS(SELECT FROM nutrition_versions WHERE id=v)
 OR EXISTS(SELECT FROM item_nutrition WHERE order_item_id=i) THEN
  RAISE EXCEPTION 'owner leak';
 END IF;
 BEGIN
  INSERT INTO nutrition_versions(user_id,catalog_id,version,quantity_basis,nutrients_json,quality,retrieved_at)
  VALUES(other_id,c,3,'serving','{}','unknown',now());
  RAISE EXCEPTION 'foreign catalog';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 PERFORM set_config('hub.user_id',u::text,true);
 DELETE FROM orders WHERE user_id=u AND id=o;
 IF EXISTS(SELECT FROM item_nutrition WHERE order_item_id=i) THEN
  RAISE EXCEPTION 'orphaned item';
 END IF;
END $$;
ROLLBACK;
