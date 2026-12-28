import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { metrics, sample } from "../contracts/shortcut.ts";
import type { AppleElement } from "./apple-xml.ts";
import { offset, sampleFingerprint } from "./ingest.ts";

const date = z.iso.datetime({ offset: true });
function instant(raw?: string) {
	if (!raw) return;
	const result = date.safeParse(
		raw.replace(
			/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/,
			"$1T$2$3:$4",
		),
	);
	if (result.success && Math.abs(offset(result.data)) <= 840)
		return result.data;
}
function number(raw?: string) {
	if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) return null;
	const value = Number(raw);
	return Number.isFinite(value) ? value : null;
}
function deviceId(owner: string, source: string, description = "") {
	const hex = createHash("sha256")
		.update(JSON.stringify([owner, source, description]))
		.digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
const stages = new Map([
	["Awake", "awake"],
	["AsleepCore", "core"],
	["AsleepDeep", "deep"],
	["AsleepREM", "rem"],
	["Asleep", "asleep"],
	["AsleepUnspecified", "asleep"],
	["InBed", "inBed"],
]);
function decode(a: Record<string, string>) {
	const key = a.type?.replace(/^HK(?:Quantity|Category)TypeIdentifier/, "");
	if (!key || !Object.hasOwn(metrics, key)) return;
	const unit = metrics[key as keyof typeof metrics][0];
	const raw = number(a.value);
	if (key === "SleepAnalysis")
		return {
			metric: key,
			unit,
			value: stages.get(
				a.value?.replace(/^HKCategoryValueSleepAnalysis/, "") ?? "",
			),
		};
	if (raw === null) return;
	if (a.unit === unit) return { metric: key, unit, value: raw };
	const factor = new Map([
		["m:cm", 100],
		["km:m", 1000],
		["m:km", 0.001],
		["s:ms", 1000],
		["kJ:kcal", 1 / 4.184],
		["g:mg", 1000],
		["L:mL", 1000],
		["kg/m²:kg/m2", 1],
		["mL/min·kg:mL/kg/min", 1],
		["°C:degC", 1],
		["dBASPL:dBA", 1],
	]).get(`${a.unit}:${unit}`);
	if (factor !== undefined) return { metric: key, unit, value: raw * factor };
}
export async function saveApple(
	tx: TransactionSql,
	owner: string,
	id: string,
	rows: AppleElement[],
) {
	let saved = 0;
	const samples = [];
	for (const { name, attributes: a } of rows) {
		if (name === "Me") {
			const birth = z.iso
				.date()
				.safeParse(a.HKCharacteristicTypeIdentifierDateOfBirth);
			const sex = z
				.enum([
					"HKBiologicalSexFemale",
					"HKBiologicalSexMale",
					"HKBiologicalSexOther",
				])
				.safeParse(a.HKCharacteristicTypeIdentifierBiologicalSex);
			if (birth.success || sex.success) {
				await tx`insert into profiles(user_id,birth_date,biological_sex) values(${owner},${birth.data ?? null},${sex.data ?? null})
 on conflict(user_id) do update set birth_date=coalesce(profiles.birth_date,excluded.birth_date),biological_sex=coalesce(profiles.biological_sex,excluded.biological_sex)`;
				saved++;
			}
			continue;
		}
		if (name === "ActivitySummary") {
			if (
				!a.dateComponents ||
				!z.iso.date().safeParse(a.dateComponents).success
			)
				continue;
			saved += (
				await tx`insert into activity_summaries(user_id,day,active_kcal,exercise_minutes,stand_hours,import_id)
 values(${owner},${a.dateComponents},${a.activeEnergyBurnedUnit === "kcal" ? number(a.activeEnergyBurned) : null},${number(a.appleExerciseTime)},${number(a.appleStandHours)},${id}) on conflict do nothing`
			).count;
			continue;
		}
		const source = a.sourceName?.trim(),
			start = instant(a.startDate),
			end = instant(a.endDate);
		if (
			!source ||
			source.length > 100 ||
			!start ||
			!end ||
			Date.parse(end) < Date.parse(start)
		)
			continue;
		const device = deviceId(owner, source, a.device);
		const uuid = z.uuid().safeParse(a.uuid).data ?? null;
		if (name === "Workout") {
			const type = a.workoutActivityType;
			if (!type || type.length > 128 || Date.parse(end) <= Date.parse(start))
				continue;
			const duration = number(a.duration),
				distance = number(a.totalDistance);
			const seconds =
				duration !== null && a.durationUnit === "min"
					? duration * 60
					: duration !== null && a.durationUnit === "s"
						? duration
						: (Date.parse(end) - Date.parse(start)) / 1000;
			const meters =
				distance === null
					? null
					: a.totalDistanceUnit === "km"
						? distance * 1000
						: a.totalDistanceUnit === "m"
							? distance
							: null;
			const energy =
				a.totalEnergyBurnedUnit === "kcal" ? number(a.totalEnergyBurned) : null;
			const fingerprint = createHash("sha256")
				.update(
					JSON.stringify([
						1,
						type,
						Date.parse(start),
						Date.parse(end),
						seconds,
						meters,
						energy,
						source,
						device,
					]),
				)
				.digest();
			saved += (
				await tx`insert into workouts(user_id,source,device,external_uuid,fingerprint,type,start_at,end_at,original_offset,end_offset,duration_seconds,distance_m,energy_kcal,quality)
 values(${owner},${source},${device},${uuid},${fingerprint},${type},${start},${end},${offset(start)},${offset(end)},${seconds},${meters},${energy},'reported') on conflict do nothing`
			).count;
			continue;
		}
		const result = sample.safeParse({ ...decode(a), source, start, end });
		if (!result.success) continue;
		const s = result.data;
		samples.push({
			user_id: owner,
			metric_key: s.metric,
			unit: s.unit,
			source,
			device,
			external_uuid: uuid,
			fingerprint: sampleFingerprint(s, device),
			start_at: start,
			end_at: end,
			original_offset: offset(start),
			end_offset: offset(end),
			value: typeof s.value === "number" ? s.value : null,
			category: typeof s.value === "string" ? s.value : null,
		});
	}
	if (samples.length)
		saved += (
			await tx`insert into health_samples ${tx(samples)} on conflict do nothing`
		).count;
	return saved;
}
