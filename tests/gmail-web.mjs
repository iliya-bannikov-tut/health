import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { gmailRoutes } from "./apps/api/gmail.js";
import { seal, unseal } from "./packages/connectors/src/oauth.js";
import { storageService } from "./packages/runtime/storage.js";
import { gmailStore } from "./packages/storage/gmail.js";
import { withOwner } from "./packages/storage/owner.js";
import { ownerSessions } from "./packages/storage/sessions.js";

const owner = "00000000-0000-4000-8000-000000000001",
	origin = "https://hub.example.org",
	host = "hub.example.org";
const key = randomBytes(32);
let calls = 0,
	late = false;
const token = randomUUID();
async function processFixture() {
	const { app, sql, redis } = storageService();
	if (redis.status !== "ready") await once(redis, "ready");
	const store = gmailStore(sql, owner);
	const provider = {
		authorization(state, challenge) {
			return `https://example.invalid/?state=${state}&challenge=${challenge}`;
		},
		async exchange(code, verifier) {
			assert.equal(
				createHash("sha256").update(verifier).digest("base64url"),
				code,
			);
			calls++;
			if (late) await store.disconnect();
			return token;
		},
	};
	app.register(async (routes) =>
		gmailRoutes(routes, origin, owner, sql, redis, key, provider),
	);
	await app.ready();
	return { app, sql, store };
}
let fixture = await processFixture();
const session = await ownerSessions(fixture.sql, owner).create(randomUUID(), 0);
async function start() {
	const res = await fixture.app.inject({
		method: "POST",
		url: "/v1/auth/gmail/start",
		headers: { host, origin },
		cookies: { "__Host-hub": session },
	});
	assert.equal(res.statusCode, 303);
	const params = new URL(res.headers.location).searchParams;
	const cookie = res.cookies[0];
	assert.ok(cookie.secure && cookie.httpOnly && cookie.sameSite === "Lax");
	return (wrong = false) =>
		fixture.app.inject({
			url: `/v1/auth/gmail/callback?code=${params.get("challenge")}&state=${wrong ? "wrong" : params.get("state")}`,
			headers: { host },
			cookies: { [cookie.name]: cookie.value },
		});
}
try {
	const callback = await start();
	await fixture.app.close();
	fixture = await processFixture();
	await callback(true);
	assert.equal(calls, 0);
	const response = await callback();
	assert.equal(response.statusCode, 200);
	assert.ok(!response.body.includes(token));
	assert.equal(await fixture.store.connected(), true);
	await callback();
	assert.equal(calls, 1);
	await fixture.app.close();
	fixture = await processFixture();
	const { sql, store } = fixture;
	const force = () =>
		withOwner(sql, owner, async (tx) => {
			await tx`update gmail_grants set next_poll=now()`;
		});
	let observed;
	const renew = async (bytes) => {
		observed = unseal(bytes, key);
		return seal("rotated", key);
	};
	assert.equal(await store.poll(renew), true);
	assert.equal(observed, token);
	await force();
	assert.equal(await store.poll(renew), true);
	assert.equal(observed, "rotated");
	await force();
	await store.poll(async () => {
		throw { response: { data: { error: "invalid_grant" } } };
	});
	assert.equal(await store.connected(), false);
	assert.equal(await store.poll(renew), false);
	await withOwner(sql, owner, async (tx) => {
		assert.equal(
			(await tx`select status from connectors where provider='gmail'`)[0]
				.status,
			"needs_action",
		);
	});
	late = true;
	await (await start())();
	assert.equal(await store.connected(), false);
	assert.equal(await store.poll(renew), false);
	late = false;
	const pending = await start();
	await ownerSessions(sql, owner).logout(session);
	await pending();
	assert.equal(calls, 2);
	assert.equal(await store.connected(), false);
	console.log(
		"Gmail callback, fresh process, two polls, rotation, invalid_grant and revoke passed",
	);
} finally {
	await fixture.app.close();
}
