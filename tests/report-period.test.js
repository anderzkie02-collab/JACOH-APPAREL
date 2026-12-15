const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function reportFunctions() {
  const source = fs.readFileSync(path.join(__dirname, "../src/api.js"), "utf8");
  const context = {
    module: { exports: {} }, Buffer, URL, console, process: { env: {} },
    require(name) {
      if (name === "node:crypto") return require("node:crypto");
      if (name === "bcryptjs") return { hashSync: () => "TEST" };
      if (name === "./organization") return { JACOH_ORGANIZATION_ID: "ee005c04-c44b-4db4-9964-eb3c41bd1534" };
      if (name === "../db/store-settings") return { readStoreSettings: async () => ({}) };
      if (name === "../db/inventory") return { loadInventory: async () => ({ inventoryVariants: [] }) };
      if (name === "../db/walk-in-sales") return { PAYMENT_LABELS: {} };
      return {};
    }
  };
  vm.runInNewContext(source + "\nmodule.exports = { resolveOwnerReportPeriod, loadOwnerReportsData };", context);
  return context.module.exports;
}
const clock = { execute: async () => [[{ today: "2026-12-15", month_start: "2026-12-01", earliest_date: "2023-01-01" }]] };
const plain = value => JSON.parse(JSON.stringify(value));

test("reports default to all time and retain month, year and custom dates", async () => {
  const { resolveOwnerReportPeriod } = reportFunctions();
  const all = await resolveOwnerReportPeriod(clock);
  assert.equal(all.period, "all");
  assert.equal(all.from, null);
  assert.equal(all.to, null);
  assert.deepEqual(plain(all.yearOptions), ["2023", "2024", "2025", "2026"]);
  const month = await resolveOwnerReportPeriod(clock, "month", "2025-02");
  assert.equal(month.from, "2025-02-01");
  assert.equal(month.to, "2025-02-28");
  const year = await resolveOwnerReportPeriod(clock, "year", "2026");
  assert.equal(year.to, "2026-12-15");
  const custom = await resolveOwnerReportPeriod(clock, "custom", "", "2025-12-21", "2026-02-15");
  assert.equal(custom.from, "2025-12-21");
  assert.equal(custom.to, "2026-02-15");
  await assert.rejects(resolveOwnerReportPeriod(clock, "custom", "", "2026-02-30", "2026-03-01"));
  await assert.rejects(resolveOwnerReportPeriod(clock, "custom", "", "2026-03-01", "2026-02-01"));
});

test("all-time report queries leave date bounds open and scope sales to the store", async () => {
  const { loadOwnerReportsData } = reportFunctions();
  const queries = [];
  const pool = { execute: async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("month_start")) return [[{ today: "2026-12-15", month_start: "2026-12-01" }]];
    if (sql.includes("COUNT(transaction_id)")) return [[{ revenue: 123, gross_profit: 0, completed_sales: 2, units_sold: 3 }]];
    return [[]];
  } };
  const report = await loadOwnerReportsData(pool, null, null, "date", "all");
  assert.equal(report.metrics.revenue, 123);
  assert.equal(report.from, null);
  assert.equal(report.to, null);
  assert.equal(report.breakdownLabel, "Year");
  const summary = queries.find(q => q.sql.includes("COUNT(transaction_id)"));
  assert.deepEqual(plain(summary.params), [null, null, null, null]);
  assert.match(summary.sql, /p\.organization_id=/);
  const filtered = await loadOwnerReportsData(pool, "2025-12-21", "2026-02-15", "date", "custom");
  assert.equal(filtered.breakdownLabel, "Month");
  assert.deepEqual(plain(queries.filter(q => q.sql.includes("COUNT(transaction_id)")).at(-1).params),
    ["2025-12-21", "2025-12-21", "2026-02-15", "2026-02-15"]);
});
