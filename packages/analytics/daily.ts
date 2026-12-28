import { DateTime } from "luxon";

export interface Observation {
	id: string;
	device: string;
	source: string;
	start: number;
	end: number;
	value: number;
	category?: string;
	deleted?: boolean;
}
type Bucket = {
	sum: number;
	count: Set<string>;
	devices: Set<string>;
	duration: number;
	length: number;
	values: number[];
	estimated: boolean;
};
export function dayAt(time: number, zone: string, boundary: string) {
	const local = DateTime.fromMillis(time, { zone });
	if (!local.isValid) throw new Error("Invalid timezone");
	const at = (d: DateTime) =>
		DateTime.fromISO(`${d.toISODate()}T${boundary}`, { zone });
	const day = local < at(local) ? local.minus({ days: 1 }) : local;
	const start = at(day).toMillis(),
		end = at(day.plus({ days: 1 })).toMillis();
	if (!(start <= time && time < end)) throw new Error("Invalid day boundary");
	return { day: day.toISODate() as string, start, end };
}
const rank = (s: Observation) =>
	s.category === "awake" ? 0 : s.category === "asleep" ? 2 : 1;
const priority = (a: Observation, b: Observation) =>
	rank(a) - rank(b) ||
	a.end - a.start - (b.end - b.start) ||
	a.source.localeCompare(b.source) ||
	a.device.localeCompare(b.device) ||
	a.id.localeCompare(b.id);

// Feed observations sorted by start. Split only where the active set changes.
export function daily(method: string, zone: string, boundary: string) {
	const buckets = new Map<string, Bucket>();
	let active: Observation[] = [],
		position = -Infinity;
	let sleep:
		| { end: number; duration: number; ids: Set<string>; devices: Set<string> }
		| undefined;
	function bucket(time: number) {
		const { day, start, end } = dayAt(time, zone, boundary);
		let value = buckets.get(day);
		if (!value) {
			value = {
				sum: 0,
				count: new Set(),
				devices: new Set(),
				duration: 0,
				length: end - start,
				values: [],
				estimated: false,
			};
			buckets.set(day, value);
		}
		return { value, end };
	}
	function wake() {
		if (!sleep) return;
		const { value } = bucket(sleep.end);
		value.sum += sleep.duration / 60000;
		for (const id of sleep.ids) value.count.add(id);
		for (const id of sleep.devices) value.devices.add(id);
		sleep = undefined;
	}
	function segment(s: Observation, from: number, to: number) {
		if (method === "interval") {
			if (s.category === "awake" || s.category === "inBed") return;
			if (sleep && from - sleep.end > 90 * 60000) wake();
			sleep ??= { end: to, duration: 0, ids: new Set(), devices: new Set() };
			sleep.duration += to - from;
			sleep.end = to;
			sleep.ids.add(s.id);
			sleep.devices.add(s.device);
			return;
		}
		let at = from;
		do {
			const { value: b, end } = bucket(at);
			const until = Math.min(end, to);
			b.devices.add(s.device);
			b.count.add(s.id);
			if (method === "sum") {
				const duration = until - at;
				b.duration += duration;
				b.sum +=
					s.end > s.start ? (s.value * duration) / (s.end - s.start) : s.value;
				b.estimated ||= duration !== s.end - s.start || active.length > 1;
			} else b.values.push(s.value);
			at = until;
		} while (at < to);
	}
	function advance(target: number) {
		while (active.length && position < target) {
			let until = target;
			for (const s of active) until = Math.min(until, s.end);
			const winner = active[0];
			if (winner) segment(winner, position, until);
			active = active.filter((s) => s.end > until);
			position = until;
		}
		position = target;
	}
	let point: Observation | undefined;
	function flushPoint() {
		if (point && !(method === "sum" && active.length))
			segment(point, point.start, point.start);
		point = undefined;
	}
	return {
		add(s: Observation) {
			if (s.deleted || s.category === "inBed") return;
			if (s.start < position || s.end < s.start)
				throw new Error("Unordered observations");
			if (s.start !== position) flushPoint();
			advance(s.start);
			if (s.end === s.start || !["interval", "sum"].includes(method)) {
				if (!point || priority(s, point) < 0) point = s;
			} else {
				active.push(s);
				active.sort(priority);
			}
		},
		finish() {
			flushPoint();
			advance(Infinity);
			wake();
			return [...buckets].map(([day, b]) => {
				const data = b.values;
				let value = b.sum;
				if (method === "mean")
					value = data.reduce((v, n) => v + n, 0) / data.length;
				if (method === "latest") value = data.at(-1) ?? NaN;
				if (method === "median") {
					data.sort((a, b) => a - b);
					value =
						((data[Math.floor((data.length - 1) / 2)] ?? NaN) +
							(data[Math.floor(data.length / 2)] ?? NaN)) /
						2;
				}
				if (!Number.isFinite(value)) throw Error("Invalid aggregate");
				return {
					day,
					value,
					n: b.count.size,
					coverage: b.duration ? Math.min(1, b.duration / b.length) : null,
					quality: b.estimated ? "estimated" : "reported",
					source_refs: [...b.devices],
				};
			});
		},
	};
}
