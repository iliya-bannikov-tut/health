import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseGrab } from "../packages/connectors/src/grab.ts";
import { shortcutBatch } from "../packages/connectors/src/shortcut.ts";

const { from, subject, html } = JSON.parse(
	readFileSync("tests/mail.json", "utf8"),
);
const parse = (body: string) => parseGrab(from, subject, body);
test("GrabFood retains modifiers without inferring consumption", () => {
	const data = parse(
		html +
			"<script>Cancelled</script><img src='https://example.invalid'><p>address: secret</p>",
	);
	assert.deepEqual(data, {
		kind: "grabfood",
		merchant: undefined,
		date: undefined,
		id: "TEST-001",
		status: "delivered",
		items: [
			{
				name: "Rice",
				quantity: 2,
				size: "L",
				modifiers: ["No Sauce", "Egg"],
				price: 120.5,
				currency: "THB",
				consumption_status: "unknown",
			},
		],
	});
});
test("Thai GrabMart table", () => {
	const order = parse(
		"<p>GrabMart<br>รหัสการจอง: TEST-002<br>จัดส่งแล้ว</p><table><tr><td>1 × นม</td><td>| | | 30 THB</td></tr></table>",
	);
	assert.equal(order?.kind, "grabmart");
	assert.equal(order?.items[0]?.name, "นม");
});
test("reject unrelated mail, rides, ambiguous and broken receipts", () => {
	assert.equal(parseGrab("other", subject, html), null);
	assert.equal(parseGrab(from, "other", html), null);
	for (const body of [
		html.replace("GrabFood", "GrabCar"),
		`${html}<div>Cancelled</div>`,
		html.replace("Delivered", "Pending"),
		html.replace("Order ID", "Other"),
		`${html}<div>3 x incomplete</div>`,
	])
		assert.equal(parse(body), null);
});
for (const status of ["Cancelled", "Refunded", "Partial refund", "ยกเลิกแล้ว"]) {
	test(status, () =>
		assert.equal(
			parse(`<p>GrabFood<br>Booking ID: TEST-001<br>${status}</p>`)?.status,
			status === "ยกเลิกแล้ว"
				? "cancelled"
				: status.toLowerCase().replace(" ", "_"),
		),
	);
}
const batch = JSON.parse(readFileSync("tests/shortcut.json", "utf8"));
const sample = batch.samples[0];
const valid = (patch: object) =>
	shortcutBatch.safeParse({ ...batch, samples: [{ ...sample, ...patch }] })
		.success;
test("preserve offset, distinguish zero and missing", () => {
	assert.deepEqual(shortcutBatch.parse(batch), batch);
	assert.ok(valid({ value: 0 }));
	assert.ok(!valid({ value: null }));
	assert.deepEqual(
		shortcutBatch.parse({ version: 1, samples: [] }).samples,
		[],
	);
});
test("reject invalid measurements and oversized batches", () => {
	for (const patch of [
		{ metric: "Unknown" },
		{ value: -1 },
		{ unit: "kg" },
		{ end: "2025-04-10T00:00:00Z" },
		{ start: "2025-04-10T08:00:00" },
		{ token: "secret" },
		{ value: "awake" },
	])
		assert.ok(!valid(patch));
	assert.ok(
		!shortcutBatch.safeParse({ version: 1, samples: Array(501).fill(sample) })
			.success,
	);
});
test("sleep requires a stage and positive duration", () => {
	const sleep = { metric: "SleepAnalysis", unit: "stage", value: "deep" };
	assert.ok(valid(sleep));
	assert.ok(!valid({ ...sleep, end: sample.start }));
	assert.ok(!valid({ ...sleep, value: 1 }));
});

test("multiple booking IDs require review", () => {
	assert.equal(parse(`${html}<p>Booking ID: OTHER</p>`), null);
});

test("table items, date and store including Thai labels", () => {
	const body =
		"<div>GrabMart<br>Order ID: TEST-21<br>Delivered<br>วันที่: 2026-01-02<br>ร้านค้า: Test</div><table><tr><td>3</td><td>Rice</td><td>L</td><td>No Sauce</td><td>90 THB</td></tr></table>";
	const order = parse(body);
	assert.equal(order?.merchant, "Test");
	assert.equal(order?.date, "2026-01-02");
	assert.equal(order?.items[0]?.quantity, 3);
	assert.equal(order?.items[0]?.name, "Rice");
	assert.equal(order?.items[0]?.size, "L");
	assert.deepEqual(order?.items[0]?.modifiers, ["No Sauce"]);
	assert.equal(parse(body.replace("2026-01-02", "2026-02-30")), null);
	assert.equal(parse(`${body}<p>Merchant: Other</p>`), null);
});

test("ignore inactive markup and reject excessive receipt size or nesting", () => {
	assert.deepEqual(
		parse(`${html}<template>Cancelled</template><div hidden>Cancelled</div>`),
		parse(html),
	);
	assert.equal(parse(html + "<div>".repeat(110)), null);
	assert.equal(parse(html + " ".repeat(1024 * 1024)), null);
});
