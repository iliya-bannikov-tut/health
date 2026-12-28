import { z } from "zod";

// Candidate mappings. Availability must be checked on the owner's phone.
export const metrics = {
	FlightsClimbed: ["count", "sum"],
	AppleExerciseTime: ["min", "sum"],
	AppleStandTime: ["min", "sum"],
	WalkingSpeed: ["m/s", "mean"],
	WalkingStepLength: ["cm", "mean"],
	WalkingAsymmetryPercentage: ["%", "mean"],
	WalkingDoubleSupportPercentage: ["%", "mean"],
	DistanceCycling: ["m", "sum"],
	DistanceSwimming: ["m", "sum"],
	SwimmingStrokeCount: ["count", "sum"],
	WalkingHeartRateAverage: ["count/min", "mean"],
	HeartRateRecoveryOneMinute: ["count/min", "latest"],
	VO2Max: ["mL/kg/min", "latest"],
	RespiratoryRate: ["count/min", "mean"],
	OxygenSaturation: ["%", "mean"],
	AppleSleepingWristTemperature: ["degC", "mean"],
	BodyTemperature: ["degC", "latest"],
	Height: ["cm", "latest"],
	BodyMassIndex: ["kg/m2", "latest"],
	BodyFatPercentage: ["%", "latest"],
	LeanBodyMass: ["kg", "latest"],
	WaistCircumference: ["cm", "latest"],
	EnvironmentalAudioExposure: ["dBA", "latest"],
	HeadphoneAudioExposure: ["dBA", "latest"],
	TimeInDaylight: ["min", "sum"],
	BloodPressureSystolic: ["mmHg", "latest"],
	BloodPressureDiastolic: ["mmHg", "latest"],
	BloodGlucose: ["mmol/L", "latest"],
	DietaryEnergyConsumed: ["kcal", "sum"],
	DietaryProtein: ["g", "sum"],
	DietaryFatTotal: ["g", "sum"],
	DietaryCarbohydrates: ["g", "sum"],
	DietaryFiber: ["g", "sum"],
	DietarySugar: ["g", "sum"],
	DietarySodium: ["mg", "sum"],
	DietaryWater: ["mL", "sum"],
	DietaryCaffeine: ["mg", "sum"],
	StepCount: ["count", "sum"],
	ActiveEnergyBurned: ["kcal", "sum"],
	BasalEnergyBurned: ["kcal", "sum"],
	DistanceWalkingRunning: ["m", "sum"],
	BodyMass: ["kg", "latest"],
	HeartRate: ["count/min", "mean"],
	RestingHeartRate: ["count/min", "mean"],
	HeartRateVariabilitySDNN: ["ms", "median"],
	SleepAnalysis: ["stage", "interval"],
} as const;
export const sample = z
	.strictObject({
		metric: z.enum(metricsKeys()),
		start: z.iso.datetime({ offset: true }),
		end: z.iso.datetime({ offset: true }),
		source: z.string().trim().min(1).max(100),
		value: z.union([
			z.number().nonnegative(),
			z.enum(["awake", "core", "deep", "rem", "asleep", "inBed"]),
		]),
		unit: z.string(),
	})
	.refine(
		(s) =>
			s.unit === metrics[s.metric][0] &&
			(s.metric === "SleepAnalysis"
				? typeof s.value === "string" && Date.parse(s.end) > Date.parse(s.start)
				: typeof s.value === "number" &&
					Date.parse(s.end) >= Date.parse(s.start)),
	);
function metricsKeys() {
	return Object.keys(metrics) as (keyof typeof metrics)[];
}
export const shortcutBatch = z.strictObject({
	version: z.literal(1),
	samples: z.array(sample).max(500),
});
