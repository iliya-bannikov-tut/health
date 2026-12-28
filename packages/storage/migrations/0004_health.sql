CREATE TABLE health_metric_types (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 key text NOT NULL,
 hk_identifier text NOT NULL,
 unit text NOT NULL,
 aggregate_method text NOT NULL,
 supported boolean,
 enabled boolean NOT NULL DEFAULT false,
 source text NOT NULL DEFAULT 'apple_health',
 last_sync timestamptz,
 last_observed timestamptz,
 quality text NOT NULL DEFAULT 'unknown',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id,key),
 UNIQUE(user_id,key,unit)
);
--> statement-breakpoint
CREATE FUNCTION seed_metrics(owner_id uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO health_metric_types (user_id,key,hk_identifier,unit,aggregate_method)
 SELECT owner_id,key,identifier,unit,method FROM (VALUES
 ('FlightsClimbed','HKQuantityTypeIdentifierFlightsClimbed','count','sum'),
 ('AppleExerciseTime','HKQuantityTypeIdentifierAppleExerciseTime','min','sum'),
 ('AppleStandTime','HKQuantityTypeIdentifierAppleStandTime','min','sum'),
 ('WalkingSpeed','HKQuantityTypeIdentifierWalkingSpeed','m/s','mean'),
 ('WalkingStepLength','HKQuantityTypeIdentifierWalkingStepLength','cm','mean'),
 ('WalkingAsymmetryPercentage','HKQuantityTypeIdentifierWalkingAsymmetryPercentage','%','mean'),
 ('WalkingDoubleSupportPercentage','HKQuantityTypeIdentifierWalkingDoubleSupportPercentage','%','mean'),
 ('DistanceCycling','HKQuantityTypeIdentifierDistanceCycling','m','sum'),
 ('DistanceSwimming','HKQuantityTypeIdentifierDistanceSwimming','m','sum'),
 ('SwimmingStrokeCount','HKQuantityTypeIdentifierSwimmingStrokeCount','count','sum'),
 ('WalkingHeartRateAverage','HKQuantityTypeIdentifierWalkingHeartRateAverage','count/min','mean'),
 ('HeartRateRecoveryOneMinute','HKQuantityTypeIdentifierHeartRateRecoveryOneMinute','count/min','latest'),
 ('VO2Max','HKQuantityTypeIdentifierVO2Max','mL/kg/min','latest'),
 ('RespiratoryRate','HKQuantityTypeIdentifierRespiratoryRate','count/min','mean'),
 ('OxygenSaturation','HKQuantityTypeIdentifierOxygenSaturation','%','mean'),
 ('AppleSleepingWristTemperature','HKQuantityTypeIdentifierAppleSleepingWristTemperature','degC','mean'),
 ('BodyTemperature','HKQuantityTypeIdentifierBodyTemperature','degC','latest'),
 ('Height','HKQuantityTypeIdentifierHeight','cm','latest'),
 ('BodyMassIndex','HKQuantityTypeIdentifierBodyMassIndex','kg/m2','latest'),
 ('BodyFatPercentage','HKQuantityTypeIdentifierBodyFatPercentage','%','latest'),
 ('LeanBodyMass','HKQuantityTypeIdentifierLeanBodyMass','kg','latest'),
 ('WaistCircumference','HKQuantityTypeIdentifierWaistCircumference','cm','latest'),
 ('EnvironmentalAudioExposure','HKQuantityTypeIdentifierEnvironmentalAudioExposure','dBA','latest'),
 ('HeadphoneAudioExposure','HKQuantityTypeIdentifierHeadphoneAudioExposure','dBA','latest'),
 ('TimeInDaylight','HKQuantityTypeIdentifierTimeInDaylight','min','sum'),
 ('BloodPressureSystolic','HKQuantityTypeIdentifierBloodPressureSystolic','mmHg','latest'),
 ('BloodPressureDiastolic','HKQuantityTypeIdentifierBloodPressureDiastolic','mmHg','latest'),
 ('BloodGlucose','HKQuantityTypeIdentifierBloodGlucose','mmol/L','latest'),
 ('DietaryEnergyConsumed','HKQuantityTypeIdentifierDietaryEnergyConsumed','kcal','sum'),
 ('DietaryProtein','HKQuantityTypeIdentifierDietaryProtein','g','sum'),
 ('DietaryFatTotal','HKQuantityTypeIdentifierDietaryFatTotal','g','sum'),
 ('DietaryCarbohydrates','HKQuantityTypeIdentifierDietaryCarbohydrates','g','sum'),
 ('DietaryFiber','HKQuantityTypeIdentifierDietaryFiber','g','sum'),
 ('DietarySugar','HKQuantityTypeIdentifierDietarySugar','g','sum'),
 ('DietarySodium','HKQuantityTypeIdentifierDietarySodium','mg','sum'),
 ('DietaryWater','HKQuantityTypeIdentifierDietaryWater','mL','sum'),
 ('DietaryCaffeine','HKQuantityTypeIdentifierDietaryCaffeine','mg','sum'),
 ('StepCount','HKQuantityTypeIdentifierStepCount','count','sum'),
 ('ActiveEnergyBurned','HKQuantityTypeIdentifierActiveEnergyBurned','kcal','sum'),
 ('BasalEnergyBurned','HKQuantityTypeIdentifierBasalEnergyBurned','kcal','sum'),
 ('DistanceWalkingRunning','HKQuantityTypeIdentifierDistanceWalkingRunning','m','sum'),
 ('BodyMass','HKQuantityTypeIdentifierBodyMass','kg','latest'),
 ('HeartRate','HKQuantityTypeIdentifierHeartRate','count/min','mean'),
 ('RestingHeartRate','HKQuantityTypeIdentifierRestingHeartRate','count/min','mean'),
 ('HeartRateVariabilitySDNN','HKQuantityTypeIdentifierHeartRateVariabilitySDNN','ms','median'),
 ('SleepAnalysis','HKCategoryTypeIdentifierSleepAnalysis','stage','interval')
 ) AS metrics(key,identifier,unit,method)
$$;
--> statement-breakpoint
CREATE FUNCTION new_metrics() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
 PERFORM seed_metrics(NEW.user_id);
 RETURN NEW;
 END $$;
--> statement-breakpoint
CREATE TRIGGER seed_metrics_after_insert AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION new_metrics();
--> statement-breakpoint
SELECT seed_metrics(user_id) FROM users;
--> statement-breakpoint
REVOKE ALL ON FUNCTION seed_metrics(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE health_samples (
 user_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 metric_key text NOT NULL,
 unit text NOT NULL,
 source varchar(100) NOT NULL,
 device uuid NOT NULL,
 external_uuid uuid,
 fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL CHECK(end_at>=start_at),
 original_offset smallint NOT NULL CHECK(original_offset BETWEEN -840 AND 840),
 end_offset smallint NOT NULL CHECK(end_offset BETWEEN -840 AND 840),
 value numeric CHECK(value >= 0 AND value < 'Infinity'::numeric),
 category text CHECK(category IN ('awake','core','deep','rem','asleep','inBed')),
 quality text NOT NULL DEFAULT 'reported',
 deleted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 FOREIGN KEY(user_id,metric_key,unit) REFERENCES health_metric_types(user_id,key,unit) ON DELETE CASCADE,
 CHECK ((metric_key='SleepAnalysis' AND category IS NOT NULL AND value IS NULL AND end_at>start_at)
 OR (metric_key<>'SleepAnalysis' AND category IS NULL AND value IS NOT NULL)),
 UNIQUE(user_id,fingerprint)
);
--> statement-breakpoint
CREATE UNIQUE INDEX health_external ON health_samples(user_id,source,external_uuid) WHERE external_uuid IS NOT NULL;
--> statement-breakpoint
CREATE INDEX health_history ON health_samples(user_id,metric_key,start_at) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE health_daily_source (
 user_id uuid NOT NULL,
 metric_key text NOT NULL,
 day date NOT NULL,
 zone text NOT NULL,
 source text NOT NULL,
 device uuid NOT NULL,
 unit text NOT NULL,
 total numeric,
 average numeric,
 coverage numeric CHECK(coverage BETWEEN 0 AND 1),
 quality text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,metric_key,day,zone,source,device),
 FOREIGN KEY(user_id,metric_key,unit) REFERENCES health_metric_types(user_id,key,unit) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE workouts (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 source text NOT NULL,
 device uuid NOT NULL,
 external_uuid uuid,
 fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
 type text NOT NULL,
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL CHECK(end_at>start_at),
 original_offset smallint NOT NULL CHECK(original_offset BETWEEN -840 AND 840),
 end_offset smallint NOT NULL CHECK(end_offset BETWEEN -840 AND 840),
 duration_seconds numeric NOT NULL CHECK(duration_seconds>=0),
 distance_m numeric CHECK(distance_m>=0),
 energy_kcal numeric CHECK(energy_kcal>=0),
 quality text NOT NULL,
 deleted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id),
 UNIQUE(user_id,source,external_uuid),
 UNIQUE(user_id,fingerprint)
);
--> statement-breakpoint
CREATE INDEX workouts_time ON workouts(user_id,start_at);
--> statement-breakpoint
CREATE TABLE workout_series (
 user_id uuid NOT NULL,
 workout_id uuid NOT NULL,
 sample_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,workout_id,sample_id),
 FOREIGN KEY(user_id,workout_id) REFERENCES workouts ON DELETE CASCADE,
 FOREIGN KEY(user_id,sample_id) REFERENCES health_samples ON DELETE CASCADE
);
--> statement-breakpoint
CREATE VIEW sleep_intervals WITH (security_invoker=true) AS
 SELECT user_id,id,source,device,start_at,end_at,original_offset,end_offset,category AS stage,quality,created_at,updated_at
 FROM health_samples WHERE metric_key='SleepAnalysis' AND deleted_at IS NULL;
--> statement-breakpoint
SELECT secure_owner_table('health_metric_types'),secure_owner_table('health_samples'),
 secure_owner_table('health_daily_source'),secure_owner_table('workouts'),secure_owner_table('workout_series');
--> statement-breakpoint
GRANT SELECT ON health_metric_types,sleep_intervals TO hub_app;
--> statement-breakpoint
GRANT UPDATE (supported,enabled,last_sync,last_observed,quality) ON health_metric_types TO hub_app;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON health_samples,health_daily_source,workouts,workout_series TO hub_app;
