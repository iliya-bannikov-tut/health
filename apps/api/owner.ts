import { scrypt, timingSafeEqual } from "node:crypto";
import cookie from "@fastify/cookie";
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

export const configSchema = z.strictObject({
	origin: z
		.url({ protocol: /^https$/ })
		.refine((value) => new URL(value).origin === value),
	owner: z.uuid(),
	managed: z.literal(true),
});
const session = "__Host-hub";
const password = z
	.string()
	.min(15)
	.max(128)
	.refine((v) => {
		return Buffer.from(v).toString() === v && Array.from(v.trim()).length >= 15;
	});
const login = z.strictObject({ password });
const setup = login.extend({
	code: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.optional(),
});

function derive(value: string, salt: string) {
	return new Promise<Buffer>((resolve, reject) => {
		const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
		scrypt(value, salt, 32, options, (error, key) => {
			if (error) reject(error);
			else resolve(key);
		});
	});
}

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
	let busy = false;
	async function limited(action: string) {
		const minute = Math.floor(Date.now() / 60000);
		const key = `hub:password:${config.owner}:${action}:${minute}`;
		const attempts = await redis.incr(key);
		if (attempts === 1) await redis.expire(key, 120);
		return attempts > 10;
	}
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
		routes.post("/v1/auth/enroll", { bodyLimit: 2048 }, async (req, reply) => {
			const input = setup.safeParse(req.body);
			if (!input.success) return reply.code(400).send();
			if (busy || (await limited("setup"))) return reply.code(429).send();
			const { code, password } = input.data;
			const previous = req.cookies[session] ?? "";
			if (code ? !(await sessions.valid(code)) : !previous)
				return reply.code(401).send();
			if (busy) return reply.code(429).send();
			busy = true;
			try {
				const id = `pw1.${opaque()}`;
				const hash = (await derive(password, id)).toString("base64url");
				if (!(await sessions.replace(code, previous, id, hash)))
					return reply.code(401).send();
				return reply.clearCookie(session, flags).code(204).send();
			} finally {
				busy = false;
			}
		});
		routes.post("/v1/auth/verify", { bodyLimit: 2048 }, async (req, reply) => {
			const parsed = login.safeParse(req.body);
			if (!parsed.success) return reply.code(401).send();
			if ((await limited("login")) || busy) return reply.code(429).send();
			busy = true;
			try {
				const active = await sessions.current();
				const salt = active?.id ?? opaque();
				const actual = await derive(parsed.data.password, salt);
				if (!active) return reply.code(401).send();
				const expected = Buffer.from(active.hash, "base64url");
				if (expected.length !== 32 || !timingSafeEqual(actual, expected))
					return reply.code(401).send();
				const token = await sessions.create(active, req.cookies[session]);
				if (!token) return reply.code(401).send();
				return reply
					.setCookie(session, token, { ...flags, maxAge: sessionLifetime })
					.code(204)
					.send();
			} finally {
				busy = false;
			}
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
