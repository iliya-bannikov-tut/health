import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import type { Batch as Input } from "../contracts/health.ts";
import { enqueue } from "./outbox.ts";
import { withOwner } from "./owner.ts";

const hash = (value: unknown) =>
	createHash("sha256").update(JSON.stringify(value)).digest();
export function offset(value: string) {
	if (value.endsWith("Z")) return 0;
	return (
		(value.at(-6) === "-" ? -1 : 1) *
		(Number(value.slice(-5, -3)) * 60 + Number(value.slice(-2)))
	);
}
export function sampleFingerprint(
	item: Input["samples"][number],
	device: string,
) {
	return hash([
		1,
		item.metric,
		Date.parse(item.start),
		Date.parse(item.end),
		item.value,
		item.unit,
		item.source,
		device,
	]);
}
export class Conflict extends Error {}

export async function ingest(
	sql: Sql,
	owner: string,
	device: string,
	key: string,
	input: Input,
	token: string,
) {
	const digest = hash(input);
	return withOwner(sql, owner, async (tx) => {
		// Serialize cursor advancement and tombstones for this device.
		await tx`select pg_advisory_xact_lock(hashtextextended(${owner + device},0))`;
		const credential = createHash("sha256").update(token).digest();
		if (
			!(
				await tx`select 1 from device_tokens where device=${device} and digest=${credential} and expires_at>clock_timestamp() for share`
			).length
		)
			return null;
		const [prior] =
			await tx`select id,digest,inserted,deleted from health_batches where device=${device} and idempotency_key=${key}`;
		if (prior) {
			if (!digest.equals(prior.digest)) throw new Conflict();
			return {
				id: prior.id,
				inserted: prior.inserted,
				deleted: prior.deleted,
				replay: true,
			};
		}

		const [source] =
			await tx`insert into connectors(user_id,type,provider,status,last_success) values(${owner},'health','shortcuts','connected',now())
 on conflict(user_id,type,provider) do update set last_success=now(),status='connected',last_error=null returning id`;
		if (!source) throw new Error("Missing connector");
		if (input.cursor !== undefined) {
			const [priorCursor] =
				await tx`select cursor from sync_cursors where connector_id=${source.id} and device=${device}`;
			if ((priorCursor?.cursor ?? null) !== input.previousCursor)
				throw new Conflict();
			await tx`insert into sync_cursors(user_id,connector_id,device,cursor) values(${owner},${source.id},${device},${input.cursor})
 on conflict(user_id,connector_id,device) do update set cursor=excluded.cursor`;
		}
		let inserted = 0,
			deleted = 0;
		for (const d of input.deleted) {
			await tx`insert into health_deletions(user_id,device,source,external_uuid) values(${owner},${device},${d.source},${d.uuid}) on conflict do nothing`;
			deleted += (
				await tx`update health_samples set deleted_at=now() where device=${device} and source=${d.source} and external_uuid=${d.uuid} and deleted_at is null`
			).count;
		}
		for (const s of input.samples) {
			const fingerprint = sampleFingerprint(s, device);
			if (s.uuid) {
				const tombstone =
					await tx`select 1 from health_deletions where device=${device} and source=${s.source} and external_uuid=${s.uuid}`;
				if (tombstone.length) continue;
			}
			const rows =
				await tx`insert into health_samples(user_id,metric_key,unit,source,device,external_uuid,fingerprint,start_at,end_at,original_offset,end_offset,value,category)
 values(${owner},${s.metric},${s.unit},${s.source},${device},${s.uuid ?? null},${fingerprint},${s.start},${s.end},${offset(s.start)},${offset(s.end)},${typeof s.value === "number" ? s.value : null},${typeof s.value === "string" ? s.value : null})
 on conflict do nothing returning id`;
			if (rows.length) {
				inserted++;
				await tx`update health_metric_types set last_sync=now(),last_observed=greatest(last_observed,${s.end}::timestamptz),quality='reported' where key=${s.metric}`;
				continue;
			}
			if (s.uuid) {
				const matched =
					await tx`update health_samples set external_uuid=${s.uuid} where fingerprint=${fingerprint} and (external_uuid is null or external_uuid=${s.uuid}) returning id`;
				if (!matched.length) throw new Conflict();
			}
		}
		const [record] =
			await tx`insert into health_batches(user_id,device,idempotency_key,digest,inserted,deleted)
 values(${owner},${device},${key},${digest},${inserted},${deleted}) returning id`;
		if (!record) throw new Error("Missing batch");
		await enqueue(tx, owner, "audit_received", record.id);
		return { id: record.id, inserted, deleted, replay: false };
	});
}
