import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { scope, unseal } from "./oauth.ts";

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
		async checkMailbox(encrypted: Buffer, key: Buffer) {
			const api = client();
			api.setCredentials({ refresh_token: unseal(encrypted, key) });
			await api.request({
				url: "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1&fields=resultSizeEstimate",
				timeout: 15000,
			});
		},
	};
}
