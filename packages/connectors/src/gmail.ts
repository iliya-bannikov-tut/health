import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { audit, fields } from "./mailbox.ts";
import { authorize, seal, unseal } from "./oauth.ts";
import { openProbe } from "./replay.ts";

async function main() {
	process.umask(0o077);
	const command = z
		.enum(["authorize", "check", "audit", "review", "revoke"])
		.parse(process.argv[2]);
	const dir = join(homedir(), ".personal-health-hub");
	const path = join(dir, "refresh.enc");
	const key = Buffer.from(
		z
			.string()
			.regex(/^[a-f0-9]{64}$/i)
			.parse(process.env.HUB_KEY),
		"hex",
	);
	const { client_id, client_secret } = z
		.object({ client_id: z.string().min(1), client_secret: z.string().min(1) })
		.parse(
			JSON.parse(readFileSync(join(dir, "client.json"), "utf8")).installed,
		);
	if (command === "authorize") {
		if (!process.stdout.isTTY) throw new Error();
		const token = await authorize(client_id, client_secret, (url) =>
			console.log("Откройте на этом компьютере", url),
		);
		writeFileSync(`${path}.new`, seal(token, key), { mode: 0o600, flag: "wx" });
		renameSync(`${path}.new`, path);
		console.log("Разрешение сохранено. Запустите check.");
		return;
	}
	const client = new OAuth2Client(client_id, client_secret);
	const token = unseal(readFileSync(path), key);
	if (command === "revoke") {
		await client.revokeToken(token);
		unlinkSync(path);
		console.log("Доступ отозван");
		return;
	}
	client.setCredentials({ refresh_token: token });
	const get = async (path: string) =>
		(
			await client.request({
				url: `https://gmail.googleapis.com/gmail/v1/users/me/${path}`,
				timeout: 20000,
			})
		).data;
	if (command === "check") {
		await get("messages?maxResults=1&fields=resultSizeEstimate");
		console.log("Обновление токена и запрос Gmail выполнены");
		return;
	}
	if (command === "review" && (!process.stdin.isTTY || !process.stdout.isTTY))
		throw new Error();
	const probe = openProbe(join(dir, "mail.sqlite"), key);
	const terminal =
		command === "review"
			? createInterface({ input: process.stdin, output: process.stdout })
			: null;
	try {
		const result = await audit(
			get,
			terminal
				? async (order, i) => {
						console.log(
							i,
							JSON.stringify(order).replace(
								/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
								"",
							),
						);
						return terminal.question(
							"Сверьте с оригиналом. 0 — верно, номера ошибок подряд (1 заведение, 2 дата, 3 блюдо, 4 размер, 5 добавки, 6 количество), Enter — пропуск > ",
						);
					}
				: undefined,
			probe.receipt,
		);
		console.log(JSON.stringify({ ...result, fields }));
		if (
			result.errors ||
			result.conflicts ||
			result.changed ||
			result.rejected ||
			result.missingDate ||
			result.missingMerchant ||
			(terminal && result.exact !== result.grabfood + result.grabmart) ||
			!result.messages
		)
			process.exitCode = 2;
	} finally {
		terminal?.close();
		probe.close();
	}
}
main().catch(() => {
	console.error(
		"Ошибка Gmail. Проверьте режим, локальный ключ, разрешение и сеть.",
	);
	process.exitCode = 1;
});
