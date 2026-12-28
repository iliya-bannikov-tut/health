import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { batches } from "./apps/api/batches.js";
import { apiHeaders } from "./apps/api/v1.js";
import { ack } from "./packages/contracts/health.js";
import { storageService } from "./packages/runtime/storage.js";
import { withOwner } from "./packages/storage/owner.js";
import { ownerSessions } from "./packages/storage/sessions.js";

const { app, sql, redis } = storageService();
const owner = "00000000-0000-4000-8000-000000000001";
const sessions = ownerSessions(sql, owner);
const host = "hub.example.org";
apiHeaders(app, `https://${host}`);
batches(app, sql, redis, sessions);
try {
	if (redis.status !== "ready") await once(redis, "ready");
	const session = await sessions.create(randomUUID(), 0);
	const device = randomUUID();
	const { token } = await sessions.device(session, device, false);
	const send = (payload, key = randomUUID(), headers = {}) =>
		app.inject({
			method: "POST",
			url: "/v1/health/batches",
			headers: {
				host,
				authorization: `Bearer ${token}`,
				"idempotency-key": key,
				...headers,
			},
			payload,
		});
	const sample = {
		source: "shortcuts-test",
		metric: "StepCount",
		unit: "count",
		value: 0,
		start: "2025-01-01T23:30:00-03:00",
		end: "2025-01-02T00:00:00-03:00",
		uuid: randomUUID(),
	};
	const payload = {
		version: 1,
		samples: [sample],
		cursor: "next",
		previousCursor: null,
	};
	const key = randomUUID();
	const results = await Promise.all(
		Array.from({ length: 8 }, () => send(payload, key)),
	);
	for (const response of results)
		assert.equal(response.statusCode, 200, response.body);
	const receipts = results.map((r) => ack.parse(r.json()));
	assert.equal(new Set(receipts.map((r) => r.id)).size, 1);
	assert.equal(receipts.filter((r) => !r.replay).length, 1);
	assert.equal(receipts[0].inserted, 1);
	assert.equal(
		(await send({ ...payload, cursor: "different" }, key)).statusCode,
		409,
	);
	assert.equal((await send(payload)).statusCode, 409);
	const { version, samples } = payload;
	assert.equal((await send({ version, samples })).json().inserted, 0);
	const update = {
		...payload,
		cursor: "after",
		previousCursor: "next",
		samples: [{ ...sample, value: 1 }],
	};
	assert.equal((await send(update)).statusCode, 409);
	const deleted = [{ source: sample.source, uuid: sample.uuid }];
	const removal = await send({ ...update, samples: [], deleted });
	assert.equal(removal.json().deleted, 1);
	assert.equal((await send({ version, samples })).json().inserted, 0);
	const late = { ...sample, uuid: randomUUID(), value: 2 };
	await send({
		version,
		samples: [],
		deleted: [{ source: late.source, uuid: late.uuid }],
	});
	assert.equal((await send({ version, samples: [late] })).json().inserted, 0);
	await withOwner(sql, owner, async (tx) => {
		const rows =
			await tx`select original_offset,deleted_at from health_samples where device=${device}`;
		assert.equal(rows.length, 1);
		assert.equal(rows[0].original_offset, -180);
		assert.ok(rows[0].deleted_at);
		const [cursor] =
			await tx`select cursor from sync_cursors where device=${device}`;
		assert.equal(cursor.cursor, "after");
		const [state] =
			await tx`select count(*)::int n from health_batches b join outbox o on b.user_id=o.user_id and b.id=o.object_id where b.device=${device}`;
		assert.equal(state.n, 6);
	});
	for (const [body, code] of [
		[{ version: 2, samples }, 422],
		[{ version, samples: [{ ...sample, unit: "kg" }] }, 422],
		[{ version, samples: Array(501).fill(sample) }, 422],
		[{ version, samples, extra: "a".repeat(262144) }, 413],
	]) {
		const response = await send(body);
		assert.equal(response.statusCode, code, response.body);
		assert.equal(response.json().traceId, response.headers["x-trace-id"]);
	}
	assert.equal(
		(await send(payload, key, { origin: `https://${host}` })).statusCode,
		403,
	);
	const minute = Math.floor(Date.now() / 60000);
	for (const bucket of [minute, minute + 1])
		await redis.set(`hub:ingest:${owner}:${device}:${bucket}`, "60", "EX", 120);
	assert.equal((await send(payload, key)).statusCode, 429);
	await sessions.device(session, device, true);
	assert.equal((await send(payload, key)).statusCode, 401);
	await sessions.logout(session);
	console.log(
		"Concurrent replay, rollback, cursor, tombstones and limits passed",
	);
} finally {
	await app.close();
}
