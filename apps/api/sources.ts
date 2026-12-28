import type { FastifyInstance } from "fastify";
import type { Sql } from "postgres";
import {
	settingsResult,
	sourceId,
	sourcesResult,
	updateSettings,
} from "../../packages/contracts/sources.ts";
import type { ownerSessions } from "../../packages/storage/sessions.ts";
import { sourceStore } from "../../packages/storage/sources.ts";

export function sourceRoutes(
	app: FastifyInstance,
	sql: Sql,
	owner: string,
	sessions: ReturnType<typeof ownerSessions>,
) {
	const store = sourceStore(sql, owner);
	app.addHook("onRequest", async (req, reply) => {
		const session = req.cookies["__Host-hub"];
		if (!session || !(await sessions.isOwnerSession(session)))
			return reply.code(401).send();
	});
	app.get("/v1/sources", async (_, r) =>
		sourcesResult.parse({
			version: 1,
			traceId: r.getHeader("x-trace-id"),
			...(await store.snapshot()),
		}),
	);
	app.get("/v1/settings", async (_, r) =>
		settingsResult.parse({
			version: 1,
			traceId: r.getHeader("x-trace-id"),
			settings: await store.settings(),
		}),
	);
	app.patch("/v1/settings", async (req, r) => {
		const patch = updateSettings.safeParse(req.body);
		if (!patch.success) return r.code(422).send();
		return settingsResult.parse({
			version: 1,
			traceId: r.getHeader("x-trace-id"),
			settings: await store.settings(patch.data),
		});
	});
	for (const action of ["disconnect", "resync"] as const) {
		app.route<{ Params: { id: string } }>({
			method: action === "disconnect" ? "DELETE" : "POST",
			url:
				action === "disconnect" ? "/v1/sources/:id" : "/v1/sources/:id/resync",
			handler: async (req, r) => {
				const id = sourceId.safeParse(req.params.id);
				if (!id.success) return r.code(404).send();
				const success = await store[action](id.data);
				return r.code(success ? 204 : 409).send();
			},
		});
	}
}
