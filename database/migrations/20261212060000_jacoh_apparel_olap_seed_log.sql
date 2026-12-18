CREATE TABLE IF NOT EXISTS public.olap_seed_log (
  table_name text NOT NULL,
  row_id text NOT NULL,
  seeded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name,row_id)
);
ALTER TABLE public.olap_seed_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.olap_seed_log FROM anon, authenticated;