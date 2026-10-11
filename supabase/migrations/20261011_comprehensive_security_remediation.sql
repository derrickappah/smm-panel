-- =====================================================================================
-- Migration: 20261011_comprehensive_security_remediation.sql
--
-- Comprehensive Security Hardening:
-- 1. Caller authorization checks on create_secure_combo_orders (prevents arbitrary balance deductions)
-- 2. Revoke public/authenticated EXECUTE on create_secure_order (restricts to service_role)
-- 3. Revoke public/authenticated EXECUTE on process_combo_builder_refund & enforce amount bounds
-- 4. Unique index on orders(idempotency_key) to eliminate double-order race conditions
-- 5. Strict retry count cap (< 3) and extended cooldown in lock_order_for_retry
-- =====================================================================================

-- 1. HARDEN create_secure_combo_orders
CREATE OR REPLACE FUNCTION create_secure_combo_orders(
    p_user_id UUID,
    p_service_id UUID,
    p_combo_name TEXT,
    p_link TEXT,
    p_total_cost NUMERIC,
    p_items JSONB,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
        ) RETURNING id INTO v_order_id;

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
$$;

-- 2. HARDEN create_secure_order & RESTRICT PRIVILEGES
CREATE OR REPLACE FUNCTION create_secure_order(
    p_user_id UUID,
    p_service_id UUID,
    p_package_id UUID,
    p_link TEXT,
    p_quantity INTEGER,
    p_total_cost NUMERIC,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_balance NUMERIC;
    v_order_id UUID;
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
    ) RETURNING id INTO v_order_id;

    -- Deduct balance
    UPDATE profiles SET balance = v_balance - p_total_cost WHERE id = p_user_id;

    RETURN jsonb_build_object(
        'success', true, 
        'order_id', v_order_id, 
        'new_balance', v_balance - p_total_cost
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'message', SQLERRM
    );
END;
$$;

-- Revoke execute on create_secure_order from public roles
REVOKE EXECUTE ON FUNCTION create_secure_order(UUID, UUID, UUID, TEXT, INTEGER, NUMERIC, TEXT) FROM authenticated, anon, public;
GRANT EXECUTE ON FUNCTION create_secure_order(UUID, UUID, UUID, TEXT, INTEGER, NUMERIC, TEXT) TO service_role;

-- 3. HARDEN process_combo_builder_refund & RESTRICT PRIVILEGES
CREATE OR REPLACE FUNCTION process_combo_builder_refund(
    p_parent_order_id UUID,
    p_child_order_id UUID DEFAULT NULL,
    p_refund_amount DECIMAL DEFAULT 0,
    p_refund_type TEXT DEFAULT 'partial',
    p_reason TEXT DEFAULT 'Combo sub-order cancellation'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_parent RECORD;
    v_user_id UUID;
    v_new_balance DECIMAL;
BEGIN
    -- Restrict to backend service_role only
    IF auth.role() <> 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: function is restricted to service_role');
    END IF;

    SELECT * INTO v_parent FROM combo_parent_orders WHERE id = p_parent_order_id FOR UPDATE;

    IF v_parent IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Combo parent order not found');
    END IF;

    v_user_id := v_parent.user_id;

    IF p_refund_amount <= 0 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Refund amount must be greater than zero');
    END IF;

    -- Enforce upper bound: refund cannot exceed original parent order total cost
    IF v_parent.total_cost IS NOT NULL AND p_refund_amount > v_parent.total_cost THEN
        RETURN jsonb_build_object('success', false, 'error', 'Refund amount cannot exceed parent order total cost');
    END IF;

    -- Update profile balance
    UPDATE profiles
    SET balance = balance + p_refund_amount
    WHERE id = v_user_id
    RETURNING balance INTO v_new_balance;

    -- Insert into transactions
    INSERT INTO transactions (user_id, amount, type, status, description, order_id, created_at, updated_at)
    VALUES (v_user_id, p_refund_amount, 'refund', 'approved', p_reason, NULL, NOW(), NOW());

    -- Log to combo_logs
    INSERT INTO combo_logs (parent_order_id, child_order_id, log_type, message, details, created_at)
    VALUES (
        p_parent_order_id,
        p_child_order_id,
        'refund',
        'Automatic refund of ₵' || p_refund_amount || ' credited to wallet',
        jsonb_build_object(
            'amount', p_refund_amount,
            'refund_type', p_refund_type,
            'reason', p_reason,
            'new_balance', v_new_balance
        ),
        NOW()
    );

    -- If full refund, update parent status to refunded
    IF p_refund_type = 'full' THEN
        UPDATE combo_parent_orders
        SET status = 'refunded',
            updated_at = NOW()
        WHERE id = p_parent_order_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'amount_refunded', p_refund_amount,
        'new_balance', v_new_balance,
        'type', p_refund_type
    );
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
        'success', false,
        'error', SQLERRM
    );
