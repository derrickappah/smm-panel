-- =============================================================================
-- Migration 277: Track Admin Manual Processing Status on Orders
-- Mirrors supabase/migrations/20261117_admin_processed_orders.sql
-- =============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS admin_processed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS admin_processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_processed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_processed_by_name TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_admin_processed_created
  ON public.orders (admin_processed, created_at DESC);

NOTIFY pgrst, 'reload schema';
