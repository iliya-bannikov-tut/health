import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import { refreshDaily } from "./packages/storage/daily.js";
import { withOwner } from "./packages/storage/owner.js";

const sql = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
});
const owner = "00000000-0000-4000-8000-000000000001",
	device = randomUUID();
const run = (fn) => withOwner(sql, owner, fn);
async function compute() {
	for (let i = 0; i < 12; i++) if (!(await refreshDaily(sql, owner))) break;
	return run(
		(tx) =>
			tx`select value::int as value,quality,day::text from daily_metrics where metric_key='TotalEnergy' and day between '2025-06-01' and '2025-06-03' order by day`,
	);
}
try {
	await run(async (tx) => {
		await tx`insert into profiles(user_id) values(${owner}) on conflict do nothing`;
		await tx`update profiles set timezone='UTC',day_boundary='04:00'`;
		for (const [key, value] of [
			["BasalEnergyBurned", 100],
			["ActiveEnergyBurned", 20],
			["ActiveEnergyBurned", 20],
		]) {
			await tx`insert into health_samples(user_id,metric_key,unit,source,device,fingerprint,start_at,end_at,original_offset,end_offset,value)
 values(${owner},${key},'kcal','daily',${randomUUID()},${randomBytes(32)},'2025-06-02T03:00Z','2025-06-02T05:00Z',0,0,${value})`;
		}
		await tx`insert into workouts(user_id,source,device,fingerprint,type,start_at,end_at,original_offset,end_offset,duration_seconds,energy_kcal,quality)
 values(${owner},'daily',${device},${randomBytes(32)},'walk','2025-06-02T03:00Z','2025-06-02T05:00Z',0,0,7200,20,'reported')`;
	});
	const before = await compute();
	assert.deepEqual(
		before.map((r) => r.value),
		[60, 60],
	);
	assert.ok(before.every((r) => r.quality === "partial"));
	await run((tx) => tx`update profiles set timezone='Asia/Bangkok'`);
	const moved = await compute();
	assert.deepEqual(
		moved.map((r) => r.value),
		[120],
	);
	assert.equal(moved[0].day, "2025-06-02");
	await run(
		(tx) =>
			tx`update health_samples set value=30 where source='daily' and metric_key='ActiveEnergyBurned'`,
	);
	assert.equal((await compute())[0].value, 130);
	await run(
		(tx) =>
			tx`update health_samples set deleted_at=now() where source='daily' and metric_key='ActiveEnergyBurned'`,
	);
	assert.equal((await compute()).length, 0);
	console.log(
		"Daily rollover, overlap, DST-safe zone change, late correction and deletion passed",
	);
} finally {
	await sql.end();
}
