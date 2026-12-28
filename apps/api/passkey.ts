import cookie from "@fastify/cookie";
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Sql } from "postgres";
import { z } from "zod";
import {
	opaque,
	type ownerSessions,
	sessionLifetime,
} from "../../packages/storage/sessions.ts";
import { imports } from "./imports.ts";
import { portal } from "./portal.ts";
import { sourceRoutes } from "./sources.ts";
import { v1 } from "./v1.ts";

const encoded = z.base64url().min(1).max(2048);
const identity = z.strictObject({
	origin: z
		.url({ protocol: /^https$/ })
		.refine((value) => new URL(value).origin === value),
	owner: z.uuid(),
});
export const configSchema = z.union([
	identity.extend({ credential: encoded, publicKey: encoded }),
	identity.extend({ managed: z.literal(true) }),
]);
const assertion = z.strictObject({
	id: encoded,
	rawId: encoded,
	type: z.literal("public-key"),
	authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
	clientExtensionResults: z.strictObject({}),
	response: z.strictObject({
		clientDataJSON: encoded,
		authenticatorData: encoded,
		signature: encoded,
		userHandle: encoded.optional().nullable(),
	}),
});
const code = z.string().regex(/^[a-f0-9]{64}$/);
const registration = assertion.extend({
	code,
	response: z.strictObject({
		clientDataJSON: encoded,
		attestationObject: z.base64url().min(1).max(16000),
	}),
});
const session = "__Host-hub",
	challenge = "__Host-challenge";
