-- =====================================================================================
-- Migration 275: Standard SMM v2 API Support
--
-- Adds:
--   1. profiles.api_key and profiles.api_key_created_at + unique partial index
--   2. api_service_id sequence + columns on services & promotion_packages (backfilled)
--   3. api_service_type, refill_enabled, cancel_enabled on services & promotion_packages
--   4. api_order_id sequence + column on orders + start_count, remains, runs, interval, api_order_params
--   5. public.order_refills table with sequential integer IDs and RLS policies
--   6. Updates create_secure_order & create_secure_combo_orders to return api_order_id
-- =====================================================================================

-- 1. User API Keys on profiles
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS api_key TEXT,
ADD COLUMN IF NOT EXISTS api_key_created_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_api_key
ON public.profiles(api_key)
WHERE api_key IS NOT NULL;

-- Protect api_key in validate_profile_update so direct client updates cannot spoof another user's key
CREATE OR REPLACE FUNCTION public.validate_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    -- Prevent non-admins from modifying balance or role directly
    IF (NEW.balance IS DISTINCT FROM OLD.balance OR NEW.role IS DISTINCT FROM OLD.role) THEN
        IF (auth.role() IN ('authenticated', 'anon')) AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Security Violation: Direct modification of balance or role is forbidden.';
        END IF;
    END IF;

    -- Prevent anon or unauthorized users from modifying api_key directly
    IF (NEW.api_key IS DISTINCT FROM OLD.api_key) THEN
        IF auth.role() = 'anon' OR (auth.role() = 'authenticated' AND auth.uid() <> OLD.id AND NOT public.is_admin()) THEN
            RAISE EXCEPTION 'Security Violation: Unauthorized modification of api_key.';
        END IF;
    END IF;

    -- Check phone number uniqueness if modified
    IF (NEW.phone_number IS DISTINCT FROM OLD.phone_number AND NEW.phone_number IS NOT NULL AND TRIM(NEW.phone_number) != '') THEN
        IF EXISTS (
            SELECT 1 FROM public.profiles
            WHERE public.normalize_phone(phone_number) = public.normalize_phone(NEW.phone_number)
              AND id != NEW.id
        ) THEN
            RAISE EXCEPTION 'This phone number is already registered to another account.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

-- 2. Sequential Integer Service IDs & Service Metadata
CREATE SEQUENCE IF NOT EXISTS public.api_service_id_seq START WITH 1;

ALTER TABLE public.services
ADD COLUMN IF NOT EXISTS api_service_id INTEGER DEFAULT nextval('public.api_service_id_seq'),
ADD COLUMN IF NOT EXISTS api_service_type TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS refill_enabled BOOLEAN DEFAULT true,
ADD COLUMN IF NOT EXISTS cancel_enabled BOOLEAN DEFAULT true;

ALTER TABLE public.promotion_packages
ADD COLUMN IF NOT EXISTS api_service_id INTEGER DEFAULT nextval('public.api_service_id_seq'),
ADD COLUMN IF NOT EXISTS api_service_type TEXT DEFAULT 'Package',
ADD COLUMN IF NOT EXISTS refill_enabled BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS cancel_enabled BOOLEAN DEFAULT true;

-- Backfill any null api_service_id on services and promotion_packages
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT id FROM public.services WHERE api_service_id IS NULL ORDER BY display_order ASC, created_at ASC LOOP
        UPDATE public.services SET api_service_id = nextval('public.api_service_id_seq') WHERE id = r.id;
    END LOOP;

    FOR r IN SELECT id FROM public.promotion_packages WHERE api_service_id IS NULL ORDER BY display_order ASC, created_at ASC LOOP
        UPDATE public.promotion_packages SET api_service_id = nextval('public.api_service_id_seq') WHERE id = r.id;
    END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_services_api_service_id
ON public.services(api_service_id)
WHERE api_service_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_promotion_packages_api_service_id
ON public.promotion_packages(api_service_id)
WHERE api_service_id IS NOT NULL;

-- 3. Sequential Integer Order IDs & Extended Order Columns on orders (metadata-only add to avoid rewriting 421k rows)
CREATE SEQUENCE IF NOT EXISTS public.api_order_id_seq START WITH 23501;

