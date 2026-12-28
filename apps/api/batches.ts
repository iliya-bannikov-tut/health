import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Sql } from "postgres";
import { ack, batch, batchKey } from "../../packages/contracts/health.ts";
import { Conflict, ingest } from "../../packages/storage/ingest.ts";
import type { ownerSessions } from "../../packages/storage/sessions.ts";

export function batches(
	app: FastifyInstance,
	sql: Sql,
	redis: Redis,
	sessions: ReturnType<typeof ownerSessions>,
) {
	app.post(
		"/v1/health/batches",
		{ bodyLimit: 256 * 1024 },
		async (req, reply) => {
			if (
				req.headers.cookie ||
				req.headers.origin ||
				req.url !== "/v1/health/batches"
			)
				return reply.code(403).send();
			const identity = await sessions.ingestion(
				req.method,
				req.url,
				req.headers.authorization,
			);
			if (!identity) return reply.code(401).send();
			const { userId, device } = identity;
			const limit = `hub:ingest:${userId}:${device}:${Math.floor(Date.now() / 60000)}`;
			const count = await redis.incr(limit);
			if (count === 1) await redis.expire(limit, 120);
			if (count > 60) return reply.header("retry-after", "60").code(429).send();
			const key = batchKey.safeParse(req.headers["idempotency-key"]);
			const data = batch.safeParse(req.body);
			if (!key.success || !data.success) return reply.code(422).send();
			try {
				const result = await ingest(
					sql,
					userId,
					device,
					key.data,
					data.data,
					req.headers.authorization?.slice(7) ?? "",
				);
				if (!result) return reply.code(401).send();
				return ack.parse({
					version: 1,
					traceId: reply.getHeader("x-trace-id"),
					...result,
				});
			} catch (error) {
				if (error instanceof Conflict) return reply.code(409).send();
				throw error;
			}
		},
	);
}
