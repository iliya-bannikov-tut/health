import { createHash, randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import Fastify from "fastify";
import { z } from "zod";
import { seal } from "../../packages/connectors/src/oauth.ts";
import {
	callbackPath,
	type GmailProvider,
} from "../../packages/connectors/src/web-oauth.ts";
import { icon, manifest, page } from "../web/sources.ts";

export interface OwnerStore {
	isOwnerSession(session: string): Promise<boolean>;
	load(): Promise<Buffer | null>;
	save(ciphertext: Buffer): Promise<void>;
	disconnect(): Promise<void>;
}
type Config = {
	origin: string;
	store: OwnerStore;
	provider: GmailProvider;
	key: Buffer;
	now?: () => number;
};
export const demoOrigin = "http://127.0.0.1:3400";
export function admin({
	origin,
	store,
	provider,
	key,
	now = Date.now,
}: Config) {
	const demo = origin === demoOrigin;
	const base = new URL(origin);
	if (
		base.origin !== origin ||
		(!demo && base.protocol !== "https:") ||
		key.length !== 32
	)
		throw new Error("Invalid web config");
	const app = Fastify({ logger: false, bodyLimit: 1024 });
	app.register(cookie);
	const sessionName = demo ? "demo" : "__Host-hub";
	let generation = 0;
	const pending = new Map<
		string,
		{ state: string; verifier: string; expires: number }
	>();
	const random = () => randomBytes(32).toString("base64url");
	app.addContentTypeParser(
		"application/x-www-form-urlencoded",
		{ parseAs: "string" },
		(_, body, done) => done(null, body),
	);
	app.setErrorHandler((_, __, reply) =>
		reply.code(500).send("Не удалось выполнить запрос"),
	);
	app.addHook("onRequest", async (req, reply) => {
		reply.headers({
			"cache-control": "private, no-store",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
			"content-security-policy":
				"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
		});
		if (req.headers.host !== base.host) return reply.code(400).send();
		if (req.method === "POST" && req.headers.origin !== origin)
			return reply.code(403).send();
	});
	app.get("/manifest.webmanifest", (_, res) =>
		res.type("application/manifest+json").send(manifest),
	);
	app.get("/icon.svg", (_, res) => res.type("image/svg+xml").send(icon));
	app.register(async (routes) => {
		routes.addHook("preHandler", async (req, reply) => {
			const id = req.cookies[sessionName];
			if (!id || !(await store.isOwnerSession(id)))
				return reply.code(401).send("Войдите как владелец");
		});
		routes.get("/sources", async (req, res) => {
			res.header("referrer-policy", "same-origin");
			const status = z
				.object({ result: z.enum(["denied", "error", "expired"]).optional() })
				.safeParse(req.query);
			return res
				.type("text/html; charset=utf-8")
				.send(page(demo, !!(await store.load()), status.data?.result));
		});
		routes.post("/v1/auth/gmail/start", async (req, res) => {
			const verifier = random(),
				state = random();
			const challenge = createHash("sha256")
				.update(verifier)
				.digest("base64url");
			for (const [id, entry] of pending)
				if (entry.expires <= now()) pending.delete(id);
			pending.set(req.cookies[sessionName] ?? "", {
				state,
				verifier,
				expires: now() + 300000,
			});
			return res.redirect(provider.authorization(state, challenge), 303);
		});
		routes.get(callbackPath, async (req, res) => {
			const id = req.cookies[sessionName] ?? "";
			const entry = pending.get(id);
			const q = z
				.object({
					state: z.string(),
					code: z.string().min(1).optional(),
					error: z.string().optional(),
				})
				.safeParse(req.query);
			if (
				!entry ||
				!q.success ||
				q.data.state !== entry.state ||
				entry.expires <= now()
			)
				return res.redirect("/sources?result=expired", 303);
			pending.delete(id);
			if (q.data.error || !q.data.code)
				return res.redirect("/sources?result=denied", 303);
			try {
				const expected = generation;
				const token = await provider.exchange(q.data.code, entry.verifier);
				if (!(await store.isOwnerSession(id))) return res.code(401).send();
				if (expected !== generation)
					return res.redirect("/sources?result=expired", 303);
				await store.save(seal(token, key));
				return res.redirect("/sources", 303);
			} catch {
				return res.redirect("/sources?result=error", 303);
			}
		});
		routes.post("/v1/auth/gmail/disconnect", async (_, res) => {
			generation++;
			pending.clear();
			await store.disconnect();
			return res.redirect("/sources", 303);
		});
	});
	return app;
}
