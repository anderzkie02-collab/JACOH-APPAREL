BEGIN;

-- The portal uses one organization-wide threshold and sums physical lots.
CREATE OR REPLACE VIEW public.jacoh_inventory_health
WITH (security_invoker=true) AS
WITH setting AS (
  SELECT coalesce((
    SELECT CASE WHEN (s.settings->'receipt'->>'lowStockThreshold') ~ '^[0-9]{1,9}$'
      THEN (s.settings->'receipt'->>'lowStockThreshold')::integer ELSE 5 END
    FROM public.store_settings s
    WHERE s.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid ORDER BY s.id LIMIT 1
  ),5) AS threshold
), lots AS (
  SELECT organization_id,variant_id,sum(remaining_qty)::bigint AS qty
  FROM public.inventory_lots
  WHERE organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
  GROUP BY organization_id,variant_id
)
SELECT v.organization_id,v.id AS variant_id,v.product_id,p.name AS product_name,p.category,p.image,
  v.sku,v.color,v.size,coalesce(l.qty,0)::bigint AS on_hand,setting.threshold,
  CASE WHEN coalesce(l.qty,0)=0 THEN 'Out of Stock'
       WHEN l.qty<=setting.threshold THEN 'Low Stock' ELSE 'In Stock' END AS state,
  p.supplier_id,s.name AS supplier_name,s.phone AS supplier_phone,s.inbound_courier,
  greatest(1::bigint,setting.threshold::bigint,3::bigint*setting.threshold-coalesce(l.qty,0)) AS suggested_qty
FROM public.product_variants v
JOIN public.products p ON p.id=v.product_id AND p.organization_id=v.organization_id
LEFT JOIN lots l ON l.variant_id=v.id AND l.organization_id=v.organization_id
LEFT JOIN public.suppliers s ON s.id=p.supplier_id AND s.organization_id=p.organization_id
CROSS JOIN setting
WHERE v.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid AND v.active=1 AND p.active=1;
REVOKE ALL ON public.jacoh_inventory_health FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.jacoh_inventory_health TO service_role;

CREATE TABLE IF NOT EXISTS public.jacoh_stock_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  variant_id varchar(32) NOT NULL REFERENCES public.product_variants(id),
  state text NOT NULL CHECK (state IN ('Low Stock','Out of Stock')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS jacoh_stock_alert_active
  ON public.jacoh_stock_alerts(organization_id,variant_id) WHERE cleared_at IS NULL;
CREATE INDEX IF NOT EXISTS jacoh_stock_alert_variant ON public.jacoh_stock_alerts(variant_id);
CREATE TABLE IF NOT EXISTS public.jacoh_stock_alert_reads (
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  alert_id uuid NOT NULL REFERENCES public.jacoh_stock_alerts(id),
  user_id bigint NOT NULL REFERENCES public.users(id),
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,alert_id,user_id)
);
ALTER TABLE public.jacoh_stock_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jacoh_stock_alert_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jacoh_stock_alerts,public.jacoh_stock_alert_reads FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.jacoh_stock_alerts,public.jacoh_stock_alert_reads TO service_role;

CREATE OR REPLACE FUNCTION public.jacoh_refresh_stock_alert(p_variant varchar) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  current_state text;
BEGIN
  PERFORM 1 FROM public.product_variants WHERE organization_id=org AND id=p_variant FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT state INTO current_state FROM public.jacoh_inventory_health
    WHERE organization_id=org AND variant_id=p_variant;
  IF current_state IS NULL OR current_state='In Stock' THEN
    UPDATE public.jacoh_stock_alerts SET cleared_at=now(),updated_at=now()
      WHERE organization_id=org AND variant_id=p_variant AND cleared_at IS NULL;
  ELSE
    INSERT INTO public.jacoh_stock_alerts(organization_id,variant_id,state)
      VALUES(org,p_variant,current_state)
    ON CONFLICT (organization_id,variant_id) WHERE cleared_at IS NULL
      DO UPDATE SET state=excluded.state,updated_at=now()
      WHERE public.jacoh_stock_alerts.state IS DISTINCT FROM excluded.state;
  END IF;
END;
$fn$;

-- Stock functions update the variant after changing its lots. The trigger
-- keeps one alert per low-stock episode, including a change to out of stock.
CREATE OR REPLACE FUNCTION public.jacoh_stock_alert_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  IF NEW.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid THEN
    PERFORM public.jacoh_refresh_stock_alert(NEW.id);
  END IF;
  RETURN NEW;
END;
$fn$;
DO $trigger$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.product_variants'::regclass AND tgname='jacoh_stock_alert_change') THEN
    CREATE TRIGGER jacoh_stock_alert_change AFTER INSERT OR UPDATE OF stock,active ON public.product_variants
      FOR EACH ROW EXECUTE FUNCTION public.jacoh_stock_alert_trigger();
  END IF;
