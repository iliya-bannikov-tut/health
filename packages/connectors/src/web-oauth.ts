import { readFileSync } from "node:fs";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { scope, seal, unseal } from "./oauth.ts";

export const callbackPath = "/v1/auth/gmail/callback";
export interface GmailProvider {
	authorization(state: string, challenge: string): string;
	exchange(code: string, verifier: string): Promise<string>;
}

export function webGoogle(
	origin: string,
	clientId: string,
	clientSecret: string,
) {
	const url = new URL(origin);
	if (
		url.origin !== origin ||
		url.protocol !== "https:" ||
		!clientId ||
		!clientSecret
	)
		throw new Error("Expected HTTPS web configuration");
	const client = () =>
		new OAuth2Client({
			clientId,
			clientSecret,
			redirectUri: origin + callbackPath,
		});
	return {
		authorization(state: string, challenge: string) {
			return client().generateAuthUrl({
				state,
				scope: [scope],
				access_type: "offline",
				prompt: "consent",
				code_challenge: challenge,
				code_challenge_method: CodeChallengeMethod.S256,
			});
		},
		async exchange(code: string, verifier: string) {
			const { tokens } = await client().getToken({
				code,
				codeVerifier: verifier,
			});
			if (!tokens.refresh_token || tokens.scope !== scope)
				throw new Error("Missing offline permission");
			return tokens.refresh_token;
		},
		// Construct a short-lived client for a single owner's worker job.
		// The Google SDK obtains an access token on demand and refreshes it on expiry.
		async checkMailbox(
			encrypted: Buffer,
			key: Buffer,
			scan?: (get: (path: string) => Promise<unknown>) => Promise<void>,
		) {
			const api = client();
			let replacement: Buffer | undefined;
			api.on("tokens", (tokens) => {
				if (tokens.refresh_token) replacement = seal(tokens.refresh_token, key);
			});
			api.setCredentials({ refresh_token: unseal(encrypted, key) });
			if (scan)
				await scan(async (path) => {
					if (!/^messages(?:\?|\/[\w-]+\?)/.test(path))
						throw Error("Invalid Gmail path");
					const res = await api.request({
						url: `https://gmail.googleapis.com/gmail/v1/users/me/${path}`,
						timeout: 15000,
						maxContentLength: 4 * 1024 * 1024,
						redirect: "error",
					});
					return res.data;
				});
			else
				await api.request({
					url: "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1&fields=resultSizeEstimate",
					timeout: 15000,
				});
			return replacement;
		},
	};
}

// Disabled in the development stack. Never log the file or validation details.
export function gmailConfig(expectedOrigin?: string) {
	const path = process.env.GMAIL_CONFIG_FILE;
	if (!path) return;
	try {
		const { origin, clientId, clientSecret, key } = z
			.strictObject({
				origin: z.url(),
				clientId: z.string().min(1),
				clientSecret: z.string().min(1),
				key: z.base64url().length(43),
			})
			.parse(JSON.parse(readFileSync(path, "utf8")));
		if (expectedOrigin && origin !== expectedOrigin) throw Error();
		return {
			key: Buffer.from(key, "base64url"),
			provider: webGoogle(origin, clientId, clientSecret),
		};
	} catch {
		throw new Error("Invalid Gmail Web configuration");
	}
}
