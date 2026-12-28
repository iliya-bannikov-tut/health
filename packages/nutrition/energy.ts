const priority = [
	"restaurant",
	"brand",
	"database",
	"recipe",
	"similar",
] as const;
type Source = (typeof priority)[number];
type Range = readonly [number, number];

export interface Candidate {
	key: string;
	source: Source;
	url?: string;
	basis: "serving" | "100g";
	kcal: Range;
	// Apply only to an unmodified baseline. Never adjust an exact item.
	withoutSauce?: number;
}

export interface Portion {
	key: string;
	grams?: number;
	plainKey?: string;
	modifiers: string[];
}

function validSource(url?: string) {
	if (!url || url.length > 2048 || !URL.canParse(url)) return false;
	const parsed = new URL(url);
	return parsed.protocol === "https:" && !parsed.username && !parsed.password;
}

function energy(item: Portion, entry: Candidate): Range | null {
	if (!Array.isArray(entry.kcal) || entry.kcal.length !== 2) return null;
	const [low, high] = entry.kcal;
	if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high < low)
		return null;
	if (entry.source === "similar" && low === high) return null;
	let factor = 1;
	if (entry.basis === "100g") {
		if (!item.grams || !Number.isFinite(item.grams) || item.grams <= 0)
			return null;
		factor = item.grams / 100;
	} else if (entry.basis !== "serving") return null;
	let subtract = 0;
	if (entry.key !== item.key) {
		if (!item.plainKey || item.plainKey !== entry.key) return null;
		const mods = item.modifiers.map((m) => m.trim().toLowerCase());
		if (!mods.length || mods.some((m) => m !== "no sauce")) return null;
		subtract = entry.withoutSauce ?? Number.NaN;
		if (!Number.isFinite(subtract) || subtract < 0) return null;
	}
	const min = low * factor - subtract;
	const max = high * factor - subtract;
	if (min < 0 || !Number.isFinite(max)) return null;
	return [min, max];
}

export function resolveEnergy(item: Portion, entries: readonly Candidate[]) {
	if (item.key.trim() && entries.length <= 100) {
		for (const source of priority) {
			for (const exact of [true, false]) {
				for (const entry of entries) {
					if (entry.source !== source) continue;
					if ((entry.key === item.key) !== exact) continue;
					if (!validSource(entry.url)) continue;
					const kcal = energy(item, entry);
					if (!kcal) continue;
					const official = ["restaurant", "brand"].includes(source);
					const verified = exact && official && kcal[0] === kcal[1];
					let quality = verified ? "verified" : "matched";
					if (source === "similar") quality = "estimated";
					return { kcal, quality, source, url: entry.url, adjusted: !exact };
				}
			}
		}
	}
	return { kcal: null, quality: "unknown", adjusted: false };
}
