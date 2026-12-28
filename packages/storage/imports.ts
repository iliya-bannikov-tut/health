import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { Sql, TransactionSql } from "postgres";
import { fromRandomAccessReaderPromise, RandomAccessReader } from "yauzl";
import { saveApple } from "./apple-data.ts";
import { maxArchive, parseApple } from "./apple-xml.ts";
import { enqueue } from "./outbox.ts";
import { withOwner } from "./owner.ts";

const block = 256 * 1024;
export class UploadLimit extends Error {}
export class EmptyUpload extends Error {}

export function upload(sql: Sql, owner: string, stream: Readable) {
	return withOwner(sql, owner, async (tx) => {
		const id = randomUUID(),
			hash = createHash("sha256");
		await tx`insert into health_imports(user_id,id) values(${owner},${id})`;
		let part = 0,
			size = 0,
			used = 0;
		const buffer = Buffer.alloc(block);
		async function flush() {
			await tx`insert into import_chunks(user_id,import_id,part,data) values(${owner},${id},${part++},${buffer.subarray(0, used)})`;
			used = 0;
		}
		for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
			size += chunk.length;
			if (size > maxArchive) throw new UploadLimit();
			hash.update(chunk);
			for (let i = 0; i < chunk.length; ) {
				const copied = chunk.copy(buffer, used, i);
				i += copied;
				used += copied;
				if (used === block) await flush();
			}
		}
		if (!size) throw new EmptyUpload();
		if (used) await flush();
		const digest = hash.digest();
		await tx`select pg_advisory_xact_lock(hashtextextended(${owner},1))`;
		const [prev] =
			await tx`select id from health_imports where digest=${digest}`;
		if (prev) {
			await tx`delete from health_imports where id=${id}`;
			return { id: prev.id as string, replay: true };
		}
		await tx`update health_imports set digest=${digest},size_bytes=${size} where id=${id}`;
		await enqueue(tx, owner, "apple_import", id);
		return { id, replay: false };
	});
}

export function importStatus(sql: Sql, owner: string, id: string) {
	return withOwner(sql, owner, async (tx) => {
		const [result] =
			await tx`select i.id,i.accepted,i.skipped,o.status,o.attempts
 from health_imports i join outbox o on i.user_id=o.user_id and i.id=o.object_id
 where o.kind='apple_import' and i.id=${id}`;
		return result;
	});
}

class ArchiveReader extends RandomAccessReader {
	tx: TransactionSql;
	id: string;
	constructor(tx: TransactionSql, id: string) {
		super();
		this.tx = tx;
		this.id = id;
	}
	async *range(start: number, end: number) {
		for (let part = Math.floor(start / block); part * block < end; part++) {
			const [row] = await this
				.tx`select data from import_chunks where import_id=${this.id} and part=${part}`;
			if (!row) throw new Error("Missing archive chunk");
			yield row.data.subarray(
				Math.max(0, start - part * block),
				end - part * block,
			);
		}
	}
	_readStreamForRange(start: number, end: number) {
		return Readable.from(this.range(start, end), { objectMode: false });
	}
}

export async function runImport(tx: TransactionSql, owner: string, id: string) {
	const [record] =
		await tx`select size_bytes from health_imports where id=${id}`;
	if (!record) throw new Error("Missing import");
	const zip = await fromRandomAccessReaderPromise(
		new ArchiveReader(tx, id),
		record.size_bytes,
		{ autoClose: false, strictFileNames: true },
	);
	let accepted = 0,
		skipped = 0;
	await parseApple(zip, async (rows) => {
		const n = await saveApple(tx, owner, id, rows);
		accepted += n;
		skipped += rows.length - n;
	});
	await tx`update health_imports set accepted=${accepted},skipped=${skipped} where id=${id}`;
}