ALTER TABLE public.orders
ADD COLUMN IF NOT EXISTS api_order_id BIGINT,
ADD COLUMN IF NOT EXISTS start_count INTEGER,
ADD COLUMN IF NOT EXISTS remains INTEGER,
ADD COLUMN IF NOT EXISTS runs INTEGER,
ADD COLUMN IF NOT EXISTS interval INTEGER,
ADD COLUMN IF NOT EXISTS api_order_params JSONB;

ALTER TABLE public.orders
ALTER COLUMN api_order_id SET DEFAULT nextval('public.api_order_id_seq');

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_api_order_id
ON public.orders(api_order_id)
WHERE api_order_id IS NOT NULL;

-- 4. Order Refills Table
CREATE SEQUENCE IF NOT EXISTS public.order_refills_id_seq START WITH 1;

CREATE TABLE IF NOT EXISTS public.order_refills (
    id BIGINT PRIMARY KEY DEFAULT nextval('public.order_refills_id_seq'),
    order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    api_order_id BIGINT,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    provider TEXT,
    provider_order_id TEXT,
    provider_refill_id TEXT,
    status TEXT NOT NULL DEFAULT 'Pending',
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_refills_user_id ON public.order_refills(user_id);
CREATE INDEX IF NOT EXISTS idx_order_refills_order_id ON public.order_refills(order_id);

ALTER TABLE public.order_refills ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own order refills" ON public.order_refills;
CREATE POLICY "Users can view own order refills"
ON public.order_refills
FOR SELECT
TO authenticated
USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Admins can manage order refills" ON public.order_refills;
CREATE POLICY "Admins can manage order refills"
ON public.order_refills
FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

GRANT SELECT ON public.order_refills TO authenticated;
GRANT ALL ON public.order_refills TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.order_refills_id_seq TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.api_order_id_seq TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.api_service_id_seq TO authenticated, service_role;

-- 5. Update create_secure_order to return api_order_id alongside order_id
CREATE OR REPLACE FUNCTION public.create_secure_order(
    p_user_id uuid,
    p_service_id uuid,
    p_package_id uuid,
    p_link text,
    p_quantity integer,
    p_total_cost numeric,
    p_idempotency_key text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_balance NUMERIC;
    v_order_id UUID;
    v_api_order_id BIGINT;
BEGIN
    -- Assert caller authorization
    IF auth.role() <> 'service_role' AND auth.uid() <> p_user_id THEN
        RETURN jsonb_build_object('success', false, 'message', 'Unauthorized: caller does not match user_id');
    END IF;

    -- Atomic database-level idempotency verification
    IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
        IF EXISTS (SELECT 1 FROM orders WHERE idempotency_key = p_idempotency_key LIMIT 1) THEN
            RETURN jsonb_build_object('success', false, 'message', 'Duplicate order detected via idempotency key');
        END IF;
    END IF;

    -- Validate total cost
    IF p_total_cost <= 0 THEN
        RETURN jsonb_build_object('success', false, 'message', 'Invalid order cost');
    END IF;

    -- Lock user profile and verify balance
    SELECT balance INTO v_balance FROM profiles WHERE id = p_user_id FOR UPDATE;
    
    IF v_balance IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'User not found');
    END IF;

    IF v_balance < p_total_cost THEN
        RETURN jsonb_build_object('success', false, 'message', 'Insufficient balance');
    END IF;

    -- Create order in 'pending' status
    INSERT INTO orders (
        user_id,
        service_id,
        promotion_package_id,
        link,
        quantity,
        total_cost,
        status,
        idempotency_key,
        created_at,
        updated_at
    ) VALUES (
        p_user_id,
        p_service_id,
        p_package_id,
        p_link,
        p_quantity,
        p_total_cost,
        'pending',
        p_idempotency_key,
        NOW(),
        NOW()
    ) RETURNING id, api_order_id INTO v_order_id, v_api_order_id;

    -- Deduct balance
    UPDATE profiles SET balance = v_balance - p_total_cost WHERE id = p_user_id;

    RETURN jsonb_build_object(
        'success', true, 
        'order_id', v_order_id,
        'api_order_id', v_api_order_id,
        'new_balance', v_balance - p_total_cost
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'message', SQLERRM
    );
END;
$function$;

-- 6. Update create_secure_combo_orders to return api_order_id on each split order
CREATE OR REPLACE FUNCTION public.create_secure_combo_orders(
    p_user_id uuid,
    p_service_id uuid,
    p_combo_name text,
    p_link text,
    p_total_cost numeric,
    p_items jsonb,
    p_idempotency_key text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_balance NUMERIC;
    v_combo_group_id UUID := gen_random_uuid();
    v_item JSONB;
    v_item_idx INT := 0;
    v_item_cost NUMERIC;
    v_item_qty INT;
    v_item_type TEXT;
    v_item_service_name TEXT;
    v_item_provider TEXT;
    v_item_provider_service_id TEXT;
    v_order_id TEXT;
    v_api_order_id BIGINT;
    v_created_orders JSONB := '[]'::jsonb;
BEGIN
    -- 0. Caller Authorization Assertion
    IF auth.role() <> 'service_role' AND auth.uid() <> p_user_id THEN
        RETURN jsonb_build_object('success', false, 'message', 'Unauthorized: caller does not match user_id');
    END IF;

    -- 1. Check idempotency if provided
    IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
        IF EXISTS (SELECT 1 FROM orders WHERE idempotency_key = p_idempotency_key LIMIT 1) THEN
            RETURN jsonb_build_object('success', false, 'message', 'Duplicate order detected via idempotency key');
        END IF;
    END IF;

    -- 2. Validate total cost and items
    IF p_total_cost <= 0 THEN
        RETURN jsonb_build_object('success', false, 'message', 'Invalid order cost. Must be greater than zero.');
    END IF;

    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RETURN jsonb_build_object('success', false, 'message', 'No combo items provided');
    END IF;

    -- 3. Lock user profile and check balance
    SELECT balance INTO v_balance FROM profiles WHERE id = p_user_id FOR UPDATE;
    
    IF v_balance IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'User not found');
    END IF;

    IF v_balance < p_total_cost THEN
        RETURN jsonb_build_object('success', false, 'message', 'Insufficient balance');
    END IF;

    -- 4. Deduct total combo selling price from user balance
    UPDATE profiles SET balance = v_balance - p_total_cost WHERE id = p_user_id;

    -- 5. Insert individual split order rows in public.orders and corresponding transactions
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_item_idx := v_item_idx + 1;
        v_item_cost := (v_item->>'allocated_cost')::NUMERIC;
        v_item_qty := (v_item->>'quantity')::INT;
        v_item_type := COALESCE(v_item->>'service_type', 'Item ' || v_item_idx);
        v_item_service_name := COALESCE(p_combo_name, 'Combo') || ' (' || v_item_type || ')';
        v_item_provider := COALESCE(v_item->>'provider', '');
        v_item_provider_service_id := COALESCE(v_item->>'provider_service_id', '');

        INSERT INTO orders (
            user_id,
            service_id,
            link,
            quantity,
            total_cost,
            status,
            combo_id,
            combo_name,
            combo_item_name,
            service_name,
            is_combo,
            idempotency_key,
            created_at,
            updated_at
        ) VALUES (
            p_user_id,
            p_service_id,
            p_link,
            v_item_qty,
            v_item_cost,
            'pending',
            v_combo_group_id,
            p_combo_name,
            v_item_type,
            v_item_service_name,
            TRUE,
            CASE WHEN p_idempotency_key IS NOT NULL THEN p_idempotency_key || '-' || v_item_idx ELSE NULL END,
            NOW(),
            NOW()
        ) RETURNING id, api_order_id INTO v_order_id, v_api_order_id;

        -- Record transaction referencing this split order
        INSERT INTO transactions (
            user_id,
            type,
            amount,
            status,
            description,
            order_id,
            created_at,
            updated_at
        ) VALUES (
            p_user_id,
            'order',
            -v_item_cost,
            'approved',
            'Combo: ' || COALESCE(p_combo_name, 'Combo Service') || ' (' || v_item_type || ')',
            v_order_id,
            NOW(),
            NOW()
        );

        -- Append to created orders array
        v_created_orders := v_created_orders || jsonb_build_object(
            'id', v_order_id,
            'api_order_id', v_api_order_id,
            'item_index', v_item_idx,
            'service_type', v_item_type,
            'service_name', v_item_service_name,
            'quantity', v_item_qty,
            'allocated_cost', v_item_cost,
            'provider', v_item_provider,
            'provider_service_id', v_item_provider_service_id
        );
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'combo_id', v_combo_group_id,
        'new_balance', (v_balance - p_total_cost),
        'created_orders', v_created_orders
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'message', SQLERRM
    );
END;
$function$;
