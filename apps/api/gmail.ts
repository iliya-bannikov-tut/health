import { createHash, randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Sql } from "postgres";
import { z } from "zod";
import { seal, unseal } from "../../packages/connectors/src/oauth.ts";
import {
	callbackPath,
	type GmailProvider,
} from "../../packages/connectors/src/web-oauth.ts";
import { gmailStore } from "../../packages/storage/gmail.ts";
import { opaque, ownerSessions } from "../../packages/storage/sessions.ts";
import { icon, manifest, page } from "../web/sources.ts";

const hash = (s: string) => createHash("sha256").update(s).digest();
const flowCookie = "__Host-gmail-flow";
const flags = {
	httpOnly: true,
	secure: true,
	sameSite: "lax",
	path: "/",
} as const;
const stateSchema = z.strictObject({
	digest: z.hex().length(64),
	flow: z.uuid(),
	verifier: z.base64url(),
});
const result = z.enum(["denied", "error", "expired"]);
const callback = z.object({
	state: z.base64url().length(43),
	code: z.string().min(1).max(2048).optional(),
	error: z.string().max(128).optional(),
});

export async function gmailRoutes(
	app: FastifyInstance,
	origin: string,
	owner: string,
	sql: Sql,
	redis: Redis,
	key: Buffer,
	provider: GmailProvider,
) {
	if (key.length !== 32 || new URL(origin).protocol !== "https:")
		throw Error("Invalid Gmail configuration");
	const store = gmailStore(sql, owner),
		sessions = ownerSessions(sql, owner);
	const redisKey = (binding: string, state: string) =>
		`hub:gmail:${owner}:${hash(binding + state).toString("hex")}`;
	await app.register(cookie);
	app.addContentTypeParser(
		"application/x-www-form-urlencoded",
		{ parseAs: "string" },
		(_, body, done) => done(null, body),
	);
	app.addHook("onRequest", async (req, reply) => {
		reply.headers({
			"cache-control": "private, no-store",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
			"content-security-policy":
				"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
		});
		if (
			req.headers.host !== new URL(origin).host ||
			req.headers.authorization ||
			(req.method === "POST" && req.headers.origin !== origin)
		)
			return reply.code(403).send();
	});
	app.setErrorHandler((_, __, reply) =>
		reply.code(503).send("Сервис временно недоступен"),
	);
	app.get("/manifest.webmanifest", (_, r) =>
		r.type("application/manifest+json").send(manifest),
	);
	app.get("/icon.svg", (_, r) => r.type("image/svg+xml").send(icon));
	app.register(async (routes) => {
		routes.addHook("onRequest", async (req, reply) => {
			const session = req.cookies["__Host-hub"];
			if (!session || !(await sessions.isOwnerSession(session)))
				return reply.code(401).send("Войдите как владелец");
		});
		routes.get("/sources", async (req, reply) => {
			const q = z.object({ result: result.optional() }).safeParse(req.query);
			return reply
				.header("referrer-policy", "same-origin")
				.type("text/html; charset=utf-8")
				.send(page(false, await store.connected(), q.data?.result));
		});
		routes.post("/v1/auth/gmail/start", async (req, reply) => {
			const flow = randomUUID(),
				binding = opaque(),
				state = opaque(),
				verifier = opaque();
			const digest = hash(req.cookies["__Host-hub"] ?? "");
			if (!(await store.start(flow, digest))) return reply.code(401).send();
			const sealed = seal(
				JSON.stringify({ flow, verifier, digest: digest.toString("hex") }),
				key,
			);
			await redis.set(
				redisKey(binding, state),
				sealed.toString("base64url"),
				"EX",
				300,
			);
			return reply
				.setCookie(flowCookie, binding, { ...flags, maxAge: 300 })
				.redirect(
					provider.authorization(state, hash(verifier).toString("base64url")),
					303,
				);
		});
		routes.post("/v1/auth/gmail/disconnect", async (_, reply) => {
			await store.disconnect();
			return reply.clearCookie(flowCookie, flags).redirect("/sources", 303);
		});
	});
	app.get(callbackPath, async (req, reply) => {
		const query = callback.safeParse(req.query),
			binding = req.cookies[flowCookie],
			session = req.cookies["__Host-hub"];
		const finish = (status?: "error" | "denied" | "expired") => {
			const target = status ? `/sources?result=${status}` : "/sources";
			// Cross-site redirects may omit Strict cookies for the entire redirect chain.
			if (session) return reply.redirect(target, 303);
			return reply
				.type("text/html; charset=utf-8")
				.send(
					`<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width"><title>Gmail</title><a href="${target}">Вернуться к источникам</a></html>`,
				);
		};
		if (!query.success || !binding) return finish("expired");
		const pending = await redis.getdel(redisKey(binding, query.data.state));
		if (!pending) return finish("expired");
		reply.clearCookie(flowCookie, flags);
		const data = stateSchema.parse(
			JSON.parse(unseal(Buffer.from(pending, "base64url"), key)),
		);
		const digest = Buffer.from(data.digest, "hex");
		if (
			(session && !hash(session).equals(digest)) ||
			!(await store.authorize(data.flow, digest))
		)
			return finish("expired");
		if (query.data.error || !query.data.code) return finish("denied");
		try {
			const token = await provider.exchange(query.data.code, data.verifier);
			if (!(await store.authorize(data.flow, digest, seal(token, key))))
				return finish("expired");
			return finish();
		} catch {
			return finish("error");
		}
	});
}
