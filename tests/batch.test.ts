import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { z } from "zod";
import { ack, batch } from "../packages/contracts/health.ts";
import { sampleFingerprint } from "../packages/storage/ingest.ts";

const point = {
	metric: "StepCount",
	value: 0,
	unit: "count",
	source: "fixture",
	start: "2026-10-01T09:00:00+07:00",
	end: "2026-10-01T09:00:00+07:00",
} as const;
test("fingerprints compare instants, distinguish devices and zero from missing", () => {
	const first = sampleFingerprint(point, "watch");
	assert.deepEqual(
		first,
		sampleFingerprint(
			{ ...point, start: "2026-10-01T02:00:00Z", end: "2026-10-01T02:00:00Z" },
			"watch",
		),
	);
	assert.notDeepEqual(first, sampleFingerprint(point, "phone"));
	for (const data of [
		{ value: undefined },
		{ source: "\0" },
		{ start: "2026-01-01T04:00:00+14:10" },
		{ unit: "kg" },
		{ value: "core" },
	]) {
		assert.equal(
			batch.safeParse({ version: 1, samples: [{ ...point, ...data }] }).success,
			false,
		);
	}
	assert.ok(batch.safeParse({ version: 1, samples: [point] }).success);
});
test("batch and acknowledgment match OpenAPI", () => {
	const spec = JSON.parse(readFileSync("docs/openapi.json", "utf8"));
	for (const [name, schema] of Object.entries({
		HealthBatch: z.toJSONSchema(batch, { io: "input" }),
		BatchAck: z.toJSONSchema(ack),
	})) {
		delete schema.$schema;
		assert.deepEqual(spec.components.schemas[name], schema);
	}
});
