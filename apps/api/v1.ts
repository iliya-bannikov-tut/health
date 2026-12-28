import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { catalogPage, errorCodes } from "../../packages/contracts/v1.ts";

export function v1(
	app: FastifyInstance,
	origin: string,
	valid: (id: string) => Promise<boolean>,
) {
	apiHeaders(app, origin);
	app.get("/v1/metrics/catalog", async (req, reply) => {
		const token = req.cookies["__Host-hub"];
		if (req.headers.authorization || !token || !(await valid(token)))
			return reply.code(401).send();
		const page = catalogPage(req.query, String(reply.getHeader("x-trace-id")));
		if (!page) return reply.code(422).send();
		return page;
	});
}

export function apiHeaders(app: FastifyInstance, origin: string) {
	const host = new URL(origin).host;
	app.addHook("onRequest", async (req, reply) => {
		const id = randomUUID();
		reply.header("x-trace-id", id).header("cache-control", "no-store");
		if (
			req.headers.host !== host ||
			(req.headers.origin !== undefined && req.headers.origin !== origin)
		)
			return reply.code(403).send();
	});
	app.setErrorHandler((err, _, reply) => {
		const code =
			err instanceof Error && "statusCode" in err ? err.statusCode : undefined;
		return reply
			.code(code === 413 ? 413 : code === 400 || code === 415 ? 400 : 503)
			.send();
	});
	app.addHook("onSend", async (_, reply, payload) => {
		if (reply.statusCode < 400) return payload;
		const code =
			errorCodes[reply.statusCode as keyof typeof errorCodes] ?? "unavailable";
		reply.type("application/json");
		return JSON.stringify({
			version: 1,
			traceId: reply.getHeader("x-trace-id"),
			error: { code },
		});
	});
}
