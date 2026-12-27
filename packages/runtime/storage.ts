import { Redis } from "ioredis";
import postgres from "postgres";
import { server } from "./server.ts";

export function storageService(worker = false) {
	const sql = postgres({
		host: "postgres",
		database: "hub",
		username: "hub_app",
		password: process.env.DB_PASSWORD,
		connect_timeout: 2,
		max: 2,
		onnotice: () => {},
	});
	const redis = new Redis({
		host: "redis",
		password: process.env.REDIS_PASSWORD,
		enableOfflineQueue: false,
		commandTimeout: 1500,
		maxRetriesPerRequest: 1,
	});
	redis.on("error", () => {}); // Outages surface through readiness without disclosing connection parameters.
	const key = "hub:worker:heartbeat";
	const app = server(async () => {
		const [, pong] = await Promise.all([sql`select 1`, redis.ping()]);
		return pong === "PONG" && (!worker || (await redis.exists(key)) === 1);
	});
	// Keep a short lease even with no jobs. Queue consumption starts in 1.6.
	const timer = worker
		? setInterval(() => redis.set(key, "alive", "EX", 6).catch(() => {}), 1500)
		: undefined;
	app.addHook("onClose", async () => {
		clearInterval(timer);
		redis.disconnect();
		await sql.end({ timeout: 1 });
	});
	return { app, sql, redis };
}
