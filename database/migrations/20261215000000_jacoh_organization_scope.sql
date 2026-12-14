-- Add a JACOH business organization and scope its catalog/inventory records.
-- Existing rows are preserved and assigned to JACOH APPAREL. Legacy application
-- inserts that omit organization_id continue to be scoped to this source store.

CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  slug varchar(64) NOT NULL UNIQUE,
  description text,
  website_url text,
  contact_email text,
  contact_phone text,
  address text,
  delivery_settings jsonb NOT NULL DEFAULT '{"couriers":[]}'::jsonb
    CHECK (jsonb_typeof(delivery_settings) = 'object'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organizations FROM anon, authenticated;
GRANT SELECT ON TABLE public.organizations TO service_role;

INSERT INTO public.organizations
  (name, slug, website_url, delivery_settings)
VALUES
  (
    'JACOH APPAREL',
    'jacoh-apparel',
    'https://jacoh.vercel.app',
    jsonb_build_object(
      'couriers',
      COALESCE(
        (SELECT settings->'couriers' FROM public.store_settings WHERE id = 1),
        '[]'::jsonb
      )
    )
  )
ON CONFLICT (slug) DO NOTHING;

CREATE TRIGGER trg_organizations_updated_at
BEFORE UPDATE ON public.organizations
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DO $organization_scope$
DECLARE
  table_name text;
  constraint_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'products',
    'product_variants',
    'suppliers',
    'stock_orders',
    'stock_order_items',
    'stock_receipts',
    'stock_movements',
    'store_settings'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS organization_id uuid',
      table_name
    );

    EXECUTE format(
      'UPDATE public.%I
       SET organization_id = (
         SELECT id FROM public.organizations WHERE slug = %L
       )
       WHERE organization_id IS NULL',
      table_name,
      'jacoh-apparel'
    );

    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN organization_id SET NOT NULL',
      table_name
    );

    constraint_name := table_name || '_organization_id_fkey';
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = to_regclass(format('public.%I', table_name))
        AND conname = constraint_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I
         ADD CONSTRAINT %I
         FOREIGN KEY (organization_id)
         REFERENCES public.organizations(id)
         ON DELETE RESTRICT',
        table_name,
        constraint_name
      );
    END IF;

    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (organization_id)',
      'idx_' || table_name || '_organization_id',
      table_name
    );
  END LOOP;
END;
$organization_scope$;

CREATE FUNCTION public.jacoh_default_organization_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.organization_id IS NULL THEN
    SELECT id
      INTO NEW.organization_id
      FROM public.organizations
     WHERE slug = 'jacoh-apparel';
  END IF;

  IF NEW.organization_id IS NULL THEN
    RAISE EXCEPTION 'JACOH APPAREL organization is not configured';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.jacoh_default_organization_id()
  FROM PUBLIC, anon, authenticated;

DO $organization_triggers$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'products',
    'product_variants',
    'suppliers',
    'stock_orders',
    'stock_order_items',
    'stock_receipts',
    'stock_movements',
    'store_settings'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgrelid = to_regclass(format('public.%I', table_name))
        AND tgname = 'trg_jacoh_default_organization_id'
        AND NOT tgisinternal
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER trg_jacoh_default_organization_id
         BEFORE INSERT ON public.%I
         FOR EACH ROW
         EXECUTE FUNCTION public.jacoh_default_organization_id()',
        table_name
      );
    END IF;
  END LOOP;
END;
$organization_triggers$;
