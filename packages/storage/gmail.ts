import type { Sql, TransactionSql } from "postgres";
import { withOwner } from "./owner.ts";

export function gmailStore(sql: Sql, owner: string) {
	const run = <T>(work: (tx: TransactionSql) => Promise<T>) =>
		withOwner(sql, owner, work);
	async function valid(tx: TransactionSql, digest: Buffer) {
		return (
			(
				await tx`select 1 from owner_sessions where digest=${digest} and expires_at>clock_timestamp() for update`
			).length === 1
		);
	}
	return {
		async start(flow: string, digest: Buffer) {
			return run(async (tx) => {
				if (!(await valid(tx, digest))) return false;
				await tx`insert into gmail_grants(user_id,flow) values(${owner},${flow}) on conflict(user_id) do update set flow=excluded.flow`;
				return true;
			});
		},
		async connected() {
			return run(
				async (tx) =>
					(await tx`select 1 from gmail_grants where ciphertext is not null`)
						.length > 0,
			);
		},
		async authorize(flow: string, digest: Buffer, ciphertext?: Buffer) {
			return run(async (tx) => {
				if (!(await valid(tx, digest))) return false;
				if (!ciphertext)
					return (
						(await tx`select 1 from gmail_grants where flow=${flow}`).length ===
						1
					);
				const [row] =
					await tx`update gmail_grants set page_token=null,backfill=true,pages=0,last_scan_end=null,flow=null,ciphertext=${ciphertext},generation=gen_random_uuid(),next_poll=now(),failures=0 where flow=${flow} returning generation`;
				if (!row) return false;
				await tx`insert into connectors(user_id,type,provider,status,token_ref,scopes)
 values(${owner},'mail','gmail','connected',${row.generation},ARRAY['https://www.googleapis.com/auth/gmail.readonly'])
 on conflict(user_id,type,provider) do update set status='connected',last_error=null,token_ref=excluded.token_ref,scopes=excluded.scopes`;
				return true;
			});
		},
		async disconnect() {
			await run(async (tx) => {
				await tx`update gmail_grants set page_token=null,flow=null,generation=gen_random_uuid(),ciphertext=null,next_poll=null,failures=0`;
				await tx`update connectors set status='not_available',token_ref=null,scopes='{}',last_error=null where provider='gmail'`;
			});
		},
		async poll(
			check: (
				encrypted: Buffer,
				generation: string,
			) => Promise<Buffer | undefined>,
		) {
			const grant = await run(
				async (tx) =>
					(
						await tx`update gmail_grants set next_poll=now()+interval '15 minutes'
 where ciphertext is not null and next_poll<=now() returning generation,ciphertext,failures`
					)[0],
			);
			if (!grant) return false;
			let failure: string | null = null,
				replacement: Buffer | undefined;
			try {
				replacement = await check(grant.ciphertext, grant.generation);
			} catch (err) {
				const response = (
					err as { response?: { data?: { error?: string } } } | null
				)?.response;
				failure =
					response?.data?.error === "invalid_grant"
						? "invalid_grant"
						: "temporary";
			}
			await run(async (tx) => {
				const invalid = failure === "invalid_grant";
				const delay = failure
					? Math.min(900, 30 * 2 ** Math.min(grant.failures, 5)) +
						Math.floor(Math.random() * 10)
					: 900;
				const [updated] =
					await tx`update gmail_grants set ciphertext=${invalid ? null : replacement || grant.ciphertext},
 next_poll=case when ${!failure} and page_token is not null then now() else ${invalid ? null : new Date(Date.now() + delay * 1000)}::timestamptz end,failures=${failure ? grant.failures + 1 : 0}
 where generation=${grant.generation} returning user_id,page_token`;
				if (!updated) return;
				await tx`update connectors set status=${invalid ? "needs_action" : failure ? "error" : "connected"},
 last_success=case when ${!failure && !updated.page_token} then now() else last_success end,last_error=${failure},
 token_ref=${invalid ? null : grant.generation} where provider='gmail'`;
			});
			return true;
		},
	};
}
