-- =============================================================================
-- Migration: Configurable Auto-Complete Orders (Per-Service & Per-Package)
-- Adds auto_complete_enabled & auto_complete_minutes on services & promotion_packages,
-- auto_complete_at on orders, atomic completion RPC, and 1-minute pg_cron sweep.
-- =============================================================================

-- 1. Add auto-complete configuration columns to services
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS auto_complete_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_complete_minutes NUMERIC(8,2) NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'services_auto_complete_minutes_positive'
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT services_auto_complete_minutes_positive
      CHECK (auto_complete_minutes > 0);
  END IF;
END $$;

-- 2. Add auto-complete configuration columns to promotion_packages
ALTER TABLE public.promotion_packages
  ADD COLUMN IF NOT EXISTS auto_complete_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_complete_minutes NUMERIC(8,2) NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'promotion_packages_auto_complete_minutes_positive'
  ) THEN
    ALTER TABLE public.promotion_packages
      ADD CONSTRAINT promotion_packages_auto_complete_minutes_positive
      CHECK (auto_complete_minutes > 0);
  END IF;
END $$;

-- 3. Add auto_complete_at deadline column + partial index to orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS auto_complete_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_auto_complete_due
  ON public.orders (auto_complete_at)
  WHERE auto_complete_at IS NOT NULL
    AND status IN ('pending', 'processing', 'in progress');

-- 4. Atomic background completion function
CREATE OR REPLACE FUNCTION public.complete_due_auto_complete_orders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_updated_count INTEGER := 0;
BEGIN
  WITH updated_rows AS (
    UPDATE public.orders
    SET
      status = 'completed',
      completed_at = COALESCE(completed_at, now()),
      last_status_check = now(),
      updated_at = now()
    WHERE auto_complete_at IS NOT NULL
      AND auto_complete_at <= now()
      AND status IN ('pending', 'processing', 'in progress')
    RETURNING id
  )
  SELECT COUNT(*) INTO v_updated_count FROM updated_rows;

  RETURN v_updated_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.complete_due_auto_complete_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_due_auto_complete_orders() TO service_role;

-- 5. Schedule 1-minute pg_cron job inside PostgreSQL (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'auto-complete-orders-every-minute') THEN
        PERFORM cron.unschedule('auto-complete-orders-every-minute');
      END IF;
      PERFORM cron.schedule(
        'auto-complete-orders-every-minute',
        '* * * * *',
        'SELECT public.complete_due_auto_complete_orders();'
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'Could not schedule pg_cron job automatically: %', SQLERRM;
    END;
  END IF;
END $$;

-- 6. Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
