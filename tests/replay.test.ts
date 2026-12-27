import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:https";
import { join } from "node:path";
import test from "node:test";
import { handler } from "../packages/connectors/src/receiver.ts";
import { openProbe } from "../packages/connectors/src/replay.ts";

const batch = JSON.parse(readFileSync("tests/shortcut.json", "utf8"));
test("overlap, restart, receipt conflict and HTTPS reception", async (t) => {
	const dir = mkdtempSync("private-probe-");
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const path = join(dir, "seen.sqlite"),
		key = randomBytes(32);
	const first = openProbe(path, key);
	assert.equal(first.receipt("test-order", { value: 5 }), "new");
	assert.equal(first.batch(batch).added, 1);
	first.close();
	const next = openProbe(path, key);
	t.after(() => next.close());
	assert.equal(next.receipt("test-order", { value: 5 }), "duplicate");
	assert.equal(next.receipt("test-order", { value: 6 }), "conflict");
	assert.equal(next.batch(batch).duplicates, 1);
	const sample = batch.samples[0];
	const newer = { ...sample, source: "Other" };
	assert.throws(() => next.batch({ version: 1, samples: [newer, {}] }));
	assert.deepEqual(
		next.batch({ version: 1, samples: [sample, newer, newer] }),
		{ received: 3, added: 1, duplicates: 2 },
	);
	assert.equal(readFileSync(path).includes("test-order"), false);
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-keyout",
			"tls.key",
			"-out",
			"tls.crt",
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=IP:127.0.0.1",
			"-days",
			"1",
		],
		{ cwd: dir, stdio: "ignore" },
	);
	const cert = readFileSync(join(dir, "tls.crt"));
	const token = randomBytes(32).toString("hex");
	const server = createServer(
		{ key: readFileSync(join(dir, "tls.key")), cert },
		handler(next, token),
	);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});
	const addr = server.address();
	if (!addr || typeof addr === "string") throw new Error();
	const send = (body: unknown, bearer = token) =>
		new Promise<[number | undefined, string]>((resolve, reject) => {
			const req = request(
				{
					hostname: "127.0.0.1",
					port: addr.port,
					path: "/probe/health",
					ca: cert,
					method: "POST",
					headers: {
						Authorization: `Bearer ${bearer}`,
						"Content-Type": "application/json",
					},
				},
				(res) => {
					let data = "";
					res.on("data", (c) => {
						data += c;
					});
					res.on("end", () => resolve([res.statusCode, data]));
				},
			);
			req.on("error", reject);
			req.end(JSON.stringify(body));
		});
	assert.equal((await send(batch, "bad"))[0], 401);
	assert.equal((await send({ invalid: "private" }))[0], 422);
	assert.equal((await send("a".repeat(270000)))[0], 413);
	const attempts = await Promise.all(
		Array.from({ length: 10 }, () => send(batch)),
	);
	for (const [status, data] of attempts) {
		assert.equal(status, 200);
		assert.deepEqual(JSON.parse(data), {
			received: 1,
			added: 0,
			duplicates: 1,
		});
	}
});
