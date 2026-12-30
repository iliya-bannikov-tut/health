import type { FastifyInstance } from "fastify";
import type { Sql } from "postgres";
import { z } from "zod";
import type { ownerSessions } from "../../packages/storage/sessions.ts";
import { sourceStore } from "../../packages/storage/sources.ts";
import { browser, dashboard, signIn, transition } from "../web/portal.ts";
import { icon, manifest, page } from "../web/sources.ts";

export function portal(
	app: FastifyInstance,
	sql: Sql,
	owner: string,
	sessions: ReturnType<typeof ownerSessions>,
	gmail: boolean,
) {
	const headers = {
		"content-security-policy":
			"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
		"referrer-policy": "same-origin",
		"x-content-type-options": "nosniff",
	};
	app.get("/portal.js", (_, r) =>
		r.type("application/javascript").send(`(${browser.toString()})();`),
	);
	app.get("/manifest.webmanifest", (_, r) =>
		r.type("application/manifest+json").send(manifest),
	);
	app.get("/icon.svg", (_, r) => r.type("image/svg+xml").send(icon));
	app.get("/login", (_, r) =>
		r
			.headers(headers)
			.type("text/html; charset=utf-8")
			.send(page(false, false, undefined, signIn)),
	);
	app.get("/sources", async (req, r) => {
		const session = req.cookies["__Host-hub"];
		if (!session || !(await sessions.isOwnerSession(session)))
			return r.redirect("/login", 303);
		if ((await sessions.needsPassword()) && !req.headers.authorization)
			return r
				.headers(headers)
				.type("text/html; charset=utf-8")
				.send(page(false, false, undefined, transition));
		const q = z
			.object({
				result: z.enum(["queued", "denied", "error", "expired"]).optional(),
			})
			.safeParse(req.query);
		const state = await sourceStore(sql, owner).snapshot();
		return r
			.headers(headers)
			.type("text/html; charset=utf-8")
			.send(page(false, false, q.data?.result, dashboard(state, gmail)));
	});
}
