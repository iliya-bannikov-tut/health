import assert from "node:assert/strict";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { fromBufferPromise } from "yauzl";
import { ZipFile } from "yazl";
import { parseApple } from "../packages/storage/apple-xml.ts";

async function archive(xml: string, path = "ok/export.xml", compress = false) {
	const zip = new ZipFile();
	zip.addBuffer(Buffer.from(xml), path, { compress });
	zip.end();
	return buffer(zip.outputStream);
}
async function inspect(data: Buffer) {
	const seen: string[] = [];
	await parseApple(
		await fromBufferPromise(data, { autoClose: false, strictFileNames: true }),
		async (rows) => {
			seen.push(...rows.map((row) => row.name));
		},
	);
	return seen;
}
test("ZIP rejects traversal, unsafe markup, corrupt content and inflation", async () => {
	const valid =
		"<HealthData><Record/><Workout/><ActivitySummary/><Me/><WorkoutRoute/></HealthData>";
	const zip = await archive(valid);
	assert.deepEqual(await inspect(zip), [
		"Record",
		"Workout",
		"ActivitySummary",
		"Me",
	]);
	await assert.rejects(
		inspect(
			Buffer.from(
				zip.toString("latin1").replaceAll("ok/export.xml", "../export.xml"),
				"latin1",
			),
		),
	);
	const bad = Buffer.from(zip);
	bad[bad.indexOf("Record")] = 65;
	await assert.rejects(inspect(bad));
	await assert.rejects(inspect(zip.subarray(0, -12)));
	await assert.rejects(
		inspect(
			await archive(
				'<!DOCTYPE HealthData [<!ENTITY x SYSTEM "https://example.invalid/">]><HealthData/>',
			),
		),
	);
	await assert.rejects(inspect(await archive("<HealthData>")));
	await assert.rejects(inspect(await archive(valid, "routes/map.gpx")));
	await assert.rejects(
		inspect(
			await archive(
				`<HealthData>${" ".repeat(2 * 1024 * 1024)}</HealthData>`,
				"export.xml",
				true,
			),
		),
	);
});
