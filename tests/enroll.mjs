import assert from "node:assert/strict";
import {
	createHash,
	generateKeyPairSync,
	randomBytes,
	randomUUID,
} from "node:crypto";
import { once } from "node:events";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { configSchema, installOwner } from "./apps/api/passkey.js";
import { storageService } from "./packages/runtime/storage.js";
import { ownerSessions } from "./packages/storage/sessions.js";

const owner = "00000000-0000-4000-8000-000000000001";
const host = "hub.example.org";
const origin = `https://${host}`;
const credential = randomBytes(32).toString("base64url");
const { publicKey } = generateKeyPairSync("ec", {
	namedCurve: "prime256v1",
});
const { x, y } = publicKey.export({ format: "jwk" });
const cose = isoCBOR.encode(
	new Map([
		[1, 2],
		[3, -7],
		[-1, 1],
		[-2, Buffer.from(x, "base64url")],
		[-3, Buffer.from(y, "base64url")],
	]),
);
const config = configSchema.parse({
	owner,
	origin,
	managed: true,
});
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
	const code = process.env.TEST_CODE;
	const previous = await sessions.current();
	const session = await sessions.create(randomUUID(), 0);
	const device = await sessions.device(session, randomUUID(), false);
	assert.equal(
		(await post("enroll", {}, { code: "0".repeat(64) })).statusCode,
		401,
	);
	const start = await post("enroll", {}, { code });
	assert.equal(start.statusCode, 200);
	assert.deepEqual(start.json().pubKeyCredParams, [
		{ type: "public-key", alg: -7 },
	]);
	const cookies = { "__Host-challenge": start.cookies[0].value };
	const authData = Buffer.concat([
		hash(host),
		Buffer.from([69]),
		Buffer.alloc(20),
		Buffer.from([0, 32]),
		Buffer.from(credential, "base64url"),
		cose,
	]);
	const attestation = isoCBOR.encode(
		new Map([
			["fmt", "none"],
			["attStmt", new Map()],
			["authData", new Uint8Array(authData)],
		]),
	);
	const payload = {
		code,
		id: credential,
		rawId: credential,
		type: "public-key",
		clientExtensionResults: {},
		response: {
			clientDataJSON: Buffer.from(
				JSON.stringify({
					type: "webauthn.create",
					challenge: start.json().challenge,
					origin,
				}),
			).toString("base64url"),
			attestationObject: Buffer.from(attestation).toString("base64url"),
		},
	};
	assert.equal((await post("confirm", cookies, payload)).statusCode, 204);
	assert.equal((await post("confirm", cookies, payload)).statusCode, 401);
	assert.equal((await post("enroll", {}, { code })).statusCode, 401);
	assert.equal(await sessions.isOwnerSession(session), false);
	assert.equal(
		await sessions.ingestion(
			"POST",
			"/v1/health/batches",
			"Bearer " + device.token,
		),
		null,
	);
	if (previous)
		assert.equal(
			await sessions.create(
				previous.credential,
				0,
				undefined,
				previous.publicKey,
			),
			null,
		);
	assert.equal(
		(await post("options")).json().allowCredentials[0].id,
		credential,
	);
} finally {
	await app.close();
}
