import { z } from "zod";
import { decode } from "./mailbox.ts";

const part = z.object({
	mimeType: z.string().max(128),
	filename: z.string().max(1024).optional(),
	headers: z
		.array(z.object({ name: z.string().max(256), value: z.string().max(8192) }))
		.max(256)
		.optional(),
	body: z.object({ data: z.string().max(1400000).optional() }).optional(),
	parts: z.array(z.unknown()).max(100).optional(),
});
const suspicious =
	/(?:https?:|www\.|@|(?:\d[\s-]*){8}|address\b|phone\b|card\b|ที่อยู่|โทรศัพท์|\p{Cc}|\p{Surrogate})/iu;
const safe = (s: string) => s.length <= 180 && !suspicious.test(s);

// Only decoded Gmail API MIME trees. Never dereference attachments or URLs.
export function receipt(data: unknown) {
	const pending = [{ data, depth: 0 }];
	let nodes = 0,
		bytes = 0;
	while (pending.length) {
		const current = pending.pop();
		if (!current || current.depth > 12 || ++nodes > 100) return null;
		const row = part.safeParse(current.data);
		if (!row.success) return null;
		const value = row.data;
		bytes += value.body?.data?.length ?? 0;
		for (const header of value.headers ?? []) bytes += header.value.length;
		if (bytes > 1600000) return null;
		if (
			value.mimeType === "text/html" &&
			value.body?.data &&
			!/^[\w-]+={0,2}$/.test(value.body.data)
		)
			return null;
		for (const child of value.parts ?? [])
			pending.push({ data: child, depth: current.depth + 1 });
	}
	const order = decode(data as Parameters<typeof decode>[0]);
	if (
		!order ||
		order.items.length > 100 ||
		!safe(order.merchant ?? "") ||
		order.items.some(
			(i) =>
				i.modifiers.length > 20 ||
				![i.name, i.size ?? "", ...i.modifiers].every(safe),
		)
	)
		return null;
	return order;
}
