// Run in the disposable migration container. Recreate the first release.
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const migrationsFolder = "/tmp/baseline";
cpSync("packages/storage/migrations", migrationsFolder, { recursive: true });
const path = `${migrationsFolder}/meta/_journal.json`;
const journal = JSON.parse(readFileSync(path, "utf8"));
journal.entries = journal.entries.slice(0, 1);
writeFileSync(path, JSON.stringify(journal));
const client = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_admin",
	password: process.env.POSTGRES_PASSWORD,
});
try {
	await migrate(drizzle(client), { migrationsFolder });
} finally {
	await client.end();
}
