import type { Sql } from "postgres";
import { withOwner } from "../storage/owner.ts";

interface Lookup {
	owner: string;
	catalog: string;
	menu: string;
	provider: string;
	hourlyLimit: number;
}

export async function reserve(sql: Sql, input: Lookup) {
	const { owner, catalog, menu, provider, hourlyLimit } = input;
	if (
		!Number.isSafeInteger(hourlyLimit) ||
		hourlyLimit < 1 ||
		hourlyLimit > 1000
	)
		throw new RangeError("Invalid hourly limit");
	if (!menu.trim() || !provider.trim()) throw new Error("Missing lookup key");
	return withOwner(sql, owner, async (tx) => {
		const [dish] = await tx`select id from nutrition_catalog
			where user_id=${owner} and id=${catalog}`;
		if (!dish) throw new Error("Missing catalog entry");
		await tx`insert into nutrition_cache(user_id,catalog_id,provider,menu)
			values(${owner},${catalog},${provider},${menu})
			on conflict do nothing`;
		const [state] = await tx`select menu, version_id,
			expires_at > now() as fresh, retry_at > now() as waiting, failures
			from nutrition_cache where user_id=${owner}
			and catalog_id=${catalog} and provider=${provider} for update`;
		if (!state) throw new Error("Missing cache entry");
		if (state.menu === menu) {
			if (state.fresh && state.version_id)
				return { status: "hit", version: String(state.version_id) };
			if (state.waiting) return { status: "wait" };
			if (state.failures >= 5) return { status: "exhausted" };
		}
		const [quota] = await tx`insert into nutrition_budget(user_id,provider)
			values(${owner},${provider})
			on conflict(user_id,provider) do update set
			used=case when nutrition_budget.window_end<=now()
				then 1 else nutrition_budget.used+1 end,
			window_end=case when nutrition_budget.window_end<=now()
				then excluded.window_end else nutrition_budget.window_end end
			where nutrition_budget.window_end<=now()
			or nutrition_budget.used<${hourlyLimit} returning used`;
		if (!quota) return { status: "limited" };
		const [claim] = await tx`update nutrition_cache set menu=${menu},
			lease=gen_random_uuid(), retry_at=now()+interval '60 seconds',
			failures=case when menu=${menu} then failures+1 else 1 end,
			version_id=null,expires_at=null where user_id=${owner}
			and catalog_id=${catalog} and provider=${provider} returning lease`;
		if (!claim) throw new Error("Missing lease");
		return { status: "fetch", lease: String(claim.lease) };
	});
}

export function finish(
	sql: Sql,
	input: Lookup,
	lease: string,
	version: string | null,
) {
	const { owner, catalog, menu, provider } = input;
	return withOwner(sql, owner, async (tx) => {
		const rows = await tx`update nutrition_cache set lease=null,
			version_id=${version}::uuid,
			expires_at=(select retrieved_at + interval '2160 hours'
				from nutrition_versions where user_id=${owner}
				and catalog_id=${catalog} and id=${version}::uuid),
			retry_at=case when ${version}::uuid is null
				then now()+interval '30 seconds' * power(2,failures-1) end,
			failures=case when ${version}::uuid is null then failures else 0 end
			where user_id=${owner} and catalog_id=${catalog}
			and provider=${provider} and menu=${menu} and lease=${lease}
			and retry_at>now() returning catalog_id`;
		return rows.length === 1;
	});
}
