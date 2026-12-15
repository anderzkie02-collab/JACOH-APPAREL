BEGIN;

-- Estimates for the explicitly generated JACOH historical sales only.
-- Recorded costs and FIFO deductions remain unchanged.
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS estimated_unit_cost numeric(14,2);
ALTER TABLE public.walk_in_sale_items ADD COLUMN IF NOT EXISTS estimated_unit_cost numeric(14,2);

UPDATE public.order_items i
SET estimated_unit_cost=round(i.unit_price::numeric *
  (80 - (('x'||substr(md5(i.order_id||':'||i.id::text),1,8))::bit(32)::bigint % 11)) / 100, 2)
FROM public.orders o,public.products p
WHERE o.id=i.order_id AND p.id=i.product_id
  AND p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
  AND o.id ~ '^SEED-V[0-9]+-[0-9]{4}-O-[0-9]+$' AND o.status='completed'
  AND i.unit_price>0 AND i.fifo_cost_total IS NULL AND i.estimated_unit_cost IS NULL;

UPDATE public.walk_in_sale_items i
SET estimated_unit_cost=round(i.unit_price::numeric *
  (80 - (('x'||substr(md5(i.sale_id||':'||i.id::text),1,8))::bit(32)::bigint % 11)) / 100, 2)
FROM public.walk_in_sales s,public.products p
WHERE s.id=i.sale_id AND p.id=i.product_id
  AND p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
  AND s.id ~ '^SEED-V[0-9]+-[0-9]{4}-W-[0-9]+$'
  AND i.unit_price>0 AND i.fifo_cost_total IS NULL AND i.estimated_unit_cost IS NULL;

-- Separate reporting view keeps the original accounting view and sync intact.
CREATE OR REPLACE VIEW public.jacoh_reporting_sale_lines WITH (security_invoker=true) AS
SELECT 'online:'||o.id::text AS transaction_id,o.created_at,'Online'::text AS channel,o.payment_method,
  coalesce(nullif(o.courier_name::text,''),nullif(o.logistics_provider::text,''),'Not recorded') AS courier,
  oi.product_id::text AS product_id,oi.item_name AS product_name,coalesce(p.category,'Uncategorized') AS category,
  coalesce(nullif(oi.selected_size::text,''),'Not recorded') AS size,
  coalesce(nullif(oi.selected_color::text,''),'Not recorded') AS color,oi.quantity::bigint AS units_sold,
  CASE WHEN o.subtotal>0 THEN o.total::numeric*oi.unit_price::numeric*oi.quantity::numeric/o.subtotal::numeric
    ELSE oi.unit_price::numeric*oi.quantity::numeric END AS revenue,
  oi.unit_price::numeric*oi.quantity::numeric -
    coalesce(oi.fifo_cost_total,oi.estimated_unit_cost*oi.quantity,coalesce(p.cost_price,0)*oi.quantity) AS gross_profit,
  (oi.fifo_cost_total IS NULL AND oi.estimated_unit_cost IS NOT NULL) AS uses_estimated_cost
FROM public.orders o JOIN public.order_items oi ON oi.order_id=o.id
JOIN public.products p ON p.id=oi.product_id
WHERE o.status='completed' AND p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
UNION ALL
SELECT 'walkin:'||s.id::text,s.created_at,'Walk-in'::text,s.payment_method,'Not applicable'::text,
  i.product_id::text,i.item_name,coalesce(p.category,'Uncategorized'),
  coalesce(nullif(i.selected_size::text,''),'Not recorded'),coalesce(nullif(i.selected_color::text,''),'Not recorded'),
  i.quantity::bigint,
  i.line_total::numeric-CASE WHEN s.subtotal>0 THEN s.discount::numeric*i.line_total::numeric/s.subtotal::numeric ELSE 0 END,
  i.line_total::numeric-CASE WHEN s.subtotal>0 THEN s.discount::numeric*i.line_total::numeric/s.subtotal::numeric ELSE 0 END
    -coalesce(i.fifo_cost_total,i.estimated_unit_cost*i.quantity,i.cost_price*i.quantity),
  (i.fifo_cost_total IS NULL AND i.estimated_unit_cost IS NOT NULL)
FROM public.walk_in_sales s JOIN public.walk_in_sale_items i ON i.sale_id=s.id
JOIN public.products p ON p.id=i.product_id
WHERE p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid;

REVOKE ALL ON public.jacoh_reporting_sale_lines FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.jacoh_reporting_sale_lines TO service_role;
COMMIT;
