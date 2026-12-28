import assert from "node:assert/strict";
import postgres from "postgres";
import { recordMail } from "./packages/storage/orders.js";
import { withOwner } from "./packages/storage/owner.js";

const owner = "00000000-0000-4000-8000-000000000001";
const sql = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
});
const run = (fn) => withOwner(sql, owner, fn);
const send = (
	message,
	id,
	status = "Delivered",
	kind = "GrabFood",
	item = "Rice",
) =>
	run((tx) =>
		recordMail(tx, owner, message, {
			mimeType: "multipart/alternative",
			headers: [
				{ name: "From", value: "no-reply@grab.com" },
				{ name: "Subject", value: "Your Grab E-Receipt" },
			],
			parts: [
				{
					mimeType: "text/html",
					body: {
						data: Buffer.from(
							`<p>${kind}</p><p>Booking ID: ${id}</p><p>${status}</p><div>Date: 2026-02-01T04:30:00+07:00</div><div>Store: Fixture</div><p>address: DO_NOT_STORE</p><script>Cancelled</script>${status === "Delivered" ? `<p>2 x ${item} | L | A, B | 56 THB</p>` : ""}`,
						).toString("base64url"),
					},
				},
			],
		}),
	);
try {
	assert.equal(await send("one", "AAA"), "processed");
	assert.equal(await send("one", "AAA"), "duplicate");
	await send("two", "AAA");
	await send("three", "AAA", "Cancelled");
	await send("four", "BBB", "Cancelled");
	await send("five", "BBB");
	await send("six", "CCC");
	assert.equal(await send("seven", "CCC", "Partial refund"), "review");
	assert.equal(await send("eight", "DDD", "Delivered", "GrabCar"), "ignored");
	await send("nine", "EEE", "Delivered", "GrabMart");
	await send("ten", "FFF");
	assert.equal(
		await send(
			"eleven",
			"GGG",
			"Delivered",
			"GrabFood",
			"https://example.invalid",
		),
		"ignored",
	);
	await send("twelve", "HHH");
	await send("thirteen", "HHH", "Refunded");
	await run(async (tx) => {
		const orders = await tx`select * from orders order by external_id`;
		assert.deepEqual(
			orders.map((r) => r.status),
			[
				"cancelled",
				"cancelled",
				"partial_refund",
				"delivered",
				"delivered",
				"refunded",
			],
		);
		assert.equal(orders[1].original_offset, 420);
		assert.equal(orders[2].review_required, true);
		assert.equal(
			(await tx`select external_id from eligible_orders`)[0].external_id,
			"FFF",
		);
		assert.equal((await tx`select * from eligible_orders`).length, 1);
		const items = await tx`select * from order_items`;
		assert.equal(items.length, 6);
		assert.ok(items.every((i) => i.consumption_status === "unknown"));
		const messages = await tx`select * from mail_messages`;
		assert.equal(messages.length, 13);
		assert.ok(
			!JSON.stringify([orders, items, messages]).includes("DO_NOT_STORE"),
		);
	});
	console.log(
		"Replay, cancellation order, refund, trip, inventory and redaction passed",
	);
} finally {
	await sql.end();
}
