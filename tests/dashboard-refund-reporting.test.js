const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../src/api'), 'utf8');
const cte = source.slice(source.indexOf('function completedSalesCteSql()'), source.indexOf('function isValidReportDate('));
const dashboard = source.slice(source.indexOf('async function loadOwnerDashboardData('), source.indexOf('async function loadOrderDashboardWork('));
const load = new Function('JACOH_ORGANIZATION_ID', `${cte}\n${dashboard}\nreturn { completedSalesCteSql, loadOwnerDashboardData };`);
const { completedSalesCteSql, loadOwnerDashboardData } = load('ee005c04-c44b-4db4-9964-eb3c41bd1534');

test('approved refunds are separated from sales gross profit and counted once per order', () => {
  const sql = completedSalesCteSql();
  assert.match(sql, /CASE WHEN r\.id IS NULL THEN l\.gross_profit ELSE 0 END gross_profit/);
  assert.match(sql, /CASE WHEN r\.id IS NOT NULL THEN -l\.gross_profit ELSE 0 END refund_cost/);
  assert.match(sql, /MAX\(refund_amount\)/);
  assert.match(sql, /r\.status='approved'/);
});

test('week includes Monday through Sunday and keeps future days at zero', async () => {
  let calendarParams;
  const pool = { async execute(sql, params) {
    if (sql.includes('week_start')) return [[{ today:'2026-12-17', week_start:'2026-12-14', month_start:'2026-12-01' }]];
    if (sql.includes('calendar AS')) {
      calendarParams = params;
      return [Array.from({length:7}, (_, i) => ({sales_date:`2026-12-${14+i}`, revenue:i < 4 ? 100 : 0}))];
    }
    if (sql.includes('transactions,COALESCE')) return [[{ revenue:400, gross_profit:80, refund_cost:30, refund_amount:50, transactions:4, items_sold:4 }]];
    return [[]];
  }};
  const result = await loadOwnerDashboardData(pool, 'week');
  assert.deepEqual(calendarParams, ['2026-12-14','2026-12-20','2026-12-17']);
  assert.deepEqual(result.salesOverTime.map(row => row.label), ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
  assert.equal(result.salesOverTimeTotal, 400);
  assert.equal(result.periodMetrics.week.refundAmount, 50);
  assert.equal(result.periodMetrics.week.grossProfit, 80);
  assert.equal(result.periodMetrics.week.netProfit, 50);
});
