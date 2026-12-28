import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { buffer } from "node:stream/consumers";
import { installOwner } from "./apps/api/passkey.js";
import { storageService } from "./packages/runtime/storage.js";
import { consume } from "./packages/storage/outbox.js";
import { withOwner } from "./packages/storage/owner.js";
import { ownerSessions } from "./packages/storage/sessions.js";

const { app, sql, redis } = storageService();
const owner = "00000000-0000-4000-8000-000000000001";
const sessions = ownerSessions(sql, owner);
const host = "hub.example.org",
	origin = `https://${host}`;
installOwner(
	app,
	{ origin, owner, credential: "fixture", publicKey: "fixture" },
	redis,
	sessions,
	sql,
);
try {
	if (redis.status !== "ready") await once(redis, "ready");
	const session = await sessions.create(randomUUID(), 0);
	const cookies = { "__Host-hub": session };
	const payload = await buffer(process.stdin);
	const send = (data, auth = cookies) =>
		app.inject({
			method: "POST",
			url: "/v1/imports/apple-health",
			headers: { host, origin, "content-type": "application/zip" },
			cookies: auth,
			payload: data,
		});
	const status = async (id) =>
		(
			await app.inject({ url: `/v1/imports/${id}`, headers: { host }, cookies })
		).json();
	assert.equal((await send(payload, {})).statusCode, 401);
	const first = await send(payload);
	assert.equal(first.statusCode, 202, first.body);
	const id = first.json().id;
	const duplicate = await send(payload);
	assert.equal(duplicate.json().id, id);
	assert.equal(duplicate.json().replay, true);
	async function finish(importId) {
		const job = await withOwner(
			sql,
			owner,
			async (tx) =>
				(await tx`select id from outbox where object_id=${importId}`)[0].id,
		);
		for (let i = 0; i < 4; i++) {
			const state = await status(importId);
			if (state.status !== "pending") return state;
			await withOwner(sql, owner, async (tx) => {
				await tx`update outbox set retry_at=now() where id=${job}`;
			});
			await consume(sql, owner, job);
		}
		throw Error("No terminal status");
	}
	const state = await finish(id);
	assert.equal(state.status, "done", JSON.stringify(state));
	assert.equal(state.accepted, 5);
	assert.equal(state.skipped, 1);
	const corrupt = (await send(Buffer.from("bad-zip"))).json();
	assert.equal((await finish(corrupt.id)).status, "dead");
	await withOwner(sql, owner, async (tx) => {
		assert.equal((await tx`select 1 from import_chunks`).length, 0);
		assert.equal(
			(
				await tx`select value::int as height from health_samples where metric_key='Height'`
			)[0].height,
			175,
		);
		assert.equal(
			(
				await tx`select duration_seconds::int as duration from workouts where source='Fixture'`
			)[0].duration,
			1800,
		);
		assert.equal(
			(await tx`select stand_hours::int as hours from activity_summaries`)[0]
				.hours,
			0,
		);
		assert.equal(
			(await tx`select birth_date::text from profiles`)[0].birth_date,
			"2000-01-01",
		);
	});
	await sessions.logout(session);
	console.log(
		"Owner ZIP import, replay, status, cleanup and dead-letter checks passed",
	);
} finally {
	await app.close();
}
