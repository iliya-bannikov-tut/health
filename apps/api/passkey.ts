import cookie from "@fastify/cookie";
import {
	generateAuthenticationOptions,
	verifyAuthenticationResponse,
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
export const configSchema = z.strictObject({
	origin: z
		.url({ protocol: /^https$/ })
		.refine((value) => new URL(value).origin === value),
	owner: z.uuid(),
	credential: encoded,
	publicKey: encoded,
});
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
		routes.post("/v1/auth/options", async (_, reply) => {
			const rate = key(`rate:${Math.floor(Date.now() / 60000)}`);
			const attempts = await redis.incr(rate);
			if (attempts === 1) await redis.expire(rate, 120);
			if (attempts > 20) return reply.code(429).send();
			const options = await generateAuthenticationOptions({
				rpID: base.hostname,
				userVerification: "required",
				timeout: 60000,
				allowCredentials: [{ id: config.credential }],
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
			if (
				!expectedChallenge ||
				!parsed.success ||
				parsed.data.id !== config.credential ||
				parsed.data.rawId !== config.credential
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
					id: config.credential,
					publicKey: Uint8Array.from(
						Buffer.from(config.publicKey, "base64url"),
					),
					counter: 0,
				},
			}).catch(() => null);
			if (!result?.verified) return reply.code(401).send();
			const token = await sessions.create(
				config.credential,
				result.authenticationInfo.newCounter,
				req.cookies[session],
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
