import { z } from "zod";
import { gmailQuery, parseGrab } from "./grab.ts";

type Part = {
	mimeType?: string;
	filename?: string;
	body?: { data?: string };
	parts?: Part[];
	headers?: { name: string; value: string }[];
};
function htmlParts(part: Part, depth = 0): string[] {
	if (
		depth > 12 ||
		part.filename ||
		part.headers?.some(
			(h) =>
				h.name.toLowerCase() === "content-disposition" &&
				/^attachment/i.test(h.value),
		)
	)
		return [];
	if (
		part.mimeType === "text/html" &&
		part.body?.data &&
		part.body.data.length < 3000000
	)
		return [Buffer.from(part.body.data, "base64url").toString("utf8")];
	if (!part.mimeType?.startsWith("multipart/")) return [];
	return part.parts?.flatMap((p) => htmlParts(p, depth + 1)) ?? [];
}
export function decode(part: Part) {
	const header = (name: string) => {
		const rows = part.headers?.filter((h) => h.name.toLowerCase() === name);
		return rows?.length === 1 ? rows[0]?.value.trim() : "";
	};
	const from = header("from") ?? "";
	const bodies = htmlParts(part);
	if (
		!/^(?:[^<>@,]*<no-reply@grab\.com>|no-reply@grab\.com)$/i.test(from) ||
		bodies.length !== 1
	)
		return null;
	return parseGrab(
		"no-reply@grab.com",
		header("subject") ?? "",
		bodies[0] ?? "",
	);
}
type Order = NonNullable<ReturnType<typeof decode>>;
export const fields = [
	"merchant",
	"date",
	"name",
	"size",
	"modifiers",
	"quantity",
] as const;
type Review = (order: Order, position: number) => Promise<string>;
const list = z.object({
	messages: z
		.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]+$/) }))
		.optional(),
});
export async function audit(
	get: (path: string) => Promise<unknown>,
	review?: Review,
	record?: (id: string, order: Order) => "new" | "duplicate" | "conflict",
) {
	const ids = new Set<string>();
	const candidates: string[][] = [];
	for (const term of ["GrabMart", "GrabFood"]) {
		const query = new URLSearchParams({
			q: `${gmailQuery} ${term}`,
			maxResults: "25",
		});
		const result = list.parse(await get(`messages?${query}`));
		candidates.push((result.messages ?? []).map((row) => row.id));
	}
	for (let i = 0; i < 25; i++)
		for (const group of candidates) {
			const id = group[i];
			if (id && ids.size < 25) ids.add(id);
		}
	const orders = new Map<string, Order>();
	const counts = {
		messages: ids.size,
		replayed: 0,
		changed: 0,
		added: 0,
		rejected: 0,
		errors: 0,
		duplicates: 0,
		conflicts: 0,
		grabfood: 0,
		grabmart: 0,
		missingMerchant: 0,
		missingDate: 0,
		reviewed: 0,
		exact: 0,
		mismatch: fields.map(() => 0),
	};
	for (const id of ids) {
		let order: Order | null;
		try {
			const data = (await get(`messages/${id}?format=full`)) as {
				payload: Part;
			};
			order = decode(data.payload);
		} catch {
			counts.errors++;
			continue;
		}
		if (!order) {
			counts.rejected++;
			continue;
		}
		const old = orders.get(order.id);
		if (old) {
			if (JSON.stringify(old) === JSON.stringify(order)) counts.duplicates++;
			else counts.conflicts++;
			continue;
		}
		orders.set(order.id, order);
		if (record) {
			const state = record(order.id, order);
			if (state === "new") counts.added++;
			else if (state === "duplicate") counts.replayed++;
			else counts.changed++;
		}
		if (order.kind === "grabfood") counts.grabfood++;
		else counts.grabmart++;
		if (!order.merchant) counts.missingMerchant++;
		if (!order.date) counts.missingDate++;
		if (!review) continue;
		const answer = await review(order, orders.size);
		if (!/^(?:0|[1-6]+)$/.test(answer)) continue;
		counts.reviewed++;
		if (answer === "0" && order.date && order.merchant && order.items.length)
			counts.exact++;
		fields.forEach((_, i) => {
			if (answer.includes(String(i + 1)))
				counts.mismatch[i] = (counts.mismatch[i] ?? 0) + 1;
		});
	}
	return counts;
}
