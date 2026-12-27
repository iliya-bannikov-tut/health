import assert from "node:assert/strict";
import test from "node:test";
import { metrics, shortcutBatch } from "../packages/connectors/src/shortcut.ts";

test("candidate transport mappings enforce units for all entries", () => {
	for (const [metric, [unit]] of Object.entries(metrics)) {
		const sample = {
			metric,
			unit,
			value: metric === "SleepAnalysis" ? "core" : 1,
			source: "Test",
			start: "2026-01-01T01:00:00Z",
			end: "2026-01-01T01:01:00Z",
		};
		assert.ok(
			shortcutBatch.safeParse({ version: 1, samples: [sample] }).success,
			metric,
		);
		assert.ok(
			!shortcutBatch.safeParse({
				version: 1,
				samples: [{ ...sample, unit: "other" }],
			}).success,
			metric,
		);
	}
});
test("phone checklist covers each accepted key and unit", async () => {
	const { readFileSync } = await import("node:fs");
	const matrix = readFileSync("docs/METRICS.md", "utf8");
	for (const [key, [unit]] of Object.entries(metrics))
		assert.ok(matrix.includes(`| ${key} | ${unit} |`));
});
