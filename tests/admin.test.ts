import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { OAuth2Client } from "google-auth-library";
import { admin } from "../apps/api/admin.ts";
import { scope, seal, unseal } from "../packages/connectors/src/oauth.ts";
import {
	callbackPath,
	webGoogle,
} from "../packages/connectors/src/web-oauth.ts";

const origin = "https://hub.example.org";
const headers = { host: "hub.example.org", origin, cookie: "__Host-hub=owner" };
const start = "/v1/auth/gmail/start";
const disconnect = "/v1/auth/gmail/disconnect";

function fixture() {
	const key = randomBytes(32);
	let clock = 0,
		stored: Buffer | null = null;
	const provider = webGoogle(origin, "fixture", "synthetic-secret");
	const app = admin({
		origin,
		key,
		provider,
		now: () => clock,
		store: {
			async isOwnerSession(id) {
				return ["owner", "other"].includes(id);
			},
			async load() {
				return stored;
			},
			async save(value) {
				stored = value;
			},
			async disconnect() {
				stored = null;
			},
		},
	});
	const get = (url: string, h = headers) => app.inject({ url, headers: h });
	const post = (url: string, h = headers) =>
		app.inject({ method: "POST", url, headers: h });
	const begin = async () =>
		new URL(String((await post(start)).headers.location)).searchParams;
	return {
		app,
		provider,
		get,
		post,
		begin,
		expire: () => {
			clock += 300001;
		},
		saved: () => stored && unseal(stored, key),
	};
}
test("private sources, cookie guard, no cross-origin POST, PWA entry", async (t) => {
	const f = fixture();
	t.after(() => f.app.close());
	for (const path of ["/sources", callbackPath])
		assert.equal(
			(await f.get(path, { ...headers, cookie: "" })).statusCode,
			401,
		);
	for (const path of [start, disconnect]) {
		assert.equal(
			(await f.post(path, { ...headers, origin: "https://other.example.org" }))
				.statusCode,
			403,
		);
		assert.equal(
			(await f.post(path, { ...headers, cookie: "" })).statusCode,
			401,
		);
	}
	const page = await f.get("/sources");
	assert.match(page.body, /Подключить Gmail/);
	assert.equal(page.headers["referrer-policy"], "same-origin");
	assert.match(String(page.headers["cache-control"]), /no-store/);
	assert.equal(
		(await f.get("/manifest.webmanifest")).json().start_url,
		"/sources",
	);
	assert.throws(() =>
		webGoogle("http://hub.example.org", "fixture", "fixture"),
	);
});
test("web consent, scoped offline grant, session binding, replay and disconnect", async (t) => {
	const f = fixture();
	t.after(() => f.app.close());
	const q = await f.begin();
	assert.equal(q.get("redirect_uri"), origin + callbackPath);
	assert.equal(q.get("scope"), scope);
	assert.equal(q.get("access_type"), "offline");
	assert.equal(q.get("code_challenge_method"), "S256");
	const exchange = t.mock.method(
		OAuth2Client.prototype,
		"getToken",
		async ({ codeVerifier }: { codeVerifier: string }) => {
			assert.equal(
				createHash("sha256").update(codeVerifier).digest("base64url"),
				q.get("code_challenge"),
			);
			return { tokens: { scope, refresh_token: "synthetic-secret" } };
		},
	);
	const url = `${callbackPath}?code=test&state=${q.get("state")}`;
	assert.match(
		String(
			(await f.get(url, { ...headers, cookie: "__Host-hub=other" })).headers
				.location,
		),
		/expired/,
	);
	assert.equal((await f.get(url)).headers.location, "/sources");
	assert.equal(f.saved(), "synthetic-secret");
	assert.match(String((await f.get(url)).headers.location), /expired/);
	assert.equal(exchange.mock.callCount(), 1);
	const page = await f.get("/sources");
	assert.doesNotMatch(page.body, /synthetic-secret/);
	assert.match(page.body, /Отключить Gmail/);
	await f.post(disconnect);
	assert.equal(f.saved(), null);
});
test("expired and denied consent, invalid scopes and late callback after disconnect", async (t) => {
	const f = fixture();
	t.after(() => f.app.close());
	const path = async () =>
		`${callbackPath}?state=${(await f.begin()).get("state")}`;
	const old = await path();
	f.expire();
	assert.equal(
		(await f.get(`${old}&code=test`)).headers.location,
		"/sources?result=expired",
	);
	assert.equal(
		(await f.get(`${await path()}&error=access_denied`)).headers.location,
		"/sources?result=denied",
	);
	t.mock.method(OAuth2Client.prototype, "getToken", async () => ({
		tokens: { scope: "other", refresh_token: "fixture" },
	}));
	assert.equal(
		(await f.get(`${await path()}&code=test`)).headers.location,
		"/sources?result=error",
	);
	f.provider.exchange = async () => {
		await f.post(disconnect);
		return "test";
	};
	await f.get(`${await path()}&code=late`);
	assert.equal(f.saved(), null);
});
test("server can renew access without a browser or Desktop OAuth", async (t) => {
	const key = randomBytes(32);
	const request = t.mock.method(
		OAuth2Client.prototype,
		"request",
		async function (this: OAuth2Client) {
			const transport = t.mock.method(
				this.transporter,
				"request",
				async (opts: { url: string | URL; data: URLSearchParams }) => {
					assert.equal(new URL(opts.url).hostname, "oauth2.googleapis.com");
					assert.equal(opts.data.get("refresh_token"), "private-fixture");
					assert.equal(opts.data.get("grant_type"), "refresh_token");
					return { data: { access_token: "synthetic", expires_in: 3600 } };
				},
			);
			const auth = await this.getRequestHeaders();
			assert.equal(auth.get("authorization"), "Bearer synthetic");
			assert.equal(transport.mock.callCount(), 1);
		},
	);
	await webGoogle(origin, "fixture", "fixture").checkMailbox(
		seal("private-fixture", key),
		key,
	);
	assert.equal(request.mock.callCount(), 1);
});
