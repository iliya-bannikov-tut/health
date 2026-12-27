import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import { z } from "zod";

export const gmailQuery =
	'from:no-reply@grab.com subject:"Your Grab E-Receipt" newer_than:1y';

const ignored = new Set([
	"script",
	"style",
	"iframe",
	"img",
	"svg",
	"template",
	"noscript",
]);
function lines(html: string) {
	if (Buffer.byteLength(html) > 1024 * 1024) return [];
	let invalid = false;
	function render(
		node: DefaultTreeAdapterTypes.ChildNode,
		depth: number,
	): string {
		if (depth > 100) {
			invalid = true;
			return "";
		}
		if ("value" in node) return node.value;
		if (
			!("tagName" in node) ||
			ignored.has(node.tagName) ||
			node.attrs.some((a) => a.name === "hidden")
		)
			return "";
		const tag = node.tagName;
		if (tag === "br") return "\n";
		const children = node.childNodes.map((child) => render(child, depth + 1));
		if (tag === "tr") {
			const cells = children
				.filter((_, i) => {
					const child = node.childNodes[i];
					return child && "tagName" in child && child.tagName === "td";
				})
				.map((value) => value.trim());
			if (
				cells.length === 5 &&
				/^[1-9]\d?$/.test(cells[0] ?? "") &&
				!cells.some((v) => v.includes("\n"))
			) {
				const [count, name, size, extras, price] = cells;
				return `${count} x ${name} | ${size} | ${extras} | ${price}\n`;
			}
		}
		const end = ["p", "div", "tr", "li", "table"].includes(tag)
			? "\n"
			: tag === "td" || tag === "th"
				? " "
				: "";
		return children.join("") + end;
	}
	const text = parseFragment(html)
		.childNodes.map((node) => render(node, 0))
		.join("");
	return invalid
		? []
		: text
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
	const merchants = rows.filter((r) =>
		/^(Restaurant|Merchant|Store|ร้านค้า|ร้านอาหาร)\s*:\s*/i.test(r),
	);
	const dates = rows.filter((r) =>
		/^(Order Date|Ordered At|Date|วันที่)\s*:\s*/i.test(r),
	);
	if (merchants.length > 1 || dates.length > 1) return null;
	const merchant = merchants[0]?.replace(/^[^:]+:\s*/, "").trim();
	const date = dates[0]?.replace(/^[^:]+:\s*/, "").trim();
	if (merchants.length && !merchant) return null;
	if (
		dates.length &&
		!z.union([z.iso.date(), z.iso.datetime({ offset: true })]).safeParse(date)
			.success
	)
		return null;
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
	return { id, kind, status, items, merchant, date };
}
