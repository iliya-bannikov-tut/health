import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const client = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_admin",
	password: process.env.POSTGRES_PASSWORD,
	max: 1,
	connect_timeout: 5,
	onnotice: () => {},
});
try {
	await client`select pg_advisory_lock(81001)`;
	await migrate(drizzle(client), {
		migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)),
	});
} finally {
	await client.end();
}
