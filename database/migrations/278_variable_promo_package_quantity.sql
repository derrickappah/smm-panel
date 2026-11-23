-- =============================================================================
-- Migration 278: Variable Result Quantity Ranges on Promotion Packages & Orders
-- Mirrors supabase/migrations/20261123_variable_promo_package_quantity.sql
-- =============================================================================

ALTER TABLE public.promotion_packages
  ADD COLUMN IF NOT EXISTS quantity_max INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'promotion_packages_quantity_max_gt_quantity'
  ) THEN
    ALTER TABLE public.promotion_packages
      ADD CONSTRAINT promotion_packages_quantity_max_gt_quantity
      CHECK (quantity_max IS NULL OR quantity_max > quantity);
  END IF;
END $$;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS quantity_max INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_quantity_max_gt_quantity'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_quantity_max_gt_quantity
      CHECK (quantity_max IS NULL OR quantity_max > quantity);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
