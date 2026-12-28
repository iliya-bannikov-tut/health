import assert from "node:assert/strict";
import test from "node:test";
import { type Candidate, resolveEnergy } from "../packages/nutrition/energy.ts";

const dish = {
	key: "fixture-modified",
	plainKey: "fixture",
	modifiers: ["No Sauce", "no sauce"],
};
const exact: Candidate = {
	key: dish.key,
	source: "restaurant",
	url: "https://example.org/menu",
	basis: "serving",
	kcal: [300, 300],
	withoutSauce: 50,
};

test("exact item outranks baseline and needs no second deduction", () => {
	const base = { ...exact, key: "fixture" };
	const match = resolveEnergy(dish, [base, exact]);
	assert.equal(match.quality, "verified");
	assert.deepEqual(match.kcal, [300, 300]);
	const adjusted = resolveEnergy(dish, [base]);
	assert.equal(adjusted.quality, "matched");
	assert.deepEqual(adjusted.kcal, [250, 250]);
	const other = { ...dish, modifiers: ["No Sauce", "extra"] };
	assert.equal(resolveEnergy(other, [base]).kcal, null);
});

test("unsupported claims and invalid values are unknown", () => {
	for (const entry of [
		{ ...exact, url: undefined },
		{ ...exact, url: "file:///menu" },
		{ ...exact, key: "other" },
		{ ...exact, kcal: [20, 10] as const },
		{ ...exact, kcal: [0, Number.NaN] as const },
		{ ...exact, source: "similar" as const },
	]) {
		assert.equal(resolveEnergy(dish, [entry]).quality, "unknown");
	}
});

test("database needs known mass and outranks a comparable range", () => {
	const db: Candidate = { ...exact, source: "database", basis: "100g" };
	const estimate: Candidate = {
		...exact,
		source: "similar",
		kcal: [100, 400],
	};
	assert.equal(resolveEnergy(dish, [db]).kcal, null);
	assert.equal(resolveEnergy(dish, [estimate, db]).quality, "estimated");
	const result = resolveEnergy({ ...dish, grams: 50 }, [estimate, db]);
	assert.deepEqual(result.kcal, [150, 150]);
	assert.equal(result.quality, "matched");
});
