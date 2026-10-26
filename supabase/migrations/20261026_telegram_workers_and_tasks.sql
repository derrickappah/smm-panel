-- 20261026_telegram_workers_and_tasks.sql
-- Migration: Create tables and RPC for Telegram manual comment worker routing and accounting

-- 1. Table for registered Telegram workers
CREATE TABLE IF NOT EXISTS public.telegram_workers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_user_id BIGINT UNIQUE NOT NULL,
    telegram_username TEXT,
    first_name TEXT,
    last_name TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    total_comments_completed INT DEFAULT 0,
    total_orders_completed INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for quick lookups by telegram_user_id
CREATE INDEX IF NOT EXISTS idx_telegram_workers_user_id ON public.telegram_workers(telegram_user_id);
CREATE INDEX IF NOT EXISTS idx_telegram_workers_active ON public.telegram_workers(is_active);

-- 2. Table for recording individual worker tasks / completions
CREATE TABLE IF NOT EXISTS public.worker_order_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    worker_id UUID NOT NULL REFERENCES public.telegram_workers(id) ON DELETE CASCADE,
    telegram_user_id BIGINT NOT NULL,
    comments_done INT NOT NULL CHECK (comments_done > 0),
    status TEXT DEFAULT 'completed',
    proof_text TEXT,
    submitted_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_worker_order_tasks_order_id ON public.worker_order_tasks(order_id);
CREATE INDEX IF NOT EXISTS idx_worker_order_tasks_worker_id ON public.worker_order_tasks(worker_id);
CREATE INDEX IF NOT EXISTS idx_worker_order_tasks_user_id ON public.worker_order_tasks(telegram_user_id);

