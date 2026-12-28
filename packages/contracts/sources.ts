import { z } from "zod";
export const states = z.enum([
	"connected",
	"stale",
	"error",
	"not_available",
	"no_data",
	"needs_action",
]);
export const sourceId = z.enum(["gmail", "shortcuts", "scale", "nutrition"]);
export const settings = z.strictObject({
	timezone: z
		.string()
		.max(64)
		.refine(
			(zone) =>
				zone === "UTC" || Intl.supportedValuesOf("timeZone").includes(zone),
		),
	dayBoundary: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
	locale: z.literal("ru"),
	units: z.enum(["metric", "imperial"]),
	retentionDays: z.int().min(7).max(3650),
	notifications: z.boolean(),
	monthlyBudget: z.number().min(0).max(10000),
});
export const updateSettings = settings
	.partial()
	.refine((input) => Object.keys(input).length > 0);
export const defaults = {
	timezone: "UTC",
	dayBoundary: "00:00",
	locale: "ru",
	units: "metric",
	retentionDays: 365,
	notifications: false,
	monthlyBudget: 0,
} as const;
const envelope = { version: z.literal(1), traceId: z.uuid() };
export const settingsResult = z.strictObject({ ...envelope, settings });
export const overview = z.strictObject({
	sources: z.array(
		z.strictObject({
			id: sourceId,
			status: states,
			lastSuccess: z.iso.datetime().nullable(),
			lagSeconds: z.int().nonnegative().nullable(),
			count: z.int().nonnegative(),
			failure: z.enum(["temporary", "invalid_grant"]).nullable(),
		}),
	),
	queue: z.strictObject({
		pending: z.int().nonnegative(),
		dead: z.int().nonnegative(),
		lagSeconds: z.int().nonnegative(),
	}),
	checkedAt: z.iso.datetime().nullable(),
});
export type Overview = z.infer<typeof overview>;
export const sourcesResult = z.strictObject({ ...envelope, ...overview.shape });
