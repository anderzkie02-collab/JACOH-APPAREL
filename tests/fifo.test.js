const test = require("node:test");
const assert = require("node:assert/strict");
const { deductSale, restoreOrder, notifications } = require("../db/fifo");

test("FIFO operations use database functions with the caller's transaction", async () => {
  const calls = [];
  const connection = { execute: async (sql, args) => { calls.push([sql, args]); return [[{ result: 7200 }]]; } };
  assert.equal(await deductSale(connection, "online", 23, 7), 7200);
  await restoreOrder(connection, "TEST-ORDER", 8);
  await restoreOrder(connection, "TEST-EXPIRED");
  await notifications(connection, 7);
  assert.deepEqual(calls.map(call => call[1]), [["online", 23, 7], ["TEST-ORDER", 8], ["TEST-EXPIRED", null], [7]]);
  assert.ok(calls.every(call => /^SELECT public\.jacoh_fifo_/.test(call[0])));
});

test("stock errors are presented without raw database details", async () => {
  const connection = { execute: async () => { throw Object.assign(Error("Not enough stock for this quantity."), { code: "22023" }); } };
  await assert.rejects(deductSale(connection, "online", 23, 7), error => error.statusCode === 409 && error.message === "There is not enough stock for the selected quantity.");
});
