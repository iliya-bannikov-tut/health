import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { configSchema, installOwner } from "./apps/api/owner.js";
import { storageService } from "./packages/runtime/storage.js";
import { ownerSessions } from "./packages/storage/sessions.js";

const owner = "00000000-0000-4000-8000-000000000001";
const host = "hub.example.org";
const origin = `https://${host}`;
const config = configSchema.parse({ owner, origin, managed: true });
const { app, sql, redis } = storageService();
const sessions = ownerSessions(sql, owner);
installOwner(app, config, redis, sessions, sql);
const post = (action, cookies = {}, payload, headers = {}) =>
	app.inject({
		method: "POST",
		url: `/v1/auth/${action}`,
		headers: { host, origin, ...headers },
		cookies,
		payload,
	});
try {
	if (redis.status !== "ready") await once(redis, "ready");
	const password = randomUUID();
	const code = process.env.TEST_CODE;
	const old = await sessions.current();
	const session = await sessions.create(old);
	const device = await sessions.device(session, randomUUID(), false);
	const reset = (value) => post("enroll", {}, { password: value, code });
	assert.equal((await reset("short")).statusCode, 400);
	assert.equal((await reset(password)).statusCode, 204);
	assert.equal((await reset(password)).statusCode, 401);
	assert.equal(await sessions.isOwnerSession(session), false);
	assert.equal(await sessions.create(old), null);
	assert.equal(
		await sessions.ingestion(
			"POST",
			"/v1/health/batches",
			`Bearer ${device.token}`,
		),
		null,
	);
	const active = await sessions.current();
	assert.ok(active.hash !== password && active.id !== old.id);
	const ok = await post("verify", {}, { password });
	assert.equal(ok.statusCode, 204);
	assert.ok(!ok.body.includes(password));
	assert.equal(
		(await post("logout", { "__Host-hub": ok.cookies[0].value })).statusCode,
		204,
	);
	console.log("Password reset and credential revocation passed");
} finally {
	await app.close();
}
