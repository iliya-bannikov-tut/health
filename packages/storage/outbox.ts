import type { Sql, TransactionSql } from "postgres";
import { runImport } from "./imports.ts";
import { withOwner } from "./owner.ts";

export async function enqueue(
	tx: TransactionSql,
	owner: string,
	kind: string,
	object: string,
) {
	await tx`insert into outbox(user_id,kind,object_id) values(${owner},${kind},${object})
 on conflict(user_id,kind,object_id) do nothing`;
}

// A short lease allows recovery even if Redis loses all published jobs.
export function due(sql: Sql, owner: string) {
	return withOwner(
		sql,
		owner,
		async (tx) => tx<{ id: string }[]>`
 update outbox set publish_at=now()+interval '10 seconds'
 where user_id=${owner} and id in (
 select id from outbox where status='pending' and publish_at<=now() and retry_at<=now()
 order by publish_at,id limit 50 for update skip locked)
 returning id`,
	);
}

export function consume(sql: Sql, owner: string, id: string) {
	return withOwner(sql, owner, async (tx) => {
		const [job] = await tx`select kind, object_id, attempts from outbox
 where id=${id} and status='pending' and retry_at<=now() for update`;
		if (!job) return;
		try {
			await tx.savepoint(async (inner) => {
				if (job.kind === "apple_import") {
					await runImport(inner, owner, job.object_id);
					return;
				}
				if (job.kind !== "audit_received") throw new Error("Unknown task");
				await inner`insert into audit_events(user_id,actor,action,object)
 values(${owner},'worker','batch.received',${job.object_id})`;
			});
		} catch {
			const attempt = job.attempts + 1;
			if (attempt >= 3 && job.kind === "apple_import")
				await tx`delete from import_chunks where import_id=${job.object_id}`;
			const retry = new Date(
				Date.now() +
					1000 * 2 ** (attempt - 1) +
					Math.floor(Math.random() * 500),
			);
			await tx`update outbox set attempts=${attempt},status=${attempt >= 3 ? "dead" : "pending"},
 retry_at=${retry},publish_at=${retry} where id=${id}`;
			return;
		}
		if (job.kind === "apple_import")
			await tx`delete from import_chunks where import_id=${job.object_id}`;
		await tx`update outbox set status='done',attempts=attempts+1 where id=${id}`;
	});
}
