import { readFileSync } from "node:fs";
import { z } from "zod";
import { parseGrab } from "./grab.ts";
import { shortcutBatch } from "./shortcut.ts";

const receipt = z.strictObject({
	from: z.string(),
	subject: z.string(),
	html: z.string(),
});
try {
	const input: unknown = JSON.parse(readFileSync(0, "utf8"));
	const mail = receipt.safeParse(input);
	if (mail.success) {
		const { from, subject, html } = mail.data;
		const order = parseGrab(from, subject, html);
		if (!order) throw new Error();
		console.log(
			JSON.stringify({
				kind: order.kind,
				status: order.status,
				items: order.items.length,
			}),
		);
	} else {
		const { samples } = shortcutBatch.parse(input);
		console.log(
			JSON.stringify({
				samples: samples.length,
				state: samples.length ? "valid" : "no_data",
			}),
		);
	}
} catch {
	console.error("Формат не распознан");
	process.exitCode = 1;
}
