import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import { seal } from "./packages/connectors/src/oauth.js";
import { gmailStore } from "./packages/storage/gmail.js";
import { scanPage } from "./packages/storage/mail-scan.js";
import { withOwner } from "./packages/storage/owner.js";
import { ownerSessions } from "./packages/storage/sessions.js";

const sql = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
});
const owner = "00000000-0000-4000-8000-000000000001";
const run = (fn) => withOwner(sql, owner, fn);
try {
	const store = gmailStore(sql, owner);
	const sessions = ownerSessions(sql, owner),
		session = await sessions.create(randomUUID(), 0);
	const digest = createHash("sha256").update(session).digest();
	const flow = randomUUID();
	await store.start(flow, digest);
	assert.ok(
		await store.authorize(flow, digest, seal(randomUUID(), randomBytes(32))),
	);
	await sessions.logout(session);
	const queries = [],
		details = [];
	let failure = true;
	const get = async (path) => {
		if (path.startsWith("messages?")) {
			const q = new URL(path, "https://example.invalid").searchParams;
			queries.push([q.get("q"), q.get("pageToken")]);
			if (q.get("pageToken"))
				return { messages: [{ id: "scan_B" }, { id: "scan_C" }] };
			return { messages: [{ id: "scan_A" }], nextPageToken: "second" };
		}
		const id = path.split("/")[1].split("?")[0];
		details.push(id);
		if (failure && id === "scan_C") {
			failure = false;
			throw Error("synthetic interruption");
		}
		return {
			id,
			payload: {
				mimeType: "text/html",
				headers: [
					{ name: "From", value: "no-reply@grab.com" },
					{ name: "Subject", value: "Your Grab E-Receipt" },
				],
				body: {
					data: Buffer.from(
						`<p>GrabFood<br>Order ID: ORD-${id.slice(-1)}<br>Delivered<br>1 x Rice | | | 10 THB</p>`,
					).toString("base64url"),
				},
			},
		};
	};
	const now = new Date("2026-07-01T00:00:00Z");
	const poll = () =>
		gmailStore(sql, owner).poll(async (_, generation) => {
			await scanPage(sql, owner, generation, get, now);
		});
	const advance = () =>
		run(async (tx) => {
			await tx`update gmail_grants set next_poll=now()`;
		});
	assert.ok(await poll());
	assert.ok(await poll());
	assert.equal(await poll(), false);
	await advance();
	assert.ok(await poll());
	assert.equal(await poll(), false);
	assert.deepEqual(details, ["scan_A", "scan_B", "scan_C", "scan_C"]);
	assert.deepEqual(queries[1], queries[2]);
	assert.equal(queries[1][1], "second");
	assert.ok(queries[0][0].includes(`after:${Date.parse("2025-07-01") / 1000}`));
	await advance();
	assert.ok(await poll());
	assert.ok(queries[3][0].includes(`after:${Date.parse("2026-06-24") / 1000}`));
	await store.disconnect();
	assert.equal(await poll(), false);
	await run(async (tx) => {
		const [row] =
			await tx`select count(*)::int n from orders where external_id like 'ORD-%'`;
		assert.equal(row.n, 3);
	});
	console.log("Backfill, durable page resume, overlap and disconnect passed");
} finally {
	await sql.end();
}