-- 3. Atomic RPC function to register or update worker on /start
CREATE OR REPLACE FUNCTION public.register_telegram_worker(
    p_telegram_user_id BIGINT,
    p_telegram_username TEXT,
    p_first_name TEXT,
    p_last_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_worker public.telegram_workers%ROWTYPE;
BEGIN
    INSERT INTO public.telegram_workers (
        telegram_user_id,
        telegram_username,
        first_name,
        last_name,
        is_active,
        updated_at
    )
    VALUES (
        p_telegram_user_id,
        p_telegram_username,
        p_first_name,
        p_last_name,
        TRUE,
        NOW()
    )
    ON CONFLICT (telegram_user_id) DO UPDATE SET
        telegram_username = EXCLUDED.telegram_username,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        is_active = TRUE,
        updated_at = NOW()
    RETURNING * INTO v_worker;

    RETURN jsonb_build_object(
        'success', TRUE,
        'worker_id', v_worker.id,
        'total_comments', v_worker.total_comments_completed,
        'total_orders', v_worker.total_orders_completed
    );
END;
$$;

-- 4. Atomic RPC to record worker comment completion and auto-complete order if quota reached
CREATE OR REPLACE FUNCTION public.record_worker_comment_completion(
    p_order_id TEXT,
    p_telegram_user_id BIGINT,
    p_comments_done INT,
    p_telegram_username TEXT DEFAULT NULL,
    p_first_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_worker_id UUID;
    v_order_record RECORD;
    v_total_done INT := 0;
    v_remaining INT := 0;
    v_is_completed BOOLEAN := FALSE;
BEGIN
    -- Check comments_done parameter
    IF p_comments_done <= 0 THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Comments count must be greater than zero');
    END IF;

    -- Get or create worker
    SELECT id INTO v_worker_id
    FROM public.telegram_workers
    WHERE telegram_user_id = p_telegram_user_id;

    IF v_worker_id IS NULL THEN
        INSERT INTO public.telegram_workers (
            telegram_user_id,
            telegram_username,
            first_name,
            is_active
        )
        VALUES (
            p_telegram_user_id,
            p_telegram_username,
            p_first_name,
            TRUE
        )
        RETURNING id INTO v_worker_id;
    END IF;

    -- Lock and inspect order
    SELECT id, quantity, status, service_name
    INTO v_order_record
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF v_order_record.id IS NULL THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Order not found');
    END IF;

    IF v_order_record.status = 'completed' THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Order is already fully completed');
    END IF;

    -- Sum current completed comments for this order
    SELECT COALESCE(SUM(comments_done), 0)
    INTO v_total_done
    FROM public.worker_order_tasks
    WHERE order_id = p_order_id;

    -- Calculate remaining
    v_remaining := GREATEST(0, v_order_record.quantity - v_total_done);
    IF v_remaining <= 0 THEN
        UPDATE public.orders
        SET status = 'completed', completed_at = NOW(), updated_at = NOW()
        WHERE id = p_order_id;

        RETURN jsonb_build_object('success', FALSE, 'error', 'Order quota already fulfilled');
    END IF;

    -- Don't allow logging more than remaining
    IF p_comments_done > v_remaining THEN
        p_comments_done := v_remaining;
    END IF;

    -- Insert worker task
    INSERT INTO public.worker_order_tasks (
        order_id,
        worker_id,
        telegram_user_id,
        comments_done,
        status,
        submitted_at
    )
    VALUES (
        p_order_id,
        v_worker_id,
        p_telegram_user_id,
        p_comments_done,
        'completed',
        NOW()
    );

    -- Update worker stats
    UPDATE public.telegram_workers
    SET 
        total_comments_completed = total_comments_completed + p_comments_done,
        total_orders_completed = total_orders_completed + 1,
        updated_at = NOW()
    WHERE id = v_worker_id;

    -- Re-check total completed for order
    v_total_done := v_total_done + p_comments_done;
    v_remaining := GREATEST(0, v_order_record.quantity - v_total_done);

    IF v_remaining = 0 THEN
        v_is_completed := TRUE;
        UPDATE public.orders
        SET 
            status = 'completed',
            completed_at = NOW(),
            updated_at = NOW()
        WHERE id = p_order_id;
    ELSE
        -- Ensure order status is processing
        UPDATE public.orders
        SET 
            status = 'processing',
            updated_at = NOW()
        WHERE id = p_order_id;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'order_id', p_order_id,
        'comments_recorded', p_comments_done,
        'total_comments_done', v_total_done,
        'order_quantity', v_order_record.quantity,
        'remaining', v_remaining,
        'order_completed', v_is_completed
    );
END;
$$;

-- RLS policies
ALTER TABLE public.telegram_workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_order_tasks ENABLE ROW LEVEL SECURITY;

DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service role full access on telegram_workers') THEN
        CREATE POLICY "Service role full access on telegram_workers"
            ON public.telegram_workers FOR ALL
            USING (auth.role() = 'service_role')
            WITH CHECK (auth.role() = 'service_role');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service role full access on worker_order_tasks') THEN
        CREATE POLICY "Service role full access on worker_order_tasks"
            ON public.worker_order_tasks FOR ALL
            USING (auth.role() = 'service_role')
            WITH CHECK (auth.role() = 'service_role');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Admins can view telegram_workers') THEN
        CREATE POLICY "Admins can view telegram_workers"
            ON public.telegram_workers FOR SELECT
            TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.profiles
                    WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Admins can view worker_order_tasks') THEN
        CREATE POLICY "Admins can view worker_order_tasks"
            ON public.worker_order_tasks FOR SELECT
            TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.profiles
                    WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
                )
            );
    END IF;
END $$;

-- 4. Add send_to_telegram column to promotion_packages table
ALTER TABLE public.promotion_packages 
ADD COLUMN IF NOT EXISTS send_to_telegram BOOLEAN DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_promotion_packages_send_to_telegram 
ON public.promotion_packages(send_to_telegram);

