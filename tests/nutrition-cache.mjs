import assert from "node:assert/strict";
import postgres from "postgres";
import { finish, reserve } from "./packages/nutrition/cache.js";
import { withOwner } from "./packages/storage/owner.js";

const sql = postgres({
	host: "postgres",
	database: "hub",
	username: "hub_app",
	password: process.env.DB_PASSWORD,
});
const owner = "00000000-0000-4000-8000-000000000001";
try {
	const { catalog, version } = await withOwner(sql, owner, async (tx) => {
		const [{ id }] = await tx`insert into nutrition_catalog
			(user_id,merchant,region,dish,portion)
			values(${owner},'Test','Test','Cache','S') returning id`;
		const [v] = await tx`insert into nutrition_versions
			(user_id,catalog_id,version,quantity_basis,nutrients_json,quality,retrieved_at)
			values(${owner},${id},1,'serving','{}','unknown',now()) returning id`;
		return { catalog: id, version: v.id };
	});
	const q = { owner, catalog, menu: "a", provider: "fixture", hourlyLimit: 3 };
	const both = await Promise.all([reserve(sql, q), reserve(sql, q)]);
	assert.deepEqual(both.map((r) => r.status).sort(), ["fetch", "wait"]);
	const first = both.find((r) => r.lease);
	assert.ok(await finish(sql, q, first.lease, version));
	assert.equal((await reserve(sql, q)).version, version);
	await withOwner(
		sql,
		owner,
		(tx) => tx`update nutrition_cache
		set expires_at=now() where catalog_id=${catalog}`,
	);
	const retry = await reserve(sql, q);
	assert.equal(retry.status, "fetch");
	const newer = { ...q, menu: "b" };
	const next = await reserve(sql, newer);
	assert.equal(next.status, "fetch");
	assert.equal(await finish(sql, q, retry.lease, version), false);
	assert.ok(await finish(sql, newer, next.lease, null));
	assert.equal((await reserve(sql, newer)).status, "wait");
	assert.equal((await reserve(sql, { ...q, menu: "c" })).status, "limited");
	console.log("Nutrition cache, lease fencing and quota passed");
} finally {
	await sql.end();
}
