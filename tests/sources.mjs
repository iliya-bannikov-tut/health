import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installOwner } from "./apps/api/owner.js";
import { storageService } from "./packages/runtime/storage.js";
import { ingest } from "./packages/storage/ingest.js";
import { withOwner } from "./packages/storage/owner.js";
import { ownerSessions } from "./packages/storage/sessions.js";
import { sourceStore } from "./packages/storage/sources.js";

const owner = "00000000-0000-4000-8000-000000000002";
const host = "hub.example.org",
	origin = `https://${host}`;
const { app, sql, redis } = storageService();
const sessions = ownerSessions(sql, owner);
const store = sourceStore(sql, owner);
installOwner(app, { origin, owner, managed: true }, redis, sessions, sql);
try {
	const session = await sessions.create();
	async function visit(
		url,
		code = 200,
		method = "GET",
		payload,
		authorized = true,
		sendOrigin = true,
	) {
		const res = await app.inject({
			url,
			method,
			payload,
			headers: sendOrigin ? { host, origin } : { host },
			cookies: authorized ? { "__Host-hub": session } : {},
		});
		assert.equal(res.statusCode, code, `${url} ${res.statusCode}`);
		assert.equal(res.headers["cache-control"], "no-store");
		assert.ok(!res.body.includes(session));
		return res;
	}
	assert.equal(
		(await visit("/sources", 303, "GET", undefined, false)).headers.location,
		"/login",
	);
	await visit("/v1/sources", 401, "GET", undefined, false);
	assert.match((await visit("/login")).body, /Пароль/);
	const script = (await visit("/portal.js")).body;
	assert.match(script, /\/v1\/auth\/verify/);
	assert.doesNotMatch(script, /navigator\.credentials/);
	await visit("/v1/settings", 403, "PATCH", { timezone: "UTC" }, true, false);
	for (const data of [
		{},
		{ timezone: "Invalid" },
		{ dayBoundary: "24:00" },
		{ owner },
	])
		await visit("/v1/settings", 422, "PATCH", data);
	await visit("/v1/settings", 200, "PATCH", {
		timezone: "Asia/Bangkok",
		dayBoundary: "04:30",
	});
	await visit("/v1/settings", 200, "PATCH", { notifications: true });
	const settings = (await visit("/v1/settings")).json().settings;
	assert.equal(settings.timezone, "Asia/Bangkok");
	assert.equal(settings.dayBoundary, "04:30");
	assert.equal(settings.notifications, true);
	const state = async (id = "shortcuts") =>
		(await visit("/v1/sources")).json().sources.find((x) => x.id === id).status;
	assert.equal(await state(), "not_available");
	const primary = sourceStore(sql, "00000000-0000-4000-8000-000000000001");
	assert.ok((await primary.snapshot()).checkedAt);
	assert.equal((await store.snapshot()).checkedAt, null);
	const device = randomUUID();
	const { token } = await sessions.device(session, device, false);
	assert.equal(await state(), "no_data");
	const sample = {
		source: "test",
		metric: "StepCount",
		unit: "count",
		value: 0,
		start: "2025-01-01T00:00:00Z",
		end: "2025-01-01T00:10:00Z",
	};
	const send = () =>
		ingest(
			sql,
			owner,
			device,
			randomUUID(),
			{ version: 1, samples: [sample], deleted: [] },
			token,
		);
	assert.equal((await send()).inserted, 1);
	assert.equal(await state(), "connected");
	await withOwner(sql, owner, async (tx) => {
		await tx`update connectors set last_success=now()-interval '2 days' where provider='shortcuts'`;
		await tx`insert into connectors(user_id,type,provider,status,last_error) values(${owner},'mail','gmail','needs_action','invalid_grant')`;
	});
	assert.equal(await state(), "stale");
	assert.equal(await state("gmail"), "needs_action");
	await withOwner(
		sql,
		owner,
		(tx) => tx`update connectors set status='error' where provider='shortcuts'`,
	);
	assert.equal(await state(), "error");
	await store.monitor();
	const data = (await visit("/v1/sources")).json();
	assert.ok(data.checkedAt);
	assert.ok(data.queue.pending > 0);
	assert.match((await visit("/sources")).body, /Требуется действие/);
	await visit("/v1/sources/shortcuts/resync", 204, "POST");
	await visit("/v1/sources/shortcuts", 403, "DELETE", undefined, true, false);
	await visit("/v1/sources/shortcuts", 204, "DELETE");
	assert.equal(await send(), null);
	assert.equal(await state(), "not_available");
	await visit("/v1/sources/shortcuts/resync", 409, "POST");
	await visit("/v1/sources/gmail/resync", 409, "POST");
	await visit("/v1/sources/gmail", 204, "DELETE");
	assert.equal(await state("gmail"), "not_available");
	await visit("/v1/sources/unknown", 404, "DELETE");
	console.log(
		"Private portal, settings, six source states, monitoring and disconnect passed",
	);
} finally {
	await app.close();
}
