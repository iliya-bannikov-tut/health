import assert from "node:assert/strict";
import test from "node:test";
import { server } from "../packages/runtime/server.ts";

test("readiness redacts dependency errors and recovers independently of liveness", async () => {
	let available = false;
	const app = server(async () => {
		if (!available) throw new Error("synthetic connection details");
		return true;
	});
	try {
		const failure = await app.inject("/ready");
		assert.equal(failure.statusCode, 503);
		assert.deepEqual(failure.json(), { status: "unavailable" });
		assert.equal((await app.inject("/health")).statusCode, 200);
		available = true;
		assert.deepEqual((await app.inject("/ready")).json(), { status: "ok" });
	} finally {
		await app.close();
	}
});
