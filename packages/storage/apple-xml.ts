import { crc32 } from "node:zlib";
import { SaxesParser } from "saxes";
import type { Entry, ZipFile } from "yauzl";

export type AppleElement = { name: string; attributes: Record<string, string> };
export const maxArchive = 128 * 1024 * 1024;
const maxXML = 512 * 1024 * 1024;
const allowed = new Set(["Record", "Workout", "ActivitySummary", "Me"]);
function invalid(): never {
	throw new Error("Invalid Apple Health archive");
}

async function findExport(zip: ZipFile) {
	let selected: Entry | undefined,
		total = 0;
	if (zip.entryCount > 10000) invalid();
	for await (const entry of zip.eachEntry()) {
		const path = entry.fileName;
		total += entry.uncompressedSize;
		if (
			path.length > 1024 ||
			path.includes("\0") ||
			/[\\:]/.test(path) ||
			path.split("/").some((v) => v === ".." || v === ".") ||
			path.startsWith("/") ||
			entry.isEncrypted() ||
			((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000 ||
			total > 2 * maxXML
		)
			invalid();
		if (!/(^|\/)export\.xml$/.test(path)) continue;
		if (
			selected ||
			entry.uncompressedSize > maxXML ||
			entry.uncompressedSize > Math.max(1024 * 1024, entry.compressedSize * 250)
		)
			invalid();
		selected = entry;
	}
	if (!selected) invalid();
	return selected;
}

// No files are extracted. Each callback is awaited before reading more data.
export async function parseApple(
	zip: ZipFile,
	sink: (rows: AppleElement[]) => Promise<void>,
) {
	try {
		const entry = await findExport(zip);
		const parser = new SaxesParser();
		const decoder = new TextDecoder("utf-8", { fatal: true });
		let depth = 0,
			root = false,
			crc = 0,
			bytes = 0,
			previous = 0;
		const rows: AppleElement[] = [];
		const tick = () => {
			if (parser.position - previous > 65536) invalid();
			previous = parser.position;
		};
		parser.on("doctype", (text) => {
			tick();
			if (/<!ENTITY|SYSTEM|PUBLIC/i.test(text)) invalid();
		});
		parser.on("opentag", (tag) => {
			tick();
			if (++depth > 48 || Object.keys(tag.attributes).length > 64) invalid();
			if (depth === 1) {
				if (tag.name !== "HealthData") invalid();
				root = true;
			}
			if (depth === 2 && allowed.has(tag.name))
				rows.push({ name: tag.name, attributes: tag.attributes });
		});
		parser.on("closetag", () => {
			tick();
			depth--;
		});
		parser.on("error", invalid);
		const stream = await zip.openReadStreamPromise(entry);
		for await (const data of stream) {
			const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
			bytes += chunk.length;
			if (bytes > maxXML || bytes > entry.uncompressedSize) invalid();
			crc = crc32(chunk, crc);
			for (let i = 0; i < chunk.length; i += 16384) {
				parser.write(
					decoder.decode(chunk.subarray(i, i + 16384), { stream: true }),
				);
				if (parser.position - previous > 65536) invalid();
				if (rows.length >= 250) await sink(rows.splice(0));
			}
		}
		parser.write(decoder.decode()).close();
		if (
			!root ||
			depth ||
			crc !== entry.crc32 ||
			bytes !== entry.uncompressedSize
		)
			invalid();
		if (rows.length) await sink(rows);
	} finally {
		zip.close();
	}
}
