-- JACOH Apparel FIFO. All stock operations are scoped to this organization.
BEGIN;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS fifo_cost_total numeric(20,4);
ALTER TABLE public.walk_in_sale_items ADD COLUMN IF NOT EXISTS fifo_cost_total numeric(20,4);

CREATE TABLE IF NOT EXISTS public.inventory_lot_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  variant_id varchar(32) NOT NULL REFERENCES public.product_variants(id),
  lot_id uuid NOT NULL REFERENCES public.inventory_lots(id),
  order_item_id bigint REFERENCES public.order_items(id),
  walk_in_item_id bigint REFERENCES public.walk_in_sale_items(id),
  adjustment_id uuid,
  quantity integer NOT NULL CHECK (quantity>0),
  unit_cost numeric(14,2) NOT NULL CHECK (unit_cost>=0),
  restored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(order_item_id,walk_in_item_id,adjustment_id)=1)
);
CREATE UNIQUE INDEX IF NOT EXISTS jacoh_deduction_online ON public.inventory_lot_deductions(order_item_id,lot_id) WHERE order_item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS jacoh_deduction_walkin ON public.inventory_lot_deductions(walk_in_item_id,lot_id) WHERE walk_in_item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS jacoh_deduction_adjust ON public.inventory_lot_deductions(adjustment_id,lot_id) WHERE adjustment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS jacoh_deduction_lot ON public.inventory_lot_deductions(organization_id,lot_id);
CREATE INDEX IF NOT EXISTS jacoh_lot_fifo ON public.inventory_lots(organization_id,variant_id,received_at,created_at,id) WHERE remaining_qty>0;
ALTER TABLE public.inventory_lot_deductions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_lot_deductions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.inventory_lot_deductions TO service_role;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.inventory_lots,public.stock_receipts,public.stock_orders,public.stock_order_items FROM anon,authenticated;

-- Open orders created before FIFO have no known physical lot. Preserve a
-- zero-remaining historical lot for each line so a later cancellation can
-- restore exactly once without changing current stock during the migration.
DO $legacy$
BEGIN
  PERFORM set_config('jacoh.lot_write','true',true);
  INSERT INTO public.inventory_lots(organization_id,variant_id,batch_code,source,received_at,initial_qty,remaining_qty,unit_cost)
  SELECT p.organization_id,i.variant_id,'LEGACY-ONLINE-'||i.id,'adjustment',o.created_at,i.quantity,0,coalesce(p.cost_price,0)
  FROM public.order_items i JOIN public.orders o ON o.id=i.order_id JOIN public.products p ON p.id=i.product_id
  JOIN public.product_variants v ON v.id=i.variant_id AND v.product_id=p.id AND v.organization_id=p.organization_id
  WHERE p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
    AND o.status IN ('awaiting_payment','to_pack','processing','ready_to_ship')
    AND NOT EXISTS(SELECT 1 FROM public.inventory_lot_deductions d WHERE d.order_item_id=i.id AND d.organization_id=p.organization_id)
    AND NOT EXISTS(SELECT 1 FROM public.inventory_lots l WHERE l.organization_id=p.organization_id AND l.batch_code='LEGACY-ONLINE-'||i.id);
  INSERT INTO public.inventory_lot_deductions(organization_id,variant_id,lot_id,order_item_id,quantity,unit_cost)
  SELECT p.organization_id,i.variant_id,l.id,i.id,i.quantity,l.unit_cost
  FROM public.order_items i JOIN public.orders o ON o.id=i.order_id JOIN public.products p ON p.id=i.product_id
  JOIN public.inventory_lots l ON l.organization_id=p.organization_id AND l.batch_code='LEGACY-ONLINE-'||i.id AND l.variant_id=i.variant_id
  WHERE p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
    AND o.status IN ('awaiting_payment','to_pack','processing','ready_to_ship')
    AND NOT EXISTS(SELECT 1 FROM public.inventory_lot_deductions d WHERE d.order_item_id=i.id AND d.organization_id=p.organization_id);
  PERFORM set_config('jacoh.lot_write','false',true);
END;
$legacy$;

