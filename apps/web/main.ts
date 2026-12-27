import { server } from "../../packages/runtime/server.ts";
import { icon } from "./sources.ts";

const app = server(async () => {
	const response = await fetch("http://api:3000/ready", {
		signal: AbortSignal.timeout(2200),
	});
	await response.body?.cancel();
	return response.ok;
});
app.get("/", async (_, reply) =>
	reply
		.type("text/html")
		.send(
			`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Personal Health Hub</title><main style="font:1rem system-ui;color:#104c44;margin:12vh auto;padding:1rem;max-width:32rem"><div style="width:4rem">${icon}</div><h1>Personal Health Hub</h1><p>Среда разработки. Вход владельца пока недоступен.</p></main></html>`,
		),
);
await app.listen({ host: "0.0.0.0", port: 3000 });
