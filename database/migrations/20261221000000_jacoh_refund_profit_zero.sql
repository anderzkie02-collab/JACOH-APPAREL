BEGIN;

-- Full refunds contribute zero revenue, units and sales profit. This is a
-- reporting convention only. No stock or original order records are changed.
CREATE OR REPLACE VIEW public.jacoh_net_sale_lines WITH (security_invoker=true) AS
SELECT l.transaction_id,l.created_at,l.channel,l.payment_method,l.courier,
  l.product_id,l.product_name,l.category,l.size,l.color,
  CASE WHEN r.id IS NULL THEN l.units_sold ELSE 0::bigint END AS units_sold,
  CASE WHEN r.id IS NULL THEN l.revenue ELSE 0::numeric END AS revenue,
  CASE WHEN r.id IS NULL THEN l.gross_profit ELSE 0::numeric END AS gross_profit,
  l.uses_estimated_cost
FROM public.jacoh_reporting_sale_lines l
LEFT JOIN public.jacoh_refund_requests r ON l.transaction_id='online:'||r.order_id
  AND r.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid AND r.status='approved';

-- Refresh only existing JACOH daily summaries affected by approved refunds.
DO $$
DECLARE affected_day date;
BEGIN
  FOR affected_day IN
    SELECT DISTINCT (o.created_at AT TIME ZONE 'Asia/Manila')::date
    FROM public.jacoh_refund_requests r JOIN public.orders o ON o.id=r.order_id
    WHERE r.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid AND r.status='approved'
  LOOP
    PERFORM public.jacoh_refresh_net_daily_summary(affected_day);
  END LOOP;
END $$;

COMMIT;
