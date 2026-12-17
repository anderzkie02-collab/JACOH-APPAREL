BEGIN;
ALTER TABLE public.jacoh_refund_requests
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS photo_mime text,
  ADD COLUMN IF NOT EXISTS photo_data bytea;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.jacoh_refund_requests'::regclass AND conname='jacoh_refund_evidence_valid') THEN
    ALTER TABLE public.jacoh_refund_requests ADD CONSTRAINT jacoh_refund_evidence_valid CHECK (
      (category IS NULL AND photo_mime IS NULL AND photo_data IS NULL) OR
      (category IS NOT NULL AND category IN ('damaged','wrong_item','size_fit','not_as_described','other')
       AND photo_mime IS NOT NULL AND photo_mime IN ('image/jpeg','image/png','image/webp')
       AND photo_data IS NOT NULL AND octet_length(photo_data) BETWEEN 13 AND 3145728)
    );
  END IF;
END $$;

-- Existing requests remain reviewable; every new request requires evidence.
CREATE OR REPLACE FUNCTION public.jacoh_require_refund_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$ BEGIN
  IF NEW.organization_id='ee005c04-c44b-4db4-9964-eb3c41bd1534'::uuid
     AND (NEW.category IS NULL OR NEW.photo_mime IS NULL OR NEW.photo_data IS NULL) THEN
    RAISE EXCEPTION 'Refund category and product photo are required';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.jacoh_require_refund_evidence() FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.jacoh_refund_requests'::regclass AND tgname='jacoh_require_refund_evidence') THEN
    CREATE TRIGGER jacoh_require_refund_evidence BEFORE INSERT ON public.jacoh_refund_requests
      FOR EACH ROW EXECUTE FUNCTION public.jacoh_require_refund_evidence();
  END IF;
END $$;
COMMIT;
