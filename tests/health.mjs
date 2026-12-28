import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import { metrics } from "./packages/contracts/shortcut.js";
import { withOwner } from "./packages/storage/owner.js";

const sql = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
});
const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const device = randomUUID(),
	uuid = randomUUID(),
	fingerprint = randomBytes(32);
const add = (
	id,
	key,
	sourceDevice = device,
	date = "2020-01-01T04:00:00+07:00",
) =>
	withOwner(sql, owner, async (tx) => {
		await tx`insert into health_samples(user_id,metric_key,unit,source,device,external_uuid,fingerprint,start_at,end_at,original_offset,end_offset,value)
 values(${owner},'BodyMass','kg','fixture',${sourceDevice},${id},${key},${date},${date},420,420,70)`;
	});
try {
	await withOwner(sql, owner, async (tx) => {
		const rows =
			await tx`select key,unit,aggregate_method,supported from health_metric_types`;
		assert.equal(rows.length, Object.keys(metrics).length);
		for (const row of rows) {
			assert.deepEqual([row.unit, row.aggregate_method], metrics[row.key]);
			assert.equal(row.supported, null);
		}
	});
	await withOwner(sql, owner, async (tx) => {
		const [workout] =
			await tx`insert into workouts(user_id,source,device,fingerprint,type,start_at,end_at,original_offset,end_offset,duration_seconds,quality)
 values(${owner},'fixture',${device},${randomBytes(32)},'walk',now()-interval '10 minutes',now(),0,0,600,'reported') returning id,energy_kcal`;
		assert.equal(workout.energy_kcal, null);
		const [sample] =
			await tx`insert into health_samples(user_id,metric_key,unit,source,device,fingerprint,start_at,end_at,original_offset,end_offset,value)
 values(${owner},'StepCount','count','fixture',${device},${randomBytes(32)},now(),now(),0,0,0) returning id`;
		await tx`insert into workout_series(user_id,workout_id,sample_id) values(${owner},${workout.id},${sample.id})`;
		await tx`delete from workouts where id=${workout.id}`;
		assert.equal(
			(await tx`select * from workout_series where workout_id=${workout.id}`)
				.length,
			0,
		);
		assert.equal(
			(await tx`select value::int from health_samples where id=${sample.id}`)[0]
				.value,
			0,
		);
	});
	await add(uuid, fingerprint);
	await assert.rejects(add(uuid, randomBytes(32)), { code: "23505" });
	await assert.rejects(add(null, fingerprint), { code: "23505" });
	await add(null, randomBytes(32), randomUUID());
	await add(null, randomBytes(32), device, "2021-01-01T04:00:00+07:00");
	await withOwner(sql, owner, async (tx) => {
		const [row] =
			await tx`select count(*)::int n,count(distinct device)::int devices,max(start_at) latest from health_samples where metric_key='BodyMass'`;
		assert.equal(row.n, 3);
		assert.equal(row.devices, 2);
		assert.equal(row.latest.toISOString(), "2020-12-31T21:00:00.000Z");
		await tx`insert into health_samples(user_id,metric_key,unit,source,device,fingerprint,start_at,end_at,original_offset,end_offset,category)
 values(${owner},'SleepAnalysis','stage','fixture',${device},${randomBytes(32)},now()-interval '1 hour',now(),0,0,'core')`;
		assert.equal((await tx`select * from sleep_intervals`).length, 1);
	});
	await withOwner(sql, other, async (tx) => {
		assert.equal((await tx`select * from sleep_intervals`).length, 0);
	});
	await withOwner(sql, owner, async (tx) => {
		await tx`update health_samples set deleted_at=now() where metric_key='SleepAnalysis'`;
		assert.equal((await tx`select * from sleep_intervals`).length, 0);
	});
	console.log("Catalog, history, ownership, duplicate and sleep checks passed");
} finally {
	await sql.end();
}
