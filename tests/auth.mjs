import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { configSchema, installOwner } from "./apps/api/owner.js";
import { storageService } from "./packages/runtime/storage.js";
import { withOwner } from "./packages/storage/owner.js";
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
const hash = (data) => createHash("sha256").update(data).digest();
try {
	if (redis.status !== "ready") await once(redis, "ready");
	const password = randomUUID();
	const legacy = await sessions.create();
	const previous = { "__Host-hub": legacy };
	const page = await app.inject({
		url: "/sources",
		headers: { host },
		cookies: previous,
	});
	assert.match(page.body, /Установите пароль/);
	assert.equal((await post("enroll", {}, { password })).statusCode, 401);
	const migrate = () => post("enroll", previous, { password });
	assert.equal((await migrate()).statusCode, 204);
	assert.equal(await sessions.isOwnerSession(legacy), false);
	assert.equal((await migrate()).statusCode, 401);
	const login = () => post("verify", {}, { password });
	const denied = await post("verify", {}, undefined, {
		origin: "https://other.example.org",
	});
	assert.equal(denied.statusCode, 403);
	assert.equal(denied.headers["access-control-allow-origin"], undefined);
	const invalid = await post("verify", {}, { password: randomUUID() });
	assert.equal(invalid.statusCode, 401);
	assert.equal(invalid.cookies.length, 0);
	const missing = await post("verify", {}, undefined, {
		host: "malformed.example.org",
	});
	assert.equal(missing.statusCode, 403);
	const verified = await login();
	assert.equal(verified.statusCode, 204);
	const cookie = verified.cookies.find((c) => c.name === "__Host-hub");
	assert.ok(
		cookie.secure &&
			cookie.httpOnly &&
			cookie.sameSite === "Strict" &&
			cookie.path === "/",
	);
	const overwrite = await post(
		"enroll",
		{ "__Host-hub": cookie.value },
		{
			password: randomUUID(),
		},
	);
	assert.equal(overwrite.statusCode, 401);
	const session = { "__Host-hub": cookie.value };
	assert.ok(await sessions.isOwnerSession(cookie.value));
	const catalog = await app.inject({
		url: "/v1/metrics/catalog?limit=1",
		headers: { host },
		cookies: session,
	});
	assert.equal(catalog.statusCode, 200);
	assert.equal(catalog.json().items.length, 1);
	assert.equal(catalog.json().traceId, catalog.headers["x-trace-id"]);
	const device = randomUUID();
	const rotate = () => post("device", session, { device, action: "rotate" });
	const issued = await rotate();
	assert.equal(issued.statusCode, 200);
	assert.equal(issued.headers["cache-control"], "no-store");
	const token = issued.json().token;
	assert.match(token, /^[a-zA-Z0-9_-]{43}$/);
	const check = (value, method = "POST") =>
		sessions.ingestion(method, "/v1/health/batches", `Bearer ${value}`);
	assert.deepEqual(await check(token), { userId: owner, device });
	assert.equal(await check(token, "GET"), null);
	assert.equal(
		(
			await post(
				"device",
				{},
				{ device, action: "rotate" },
				{ authorization: `Bearer ${token}` },
			)
		).statusCode,
		403,
	);
	const next = (await rotate()).json().token;
	assert.equal(await check(token), null);
	assert.ok(await check(next));
	assert.equal(
		(await post("device", session, { device, action: "revoke" })).statusCode,
		200,
	);
	assert.equal(await check(next), null);
	const expired = (await rotate()).json().token;
	await withOwner(sql, owner, async (tx) => {
		await tx`update device_tokens set expires_at=now()-interval '1 second'`;
	});
	assert.equal(await check(expired), null);
	assert.equal((await post("logout", session)).statusCode, 204);
	assert.equal((await rotate()).statusCode, 401);
	const expiring = await sessions.create();
	await withOwner(sql, owner, async (tx) => {
		await tx`delete from owner_sessions`;
		await tx`insert into owner_sessions(user_id,digest,expires_at) values(${owner},${hash(expiring)},now()-interval '1 second')`;
	});
	assert.equal(await sessions.isOwnerSession(expiring), false);
	console.log(
		"Password migration, origin, replay, session and device checks passed",
	);
} finally {
	await app.close();
}
