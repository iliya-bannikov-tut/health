import type { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { Sql } from "postgres";
import { z } from "zod";
import {
	statusResult,
	uploadResult,
} from "../../packages/contracts/imports.ts";
import { maxArchive } from "../../packages/storage/apple-xml.ts";
import {
	EmptyUpload,
	importStatus,
	UploadLimit,
	upload,
} from "../../packages/storage/imports.ts";
import type { ownerSessions } from "../../packages/storage/sessions.ts";

export function imports(
	app: FastifyInstance,
	sql: Sql,
	owner: string,
	sessions: ReturnType<typeof ownerSessions>,
) {
	app.addContentTypeParser("application/zip", (_, payload, done) =>
		done(null, payload),
	);
	app.addHook("onRequest", async (req, reply) => {
		const cookie = req.cookies["__Host-hub"];
		if (!cookie || !(await sessions.isOwnerSession(cookie)))
			return reply.code(401).send();
	});
	app.post(
		"/v1/imports/apple-health",
		{ bodyLimit: maxArchive },
		async (req, reply) => {
			if (req.headers["content-type"]?.split(";")[0] !== "application/zip")
				return reply.code(400).send();
			if (Number(req.headers["content-length"]) > maxArchive)
				return reply.code(413).send();
			try {
				const result = await upload(sql, owner, req.body as Readable);
				return reply.code(202).send(
					uploadResult.parse({
						version: 1,
						traceId: reply.getHeader("x-trace-id"),
						...result,
					}),
				);
			} catch (err) {
				if (err instanceof UploadLimit)
					return reply.header("connection", "close").code(413).send();
				if (err instanceof EmptyUpload) return reply.code(422).send();
				throw err;
			}
		},
	);
	app.get("/v1/imports/:id", async (req, reply) => {
		const params = z.object({ id: z.uuid() }).safeParse(req.params);
		if (!params.success) return reply.code(422).send();
		const state = await importStatus(sql, owner, params.data.id);
		if (!state) return reply.code(404).send();
		return statusResult.parse({
			version: 1,
			traceId: reply.getHeader("x-trace-id"),
			...state,
		});
	});
}
