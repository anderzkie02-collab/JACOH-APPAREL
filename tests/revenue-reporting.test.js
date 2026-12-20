const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../src/api"), "utf8");
const cte = source.slice(source.indexOf("function completedSalesCteSql()"), source.indexOf("function isValidReportDate("));
const dashboard = source.slice(source.indexOf("async function loadOwnerDashboardData("), source.indexOf("async function loadOrderDashboardWork("));
const { completedSalesCteSql, loadOwnerDashboardData } = new Function(
  "JACOH_ORGANIZATION_ID", cte + "\n" + dashboard + "\nreturn { completedSalesCteSql, loadOwnerDashboardData };"
)("ee005c04-c44b-4db4-9964-eb3c41bd1534");

test("gross revenue retains refunded sales while net revenue excludes approved refunds", () => {
  const sql = completedSalesCteSql();
  assert.match(sql, /l\.revenue gross_revenue/);
  assert.match(sql, /SUM\(gross_revenue\),0\)::numeric gross_revenue/);
  assert.match(sql, /CASE WHEN r\.id IS NULL THEN l\.revenue ELSE 0::numeric END revenue/);
  assert.match(sql, /r\.status='approved'/);
});

test("dashboard exposes gross and net revenue separately", async () => {
  const pool = { async execute(sql) {
    if (sql.includes("week_start")) return [[{ today:"2026-12-18", week_start:"2026-12-14", month_start:"2026-12-01" }]];
    if (sql.includes("transactions,COALESCE")) return [[{ revenue:100, gross_revenue:130, refund_amount:30, gross_profit:20 }]];
    return [[]];
  }};
  const result = await loadOwnerDashboardData(pool, "today");
  assert.equal(result.periodMetrics.today.grossRevenue, 130);
  assert.equal(result.periodMetrics.today.netRevenue, 100);
  assert.equal(result.periodMetrics.today.refundAmount, 30);
});
