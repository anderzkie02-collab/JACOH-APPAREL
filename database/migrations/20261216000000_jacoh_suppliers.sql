-- Prompt 1: supplier details and product links for JACOH APPAREL only.
-- Additive and safe for existing supplier/product rows.
BEGIN;

CREATE TABLE IF NOT EXISTS public.organization_memberships (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner', 'staff')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_memberships FROM PUBLIC, anon, authenticated;

-- Bootstrap only the two existing accounts verified for this organization.
-- Other accounts require an explicit membership assignment.
INSERT INTO public.organization_memberships (organization_id, user_id, role)
SELECT o.id, u.id, CASE WHEN u.account_type = 'owner' THEN 'owner' ELSE 'staff' END
  FROM public.organizations o
  JOIN public.users u ON (u.id = 7 AND u.account_type = 'owner')
                      OR (u.id = 8 AND u.account_type = 'seller')
 WHERE o.id = 'ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
   AND u.active = 1
ON CONFLICT (organization_id, user_id) DO NOTHING;

ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS contact_person varchar(120),
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS province varchar(120),
  ADD COLUMN IF NOT EXISTS province_code varchar(16),
  ADD COLUMN IF NOT EXISTS city varchar(120),
  ADD COLUMN IF NOT EXISTS city_code varchar(16),
  ADD COLUMN IF NOT EXISTS barangay varchar(120),
  ADD COLUMN IF NOT EXISTS barangay_code varchar(16),
  ADD COLUMN IF NOT EXISTS street_address varchar(180),
  ADD COLUMN IF NOT EXISTS postal_code varchar(16),
  ADD COLUMN IF NOT EXISTS inbound_courier varchar(100),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS supplier_id varchar(32);
CREATE INDEX IF NOT EXISTS idx_products_supplier_org
  ON public.products (organization_id, supplier_id);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_id_org_unique
  ON public.suppliers (id, organization_id);

-- Normalize only complete international mobile numbers that can be converted
-- mechanically to a valid Philippine 09 number. Invalid +63 rows stay unchanged.
UPDATE public.suppliers
   SET phone = '0' || substr(regexp_replace(phone, '[^0-9]', '', 'g'), 3)
 WHERE organization_id = 'ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
   AND regexp_replace(phone, '[^0-9]', '', 'g') ~ '^639[0-9]{9}$';

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_supplier_org_fkey' AND conrelid = 'public.products'::regclass) THEN
    ALTER TABLE public.products ADD CONSTRAINT products_supplier_org_fkey
      FOREIGN KEY (supplier_id, organization_id)
      REFERENCES public.suppliers (id, organization_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_jacoh_phone_check' AND conrelid = 'public.suppliers'::regclass) THEN
    ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_jacoh_phone_check
      CHECK (organization_id IS DISTINCT FROM 'ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid OR (phone IS NOT NULL AND phone ~ '^09[0-9]{9}$')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_jacoh_email_check' AND conrelid = 'public.suppliers'::regclass) THEN
    ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_jacoh_email_check
      CHECK (organization_id IS DISTINCT FROM 'ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid OR (email IS NOT NULL AND email ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_jacoh_required_details_check' AND conrelid = 'public.suppliers'::regclass) THEN
    ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_jacoh_required_details_check
      CHECK (organization_id IS DISTINCT FROM 'ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid OR
        (NULLIF(btrim(name), '') IS NOT NULL AND NULLIF(btrim(contact_person), '') IS NOT NULL AND
         NULLIF(btrim(province), '') IS NOT NULL AND NULLIF(btrim(city), '') IS NOT NULL AND
         NULLIF(btrim(barangay), '') IS NOT NULL AND NULLIF(btrim(street_address), '') IS NOT NULL AND
         NULLIF(btrim(address), '') IS NOT NULL AND NULLIF(btrim(inbound_courier), '') IS NOT NULL)) NOT VALID;
  END IF;
END;
$constraints$;

CREATE OR REPLACE FUNCTION public.jacoh_guard_supplier_details()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  v_courier_exists boolean;
BEGIN
  IF NEW.organization_id IS DISTINCT FROM v_org THEN
    RETURN NEW;
  END IF;
  IF current_setting('jacoh.supplier_write_authorized', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Supplier changes must be saved through the owner workflow.' USING ERRCODE = '42501';
  END IF;
  SELECT EXISTS (
    SELECT 1
      FROM public.store_settings ss,
           LATERAL jsonb_array_elements(COALESCE(ss.settings->'couriers', '[]'::jsonb)) AS courier(value)
     WHERE ss.organization_id = v_org
       AND lower(courier.value->>'name') = lower(NEW.inbound_courier)
  ) INTO v_courier_exists;
  IF NOT v_courier_exists THEN
    RAISE EXCEPTION 'Choose an inbound courier enabled in Store Settings.' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.jacoh_guard_supplier_details() FROM PUBLIC, anon, authenticated;
DO $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_jacoh_guard_supplier_details' AND tgrelid = 'public.suppliers'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_jacoh_guard_supplier_details
    BEFORE INSERT OR UPDATE ON public.suppliers
    FOR EACH ROW EXECUTE FUNCTION public.jacoh_guard_supplier_details();
  END IF;
END;
$trigger$;

CREATE OR REPLACE FUNCTION public.jacoh_require_product_supplier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  v_org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
BEGIN
  IF NEW.organization_id IS DISTINCT FROM v_org THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.supplier_id IS NULL THEN
    RAISE EXCEPTION 'Choose a supplier before saving this product.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.supplier_id IS NULL AND (
       NEW.sku IS DISTINCT FROM OLD.sku OR NEW.name IS DISTINCT FROM OLD.name OR
       NEW.description IS DISTINCT FROM OLD.description OR NEW.category IS DISTINCT FROM OLD.category OR
       NEW.color IS DISTINCT FROM OLD.color OR NEW.price IS DISTINCT FROM OLD.price OR
       NEW.cost_price IS DISTINCT FROM OLD.cost_price OR NEW.image IS DISTINCT FROM OLD.image OR
       (current_setting('jacoh.stock_sync_authorized', true) IS DISTINCT FROM 'true' AND
         (NEW.sizes IS DISTINCT FROM OLD.sizes OR NEW.colors IS DISTINCT FROM OLD.colors))
  ) THEN
    RAISE EXCEPTION 'Choose a supplier before saving this product.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.jacoh_require_product_supplier() FROM PUBLIC, anon, authenticated;
DO $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_jacoh_require_product_supplier' AND tgrelid = 'public.products'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_jacoh_require_product_supplier
    BEFORE INSERT OR UPDATE ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.jacoh_require_product_supplier();
  END IF;
END;
$trigger$;

CREATE OR REPLACE FUNCTION public.jacoh_save_supplier(p_actor_id bigint, p_supplier_id varchar, p_data jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_org constant uuid := 'ee005c04-c44b-4db4-9964-eb3c41bd1534';
  v_id varchar(32);
  v_address text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.organization_memberships m
      JOIN public.users u ON u.id = m.user_id
     WHERE m.organization_id = v_org AND m.user_id = p_actor_id
       AND m.role = 'owner' AND m.active AND u.account_type = 'owner' AND u.active = 1
  ) THEN
    RAISE EXCEPTION 'Owner access is required to manage suppliers.' USING ERRCODE = '42501';
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    RAISE EXCEPTION 'Enter the supplier details.' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(p_data->>'name'), '') IS NULL OR NULLIF(btrim(p_data->>'contactPerson'), '') IS NULL OR
     NULLIF(btrim(p_data->>'province'), '') IS NULL OR NULLIF(btrim(p_data->>'city'), '') IS NULL OR
     NULLIF(btrim(p_data->>'barangay'), '') IS NULL OR NULLIF(btrim(p_data->>'streetAddress'), '') IS NULL OR
     NULLIF(btrim(p_data->>'email'), '') IS NULL THEN
    RAISE EXCEPTION 'Complete the required supplier details.' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_data->>'phone', '') !~ '^09[0-9]{9}$' THEN
    RAISE EXCEPTION 'Enter an 11-digit phone number starting with 09.' USING ERRCODE = '22023';
  END IF;
  IF p_data->>'email' !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$' THEN
    RAISE EXCEPTION 'Enter a valid email address.' USING ERRCODE = '22023';
  END IF;
  IF p_data->>'inboundCourier' IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.store_settings ss,
         LATERAL jsonb_array_elements(COALESCE(ss.settings->'couriers', '[]'::jsonb)) AS courier(value)
     WHERE ss.organization_id = v_org
       AND lower(courier.value->>'name') = lower(p_data->>'inboundCourier')
  ) THEN
    RAISE EXCEPTION 'Choose an inbound courier enabled in Store Settings.' USING ERRCODE = '22023';
  END IF;
  v_address := concat_ws(', ', NULLIF(btrim(p_data->>'streetAddress'), ''),
    NULLIF(btrim(p_data->>'barangay'), ''), NULLIF(btrim(p_data->>'city'), ''),
    NULLIF(btrim(p_data->>'province'), ''), NULLIF(btrim(p_data->>'postalCode'), ''));
  PERFORM set_config('jacoh.supplier_write_authorized', 'true', true);
  IF p_supplier_id IS NULL THEN
    v_id := NULLIF(p_data->>'id', '');
    IF v_id IS NULL THEN RAISE EXCEPTION 'Supplier details are incomplete.' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.suppliers (
      id, organization_id, name, contact_person, phone, email, address,
      province, province_code, city, city_code, barangay, barangay_code,
      street_address, postal_code, inbound_courier, active, created_by
    ) VALUES (
      v_id, v_org, btrim(p_data->>'name'), btrim(p_data->>'contactPerson'),
      p_data->>'phone', lower(btrim(p_data->>'email')), v_address,
      btrim(p_data->>'province'), NULLIF(p_data->>'provinceCode', ''),
      btrim(p_data->>'city'), NULLIF(p_data->>'cityCode', ''),
      btrim(p_data->>'barangay'), NULLIF(p_data->>'barangayCode', ''),
      btrim(p_data->>'streetAddress'), NULLIF(btrim(p_data->>'postalCode'), ''),
      btrim(p_data->>'inboundCourier'), 1, p_actor_id
    );
  ELSE
    v_id := p_supplier_id;
    UPDATE public.suppliers
       SET name = btrim(p_data->>'name'), contact_person = btrim(p_data->>'contactPerson'),
           phone = p_data->>'phone', email = lower(btrim(p_data->>'email')), address = v_address,
           province = btrim(p_data->>'province'), province_code = NULLIF(p_data->>'provinceCode', ''),
           city = btrim(p_data->>'city'), city_code = NULLIF(p_data->>'cityCode', ''),
           barangay = btrim(p_data->>'barangay'), barangay_code = NULLIF(p_data->>'barangayCode', ''),
           street_address = btrim(p_data->>'streetAddress'), postal_code = NULLIF(btrim(p_data->>'postalCode'), ''),
           inbound_courier = btrim(p_data->>'inboundCourier')
     WHERE id = p_supplier_id AND organization_id = v_org;
    IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found.' USING ERRCODE = 'P0002'; END IF;
  END IF;
  PERFORM set_config('jacoh.supplier_write_authorized', 'false', true);
  RETURN jsonb_build_object('id', v_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.jacoh_save_supplier(bigint, varchar, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.jacoh_save_supplier(bigint, varchar, jsonb) TO service_role;

COMMIT;
