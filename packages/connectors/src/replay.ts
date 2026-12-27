import { createHmac, hkdfSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { shortcutBatch } from "./shortcut.ts";

// Store only keyed fingerprints, never sample values. One private DB per owner.
export function openProbe(path: string, key: Buffer) {
	const replayKey = Buffer.from(
		hkdfSync("sha256", key, "", "stage0-replay", 32),
	);
	const db = new DatabaseSync(path);
	db.exec(
		"CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)",
	);
	const read = db.prepare("SELECT fingerprint FROM seen WHERE id=?");
	const write = db.prepare("INSERT INTO seen VALUES (?,?)");
	const digest = (data: unknown) =>
		createHmac("sha256", replayKey).update(JSON.stringify(data)).digest("hex");
	function record(kind: string, id: unknown, content: unknown) {
		const k = digest([kind, id]),
			hash = digest(content);
		const old = read.get(k);
		if (old) return old.fingerprint === hash ? "duplicate" : "conflict";
		write.run(k, hash);
		return "new";
	}
	return {
		close: () => db.close(),
		receipt: (id: string, order: unknown) => record("grab", id, order),
		batch(input: unknown) {
			const { samples } = shortcutBatch.parse(input);
			let added = 0;
			db.exec("BEGIN IMMEDIATE");
			try {
				for (const s of samples) {
					const identity = [
						s.source,
						s.metric,
						Date.parse(s.start),
						Date.parse(s.end),
						s.value,
						s.unit,
					];
					if (record("sample", identity, identity) === "new") added++;
				}
				db.exec("COMMIT");
			} catch (err) {
				db.exec("ROLLBACK");
				throw err;
			}
			return {
				received: samples.length,
				added,
				duplicates: samples.length - added,
			};
		},
	};
}
