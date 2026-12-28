import type { Sql } from "postgres";
import { daily } from "../analytics/daily.ts";
import { withOwner } from "./owner.ts";

export async function refreshDaily(sql: Sql, owner: string) {
	return withOwner(sql, owner, async (tx) => {
		const [settings] =
			await tx`select timezone,day_boundary::text as boundary from profiles`;
		const zone = settings?.timezone ?? "UTC",
			boundary = settings?.boundary ?? "00:00";
		const pending =
			await tx`select key,unit,aggregate_method from health_metric_types
 where refresh_at<=now() order by refresh_at,key limit 8 for update skip locked`;
		for (const item of pending) {
			const calculator = daily(item.aggregate_method, zone, boundary);
			const cursor = tx`select id,device,source,start_at,end_at,value::float8 as value,category from health_samples where metric_key=${item.key} and deleted_at is null order by start_at,id`;
			for await (const page of cursor.cursor(500)) {
				for (const s of page)
					calculator.add({
						id: s.id,
						device: s.device,
						source: s.source,
						start: +s.start_at,
						end: +s.end_at,
						value: s.value,
						category: s.category,
					});
			}
			const results = calculator.finish().map((r) => ({
				...r,
				user_id: owner,
				zone,
				day_boundary: boundary,
				metric_key: item.key,
				unit: item.key === "SleepAnalysis" ? "min" : item.unit,
			}));
			await tx`delete from daily_metrics where metric_key=${item.key}`;
			for (let i = 0; i < results.length; i += 500)
				await tx`insert into daily_metrics ${tx(results.slice(i, i + 500))}`;
			await tx`update health_metric_types set refresh_at=now()+interval '24 hours' where key=${item.key}`;
		}
		if (
			pending.some((row) =>
				["ActiveEnergyBurned", "BasalEnergyBurned"].includes(row.key),
			)
		) {
			await tx`delete from daily_metrics where metric_key='TotalEnergy'`;
			await tx`insert into daily_metrics(user_id,metric_key,day,zone,day_boundary,value,unit,n,coverage,quality,source_refs)
 select a.user_id,'TotalEnergy',a.day,a.zone,a.day_boundary,a.value+b.value,'kcal',a.n+b.n,
 case when a.coverage is not null and b.coverage is not null then least(a.coverage,b.coverage) end,
 case when a.coverage=1 and b.coverage=1 then 'estimated' else 'partial' end,a.source_refs||b.source_refs
 from daily_metrics a join daily_metrics b using(user_id,day,zone,day_boundary)
 where a.metric_key='ActiveEnergyBurned' and b.metric_key='BasalEnergyBurned'`;
		}
		return pending.length;
	});
}
