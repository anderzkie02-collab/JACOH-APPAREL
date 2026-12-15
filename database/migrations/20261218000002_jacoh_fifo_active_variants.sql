BEGIN;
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
    WHERE i.id=p_item AND p.organization_id=org AND p.active=1 AND c.user_id=p_actor AND o.status IN ('to_pack','awaiting_payment')
      AND EXISTS(SELECT 1 FROM public.product_variants pv WHERE pv.id=i.variant_id AND pv.product_id=i.product_id AND pv.organization_id=org AND pv.active=1);
  ELSIF p_kind='walk_in' THEN
    SELECT i.variant_id,i.quantity::integer quantity,i.sale_id::text reference_id INTO v FROM public.walk_in_sale_items i
    JOIN public.walk_in_sales s ON s.id=i.sale_id JOIN public.products p ON p.id=i.product_id
    JOIN public.organization_memberships m ON m.organization_id=p.organization_id AND m.user_id=p_actor AND m.active
    WHERE i.id=p_item AND p.organization_id=org AND p.active=1 AND s.recorded_by=p_actor AND m.role IN ('owner','staff','seller')
      AND EXISTS(SELECT 1 FROM public.product_variants pv WHERE pv.id=i.variant_id AND pv.product_id=i.product_id AND pv.organization_id=org AND pv.active=1);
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

REVOKE ALL ON FUNCTION public.jacoh_fifo_sale(text,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.jacoh_fifo_sale(text,bigint,bigint) TO service_role;
COMMIT;
