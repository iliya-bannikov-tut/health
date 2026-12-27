import type { Sql, TransactionSql } from "postgres";

// Only pass the owner from verified server-side authentication.
export function withOwner<T>(
	sql: Sql,
	userId: string,
	work: (tx: TransactionSql) => Promise<T>,
) {
	return sql.begin(async (tx) => {
		await tx`select set_config('hub.user_id', ${userId}::uuid::text, true)`;
		return work(tx);
	});
}
