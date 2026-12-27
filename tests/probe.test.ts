import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

function probe(input: string) {
	return spawnSync(process.execPath, ["packages/connectors/src/probe.ts"], {
		input,
		encoding: "utf8",
	});
}
test("probe emits only summary fields", () => {
	const result = probe(readFileSync("tests/mail.json", "utf8"));
	assert.equal(result.status, 0);
	assert.deepEqual(JSON.parse(result.stdout), {
		kind: "grabfood",
		status: "delivered",
		items: 1,
	});
	assert.equal(result.stderr, "");
});
test("malformed inputs never echoed", () => {
	for (const value of ['{"secret":"private"}', "private"]) {
		const result = probe(value);
		assert.equal(result.status, 1);
		assert.equal(result.stdout, "");
		assert.equal(result.stderr.trim(), "Формат не распознан");
	}
});