CREATE OR REPLACE FUNCTION public.jacoh_fifo_sync(p_variant varchar) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  product varchar; qty bigint;
BEGIN
  SELECT product_id INTO STRICT product FROM public.product_variants WHERE organization_id=org AND id=p_variant;
  SELECT coalesce(sum(remaining_qty),0) INTO qty FROM public.inventory_lots WHERE organization_id=org AND variant_id=p_variant;
  UPDATE public.product_variants SET stock=qty,updated_at=now() WHERE organization_id=org AND id=p_variant;
  UPDATE public.products SET stock=(SELECT coalesce(sum(stock),0) FROM public.product_variants WHERE organization_id=org AND product_id=product AND active=1)
  WHERE organization_id=org AND id=product;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.jacoh_fifo_take(
  p_variant varchar,p_qty integer,p_kind text,p_item bigint,p_adjust uuid,p_actor bigint,p_reference text
) RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  v record; l record; available bigint; needed integer; take_qty integer; total numeric := 0;
BEGIN
  IF p_qty IS NULL OR p_qty<=0 OR p_kind NOT IN ('online','walk_in','adjustment') THEN
    RAISE EXCEPTION 'Enter a valid stock quantity.' USING ERRCODE='22023';
  END IF;
  SELECT v0.stock,v0.product_id,p.seller_id INTO v FROM public.product_variants v0
  JOIN public.products p ON p.id=v0.product_id AND p.organization_id=v0.organization_id
  WHERE v0.organization_id=org AND v0.id=p_variant FOR UPDATE OF v0,p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product variant unavailable.' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.inventory_lots WHERE organization_id=org AND variant_id=p_variant
    ORDER BY received_at,created_at,id FOR UPDATE;
  SELECT coalesce(sum(remaining_qty),0) INTO available FROM public.inventory_lots WHERE organization_id=org AND variant_id=p_variant;
  IF available<>v.stock THEN RAISE EXCEPTION 'Stock needs reconciliation. Please try again later.' USING ERRCODE='22023'; END IF;
  IF available<p_qty THEN RAISE EXCEPTION 'Not enough stock for this quantity.' USING ERRCODE='22023'; END IF;
  needed := p_qty;
  PERFORM set_config('jacoh.lot_write','true',true);
  FOR l IN SELECT id,remaining_qty,unit_cost FROM public.inventory_lots
    WHERE organization_id=org AND variant_id=p_variant AND remaining_qty>0 ORDER BY received_at,created_at,id
  LOOP
    take_qty := least(needed,l.remaining_qty);
    UPDATE public.inventory_lots SET remaining_qty=remaining_qty-take_qty WHERE organization_id=org AND id=l.id;
    INSERT INTO public.inventory_lot_deductions(organization_id,variant_id,lot_id,order_item_id,walk_in_item_id,adjustment_id,quantity,unit_cost)
    VALUES(org,p_variant,l.id,CASE WHEN p_kind='online' THEN p_item END,CASE WHEN p_kind='walk_in' THEN p_item END,
      CASE WHEN p_kind='adjustment' THEN p_adjust END,take_qty,l.unit_cost);
    total := total+take_qty*l.unit_cost; needed := needed-take_qty; EXIT WHEN needed=0;
  END LOOP;
  PERFORM set_config('jacoh.lot_write','false',true);
  PERFORM public.jacoh_fifo_sync(p_variant);
  INSERT INTO public.stock_movements(organization_id,product_id,seller_id,actor_user_id,variant_id,movement_type,quantity_delta,reference_id)
  VALUES(org,v.product_id,v.seller_id,p_actor,p_variant,CASE WHEN p_kind='adjustment' THEN 'adjustment' ELSE 'sale' END,-p_qty,left(p_reference,100));
  RETURN total;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.jacoh_fifo_sale(p_kind text,p_item bigint,p_actor bigint) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  v record; total numeric;
