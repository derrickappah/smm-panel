-- Migration: 20261115_post_order_mandatory_videos.sql
-- Description: Add per-service, per-package, and global mandatory post-order video support with 90% watch tracking

-- 1. Add post-order mandatory video columns to services and promotion_packages
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS post_order_video_url TEXT,
  ADD COLUMN IF NOT EXISTS post_order_video_title TEXT,
  ADD COLUMN IF NOT EXISTS post_order_video_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.promotion_packages
  ADD COLUMN IF NOT EXISTS post_order_video_url TEXT,
  ADD COLUMN IF NOT EXISTS post_order_video_title TEXT,
  ADD COLUMN IF NOT EXISTS post_order_video_enabled BOOLEAN NOT NULL DEFAULT false;

-- 2. Create post_order_video_watches table (one watch requirement per placed order)
CREATE TABLE IF NOT EXISTS public.post_order_video_watches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
  promotion_package_id UUID REFERENCES public.promotion_packages(id) ON DELETE SET NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('service', 'package', 'global')),
  video_url TEXT NOT NULL,
  video_title TEXT,
  watched_seconds NUMERIC NOT NULL DEFAULT 0,
  duration_seconds NUMERIC,
  max_progress NUMERIC NOT NULL DEFAULT 0 CHECK (max_progress >= 0 AND max_progress <= 1),
  completed BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ,
  dismissed_on_error BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT post_order_video_watches_user_order_unique UNIQUE (user_id, order_id)
);

CREATE INDEX IF NOT EXISTS idx_post_order_video_watches_pending
  ON public.post_order_video_watches (user_id, completed, created_at DESC);

-- 3. Enable RLS
ALTER TABLE public.post_order_video_watches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own post order video watches" ON public.post_order_video_watches;
CREATE POLICY "Users can read own post order video watches"
  ON public.post_order_video_watches
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Service role full access to post order video watches" ON public.post_order_video_watches;
CREATE POLICY "Service role full access to post order video watches"
  ON public.post_order_video_watches
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT ON public.post_order_video_watches TO authenticated;
GRANT ALL ON public.post_order_video_watches TO service_role;

-- 4. RPC: Fetch pending mandatory post-order videos for the current user
CREATE OR REPLACE FUNCTION public.get_pending_post_order_videos()
RETURNS TABLE (
  id UUID,
  user_id UUID,
  order_id TEXT,
  service_id UUID,
  promotion_package_id UUID,
  source_type TEXT,
  video_url TEXT,
  video_title TEXT,
  watched_seconds NUMERIC,
  duration_seconds NUMERIC,
  max_progress NUMERIC,
  completed BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    w.id,
    w.user_id,
    w.order_id,
    w.service_id,
    w.promotion_package_id,
    w.source_type,
    w.video_url,
    w.video_title,
    w.watched_seconds,
    w.duration_seconds,
    w.max_progress,
    w.completed,
    w.created_at
  FROM public.post_order_video_watches w
  WHERE w.user_id = auth.uid()
    AND w.completed = false
  ORDER BY w.created_at DESC;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_pending_post_order_videos() TO authenticated, service_role;

-- 5. RPC: Update watch progress & auto-complete once >= 90% is reached
CREATE OR REPLACE FUNCTION public.update_post_order_video_progress(
  p_watch_id UUID,
  p_watched_seconds NUMERIC,
  p_duration_seconds NUMERIC
)
RETURNS TABLE (
  id UUID,
  order_id TEXT,
  watched_seconds NUMERIC,
  duration_seconds NUMERIC,
  max_progress NUMERIC,
  completed BOOLEAN,
  completed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row public.post_order_video_watches%ROWTYPE;
  v_duration NUMERIC;
  v_watched NUMERIC;
  v_progress NUMERIC;
  v_completed BOOLEAN;
  v_completed_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_row
  FROM public.post_order_video_watches w
  WHERE w.id = p_watch_id
    AND w.user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Post-order video watch record not found';
  END IF;

  v_duration := GREATEST(COALESCE(p_duration_seconds, 0), COALESCE(v_row.duration_seconds, 0));
  v_watched := GREATEST(
    COALESCE(v_row.watched_seconds, 0),
    LEAST(
      GREATEST(COALESCE(p_watched_seconds, 0), 0),
      CASE WHEN v_duration > 0 THEN v_duration ELSE 86400 END
    )
  );

  IF v_duration > 0 THEN
    v_progress := LEAST(1.0, GREATEST(COALESCE(v_row.max_progress, 0), v_watched / v_duration));
  ELSE
    v_progress := COALESCE(v_row.max_progress, 0);
  END IF;

  v_completed := v_row.completed OR (v_duration > 0 AND v_progress >= 0.90);
  v_completed_at := CASE
    WHEN v_row.completed THEN v_row.completed_at
    WHEN v_completed THEN now()
    ELSE NULL
  END;

  UPDATE public.post_order_video_watches w
  SET
    watched_seconds = v_watched,
    duration_seconds = CASE WHEN v_duration > 0 THEN v_duration ELSE w.duration_seconds END,
    max_progress = v_progress,
    completed = v_completed,
    completed_at = v_completed_at,
    updated_at = now()
  WHERE w.id = p_watch_id
  RETURNING
    w.id,
    w.order_id,
    w.watched_seconds,
    w.duration_seconds,
    w.max_progress,
    w.completed,
    w.completed_at
  INTO id, order_id, watched_seconds, duration_seconds, max_progress, completed, completed_at;

  RETURN NEXT;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.update_post_order_video_progress(UUID, NUMERIC, NUMERIC) TO authenticated, service_role;

-- 6. RPC: Emergency dismiss only when media fails to load after retry
CREATE OR REPLACE FUNCTION public.dismiss_failed_post_order_video(p_watch_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.post_order_video_watches
  SET
    completed = true,
    dismissed_on_error = true,
    completed_at = COALESCE(completed_at, now()),
    updated_at = now()
  WHERE id = p_watch_id
    AND user_id = auth.uid();

  RETURN FOUND;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.dismiss_failed_post_order_video(UUID) TO authenticated, service_role;

-- 7. Seed default global post-order video keys in app_settings
INSERT INTO public.app_settings (key, value, description)
VALUES
  ('post_order_global_video_enabled', 'false', 'Enable global mandatory post-order video fallback'),
  ('post_order_global_video_url', '', 'Direct video URL for global mandatory post-order video'),
  ('post_order_global_video_title', 'Important Order Instructions', 'Title shown on global mandatory post-order video modal')
ON CONFLICT (key) DO NOTHING;

-- 8. Refresh PostgREST schema cache so new columns & RPCs are immediately visible
NOTIFY pgrst, 'reload schema';