-- 5. RPC to get paginated active non-completed comment orders for Telegram workers (supports both services & promotion packages)
CREATE OR REPLACE FUNCTION public.get_active_telegram_orders(
    p_page INT DEFAULT 1,
    p_page_size INT DEFAULT 5
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_offset INT;
    v_total_count INT;
    v_orders JSONB;
BEGIN
    IF p_page < 1 THEN p_page := 1; END IF;
    IF p_page_size < 1 THEN p_page_size := 5; END IF;
    v_offset := (p_page - 1) * p_page_size;

    -- Total count of active comment orders not yet completed
    SELECT COUNT(*)
    INTO v_total_count
    FROM (
        SELECT o.id
        FROM public.orders o
        LEFT JOIN public.services s ON o.service_id = s.id
        LEFT JOIN public.promotion_packages pp ON o.promotion_package_id = pp.id
        LEFT JOIN public.worker_order_tasks wot ON o.id = wot.order_id
        WHERE o.status = 'processing'
          AND (
              s.send_to_telegram = TRUE 
              OR pp.send_to_telegram = TRUE
              OR s.service_type ILIKE '%comment%' 
              OR s.name ILIKE '%comment%' 
              OR pp.service_type ILIKE '%comment%' 
              OR pp.name ILIKE '%comment%' 
              OR o.service_name ILIKE '%comment%'
          )
        GROUP BY o.id, o.quantity
        HAVING COALESCE(SUM(wot.comments_done), 0) < o.quantity
    ) sub;

    -- Get paginated slice
    SELECT jsonb_agg(row_data)
    INTO v_orders
    FROM (
        SELECT 
            o.id,
            o.quantity,
            o.link,
            o.comments,
            o.created_at,
            COALESCE(s.name, pp.name, o.service_name, 'Comment Task') as service_title,
            COALESCE(s.platform, pp.platform, 'social') as platform,
            COALESCE(SUM(wot.comments_done), 0)::INT as comments_done,
            (o.quantity - COALESCE(SUM(wot.comments_done), 0))::INT as comments_remaining
        FROM public.orders o
        LEFT JOIN public.services s ON o.service_id = s.id
        LEFT JOIN public.promotion_packages pp ON o.promotion_package_id = pp.id
        LEFT JOIN public.worker_order_tasks wot ON o.id = wot.order_id
        WHERE o.status = 'processing'
          AND (
              s.send_to_telegram = TRUE 
              OR pp.send_to_telegram = TRUE
              OR s.service_type ILIKE '%comment%' 
              OR s.name ILIKE '%comment%' 
              OR pp.service_type ILIKE '%comment%' 
              OR pp.name ILIKE '%comment%' 
              OR o.service_name ILIKE '%comment%'
          )
        GROUP BY o.id, o.quantity, o.link, o.comments, o.created_at, s.name, pp.name, o.service_name, s.platform, pp.platform
        HAVING COALESCE(SUM(wot.comments_done), 0) < o.quantity
        ORDER BY o.created_at DESC
        LIMIT p_page_size OFFSET v_offset
    ) row_data;

    RETURN jsonb_build_object(
        'page', p_page,
        'page_size', p_page_size,
        'total_count', v_total_count,
        'total_pages', GREATEST(1, CEIL(v_total_count::NUMERIC / p_page_size)::INT),
        'orders', COALESCE(v_orders, '[]'::jsonb)
    );
END;
$$;

-- 6. RPC to override and mark order as completed immediately (bypassing comment prompts)
CREATE OR REPLACE FUNCTION public.override_worker_order_completion(
    p_order_id TEXT,
    p_telegram_user_id BIGINT,
    p_telegram_username TEXT DEFAULT NULL,
    p_first_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_worker_id UUID;
    v_order_record RECORD;
    v_total_done INT := 0;
    v_remaining INT := 0;
BEGIN
    -- Get or create worker
    SELECT id INTO v_worker_id
    FROM public.telegram_workers
    WHERE telegram_user_id = p_telegram_user_id;

    IF v_worker_id IS NULL THEN
        INSERT INTO public.telegram_workers (
            telegram_user_id,
            telegram_username,
            first_name,
            is_active
        )
        VALUES (
            p_telegram_user_id,
            p_telegram_username,
            p_first_name,
            TRUE
        )
        RETURNING id INTO v_worker_id;
    END IF;

    -- Lock and inspect order
    SELECT id, quantity, status, service_name
    INTO v_order_record
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF v_order_record.id IS NULL THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Order not found');
    END IF;

    IF v_order_record.status = 'completed' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'already_completed', TRUE,
            'order_id', p_order_id,
            'message', 'Order is already fully completed'
        );
    END IF;

    -- Sum current completed comments for this order
    SELECT COALESCE(SUM(comments_done), 0)
    INTO v_total_done
    FROM public.worker_order_tasks
    WHERE order_id = p_order_id;

    -- Calculate remaining
    v_remaining := GREATEST(0, v_order_record.quantity - v_total_done);

    -- If remaining > 0, record the task for this worker
    IF v_remaining > 0 THEN
        INSERT INTO public.worker_order_tasks (
            order_id,
            worker_id,
            telegram_user_id,
            comments_done,
            status,
            proof_text
        )
        VALUES (
            p_order_id,
            v_worker_id,
            p_telegram_user_id,
            v_remaining,
            'completed',
            'completed_override'
        );

        -- Update worker totals
        UPDATE public.telegram_workers
        SET
            total_comments_completed = total_comments_completed + v_remaining,
            total_orders_completed = total_orders_completed + 1,
            telegram_username = COALESCE(p_telegram_username, telegram_username),
            first_name = COALESCE(p_first_name, first_name),
            updated_at = NOW()
        WHERE id = v_worker_id;
    END IF;

    -- Mark order as completed
    UPDATE public.orders
    SET 
        status = 'completed',
        completed_at = NOW(),
        updated_at = NOW()
    WHERE id = p_order_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'already_completed', FALSE,
        'order_id', p_order_id,
        'comments_credited', v_remaining,
        'total_comments_done', v_order_record.quantity,
        'order_quantity', v_order_record.quantity,
        'order_completed', TRUE
    );
