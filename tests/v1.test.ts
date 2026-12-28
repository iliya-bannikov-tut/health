import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import cookie from "@fastify/cookie";
import Fastify from "fastify";
import { v1 } from "../apps/api/v1.ts";
import { statusResult, uploadResult } from "../packages/contracts/imports.ts";
import { metrics } from "../packages/contracts/shortcut.ts";
import {
	settingsResult,
	sourcesResult,
	updateSettings,
} from "../packages/contracts/sources.ts";
import {
	apiError,
	catalogResult,
	seriesQuery,
} from "../packages/contracts/v1.ts";

test("private catalog pagination, version, trace and bounded errors", async () => {
	const app = Fastify();
	await app.register(cookie);
	v1(app, "https://hub.example.org", async (id) => {
		if (id === "offline") throw Error("synthetic-sensitive-error");
		return id === "valid";
	});
	const read = (query = "", id = "valid") =>
		app.inject({
			url: `/v1/metrics/catalog${query}`,
			headers: { host: "hub.example.org", "x-trace-id": "untrusted" },
			cookies: { "__Host-hub": id },
		});
	try {
		const seen: string[] = [];
		let after = "";
		const traces = new Set();
		do {
			const response = await read(`?limit=7${after}`);
			const page = catalogResult.parse(response.json());
			assert.equal(page.traceId, response.headers["x-trace-id"]);
			assert.ok(!traces.has(page.traceId));
			traces.add(page.traceId);
			assert.ok(page.items.length <= 7);
			seen.push(...page.items.map((item) => item.metric));
			after = page.nextCursor ? `&cursor=${page.nextCursor}` : "";
			assert.ok(seen.length <= Object.keys(metrics).length);
		} while (after);
		assert.deepEqual(seen, Object.keys(metrics).sort());
		for (const [query, id, status] of [
			["?limit=51", "valid", 422],
			["?limit=0", "valid", 422],
			["?cursor=bad", "valid", 422],
			["?version=2", "valid", 422],
			["", "invalid", 401],
			["", "offline", 503],
		] as const) {
			const res = await read(query, id);
			assert.equal(res.statusCode, status);
			assert.equal(
				apiError.parse(res.json()).traceId,
				res.headers["x-trace-id"],
			);
			assert.ok(!res.body.includes("synthetic-sensitive-error"));
		}
		assert.ok(
			!catalogResult.safeParse({
				version: 2,
				traceId: randomUUID(),
				items: [],
				nextCursor: null,
			}).success,
		);
	} finally {
		await app.close();
	}
});

test("units and actual date order take account of offsets", () => {
	const range = {
		metric: "BodyMass",
		unit: "kg",
		from: "2026-01-02T04:00:00+07:00",
		to: "2026-01-01T22:00:00Z",
	};
	assert.ok(seriesQuery.safeParse(range).success);
	for (const change of [
		{ unit: "cm" },
		{ to: "2026-02-30T00:00:00Z" },
		{ to: "2026-01-01T21:00:00Z" },
		{ from: "2026-01-01T00:00:00" },
	])
		assert.ok(!seriesQuery.safeParse({ ...range, ...change }).success);
});

test("published OpenAPI models match the shared contracts", async () => {
	const { readFileSync } = await import("node:fs");
	const { z } = await import("zod");
	const spec = JSON.parse(readFileSync("docs/openapi.json", "utf8"));
	for (const [name, schema] of Object.entries({
		ApiError: apiError,
		SettingsResult: settingsResult,
		SourcesResult: sourcesResult,
		UpdateSettings: updateSettings,
		ImportStatus: statusResult,
		UploadResult: uploadResult,
		CatalogPage: catalogResult,
		SeriesQuery: seriesQuery,
	})) {
		const model = z.toJSONSchema(schema);
		delete model.$schema;
		assert.deepEqual(spec.components.schemas[name], model);
	}
});
