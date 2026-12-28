import assert from "node:assert/strict";
import test from "node:test";
import { receipt } from "../packages/connectors/src/receipt.ts";

test("bounded Gmail MIME input rejects attachment trees and malformed headers", () => {
	const message = {
		mimeType: "text/html",
		headers: [
			{ name: "From", value: "no-reply@grab.com" },
			{ name: "Subject", value: "Your Grab E-Receipt" },
		],
		body: {
			data: Buffer.from(
				"<p>GrabFood<br>Order ID: FIX<br>Delivered<br>1 x Rice | | | 1 THB</p>",
			).toString("base64url"),
		},
	};
	assert.equal(receipt(message)?.items.length, 1);
	for (const input of [
		{ ...message, filename: "ignored" },
		{ ...message, headers: [null] },
		{ ...message, parts: Array(101).fill(message) },
		{ ...message, body: { data: "%" } },
		{ ...message, body: { data: "a".repeat(1500000) } },
	])
		assert.equal(receipt(input), null);
});
