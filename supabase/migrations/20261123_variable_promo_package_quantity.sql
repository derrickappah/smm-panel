-- =============================================================================
-- Migration: Variable Result Quantity Ranges on Promotion Packages & Orders
-- Adds nullable quantity_max INTEGER to promotion_packages and orders so promo
-- packages can advertise variable delivery ranges (e.g. 1,000 - 4,000) while
-- keeping quantity as the base/minimum quantity and fixed package price.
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
