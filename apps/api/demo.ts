import { randomBytes } from "node:crypto";
import { callbackPath } from "../../packages/connectors/src/web-oauth.ts";
import { admin, demoOrigin } from "./admin.ts";

// Isolated loopback demo. No credentials, network provider or persistent storage.
let saved: Buffer | null = null;
const session = randomBytes(32).toString("hex");
const app = admin({
	origin: demoOrigin,
	key: randomBytes(32),
	store: {
		async isOwnerSession(id) {
			return id === session;
		},
		async save(value) {
			saved = value;
		},
		async load() {
			return saved;
		},
		async disconnect() {
			saved = null;
		},
	},
	provider: {
		authorization(state) {
			return `${callbackPath}?code=demo&state=${state}`;
		},
		async exchange() {
			return "simulation";
		},
	},
});
app.get("/", (_, res) =>
	res
		.setCookie("demo", session, { httpOnly: true, sameSite: "lax", path: "/" })
		.redirect("/sources"),
);
await app.listen({ host: "127.0.0.1", port: 3400 });
console.log(demoOrigin);
