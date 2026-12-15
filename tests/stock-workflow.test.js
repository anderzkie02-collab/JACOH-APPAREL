const test = require("node:test");
const assert = require("node:assert/strict");
const workflow = require("../db/stock-workflow");
const { canCallAdminApi } = require("../db/admin-access");

test("staff can view lots but cannot change inventory", async () => {
  const staff = { id: 8, account_type: "seller" };
  const pool = { execute() { throw new Error("Unexpected database write"); } };
  assert.equal(canCallAdminApi(staff, "GET", "/api/inventory/variants/0123456789abcdef0123456789abcdef/lots"), true);
  assert.equal(canCallAdminApi(staff, "POST", "/api/inventory/variants/0123456789abcdef0123456789abcdef/adjust"), false);
  await assert.rejects(workflow.createStockOrder(pool, staff, {}), error => error.statusCode === 403);
  await assert.rejects(workflow.adjustStock(pool, staff, "test", {}), error => error.statusCode === 403);
});

test("lots summarize remaining units and choose the oldest open lot", async () => {
  const queries = [];
  const pool = { async execute(sql, args) {
    queries.push({ sql, args });
    if (queries.length === 1) return [[{ id: "test", stock: 8 }]];
    return [[
      { id: "old", remainingQty: 0, unitCost: 100 },
      { id: "next", remainingQty: 5, unitCost: 1000 },
      { id: "new", remainingQty: 3, unitCost: 1100 }
    ]];
  } };
  const result = await workflow.loadLots(pool, "test");
  assert.equal(result.units, 8);
  assert.equal(result.value, 8300);
  assert.equal(result.openLots, 2);
  assert.equal(result.nextLotId, "next");
  assert.ok(queries.every(q => q.sql.includes("organization_id=?")));
  assert.match(queries[1].sql, /ORDER BY received_at,created_at,id/);
});

test("receive and cancel use database functions and reject raw database errors", async () => {
  const calls = [];
  const pool = { async execute(sql, args) {
    calls.push({ sql, args });
    if (sql.includes("cancel_stock_order")) throw Object.assign(new Error("raw database detail"), { code: "22023" });
    return [[{}]];
  } };
  const owner = { id: 7, account_type: "owner" };
  await workflow.receiveStockOrder(pool, owner, "TEST-PO", "TEST-TRACK");
  await assert.rejects(workflow.cancelStockOrder(pool, owner, "TEST-PO", "TEST reason"),
    error => !error.message.includes("raw database detail") && error.statusCode === 400);
  assert.match(calls[0].sql, /receive_stock_order/);
  assert.deepEqual(calls[0].args, ["TEST-PO", 7, "TEST-TRACK"]);
  assert.ok(calls.some(call => call.sql.includes("cancel_stock_order")));
});
