BEGIN;
CREATE INDEX IF NOT EXISTS jacoh_deduction_lot_id ON public.inventory_lot_deductions(lot_id);
CREATE INDEX IF NOT EXISTS jacoh_deduction_variant_id ON public.inventory_lot_deductions(variant_id);
COMMIT;