const flags = {
	secure: true,
	httpOnly: true,
	path: "/",
	sameSite: "strict",
} as const;
export function installOwner(
	app: FastifyInstance,
	config: z.infer<typeof configSchema>,
	redis: Redis,
	sessions: ReturnType<typeof ownerSessions>,
	sql: Sql,
	gmail = false,
) {
	const base = new URL(config.origin);
	const key = (id: string) => `hub:passkey:${config.owner}:${id}`;
	app.register(async (routes) => {
		await routes.register(cookie);
		v1(routes, base.origin, sessions.isOwnerSession);
		portal(routes, sql, config.owner, sessions, gmail);
		routes.addHook("onRequest", async (req, reply) => {
			reply.header("cache-control", "no-store");
			if (
				req.headers.host !== base.host ||
				(!["GET", "HEAD"].includes(req.method) &&
					req.headers.origin !== base.origin) ||
				req.headers.authorization
			)
				return reply.code(403).send();
		});
		routes.register(async (sub) =>
			sourceRoutes(sub, sql, config.owner, sessions),
		);
		routes.register(async (sub) => imports(sub, sql, config.owner, sessions));
		const current = () => ("managed" in config ? sessions.current() : config);
		routes.post("/v1/auth/enroll", { bodyLimit: 256 }, async (req, reply) => {
			if (!("managed" in config)) return reply.code(403).send();
			const rate = key(`issue:${Math.floor(Date.now() / 60000)}`);
			const count = await redis.incr(rate);
			if (count === 1) await redis.expire(rate, 120);
			if (count > 10) return reply.code(429).send();
			const input = z.strictObject({ code }).safeParse(req.body);
			if (!input.success || !(await sessions.valid(input.data.code)))
				return reply.code(401).send();
			const options = await generateRegistrationOptions({
				rpID: base.hostname,
				rpName: "Health Hub",
				userName: "Owner",
				userID: new TextEncoder().encode(config.owner),
				timeout: 60000,
				attestationType: "none",
				supportedAlgorithmIDs: [-7],
				authenticatorSelection: {
					residentKey: "required",
					userVerification: "required",
				},
			});
			const id = opaque();
			await redis.set(key(`new:${id}`), options.challenge, "EX", 60);
			return reply
				.setCookie(challenge, id, { ...flags, maxAge: 60 })
				.send(options);
		});
		routes.post(
			"/v1/auth/confirm",
			{ bodyLimit: 24576 },
			async (req, reply) => {
				const id = req.cookies[challenge];
				reply.clearCookie(challenge, flags);
				if (!("managed" in config) || !id || !/^[-\w]{43}$/.test(id))
					return reply.code(401).send();
				const expectedChallenge = await redis.getdel(key(`new:${id}`));
				const input = registration.safeParse(req.body);
				if (!expectedChallenge || !input.success) return reply.code(401).send();
				const { code, ...response } = input.data;
				const result = await verifyRegistrationResponse({
					response,
					supportedAlgorithmIDs: [-7],
					expectedChallenge,
					expectedOrigin: base.origin,
					expectedRPID: base.hostname,
					requireUserVerification: true,
				}).catch(() => null);
				if (!result?.verified) return reply.code(401).send();
				const credential = result.registrationInfo.credential;
				if (
					response.rawId !== credential.id ||
					response.id !== credential.id ||
					!(await sessions.replace(
						code,
						credential.id,
						Buffer.from(credential.publicKey).toString("base64url"),
					))
				)
					return reply.code(401).send();
				return reply.clearCookie(session, flags).code(204).send();
			},
		);
		routes.post("/v1/auth/options", async (_, reply) => {
			const rate = key(`rate:${Math.floor(Date.now() / 60000)}`);
			const attempts = await redis.incr(rate);
			if (attempts === 1) await redis.expire(rate, 120);
			if (attempts > 20) return reply.code(429).send();
			const active = await current();
			if (!active) return reply.code(401).send();
			const options = await generateAuthenticationOptions({
				rpID: base.hostname,
				userVerification: "required",
				timeout: 60000,
				allowCredentials: [{ id: active.credential }],
			});
			const id = opaque();
			await redis.set(key(id), options.challenge, "EX", 60);
			return reply
				.setCookie(challenge, id, { ...flags, maxAge: 60 })
				.send(options);
		});
		routes.post("/v1/auth/verify", { bodyLimit: 12288 }, async (req, reply) => {
			const id = req.cookies[challenge];
			reply.clearCookie(challenge, flags);
			if (!id || !/^[-\w]{43}$/.test(id)) return reply.code(401).send();
			const expectedChallenge = await redis.getdel(key(id));
			const parsed = assertion.safeParse(req.body);
			const active = await current();
			if (
				!expectedChallenge ||
				!parsed.success ||
				!active ||
				parsed.data.id !== active.credential ||
				parsed.data.rawId !== active.credential
			)
				return reply.code(401).send();
			const { response, ...rest } = parsed.data;
			const result = await verifyAuthenticationResponse({
				response: {
					...rest,
					response: {
						...response,
						userHandle: response.userHandle ?? undefined,
					},
				},
				expectedChallenge,
				expectedOrigin: base.origin,
				expectedRPID: base.hostname,
				requireUserVerification: true,
				credential: {
					id: active.credential,
					publicKey: Uint8Array.from(
						Buffer.from(active.publicKey, "base64url"),
					),
					counter: 0,
				},
			}).catch(() => null);
			if (!result?.verified) return reply.code(401).send();
			const token = await sessions.create(
				active.credential,
				result.authenticationInfo.newCounter,
				req.cookies[session],
				"managed" in config ? active.publicKey : undefined,
			);
			if (!token) return reply.code(401).send();
			return reply
				.setCookie(session, token, { ...flags, maxAge: sessionLifetime })
				.code(204)
				.send();
		});
		routes.post("/v1/auth/logout", async (req, reply) => {
			await sessions.logout(req.cookies[session] ?? "");
			return reply.clearCookie(session, flags).code(204).send();
		});
		routes.post("/v1/auth/device", async (req, reply) => {
			const input = z
				.strictObject({
					device: z.uuid(),
					action: z.enum(["rotate", "revoke"]),
				})
				.safeParse(req.body);
			if (!input.success) return reply.code(400).send();
			const value = await sessions.device(
				req.cookies[session] ?? "",
				input.data.device,
				input.data.action === "revoke",
			);
			if (!value) return reply.code(401).send();
			return value;
		});
	});
}
