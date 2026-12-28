import { Queue, Worker } from "bullmq";
import { gmailConfig } from "../../packages/connectors/src/web-oauth.ts";
import { storageService } from "../../packages/runtime/storage.ts";
import { refreshDaily } from "../../packages/storage/daily.ts";
import { gmailStore } from "../../packages/storage/gmail.ts";
import { scanPage } from "../../packages/storage/mail-scan.ts";
import { consume, due } from "../../packages/storage/outbox.ts";
import { sourceStore } from "../../packages/storage/sources.ts";

const { app, sql } = storageService(true);
const owner = process.env.WORKER_OWNER_ID;
if (owner) {
	const check = () =>
		sourceStore(sql, owner)
			.monitor()
			.catch(() => {});
	void check();
	const hourly = setInterval(check, 3600000);
	app.addHook("onClose", async () => {
		clearInterval(hourly);
	});
	const gmail = gmailConfig();
	if (gmail) {
		const store = gmailStore(sql, owner);
		const poll = setInterval(
			() =>
				store
					.poll((encrypted, generation) =>
						gmail.provider.checkMailbox(encrypted, gmail.key, (get) =>
							scanPage(sql, owner, generation, get),
						),
					)
					.catch(() => {}),
			15000,
		);
		app.addHook("onClose", async () => {
			clearInterval(poll);
		});
	}
	const options = {
		connection: { host: "redis", password: process.env.REDIS_PASSWORD },
		prefix: "hub",
	};
	const queue = new Queue("outbox", options);
	const worker = new Worker(
		"outbox",
		async (job) => {
			if (typeof job.id === "string") await consume(sql, owner, job.id);
		},
		{ ...options, concurrency: 2 },
	);
	// Do not include payloads or Redis configuration in logs.
	queue.on("error", () => {});
	worker.on("error", () => {});
	let busy = false;
	const timer = setInterval(async () => {
		if (busy) return;
		busy = true;
		try {
			await refreshDaily(sql, owner).catch(() => {});
			const jobs = await due(sql, owner);
			if (jobs.length)
				await queue.addBulk(
					jobs.map(({ id }) => ({
						name: "deliver",
						data: {},
						opts: { jobId: id, removeOnComplete: true, removeOnFail: true },
					})),
				);
		} catch {
			// PostgreSQL still owns every pending row. Try again after the lease.
		} finally {
			busy = false;
		}
	}, 1000);
	app.addHook("onClose", async () => {
		clearInterval(timer);
		await worker.close();
		await queue.close();
	});
}
await app.listen({ host: "0.0.0.0", port: 3000 });