END;
$$;

-- 7. RPC to get orders routed to Telegram for the Admin Telegram Tasks page
CREATE OR REPLACE FUNCTION public.get_admin_telegram_tasks_orders(
    p_limit INT DEFAULT 200
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_results JSONB;
BEGIN
    SELECT jsonb_agg(row_data)
    INTO v_results
    FROM (
        SELECT 
            o.id,
            o.user_id,
            p.name as user_name,
            p.email as user_email,
            p.phone_number as user_phone,
            COALESCE(s.name, pp.name, o.service_name, 'Comment Service') as service_name,
            COALESCE(s.platform, pp.platform, 'social') as platform,
            o.link,
            o.quantity,
            o.status,
            o.comments,
            o.created_at,
            o.completed_at,
            COALESCE((SELECT SUM(wot.comments_done) FROM public.worker_order_tasks wot WHERE wot.order_id = o.id), 0)::INT as comments_done,
            GREATEST(0, o.quantity - COALESCE((SELECT SUM(wot.comments_done) FROM public.worker_order_tasks wot WHERE wot.order_id = o.id), 0))::INT as comments_remaining
        FROM public.orders o
        LEFT JOIN public.services s ON o.service_id = s.id
        LEFT JOIN public.promotion_packages pp ON o.promotion_package_id = pp.id
        LEFT JOIN public.profiles p ON o.user_id = p.id
        WHERE 
            s.send_to_telegram = TRUE 
            OR pp.send_to_telegram = TRUE 
            OR EXISTS (
                SELECT 1 FROM public.worker_order_tasks wot 
                WHERE wot.order_id = o.id
            )
        ORDER BY o.created_at DESC
        LIMIT p_limit
    ) row_data;

    RETURN COALESCE(v_results, '[]'::jsonb);
END;
$$;

-- 8. RPC to search orders by ID or target link for Telegram workers (optimized for high-scale tables)
CREATE OR REPLACE FUNCTION public.search_telegram_orders(
    p_query TEXT,
    p_limit INT DEFAULT 5
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_clean_query TEXT;
    v_search_pattern TEXT;
    v_is_id_search BOOLEAN := FALSE;
    v_results JSONB;
BEGIN
    IF p_query IS NULL OR TRIM(p_query) = '' THEN
        RETURN '[]'::jsonb;
    END IF;

    -- Clean query: trim whitespace and remove leading #
    v_clean_query := TRIM(p_query);
    IF v_clean_query LIKE '#%' THEN
        v_clean_query := SUBSTRING(v_clean_query FROM 2);
    END IF;

    -- Detect if it's an ID search (hex/UUID chars without slashes or dots)
    IF v_clean_query ~* '^[0-9a-f\-]{6,}$' AND v_clean_query NOT LIKE '%/%' AND v_clean_query NOT LIKE '%.%' THEN
        v_is_id_search := TRUE;
    ELSE
        -- For link searches, strip http://, https://, www., and trailing slashes for clean substring matching
        v_search_pattern := regexp_replace(v_clean_query, '^https?://(www\.)?', '', 'i');
        v_search_pattern := rtrim(v_search_pattern, '/');
    END IF;

    -- Use CTE to quickly find matching orders via GIN index in under 50ms
    SELECT jsonb_agg(row_data)
    INTO v_results
    FROM (
        WITH matched_orders AS (
            SELECT 
                o.id,
                o.quantity,
                o.status,
                o.link,
                o.comments,
                o.created_at,
                o.completed_at,
                o.service_id,
                o.promotion_package_id,
                o.service_name
            FROM public.orders o
            WHERE 
                CASE 
                    WHEN v_is_id_search THEN o.id ILIKE (v_clean_query || '%')
                    ELSE o.link ILIKE ('%' || v_search_pattern || '%')
                END
            ORDER BY o.created_at DESC
            LIMIT 50
        )
        SELECT 
            mo.id,
            mo.quantity,
            mo.status,
            mo.link,
            mo.comments,
            mo.created_at,
            mo.completed_at,
            COALESCE(s.name, pp.name, mo.service_name, 'Comment Task') as service_title,
            COALESCE(s.platform, pp.platform, 'social') as platform,
            COALESCE(SUM(wot.comments_done), 0)::INT as comments_done,
            GREATEST(0, mo.quantity - COALESCE(SUM(wot.comments_done), 0))::INT as comments_remaining
        FROM matched_orders mo
        LEFT JOIN public.services s ON mo.service_id = s.id
        LEFT JOIN public.promotion_packages pp ON mo.promotion_package_id = pp.id
        LEFT JOIN public.worker_order_tasks wot ON mo.id = wot.order_id
        WHERE 
            s.send_to_telegram = TRUE 
            OR pp.send_to_telegram = TRUE 
            OR EXISTS (SELECT 1 FROM public.worker_order_tasks wt WHERE wt.order_id = mo.id)
            OR s.service_type ILIKE '%comment%' 
            OR s.name ILIKE '%comment%' 
            OR pp.service_type ILIKE '%comment%' 
            OR pp.name ILIKE '%comment%' 
            OR mo.service_name ILIKE '%comment%'
        GROUP BY mo.id, mo.quantity, mo.status, mo.link, mo.comments, mo.created_at, mo.completed_at, s.name, pp.name, mo.service_name, s.platform, pp.platform
        ORDER BY mo.created_at DESC
        LIMIT p_limit
    ) row_data;

    RETURN COALESCE(v_results, '[]'::jsonb);
END;
$$;
