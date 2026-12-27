import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { OAuth2Client } from "google-auth-library";
import { audit, decode } from "../packages/connectors/src/mailbox.ts";
import {
	authorize,
	scope,
	seal,
	unseal,
} from "../packages/connectors/src/oauth.ts";

test("OAuth offline with PKCE, state check, one exchange", async (t) => {
	const exchange = t.mock.method(
		OAuth2Client.prototype,
		"getToken",
		async (opts: { code: string; codeVerifier: string }) => {
			assert.equal(opts.code, "synthetic");
			assert.ok(opts.codeVerifier.length >= 43);
			return { tokens: { refresh_token: "fixture", scope } };
		},
	);
	const token = await authorize(
		"fake",
		"fake",
		async (raw) => {
			const q = new URL(raw).searchParams;
			assert.equal(q.get("scope"), scope);
			assert.equal(q.get("access_type"), "offline");
			assert.equal(q.get("code_challenge_method"), "S256");
			const callback = new URL(q.get("redirect_uri") ?? "");
			assert.equal(callback.hostname, "127.0.0.1");
			callback.searchParams.set("code", "synthetic");
			callback.searchParams.set("state", "wrong");
			assert.equal((await fetch(callback)).status, 400);
			callback.searchParams.set("state", q.get("state") ?? "");
			await fetch(callback).catch(() => {});
		},
		3000,
	);
	assert.equal(token, "fixture");
	assert.equal(exchange.mock.callCount(), 1);
});
test("OAuth denial never exchanges a code", async (t) => {
	const exchange = t.mock.method(
		OAuth2Client.prototype,
		"getToken",
		async () => ({}),
	);
	await assert.rejects(
		authorize(
			"fake",
			"fake",
			async (raw) => {
				const q = new URL(raw).searchParams;
				await fetch(
					`${q.get("redirect_uri")}?error=access_denied&state=${q.get("state")}`,
				).catch(() => {});
			},
			3000,
		),
	);
	assert.equal(exchange.mock.callCount(), 0);
});
test("encrypted refresh state survives reload and rejects tampering", () => {
	const key = randomBytes(32);
	const blob = seal("synthetic-token", key);
	assert.equal(unseal(Buffer.from(blob), key), "synthetic-token");
	assert.ok(!blob.includes("synthetic-token"));
	assert.throws(() => unseal(blob, randomBytes(32)));
	blob[29] = 42;
	assert.throws(() => unseal(blob.subarray(0, -1), key));
});

function message(i: number) {
	const html = `<p>${i % 2 ? "GrabFood" : "GrabMart"}</p><p>Order ID: TEST-${i}</p><p>Delivered</p><p>Store: Test ${i}</p><p>Date: 2026-01-03</p><p>2 x Test | XL | A, B | 40 THB</p><p>1 x ข้าว | | | 30 THB</p>`;
	return {
		mimeType: "multipart/alternative",
		headers: [
			{ name: "From", value: "Grab <no-reply@grab.com>" },
			{ name: "Subject", value: "Your Grab E-Receipt" },
		],
		parts: [
			{
				mimeType: "text/html",
				body: { data: Buffer.from(html).toString("base64url") },
			},
		],
	};
}
test("MIME fields and untrusted attachments", () => {
	const input = message(1);
	const result = decode(input);
	assert.equal(result?.merchant, "Test 1");
	assert.equal(result?.date, "2026-01-03");
	assert.deepEqual(
		result?.items.map((i) => [i.name, i.size, i.modifiers, i.quantity]),
		[
			["Test", "XL", ["A", "B"], 2],
			["ข้าว", null, [], 1],
		],
	);
	assert.equal(
		decode({
			...input,
			parts: input.parts.map((p) => ({ ...p, filename: "file.html" })),
		}),
		null,
	);
	assert.equal(
		decode({ ...input, parts: input.parts.concat(input.parts) }),
		null,
	);
});
test("25 synthetic MIME messages, repeated ID, booking duplicate, field audit", async () => {
	const get = async (path: string) => {
		if (path.includes("messages?"))
			return {
				messages: Array.from({ length: 25 }, (_, i) => ({ id: String(i) })),
			};
		const n = Number(path.split("/")[1]?.split("?")[0]);
		return { payload: message(n === 24 ? 2 : n) };
	};
	const run = () => audit(get, async (_, i) => (i === 1 ? "34" : "0"));
	const result = await run();
	assert.deepEqual(await run(), result);
	assert.equal(result.messages, 25);
	assert.equal(result.duplicates, 1);
	assert.equal(result.exact, 23);
	assert.equal(result.grabmart, 12);
	assert.equal(result.grabfood, 12);
	assert.deepEqual(result.mismatch, [0, 0, 1, 1, 0, 0]);
});

test("25 distinct receipts, overlapping Gmail pages and restart", async (t) => {
	const { openProbe } = await import("../packages/connectors/src/replay.ts");
	const { mkdtempSync, rmSync } = await import("node:fs");
	const dir = mkdtempSync("private-probe-");
	t.after(() => rmSync(dir, { force: true, recursive: true }));
	const key = randomBytes(32);
	const run = async () => {
		const store = openProbe(`${dir}/mail.sqlite`, key);
		try {
			return await audit(
				async (path) => {
					if (path.startsWith("messages?"))
						return {
							messages: Array.from({ length: 25 }, (_, i) => ({
								id: String(i),
							})),
						};
					return {
						payload: message(Number(path.split("/")[1]?.split("?")[0])),
					};
				},
				undefined,
				store.receipt,
			);
		} finally {
			store.close();
		}
	};
	const first = await run(),
		second = await run();
	assert.equal(first.added, 25);
	assert.equal(first.errors, 0);
	assert.equal(second.added, 0);
	assert.equal(second.replayed, 25);
	assert.equal(second.changed, 0);
});
