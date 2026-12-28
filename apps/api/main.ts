import { gmailConfig } from "../../packages/connectors/src/web-oauth.ts";
import { storageService } from "../../packages/runtime/storage.ts";
import { ownerSessions } from "../../packages/storage/sessions.ts";
import { batches } from "./batches.ts";
import { gmailRoutes } from "./gmail.ts";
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
	const gmail = gmailConfig(config.origin);
	if (gmail)
		app.register(async (routes) =>
			gmailRoutes(
				routes,
				config.origin,
				config.owner,
				sql,
				redis,
				gmail.key,
				gmail.provider,
			),
		);
	const sessions = ownerSessions(sql, config.owner);
	installOwner(app, config, redis, sessions, sql, Boolean(gmail));
	app.register(async (routes) => {
		apiHeaders(routes, config.origin);
		batches(routes, sql, redis, sessions);
	});
}
await app.listen({ host: "0.0.0.0", port: 3000 });
