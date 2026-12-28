import { storageService } from "../../packages/runtime/storage.ts";
import { ownerSessions } from "../../packages/storage/sessions.ts";
import { batches } from "./batches.ts";
import { configSchema, installOwner } from "./passkey.ts";
import { apiHeaders } from "./v1.ts";

const { app, sql, redis } = storageService();
if (process.env.OWNER_PASSKEY) {
	let config: ReturnType<typeof configSchema.parse>;
	try {
		config = configSchema.parse(JSON.parse(process.env.OWNER_PASSKEY));
	} catch {
		throw new Error("Invalid owner passkey configuration");
	}
	const sessions = ownerSessions(sql, config.owner);
	installOwner(app, config, redis, sessions, sql);
	app.register(async (routes) => {
		apiHeaders(routes, config.origin);
		batches(routes, sql, redis, sessions);
	});
}
await app.listen({ host: "0.0.0.0", port: 3000 });