END;
$trigger$;

CREATE OR REPLACE FUNCTION public.jacoh_stock_alert_settings_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v record;
BEGIN
  IF NEW.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
     AND NEW.settings->'receipt' ? 'lowStockThreshold'
     AND (jsonb_typeof(NEW.settings->'receipt'->'lowStockThreshold') IS DISTINCT FROM 'number'
       OR (NEW.settings->'receipt'->>'lowStockThreshold') !~ '^[0-9]{1,9}$') THEN
    RAISE EXCEPTION 'Enter a whole-number stock threshold.' USING ERRCODE='22023';
  END IF;
  IF NEW.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
     AND (TG_OP='INSERT' OR NEW.settings->'receipt'->>'lowStockThreshold' IS DISTINCT FROM OLD.settings->'receipt'->>'lowStockThreshold') THEN
    FOR v IN SELECT id FROM public.product_variants WHERE organization_id=NEW.organization_id ORDER BY id LOOP
      PERFORM public.jacoh_refresh_stock_alert(v.id);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$fn$;
DO $trigger$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.store_settings'::regclass AND tgname='jacoh_stock_alert_settings') THEN
    CREATE TRIGGER jacoh_stock_alert_settings AFTER INSERT OR UPDATE OF settings ON public.store_settings
      FOR EACH ROW EXECUTE FUNCTION public.jacoh_stock_alert_settings_trigger();
  END IF;
END;
$trigger$;

CREATE OR REPLACE FUNCTION public.jacoh_stock_alert_product_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v record;
BEGIN
  IF NEW.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid AND NEW.active IS DISTINCT FROM OLD.active THEN
    FOR v IN SELECT id FROM public.product_variants WHERE organization_id=NEW.organization_id AND product_id=NEW.id ORDER BY id LOOP
      PERFORM public.jacoh_refresh_stock_alert(v.id);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$fn$;
DO $trigger$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.products'::regclass AND tgname='jacoh_stock_alert_product') THEN
    CREATE TRIGGER jacoh_stock_alert_product AFTER UPDATE OF active ON public.products
      FOR EACH ROW EXECUTE FUNCTION public.jacoh_stock_alert_product_trigger();
  END IF;
END;
$trigger$;

CREATE OR REPLACE FUNCTION public.jacoh_mark_stock_alerts_read(p_actor bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id
    WHERE m.organization_id=org AND m.user_id=p_actor AND m.active AND u.active=1 AND m.role IN ('owner','staff','seller')) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.jacoh_stock_alert_reads(organization_id,alert_id,user_id)
    SELECT org,id,p_actor FROM public.jacoh_stock_alerts WHERE organization_id=org AND cleared_at IS NULL
    ON CONFLICT DO NOTHING;
END;
$fn$;

-- Keep the earlier preview's notification interface compatible.
CREATE OR REPLACE FUNCTION public.jacoh_fifo_notifications(p_actor bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534'; result jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id
    WHERE m.organization_id=org AND m.user_id=p_actor AND m.active AND u.active=1 AND m.role IN ('owner','staff','seller')) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('productId',h.product_id,'productName',h.product_name,
    'variantId',h.variant_id,'sku',h.sku,'color',h.color,'size',h.size,'remaining',h.on_hand,
    'status',h.state,'alertKey',a.id,'supplier',h.supplier_name,'phone',h.supplier_phone,
    'read',EXISTS(SELECT 1 FROM public.jacoh_stock_alert_reads r
      WHERE r.organization_id=org AND r.alert_id=a.id AND r.user_id=p_actor))
    ORDER BY a.created_at DESC,a.id),'[]'::jsonb) INTO result
  FROM public.jacoh_stock_alerts a JOIN public.jacoh_inventory_health h
    ON h.organization_id=a.organization_id AND h.variant_id=a.variant_id
  WHERE a.organization_id=org AND a.cleared_at IS NULL AND h.state<>'In Stock';
  RETURN result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.jacoh_refresh_stock_alert(varchar),public.jacoh_stock_alert_trigger(),
  public.jacoh_stock_alert_settings_trigger(),public.jacoh_stock_alert_product_trigger(),
  public.jacoh_mark_stock_alerts_read(bigint),public.jacoh_fifo_notifications(bigint)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.jacoh_mark_stock_alerts_read(bigint),public.jacoh_fifo_notifications(bigint) TO service_role;

-- Establish alerts for current low and out-of-stock variants without changing stock.
DO $init$
DECLARE v record;
BEGIN
  FOR v IN SELECT id FROM public.product_variants
    WHERE organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid ORDER BY id LOOP
    PERFORM public.jacoh_refresh_stock_alert(v.id);
  END LOOP;
END;
$init$;
COMMIT;
