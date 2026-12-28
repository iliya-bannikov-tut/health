import { z } from "zod";
import { sample } from "./shortcut.ts";

const uuid = z.uuid().toLowerCase();
export const batchKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);
const field = (max: number) =>
	z
		.string()
		.min(1)
		.max(max)
		.refine((v) => !v.includes("\0") && !/\p{Surrogate}/u.test(v));
const cursor = field(1024);
const source = field(100).refine((v) => v.trim() === v);
const timestamp = z.iso
	.datetime({ offset: true })
	.refine(
		(v) =>
			!v.startsWith("0000-") &&
			/(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(v) &&
			!/\.\d{4}/.test(v),
	);
export const batch = z
	.strictObject({
		version: z.literal(1),
		samples: z
			.array(
				sample.safeExtend({
					source,
					start: timestamp,
					end: timestamp,
					uuid: uuid.optional(),
				}),
			)
			.max(500),
		deleted: z.array(z.strictObject({ source, uuid })).max(500).default([]),
		previousCursor: cursor.nullable().optional(),
		cursor: cursor.optional(),
	})
	.refine(
		(b) =>
			b.samples.length + b.deleted.length <= 500 &&
			(b.cursor === undefined) === (b.previousCursor === undefined),
	);
export type Batch = z.output<typeof batch>;
export const ack = z.strictObject({
	version: z.literal(1),
	traceId: z.uuid(),
	id: z.uuid(),
	inserted: z.number().int().nonnegative(),
	deleted: z.number().int().nonnegative(),
	replay: z.boolean(),
});
