import type { Sql } from "postgres";
import { z } from "zod";
import { recordMail } from "./orders.ts";
import { withOwner } from "./owner.ts";

const list = z.object({
	messages: z
		.array(z.object({ id: z.string().regex(/^[\w-]{1,128}$/) }))
		.max(20)
		.default([]),
	nextPageToken: z.string().min(1).max(4096).optional(),
});
const detail = z.object({
	id: z.string(),
	payload: z.object({}).passthrough(),
});
export async function scanPage(
	sql: Sql,
	owner: string,
	generation: string,
	get: (path: string) => Promise<unknown>,
	now = new Date(),
) {
	const state = await withOwner(
		sql,
		owner,
		async (tx) =>
			(
				await tx`select page_token,window_start,window_end,backfill,last_scan_end from gmail_grants where generation=${generation} and ciphertext is not null`
			)[0],
	);
	if (!state) return;
	const before = state.page_token
		? Number(state.window_end)
		: Math.floor(now.getTime() / 1000);
	const year = new Date(now);
	year.setUTCFullYear(year.getUTCFullYear() - 1);
	if (year.getUTCMonth() !== now.getUTCMonth()) year.setUTCDate(0);
	const recent = before - 7 * 86400;
	const after = state.page_token
		? Number(state.window_start)
		: state.backfill
			? Math.floor(year.getTime() / 1000)
			: Math.min(recent, Number(state.last_scan_end ?? before) - 60);
	const query = new URLSearchParams({
		q: `from:no-reply@grab.com subject:"Your Grab E-Receipt" after:${after} before:${before}`,
		maxResults: "20",
		fields: "messages(id),nextPageToken",
	});
	if (state.page_token) query.set("pageToken", state.page_token);
	let page: z.infer<typeof list>;
	try {
		page = list.parse(await get(`messages?${query}`));
	} catch (err) {
		if (
			state.page_token &&
			(err as { response?: { status?: number } })?.response?.status === 400
		) {
			await withOwner(sql, owner, async (tx) => {
				await tx`update gmail_grants set page_token=null where generation=${generation} and page_token=${state.page_token}`;
			});
		}
		throw err;
	}
	if (page.nextPageToken && page.nextPageToken === state.page_token)
		throw Error("Repeated page");
	for (const { id } of page.messages) {
		const needed = await withOwner(sql, owner, async (tx) => {
			const [row] =
				await tx`select 1 from gmail_grants where generation=${generation} and ciphertext is not null`;
			if (!row) return null;
			return !(await tx`select 1 from mail_messages where message_id=${id}`)
				.length;
		});
		if (needed === null) return;
		if (!needed) continue;
		const message = detail.parse(
			await get(`messages/${id}?format=full&fields=id,payload`),
		);
		if (message.id !== id) throw Error("Unexpected message");
		await withOwner(sql, owner, async (tx) => {
			if (
				!(
					await tx`select 1 from gmail_grants where generation=${generation} and ciphertext is not null for update`
				).length
			)
				return;
			await recordMail(tx, owner, id, message.payload);
		});
	}
	await withOwner(sql, owner, async (tx) => {
		await tx`update gmail_grants set page_token=${page.nextPageToken ?? null},pages=pages+1,
 window_start=${after},window_end=${before},backfill=${state.backfill && !!page.nextPageToken},
 last_scan_end=${page.nextPageToken ? state.last_scan_end : before}
 where generation=${generation} and ciphertext is not null and page_token is not distinct from ${state.page_token}`;
	});
}
