const test = require("node:test");
const assert = require("node:assert/strict");
const refunds = require("../db/refunds");
const { JACOH_ORGANIZATION_ID } = require("../src/organization");
const photo = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
const evidence = { category: "size_fit", description: "Wrong size", photo };

function fakePool(handler) {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push(["BEGIN"]); },
    async commit() { calls.push(["COMMIT"]); },
    async rollback() { calls.push(["ROLLBACK"]); },
    release() { calls.push(["RELEASE"]); },
    async execute(sql, params) { calls.push([sql, params]); return handler(sql, params); }
  };
  return { calls, async getConnection() { return connection; } };
}

test("reason validation rejects empty or excessive text", () => {
  assert.throws(() => refunds.validReason("bad"));
  assert.throws(() => refunds.validReason("x".repeat(1001)));
  assert.equal(refunds.validReason("  Wrong size  "), "Wrong size");
});

test("request checks ownership and organization, then records the server amount", async () => {
  const pool = fakePool(sql => sql.includes("FOR UPDATE OF o") ? [[{ id: "JH-1", total: 1200, eligible: true }]] : sql.startsWith("SELECT id") ? [[]] : [{ affectedRows: 1 }]);
  await refunds.requestRefund(pool, 5, "JH-1", evidence);
  const insert = pool.calls.find(([sql]) => sql.startsWith("INSERT"));
  assert.deepEqual(insert[1], [JACOH_ORGANIZATION_ID, "JH-1", 5, "Wrong size", 1200, "size_fit", "image/png", photo]);
  assert.ok(pool.calls.some(([sql, params]) => sql.includes("c.user_id=?") && params.includes(JACOH_ORGANIZATION_ID)));
  assert.ok(pool.calls.some(([sql]) => sql === "COMMIT"));
});

test("ineligible requests roll back", async () => {
  const pool = fakePool(() => [[]]);
  await assert.rejects(refunds.requestRefund(pool, 5, "JH-1", evidence), /not eligible/);
  assert.ok(pool.calls.some(([sql]) => sql === "ROLLBACK"));
  assert.ok(!pool.calls.some(([sql]) => sql.startsWith("INSERT")));
});

test("new requests require a valid category, description and product photo", () => {
  assert.throws(() => refunds.validateEvidence({ ...evidence, category: "unknown" }), /category/);
  assert.throws(() => refunds.validateEvidence({ ...evidence, description: "" }), /reason/);
  assert.throws(() => refunds.validateEvidence({ ...evidence, photo: Buffer.from("not an image") }), /photo/);
  assert.throws(() => refunds.validateEvidence({ ...evidence, photo: Buffer.alloc(refunds.MAX_PHOTO_BYTES + 1) }), /photo/);
  assert.equal(refunds.validateEvidence(evidence).mime, "image/png");
});

test("only owners can approve and approval never writes inventory", async () => {
  const pool = fakePool(sql => sql.startsWith("SELECT status") ? [[{ status: "pending" }]] : [{ affectedRows: 1 }]);
  await assert.rejects(refunds.decideRefund(pool, { id: 2, account_type: "seller" }, 1, "approved", ""), /Owner/);
  await refunds.decideRefund(pool, { id: 1, account_type: "owner" }, 1, "approved", "");
  assert.ok(pool.calls.some(([sql]) => sql.includes("jacoh_refresh_net_daily_summary")));
  assert.ok(!pool.calls.some(([sql]) => /(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:public\.)?(?:stock|inventory|product)/i.test(sql)));
});

test("a reviewed request cannot be approved twice", async () => {
  const pool = fakePool(() => [[{ status: "approved" }]]);
  await assert.rejects(refunds.decideRefund(pool, { id: 1, account_type: "owner" }, 1, "approved", ""), /already been reviewed/);
  assert.ok(pool.calls.some(([sql]) => sql === "ROLLBACK"));
});
