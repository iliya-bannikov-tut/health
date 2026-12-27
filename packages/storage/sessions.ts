import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "postgres";
import { withOwner } from "./owner.ts";

export const opaque = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest();
export const sessionLifetime = 8 * 3600;

export function ownerSessions(sql: Sql, owner: string) {
	const run = <T>(work: Parameters<typeof withOwner<T>>[2]) =>
		withOwner(sql, owner, work);
	return {
		async create(credential: string, counter: number, previous?: string) {
			const token = opaque();
			await run(async (tx) => {
				const accepted =
					await tx`insert into passkey_counters(user_id,credential_id,counter)
 values(${owner},${credential},${counter})
 on conflict (user_id,credential_id) do update set counter=excluded.counter
 where passkey_counters.counter<excluded.counter or (passkey_counters.counter=0 and excluded.counter=0)
 returning user_id`;
				if (!accepted.length) throw new Error("Invalid sign counter");
				await tx`delete from owner_sessions where expires_at<=now() or digest=${digest(previous ?? "")}`;
				await tx`insert into owner_sessions(user_id,digest,expires_at) values(${owner},${digest(token)},now()+${sessionLifetime}*interval '1 second')`;
			});
			return token;
		},
		async isOwnerSession(token: string) {
			return run(
				async (tx) =>
					(
						await tx`select 1 from owner_sessions where digest=${digest(token)} and expires_at>now()`
					).length === 1,
			);
		},
		async logout(token: string) {
			await run(async (tx) => {
				await tx`delete from owner_sessions where digest=${digest(token)}`;
			});
		},
		async device(session: string, device: string, revoke: boolean) {
			return run(async (tx) => {
				const active =
					await tx`select 1 from owner_sessions where digest=${digest(session)} and expires_at>now() for update`;
				if (!active.length) return null;
				if (revoke) {
					await tx`delete from device_tokens where device=${device}`;
					return {};
				}
				const token = opaque();
				await tx`insert into device_tokens(user_id,device,digest,expires_at) values(${owner},${device},${digest(token)},now()+interval '90 days')
 on conflict(user_id,device) do update set digest=excluded.digest,expires_at=excluded.expires_at`;
				return { token };
			});
		},
		async ingestion(method: string, path: string, authorization?: string) {
			if (method !== "POST" || path !== "/v1/health/batches") return null;
			const token = /^Bearer ([\w-]{43})$/.exec(authorization ?? "")?.[1];
			if (!token) return null;
			return run(async (tx) => {
				const [row] =
					await tx`select device from device_tokens where digest=${digest(token)} and expires_at>now()`;
				return row ? { userId: owner, device: row.device as string } : null;
			});
		},
	};
}
