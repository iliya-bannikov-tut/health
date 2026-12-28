import type { Sql, TransactionSql } from "postgres";
import type { z } from "zod";
import {
	defaults,
	overview,
	settings,
	sourceId,
	type updateSettings,
} from "../contracts/sources.ts";
import { gmailStore } from "./gmail.ts";
import { withOwner } from "./owner.ts";

async function snapshot(tx: TransactionSql) {
	const rows =
		await tx`select provider,status,last_success,last_error from connectors where provider in ('gmail','shortcuts')`;
	const [totals] =
		await tx`select (select count(*)::int from mail_messages where order_id is not null) as gmail,
 (select count(*)::int from health_samples where deleted_at is null) as shortcuts,
 exists(select 1 from device_tokens where expires_at>now()) as device,
 exists(select 1 from gmail_grants where ciphertext is not null) as grant_active,
 (select checked_at from source_checks) as checked`;
	const [queue] =
		await tx`select count(*) filter(where status='pending')::int pending,count(*) filter(where status='dead')::int dead,
 coalesce(greatest(0,extract(epoch from now()-min(created_at) filter(where status='pending')))::int,0) as "lagSeconds"
 from outbox where status<>'done'`;
	if (!totals) throw Error("Missing source information");
	const sources = sourceId.options.map((id) => {
		const row = rows.find((r) => r.provider === id);
		const lagSeconds = row?.last_success
			? Math.max(0, Math.floor((Date.now() - Number(row.last_success)) / 1000))
			: null;
		const active =
			id === "gmail"
				? totals.grant_active
				: id === "shortcuts" && totals.device;
		let status = "not_available";
		if (row?.status === "needs_action") status = "needs_action";
		else if (active) {
			if (row?.status === "error") status = "error";
			else if (
				lagSeconds !== null &&
				lagSeconds > (id === "gmail" ? 3600 : 86400)
			)
				status = "stale";
			else status = row?.last_success && totals[id] ? "connected" : "no_data";
		}
		return {
			id,
			status,
			lastSuccess: row?.last_success?.toISOString() ?? null,
			lagSeconds,
			count: totals[id] ?? 0,
			failure: ["temporary", "invalid_grant"].includes(row?.last_error)
				? row?.last_error
				: null,
		};
	});
	return overview.parse({
		sources,
		queue,
		checkedAt: totals.checked?.toISOString() ?? null,
	});
}
export function sourceStore(sql: Sql, owner: string) {
	const run = <T>(work: (tx: TransactionSql) => Promise<T>) =>
		withOwner(sql, owner, work);
	return {
		snapshot: () => run(snapshot),
		monitor: () =>
			run(async (tx) => {
				const status = await snapshot(tx);
				const stale = status.sources.filter((s) => s.status === "stale").length;
				const errors = status.sources.filter(
					(s) => s.status === "error" || s.status === "needs_action",
				).length;
				await tx`insert into source_checks(user_id,pending,dead,stale,errors)
 values(${owner},${status.queue.pending},${status.queue.dead},${stale},${errors})
 on conflict(user_id) do update set checked_at=now(),pending=excluded.pending,dead=excluded.dead,stale=excluded.stale,errors=excluded.errors`;
			}),
		settings: (patch?: z.infer<typeof updateSettings>) =>
			run(async (tx) => {
				if (patch)
					await tx`insert into profiles(user_id) values(${owner}) on conflict do nothing`;
				const [row] =
					await tx`select timezone,day_boundary::text as boundary,preferences from profiles for update`;
				const result = settings.parse({
					...defaults,
					...row?.preferences,
					timezone: row?.timezone ?? "UTC",
					dayBoundary: row?.boundary.slice(0, 5) ?? "00:00",
					...patch,
				});
				if (patch) {
					const { timezone, dayBoundary, locale, ...preferences } = result;
					if (
						timezone !== row?.timezone ||
						dayBoundary !== row?.boundary.slice(0, 5)
					)
						await tx`update profiles set timezone=${timezone},day_boundary=${dayBoundary}`;
					await tx`update profiles set locale=${locale},preferences=${tx.json(preferences)}`;
				}
				return result;
			}),
		async disconnect(id: string) {
			if (id === "gmail") {
				await gmailStore(sql, owner).disconnect();
				return true;
			}
			if (id !== "shortcuts") return false;
			await run(async (tx) => {
				await tx`delete from device_tokens`;
				await tx`update connectors set status='not_available',last_error=null where provider='shortcuts'`;
			});
			return true;
		},
		resync: (id: string) =>
			run(async (tx) => {
				if (id === "gmail")
					return (
						(
							await tx`update gmail_grants set next_poll=now() where ciphertext is not null returning user_id`
						).length > 0
					);
				if (
					id === "shortcuts" &&
					(await tx`select 1 from device_tokens where expires_at>now() limit 1`)
						.length
				) {
					await tx`update health_metric_types set refresh_at=now()`;
					return true;
				}
				return false;
			}),
	};
}
