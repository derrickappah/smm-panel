-- =============================================================================
-- Migration: Track Admin Manual Processing Status on Orders
-- Adds admin_processed, admin_processed_at, admin_processed_by (referencing auth.users
-- so PostgREST orders -> profiles joins remain unambiguous), and admin_processed_by_name.
-- =============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS admin_processed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS admin_processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_processed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_processed_by_name TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_admin_processed_created
  ON public.orders (admin_processed, created_at DESC);

NOTIFY pgrst, 'reload schema';
