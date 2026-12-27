import { z } from "zod";

// Candidate mappings. Availability must be checked on the owner's phone.
export const metrics = {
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
const sample = z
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
