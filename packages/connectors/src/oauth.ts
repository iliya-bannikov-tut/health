import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";

export const scope = "https://www.googleapis.com/auth/gmail.readonly";
export function seal(token: string, key: Buffer) {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
export function unseal(input: Buffer, key: Buffer) {
	const cipher = createDecipheriv("aes-256-gcm", key, input.subarray(0, 12));
	cipher.setAuthTag(input.subarray(12, 28));
	return Buffer.concat([
		cipher.update(input.subarray(28)),
		cipher.final(),
	]).toString("utf8");
}

export async function authorize(
	clientId: string,
	clientSecret: string,
	show: (url: string) => void,
	timeout = 180000,
) {
	const state = randomBytes(32).toString("base64url");
	const server = createServer();
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const address = server.address();
		if (!address || typeof address === "string") throw new Error();
		const redirectUri = `http://127.0.0.1:${address.port}/callback`;
		const client = new OAuth2Client({ clientId, clientSecret, redirectUri });
		const { codeVerifier, codeChallenge } =
			await client.generateCodeVerifierAsync();
		const code = await new Promise<string>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error()), timeout);
			server.on("close", () => clearTimeout(timer));
			let used = false;
			server.on("request", (req, res) => {
				const url = new URL(redirectUri);
				url.search = req.url?.split("?").slice(1).join("?") ?? "";
				const value = url.searchParams.get("code");
				res.setHeader("Cache-Control", "no-store");
				res.setHeader("Referrer-Policy", "no-referrer");
				if (
					used ||
					req.method !== "GET" ||
					req.headers.host !== url.host ||
					req.url?.split("?")[0] !== url.pathname ||
					url.searchParams.getAll("state").length !== 1 ||
					url.searchParams.get("state") !== state
				) {
					res.writeHead(400).end("Invalid callback");
					return;
				}
				used = true;
				clearTimeout(timer);
				if (!value || url.searchParams.has("error")) {
					res.writeHead(400).end("Denied");
					reject(new Error());
					return;
				}
				res.end("Close this window and check the terminal.");
				resolve(value);
			});
			show(
				client.generateAuthUrl({
					scope: [scope],
					access_type: "offline",
					prompt: "consent",
					state,
					code_challenge: codeChallenge,
					code_challenge_method: CodeChallengeMethod.S256,
				}),
			);
		});
		const { tokens } = await client.getToken({ code, codeVerifier });
		if (!tokens.refresh_token || (tokens.scope && tokens.scope !== scope))
			throw new Error();
		return tokens.refresh_token;
	} finally {
		server.close();
		server.closeAllConnections();
	}
}
