import assert from "node:assert/strict";
import postgres from "postgres";
import { withOwner } from "./packages/storage/owner.js";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const client = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
	max: 1,
});
try {
	assert.equal((await client`select * from users`).length, 0);
	await withOwner(client, first, async (tx) => {
		assert.equal((await tx`select * from profiles`)[0].locale, "ru");
		const [{ id }] =
			await tx`insert into connectors(user_id,type,provider) values(${first},'mail','fixture') returning id`;
		await tx`insert into sync_cursors values(${first},${id},${first},'synthetic')`;
		await tx`insert into sync_runs(user_id,connector_id,device,status) values(${first},${id},${first},'queued')`;
		await tx`insert into audit_events(user_id,actor,action) values(${first},'owner','test')`;
	});
	assert.equal((await client`select * from profiles`).length, 0);
	await withOwner(client, second, async (tx) => {
		for (const table of [
			"users",
			"profiles",
			"connectors",
			"sync_cursors",
			"sync_runs",
			"audit_events",
		]) {
			assert.equal(
				(await tx`select * from ${tx(table)} where user_id=${first}`).length,
				0,
			);
		}
		assert.equal(
			(await tx`delete from profiles where user_id=${first}`).count,
			0,
		);
	});
	await assert.rejects(
		withOwner(
			client,
			second,
			(tx) =>
				tx`insert into connectors(user_id,type,provider) values(${first},'mail','other')`,
		),
		{ code: "42501" },
	);
	await assert.rejects(
		withOwner(client, first, (tx) => tx`update profiles set user_id=${second}`),
		{ code: "42501" },
	);
	await assert.rejects(
		withOwner(client, first, (tx) => tx`delete from audit_events`),
		{ code: "42501" },
	);
} finally {
	await client.end();
}
