import { z } from "zod";
import { metrics } from "./shortcut.ts";

const keys = (Object.keys(metrics) as (keyof typeof metrics)[]).sort();
const metric = z.enum(keys);
const traceId = z.uuid();
export const errorCodes = {
	400: "bad_request",
	401: "unauthorized",
	403: "forbidden",
	404: "not_found",
	409: "conflict",
	413: "too_large",
	422: "invalid_input",
	429: "rate_limited",
	503: "unavailable",
} as const;
export const apiError = z.strictObject({
	version: z.literal(1),
	traceId,
	error: z.strictObject({ code: z.enum(Object.values(errorCodes)) }),
});
export const seriesQuery = z
	.strictObject({
		metric,
		unit: z.string(),
		from: z.iso.datetime({ offset: true }),
		to: z.iso.datetime({ offset: true }),
	})
	.refine(
		(q) =>
			q.unit === metrics[q.metric][0] && Date.parse(q.from) < Date.parse(q.to),
	);
const entry = z
	.strictObject({
		metric,
		unit: z.string(),
		aggregate: z.enum(["sum", "mean", "latest", "median", "interval"]),
	})
	.refine(
		(row) =>
			row.unit === metrics[row.metric][0] &&
			row.aggregate === metrics[row.metric][1],
	);
export const catalogResult = z.strictObject({
	version: z.literal(1),
	traceId,
	items: z.array(entry).max(50),
	nextCursor: z.string().nullable(),
});
const cursor = (key: string) => Buffer.from(`v1:${key}`).toString("base64url");
const query = z.strictObject({
	cursor: z.base64url().max(100).optional(),
	limit: z
		.string()
		.regex(/^(?:[1-9]|[1-4][0-9]|50)$/)
		.default("20"),
});
export function catalogPage(raw: unknown, id: string) {
	const parsed = query.safeParse(raw);
	if (!parsed.success) return null;
	const { cursor: after, limit } = parsed.data;
	const start =
		after === undefined ? 0 : keys.findIndex((k) => cursor(k) === after) + 1;
	if (after !== undefined && start === 0) return null;
	const page = keys.slice(start, start + Number(limit));
	const last = page.at(-1);
	return catalogResult.parse({
		version: 1,
		traceId: id,
		items: page.map((metric) => ({
			metric,
			unit: metrics[metric][0],
			aggregate: metrics[metric][1],
		})),
		nextCursor: last && start + page.length < keys.length ? cursor(last) : null,
	});
}
