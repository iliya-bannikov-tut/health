import { timingSafeEqual } from "node:crypto";
import type { RequestListener } from "node:http";
import { ZodError } from "zod";
import type { openProbe } from "./replay.ts";

export function handler(
	probe: ReturnType<typeof openProbe>,
	token: string,
): RequestListener {
	if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid test token");
	const expected = Buffer.from(`Bearer ${token}`);
	return async (req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("Content-Type", "application/json");
		if (req.method !== "POST" || req.url !== "/probe/health") {
			res.writeHead(404).end("{}");
			return;
		}
		const auth = Buffer.from(req.headers.authorization ?? "");
		if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
			res.writeHead(401).end("{}");
			return;
		}
		if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
			res.writeHead(415).end("{}");
			return;
		}
		try {
			const chunks: Buffer[] = [];
			let size = 0;
			for await (const chunk of req) {
				size += chunk.length;
				if (size > 256 * 1024) {
					res.writeHead(413).end("{}");
					return;
				}
				chunks.push(chunk);
			}
			const result = probe.batch(
				JSON.parse(Buffer.concat(chunks).toString("utf8")),
			);
			res.end(JSON.stringify(result));
		} catch (e) {
			res
				.writeHead(
					e instanceof ZodError || e instanceof SyntaxError ? 422 : 500,
				)
				.end("{}");
		}
	};
}
