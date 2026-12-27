import postgres from "postgres";
import { enqueue } from "./packages/storage/outbox.js";
import { withOwner } from "./packages/storage/owner.js";

const sql = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
});
const owner = "00000000-0000-4000-8000-000000000001";
try {
	await withOwner(sql, owner, async (tx) => {
		await enqueue(tx, owner, "audit_received", owner);
		await enqueue(tx, owner, "audit_received", owner);
		await enqueue(tx, owner, "unknown", owner);
		await tx`update outbox set publish_at=now()+interval '1 minute' where status='pending'`;
	});
	console.log("Committed synthetic jobs");
} finally {
	await sql.end();
}
