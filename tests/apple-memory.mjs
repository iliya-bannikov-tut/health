import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { fromBufferPromise } from "yauzl";
import { ZipFile } from "yazl";
import { parseApple } from "../packages/storage/apple-xml.ts";

const target = 200 * 1024 * 1024;
let bytes = 0,
	expected = 0,
	seen = 0;
const padding = "x".repeat(400);
function* generate() {
	yield "<HealthData>";
	while (bytes < target) {
		let block = "";
		for (let i = 0; i < 100; i++)
			block += `<Record type="HKQuantityTypeIdentifierStepCount" value="${expected++}" sourceName="fixture" metadata="${padding}"/>`;
		bytes += Buffer.byteLength(block);
		yield block;
	}
	yield "</HealthData>";
}
const zip = new ZipFile();
const records = Readable.from(generate(), {
	objectMode: false,
	highWaterMark: 16384,
});
zip.addReadStream(records, "export.xml", {
	compressionLevel: 1,
});
zip.end();
const compressed = await buffer(zip.outputStream);
console.log({ generatedPeakMiB: process.resourceUsage().maxRSS / 1024 });
await parseApple(
	await fromBufferPromise(compressed, { autoClose: false }),
	async (rows) => {
		seen += rows.length;
	},
);
assert.equal(seen, expected);
const peakMiB = process.resourceUsage().maxRSS / 1024;
console.log({ bytes, seen, peakMiB });
assert.ok(peakMiB < 180);