END;
$$;

-- Revoke execute on process_combo_builder_refund from public roles
REVOKE EXECUTE ON FUNCTION process_combo_builder_refund(UUID, UUID, DECIMAL, TEXT, TEXT) FROM authenticated, anon, public;
GRANT EXECUTE ON FUNCTION process_combo_builder_refund(UUID, UUID, DECIMAL, TEXT, TEXT) TO service_role;

-- 4. DATABASE IDEMPOTENCY KEY UNIQUE INDEX
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key_unique 
ON public.orders(idempotency_key) 
WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

-- 5. HARDEN lock_order_for_retry WITH RETRY CAP & COOLDOWN
CREATE OR REPLACE FUNCTION lock_order_for_retry(
    p_order_id TEXT,
    p_user_id TEXT DEFAULT NULL
)
RETURNS TABLE(
    success BOOLEAN,
    message TEXT,
    order_data JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
BEGIN
    -- Check order existence and ownership
    SELECT * INTO v_order FROM orders 
    WHERE id = p_order_id AND (p_user_id IS NULL OR user_id::text = p_user_id);

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Order not found or access denied'::TEXT, NULL::JSONB;
        RETURN;
    END IF;

    -- Disallow retrying orders that were already refunded, completed, or cancelled
    IF v_order.status IN ('refunded', 'refunds', 'completed', 'canceled', 'cancelled') THEN
        RETURN QUERY SELECT FALSE, ('Order cannot be retried with status: ' || v_order.status)::TEXT, row_to_json(v_order)::JSONB;
        RETURN;
    END IF;

    -- Enforce maximum retry limit (max 3 retries)
    IF COALESCE(v_order.manual_retry_count, 0) >= 3 THEN
        RETURN QUERY SELECT FALSE, 'Maximum retry limit reached (3 attempts). Please contact customer support.'::TEXT, row_to_json(v_order)::JSONB;
        RETURN;
    END IF;

    -- Enforce cooldown interval of 30 seconds
    IF v_order.last_checked_at IS NOT NULL AND v_order.last_checked_at > (NOW() - INTERVAL '30 seconds') THEN
        RETURN QUERY SELECT FALSE, 'Please wait at least 30 seconds between retry attempts'::TEXT, row_to_json(v_order)::JSONB;
        RETURN;
    END IF;

    -- Lock and increment retry count
    UPDATE orders
    SET 
        last_checked_at = NOW(),
        manual_retry_count = COALESCE(manual_retry_count, 0) + 1
    WHERE id = p_order_id
    AND (p_user_id IS NULL OR user_id::text = p_user_id)
    AND status IN ('submission_failed', 'pending')
    RETURNING * INTO v_order;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Order is already being retried or is in an invalid status'::TEXT, NULL::JSONB;
        RETURN;
    END IF;

    RETURN QUERY SELECT TRUE, 'Order locked for retry'::TEXT, row_to_json(v_order)::JSONB;
EXCEPTION
    WHEN OTHERS THEN
        RETURN QUERY SELECT FALSE, SQLERRM::TEXT, NULL::JSONB;
END;
$$;
