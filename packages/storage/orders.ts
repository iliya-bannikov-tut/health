import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import { receipt } from "../connectors/src/receipt.ts";
import { offset } from "./ingest.ts";

const priority = ["delivered", "partial_refund", "refunded", "cancelled"];
export async function recordMail(
	tx: TransactionSql,
	owner: string,
	message: string,
	payload: unknown,
) {
	if (!/^[\w-]{1,128}$/.test(message)) throw new Error("Invalid provider id");
	const added =
		await tx`insert into mail_messages(user_id,message_id) values(${owner},${message}) on conflict do nothing returning message_id`;
	if (!added.length) return "duplicate";
	const order = receipt(payload);
	if (!order) return "ignored";
	const id = order.id.toUpperCase();
	const [row] = await tx`insert into orders(user_id,external_id,kind,status)
 values(${owner},${id},${order.kind},${order.status})
 on conflict(user_id,provider,external_id) do update set external_id=excluded.external_id
 returning id,kind,status,item_digest,review_required`;
	if (!row) throw Error("Order unavailable");
	const status =
		priority[
			Math.max(priority.indexOf(row.status), priority.indexOf(order.status))
		];
	if (!status) throw Error("Invalid receipt status");
	const delivered = order.status === "delivered";
	const digest = delivered
		? createHash("sha256").update(JSON.stringify(order.items)).digest()
		: null;
	const review =
		row.review_required ||
		order.kind !== row.kind ||
		status === "partial_refund" ||
		Boolean(row.item_digest && digest && !digest.equals(row.item_digest));
	if (delivered && !row.item_digest && order.kind === row.kind) {
		const date = order.date ?? null,
			instant = date?.includes("T") ? date : null;
		await tx`update orders set merchant=${order.merchant ?? null},ordered_at=${instant},local_date=${date?.slice(0, 10) ?? null},
 original_offset=${instant ? offset(instant) : null},item_digest=${digest} where id=${row.id}`;
		for (const [position, item] of order.items.entries()) {
			await tx`insert into order_items(user_id,order_id,position,name,size,modifiers,quantity,price,currency)
 values(${owner},${row.id},${position},${item.name},${item.size},${item.modifiers},${item.quantity},${item.price},${item.currency})`;
		}
	}
	await tx`update orders set status=${status},review_required=${review} where id=${row.id}`;
	const result = review ? "review" : "processed";
	await tx`update mail_messages set order_id=${row.id},result=${result} where message_id=${message}`;
	return result;
}