BEGIN
  IF p_kind='online' THEN
    SELECT i.variant_id,i.quantity::integer quantity,i.order_id::text reference_id INTO v FROM public.order_items i
    JOIN public.products p ON p.id=i.product_id JOIN public.orders o ON o.id=i.order_id
    JOIN public.customers c ON c.id=o.customer_id
    WHERE i.id=p_item AND p.organization_id=org AND c.user_id=p_actor AND o.status IN ('to_pack','awaiting_payment')
      AND EXISTS(SELECT 1 FROM public.product_variants pv WHERE pv.id=i.variant_id AND pv.product_id=i.product_id AND pv.organization_id=org);
  ELSIF p_kind='walk_in' THEN
    SELECT i.variant_id,i.quantity::integer quantity,i.sale_id::text reference_id INTO v FROM public.walk_in_sale_items i
    JOIN public.walk_in_sales s ON s.id=i.sale_id JOIN public.products p ON p.id=i.product_id
    JOIN public.organization_memberships m ON m.organization_id=p.organization_id AND m.user_id=p_actor AND m.active
    WHERE i.id=p_item AND p.organization_id=org AND s.recorded_by=p_actor AND m.role IN ('owner','staff','seller')
      AND EXISTS(SELECT 1 FROM public.product_variants pv WHERE pv.id=i.variant_id AND pv.product_id=i.product_id AND pv.organization_id=org);
  ELSE
    RAISE EXCEPTION 'Invalid sale type.' USING ERRCODE='22023';
  END IF;
  IF NOT FOUND OR v.variant_id IS NULL THEN RAISE EXCEPTION 'Sale item unavailable.' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM public.inventory_lot_deductions WHERE organization_id=org AND
    ((p_kind='online' AND order_item_id=p_item) OR (p_kind='walk_in' AND walk_in_item_id=p_item))) THEN
    RAISE EXCEPTION 'This sale has already been deducted.' USING ERRCODE='22023';
  END IF;
  total := public.jacoh_fifo_take(v.variant_id,v.quantity,p_kind,p_item,NULL,p_actor,
    v.reference_id);
  IF p_kind='online' THEN
    UPDATE public.order_items SET fifo_cost_total=total WHERE id=p_item;
  ELSE
    UPDATE public.walk_in_sale_items SET fifo_cost_total=total,cost_price=total/v.quantity WHERE id=p_item;
  END IF;
  RETURN total;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.jacoh_fifo_restore_order(p_order varchar,p_actor bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  o record; i record; d record; allocated bigint; restored bigint;
BEGIN
  SELECT x.status,x.payment_status,c.user_id INTO o FROM public.orders x JOIN public.customers c ON c.id=x.customer_id
    WHERE x.id=p_order AND EXISTS(SELECT 1 FROM public.order_items oi JOIN public.products p ON p.id=oi.product_id
      WHERE oi.order_id=x.id AND p.organization_id=org) FOR UPDATE OF x;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order unavailable.' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM public.order_items oi JOIN public.products p ON p.id=oi.product_id
    WHERE oi.order_id=p_order AND p.organization_id IS DISTINCT FROM org) THEN
    RAISE EXCEPTION 'Order cannot be restored.' USING ERRCODE='22023';
  END IF;
  IF p_actor IS NULL THEN
    IF o.status<>'awaiting_payment' OR o.payment_status<>'pending' THEN RAISE EXCEPTION 'Order cannot be restored.' USING ERRCODE='22023'; END IF;
  ELSIF o.user_id IS DISTINCT FROM p_actor AND NOT EXISTS (
    SELECT 1 FROM public.organization_memberships WHERE organization_id=org AND user_id=p_actor AND active AND role IN ('owner','staff','seller')
  ) THEN RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501';
  END IF;
  IF o.status NOT IN ('awaiting_payment','to_pack','processing','ready_to_ship') THEN
    RAISE EXCEPTION 'Order cannot be restored.' USING ERRCODE='22023';
  END IF;
  FOR i IN SELECT oi.id,oi.variant_id,oi.quantity,oi.product_id,p.seller_id FROM public.order_items oi
    JOIN public.products p ON p.id=oi.product_id WHERE oi.order_id=p_order AND p.organization_id=org
    ORDER BY oi.variant_id,oi.id
  LOOP
    PERFORM 1 FROM public.product_variants WHERE organization_id=org AND id=i.variant_id FOR UPDATE;
    SELECT coalesce(sum(quantity),0),coalesce(sum(quantity) FILTER (WHERE restored_at IS NOT NULL),0)
      INTO allocated,restored FROM public.inventory_lot_deductions WHERE organization_id=org AND order_item_id=i.id;
    IF allocated<>i.quantity OR restored<>0 THEN RAISE EXCEPTION 'Order cannot be restored.' USING ERRCODE='22023'; END IF;
    PERFORM set_config('jacoh.lot_write','true',true);
    FOR d IN SELECT * FROM public.inventory_lot_deductions WHERE organization_id=org AND order_item_id=i.id ORDER BY lot_id FOR UPDATE
    LOOP
      UPDATE public.inventory_lots SET remaining_qty=remaining_qty+d.quantity WHERE organization_id=org AND id=d.lot_id;
      UPDATE public.inventory_lot_deductions SET restored_at=now() WHERE organization_id=org AND id=d.id;
    END LOOP;
    PERFORM set_config('jacoh.lot_write','false',true);
    PERFORM public.jacoh_fifo_sync(i.variant_id);
    INSERT INTO public.stock_movements(organization_id,product_id,seller_id,actor_user_id,variant_id,movement_type,quantity_delta,reference_id)
    VALUES(org,i.product_id,i.seller_id,p_actor,i.variant_id,'cancel_return',i.quantity,p_order);
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.jacoh_adjust_stock(p_actor bigint,p_variant varchar,p_delta integer,p_cost numeric,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  v record; cost numeric; available bigint;
BEGIN
  PERFORM public.jacoh_stock_actor_role(p_actor);
  IF p_delta IS NULL OR p_delta=0 OR nullif(btrim(p_reason),'') IS NULL THEN
    RAISE EXCEPTION 'Enter a stock change and reason.' USING ERRCODE='22023';
  END IF;
  IF p_delta<0 THEN
    PERFORM public.jacoh_fifo_take(p_variant,-p_delta,'adjustment',NULL,gen_random_uuid(),p_actor,left(btrim(p_reason),64));
    RETURN;
  END IF;
  SELECT pv.stock,pv.product_id,p.seller_id INTO v FROM public.product_variants pv JOIN public.products p
    ON p.id=pv.product_id AND p.organization_id=pv.organization_id WHERE pv.organization_id=org AND pv.id=p_variant FOR UPDATE OF pv,p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product variant unavailable.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(sum(remaining_qty),0) INTO available FROM public.inventory_lots WHERE organization_id=org AND variant_id=p_variant;
  IF available<>v.stock THEN RAISE EXCEPTION 'Stock needs reconciliation. Please try again later.' USING ERRCODE='22023'; END IF;
  cost := p_cost;
  IF cost IS NULL THEN SELECT unit_cost INTO cost FROM public.inventory_lots WHERE organization_id=org AND variant_id=p_variant
    ORDER BY received_at DESC,created_at DESC,id DESC LIMIT 1; END IF;
  IF cost IS NULL OR cost<0 OR cost::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Enter a valid unit cost.' USING ERRCODE='22023'; END IF;
  PERFORM set_config('jacoh.lot_write','true',true);
  INSERT INTO public.inventory_lots(organization_id,variant_id,batch_code,source,received_at,initial_qty,remaining_qty,unit_cost)
  VALUES(org,p_variant,'ADJ-'||replace(gen_random_uuid()::text,'-',''),'adjustment',clock_timestamp(),p_delta,p_delta,cost);
  PERFORM set_config('jacoh.lot_write','false',true);
  PERFORM public.jacoh_fifo_sync(p_variant);
  INSERT INTO public.stock_movements(organization_id,product_id,seller_id,actor_user_id,variant_id,movement_type,quantity_delta,reference_id)
  VALUES(org,v.product_id,v.seller_id,p_actor,p_variant,'adjustment',p_delta,left(btrim(p_reason),64));
END;
$fn$;

-- Notifications are calculated from inventory; there was no notification write RPC.
CREATE OR REPLACE FUNCTION public.jacoh_fifo_notifications(p_actor bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534'; threshold integer; result jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE organization_id=org AND user_id=p_actor AND active AND role IN ('owner','staff','seller')) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501';
  END IF;
  SELECT (settings->'receipt'->>'lowStockThreshold')::integer INTO threshold FROM public.store_settings WHERE organization_id=org;
  SELECT coalesce(jsonb_agg(jsonb_build_object('productId',product_id,'productName',name,'variantId',id,'sku',sku,'color',color,'size',size,
    'remaining',stock,'status',status,'alertKey',id||':'||status||':'||stock) ORDER BY name,sku),'[]'::jsonb) INTO result
  FROM (SELECT v.*,p.name,CASE WHEN v.stock=0 THEN 'Out of Stock' WHEN sum(v.stock) OVER(PARTITION BY p.id)<=threshold THEN 'Low Stock' ELSE 'In Stock' END status
    FROM public.product_variants v JOIN public.products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE v.organization_id=org AND v.active=1 AND p.active=1) a WHERE status<>'In Stock';
  RETURN result;
END;
$fn$;

-- Keep the shared report view's columns and other organizations' calculations unchanged.
CREATE OR REPLACE VIEW public.jacoh_completed_sale_lines AS
SELECT 'online:'||o.id::text AS transaction_id,o.created_at,'Online'::text AS channel,o.payment_method,
  coalesce(nullif(o.courier_name::text,''),nullif(o.logistics_provider::text,''),'Not recorded') AS courier,
  oi.product_id::text AS product_id,oi.item_name AS product_name,coalesce(p.category,'Uncategorized') AS category,
  coalesce(nullif(oi.selected_size::text,''),'Not recorded') AS size,coalesce(nullif(oi.selected_color::text,''),'Not recorded') AS color,
  oi.quantity::bigint AS units_sold,
  CASE WHEN o.subtotal>0 THEN o.total::numeric*oi.unit_price::numeric*oi.quantity::numeric/o.subtotal::numeric ELSE oi.unit_price::numeric*oi.quantity::numeric END AS revenue,
  oi.unit_price::numeric*oi.quantity::numeric-CASE WHEN p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
    THEN coalesce(oi.fifo_cost_total,coalesce(p.cost_price,0)*oi.quantity) ELSE coalesce(p.cost_price,0)*oi.quantity END AS gross_profit
FROM public.orders o JOIN public.order_items oi ON oi.order_id=o.id LEFT JOIN public.products p ON p.id=oi.product_id
WHERE o.status='completed'
UNION ALL
SELECT 'walkin:'||s.id::text,s.created_at,'Walk-in'::text,s.payment_method,'Not applicable'::text,i.product_id::text,i.item_name,
  coalesce(p.category,'Uncategorized'),coalesce(nullif(i.selected_size::text,''),'Not recorded'),coalesce(nullif(i.selected_color::text,''),'Not recorded'),
  i.quantity::bigint,i.line_total::numeric-CASE WHEN s.subtotal>0 THEN s.discount::numeric*i.line_total::numeric/s.subtotal::numeric ELSE 0 END,
  i.line_total::numeric-CASE WHEN s.subtotal>0 THEN s.discount::numeric*i.line_total::numeric/s.subtotal::numeric ELSE 0 END-
    CASE WHEN p.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid THEN coalesce(i.fifo_cost_total,i.cost_price*i.quantity) ELSE i.cost_price*i.quantity END
FROM public.walk_in_sales s JOIN public.walk_in_sale_items i ON i.sale_id=s.id JOIN public.products p ON p.id=i.product_id;

REVOKE ALL ON FUNCTION public.jacoh_fifo_sync(varchar),public.jacoh_fifo_take(varchar,integer,text,bigint,uuid,bigint,text),
  public.jacoh_fifo_sale(text,bigint,bigint),public.jacoh_fifo_restore_order(varchar,bigint),
  public.jacoh_adjust_stock(bigint,varchar,integer,numeric,text),public.jacoh_fifo_notifications(bigint)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.jacoh_fifo_sale(text,bigint,bigint),public.jacoh_fifo_restore_order(varchar,bigint),
  public.jacoh_adjust_stock(bigint,varchar,integer,numeric,text),public.jacoh_fifo_notifications(bigint) TO service_role;
COMMIT;
