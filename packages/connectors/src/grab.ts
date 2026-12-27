import { load } from "cheerio/slim";

export const gmailQuery =
	'from:no-reply@grab.com subject:"Your Grab E-Receipt" newer_than:1y';

function lines(html: string) {
	const $ = load(html);
	$("script,style,iframe,img,svg,template,noscript,[hidden]").remove();
	$("br").replaceWith("\n");
	$("p,div,tr,li").append("\n");
	$("td,th").append(" ");
	return $.root()
		.text()
		.split(/\r?\n/)
		.map((s) => s.trim().replace(/\s+/g, " "))
		.filter(Boolean);
}

// Narrow prototype for decoded messages. Unknown layouts require review.
export function parseGrab(from: string, subject: string, html: string) {
	if (
		from.trim().toLowerCase() !== "no-reply@grab.com" ||
		subject.trim() !== "Your Grab E-Receipt"
	)
		return null;
	const rows = lines(html);
	const services = rows.filter((s) =>
		/^Grab(Food|Mart|Car|Bike|Taxi)$/i.test(s),
	);
	const identifiers = rows.filter((s) =>
		/^(?:Booking ID|Order ID|รหัสการจอง): /i.test(s),
	);
	const id = identifiers[0]?.replace(/^[^:]+: /, "");
	const kind = services[0]?.toLowerCase();
	if (
		services.length !== 1 ||
		identifiers.length !== 1 ||
		(kind !== "grabfood" && kind !== "grabmart") ||
		!id ||
		!/^[A-Z0-9-]{3,64}$/i.test(id)
	)
		return null;
	const statuses = new Map([
		["delivered", "delivered"],
		["จัดส่งแล้ว", "delivered"],
		["cancelled", "cancelled"],
		["ยกเลิกแล้ว", "cancelled"],
		["refunded", "refunded"],
		["partial refund", "partial_refund"],
	]);
	const found = rows.map((r) => statuses.get(r.toLowerCase())).filter(Boolean);
	const status = found[0];
	if (found.length !== 1 || !status) return null;
	const items = [];
	for (const row of rows) {
		if (!/^\d+\s*[x×]/i.test(row)) continue;
		const m =
			/^([1-9]\d?)\s*[x×]\s+([^|]+?)\s*\|\s*([^|]*)\|\s*([^|]*)\|\s*(\d{1,6}(?:\.\d{1,2})?) THB$/i.exec(
				row,
			);
		if (!m) return null;
		const [, count, name, size, extras, price] = m;
		if (!name?.trim()) return null;
		items.push({
			quantity: Number(count),
			name: name.trim(),
			size: size?.trim() || null,
			modifiers:
				extras
					?.split(",")
					.map((x) => x.trim())
					.filter(Boolean) ?? [],
			price: Number(price),
			currency: "THB",
			consumption_status: "unknown",
		});
	}
	if (!items.length && status === "delivered") return null;
	return { id, kind, status, items };
}
