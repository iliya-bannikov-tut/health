import Fastify from "fastify";
import { statusSchema } from "../contracts/status.ts";

export function server(check: () => Promise<boolean>) {
	const app = Fastify({ bodyLimit: 1024 });
	app.get(
		"/health",
		{ schema: { response: { 200: statusSchema } } },
		async () => ({ status: "ok" }),
	);
	app.get(
		"/ready",
		{ schema: { response: { 200: statusSchema, 503: statusSchema } } },
		async (_, reply) => {
			reply.header("cache-control", "no-store");
			if (await check().catch(() => false)) return { status: "ok" };
			return reply.code(503).send({ status: "unavailable" });
		},
	);
	for (const signal of ["SIGTERM", "SIGINT"] as const) {
		process.once(signal, () => app.close());
	}
	return app;
}
