import { randomBytes } from "node:crypto";
import { ZipFile } from "yazl";

const zip = new ZipFile();
zip.outputStream.pipe(process.stdout);
zip.addBuffer(
	randomBytes(300000),
	"apple_health_export/workout-routes/ignored.gpx",
	{ compress: false },
);
zip.addBuffer(
	Buffer.from(`<?xml version="1.0"?>
<!DOCTYPE HealthData [<!ELEMENT HealthData ANY>]>
<HealthData locale="ru">
<Me HKCharacteristicTypeIdentifierDateOfBirth="2000-01-01"/>
<Record type="HKQuantityTypeIdentifierBodyMass" sourceName="Fixture" unit="kg" value="71" startDate="2020-01-01 10:00:00 +0700" endDate="2020-01-01 10:00:00 +0700"/>
<Record type="HKQuantityTypeIdentifierHeight" sourceName="Fixture" unit="m" value="1.75" startDate="2020-01-01 10:00:00 +0700" endDate="2020-01-01 10:00:00 +0700"/>
<Record type="Unknown"/>
<Workout workoutActivityType="HKWorkoutActivityTypeWalking" sourceName="Fixture" duration="30" durationUnit="min" startDate="2020-01-01 10:00:00 +0700" endDate="2020-01-01 10:30:00 +0700"/>
<ActivitySummary dateComponents="2020-01-01" appleStandHours="0" appleExerciseTime="30"/>
</HealthData>`),
	"apple_health_export/export.xml",
);
zip.end();
