BEGIN;
CREATE INDEX IF NOT EXISTS jacoh_stock_alert_reads_alert_idx ON public.jacoh_stock_alert_reads(alert_id);
CREATE INDEX IF NOT EXISTS jacoh_stock_alert_reads_user_idx ON public.jacoh_stock_alert_reads(user_id);
COMMIT;
