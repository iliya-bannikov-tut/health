import { storageService } from "../../packages/runtime/storage.ts";
import { ownerSessions } from "../../packages/storage/sessions.ts";
import { configSchema, installOwner } from "./passkey.ts";

const { app, sql, redis } = storageService();
if (process.env.OWNER_PASSKEY) {
	let config: ReturnType<typeof configSchema.parse>;
	try {
		config = configSchema.parse(JSON.parse(process.env.OWNER_PASSKEY));
	} catch {
		throw new Error("Invalid owner passkey configuration");
	}
	installOwner(app, config, redis, ownerSessions(sql, config.owner));
}
await app.listen({ host: "0.0.0.0", port: 3000 });
