import assert from "node:assert/strict";
import test from "node:test";
import { daily, dayAt } from "../packages/analytics/daily.ts";

const hour = 3600000;
const midnight = Date.parse("2026-01-01T00:00:00Z");
function row(
	id: string,
	start: number,
	end: number,
	value = 0,
	category?: string,
) {
	return {
		id,
		source: id,
		device: id,
		start: midnight + start * hour,
		end: midnight + end * hour,
		value,
		category,
	};
}
test("local boundaries use civil days across DST and travel", () => {
	for (const [time, hours] of [
		["2026-03-08", 23],
		["2026-11-01", 25],
	] as const) {
		const { start, end } = dayAt(
			Date.parse(`${time}T15:00:00Z`),
			"America/New_York",
			"00:00",
		);
		assert.equal(end - start, hours * hour);
		const calc = daily("sum", "America/New_York", "00:00");
		calc.add({ ...row("watch", 0, 0, 100), start, end });
		assert.equal(calc.finish()[0]?.coverage, 1);
	}
	assert.equal(
		dayAt(midnight + 4 * hour - 1, "UTC", "04:00").day,
		"2025-12-31",
	);
	assert.equal(dayAt(midnight + 4 * hour, "UTC", "04:00").day, "2026-01-01");
	assert.equal(dayAt(midnight, "Asia/Bangkok", "04:00").day, "2026-01-01");
});
test("overlap uses one source, removal and late corrections change totals", () => {
	const calc = daily("sum", "UTC", "04:00");
	calc.add(row("watch", 3, 5, 20));
	calc.add(row("phone", 3, 5, 20));
	calc.add(row("shorter", 4, 4.5, 8));
	calc.add({ ...row("deleted", 5, 6, 100), deleted: true });
	assert.deepEqual(
		calc.finish().map((r) => r.value),
		[10, 13],
	);
});
test("sleep across midnight belongs to wake day and excludes awake and inBed", () => {
	const calc = daily("interval", "UTC", "04:00");
	calc.add(row("bed", -3, 8, 0, "inBed"));
	calc.add(row("watch", -2, 7, 0, "asleep"));
	calc.add(row("phone", -1, 5, 0, "core"));
	calc.add(row("awake", 2, 2.5, 0, "awake"));
	const result = calc.finish();
	assert.equal(result.length, 1);
	assert.equal(result[0]?.day, "2026-01-01");
	assert.equal(result[0]?.value, 510);
});
