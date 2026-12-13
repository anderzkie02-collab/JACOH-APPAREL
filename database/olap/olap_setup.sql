-- JACOH OLAP setup and read-only reconciliation
-- This implementation uses a parameterized backend query layer over the existing
-- orders, order_items, products, users, customers, and order_receipt_details tables.
-- It creates no database object and does not update transaction or dimension data.
-- Existing indexes on orders(created_at/status), order_items(order_id/product_id/seller_id)
-- cover the current fact join. Add no index unless a query plan proves one is needed.

-- Safe reconciliation SELECT: the report total and distributed line totals should match
-- for every data-derived year. The allocation is proportional to line extended prices;
-- zero-price lines split the order total evenly, and orders without lines keep the full total.
WITH eligible_orders AS (
  SELECT o.id, o.created_at, o.total
  FROM public.orders o
  WHERE o.status <> 'cancelled'
    AND o.payment_status IN ('paid', 'due_on_delivery')
),
eligible_lines AS (
  SELECT o.id AS transaction_id, o.created_at, o.total,
         oi.id AS line_id,
         COALESCE(oi.unit_price, 0)::numeric * COALESCE(oi.quantity, 0)::numeric AS line_value,
         SUM(COALESCE(oi.unit_price, 0)::numeric * COALESCE(oi.quantity, 0)::numeric) OVER (PARTITION BY o.id) AS line_sum,
         COUNT(oi.id) OVER (PARTITION BY o.id) AS line_count,
         COALESCE(oi.quantity, 0)::bigint AS units_sold
  FROM eligible_orders o
  LEFT JOIN public.order_items oi ON oi.order_id = o.id
),
allocated_lines AS (
  SELECT transaction_id, created_at, units_sold,
         CASE
           WHEN line_sum > 0 THEN total::numeric * line_value / line_sum
           WHEN line_count > 0 THEN total::numeric / line_count
           ELSE total::numeric
         END AS order_value
  FROM eligible_lines
),
report_by_year AS (
  SELECT EXTRACT(YEAR FROM created_at AT TIME ZONE 'Asia/Manila')::int AS calendar_year,
         COUNT(*)::int AS transactions,
         MIN((created_at AT TIME ZONE 'Asia/Manila')::date) AS earliest_date,
         MAX((created_at AT TIME ZONE 'Asia/Manila')::date) AS latest_date,
         SUM(total)::numeric(14,2) AS report_order_value
  FROM eligible_orders
  GROUP BY 1
),
cube_by_year AS (
  SELECT EXTRACT(YEAR FROM created_at AT TIME ZONE 'Asia/Manila')::int AS calendar_year,
         SUM(order_value)::numeric(14,2) AS cube_order_value,
         SUM(units_sold)::bigint AS items_sold
  FROM allocated_lines
  GROUP BY 1
)
SELECT report_by_year.calendar_year, report_by_year.transactions,
       report_by_year.earliest_date, report_by_year.latest_date,
       report_by_year.report_order_value, cube_by_year.cube_order_value,
       cube_by_year.items_sold,
       report_by_year.report_order_value = cube_by_year.cube_order_value AS totals_match
FROM report_by_year
JOIN cube_by_year USING (calendar_year)
ORDER BY report_by_year.calendar_year;

-- Rollback SQL:
-- No SQL object or existing data was changed by this setup, so database rollback is a no-op.
-- To roll back the feature, revert the OLAP source-code commit on olap-integration.