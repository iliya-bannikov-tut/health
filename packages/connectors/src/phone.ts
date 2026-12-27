import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { handler } from "./receiver.ts";
import { openProbe } from "./replay.ts";

function start() {
	process.umask(0o077);
	const dir = join(homedir(), ".personal-health-hub");
	const host = z
		.ipv4()
		.refine((v) =>
			/^(10[.]|192[.]168[.]|172[.](1[6-9]|2[0-9]|3[01])[.]|127[.])/.test(v),
		)
		.parse(process.env.HUB_LAN_IP);
	const secret = z.string().regex(/^[0-9a-f]{64}$/);
	if (process.env.HUB_PHONE_TOKEN === process.env.HUB_KEY) throw new Error();
	const probe = openProbe(
		join(dir, "phone.sqlite"),
		Buffer.from(secret.parse(process.env.HUB_KEY), "hex"),
	);
	const server = createServer(
		{
			key: readFileSync(join(dir, "tls.key")),
			cert: readFileSync(join(dir, "tls.crt")),
			minVersion: "TLSv1.2",
			requestTimeout: 15000,
		},
		handler(probe, secret.parse(process.env.HUB_PHONE_TOKEN)),
	);
	server.listen(9443, host, () => console.log("HTTPS probe listening"));
}
try {
	start();
} catch {
	console.error(
		"Проверьте адрес LAN, сертификат, ключ и отдельный токен устройства.",
	);
	process.exitCode = 1;
}
