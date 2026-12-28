import { z } from "zod";

const base = { version: z.literal(1), traceId: z.uuid(), id: z.uuid() };
export const uploadResult = z.strictObject({ ...base, replay: z.boolean() });
export const statusResult = z.strictObject({
	...base,
	status: z.enum(["pending", "done", "dead"]),
	attempts: z.int().nonnegative(),
	accepted: z.int().nonnegative(),
	skipped: z.int().nonnegative(),
});
