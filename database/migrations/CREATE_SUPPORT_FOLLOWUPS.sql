-- Support Follow-Up Complaint Queue Schema
-- Applied to Tech Master Supabase project

-- 1. Custom admin-managed tabs (no code/scripts needed)
CREATE TABLE IF NOT EXISTS support_followup_tabs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
    display_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Complaint queue items
CREATE TABLE IF NOT EXISTS support_followups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
    order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
    provider_slug TEXT,
    provider_order_id TEXT,
    service_id UUID REFERENCES services(id) ON DELETE SET NULL,
    service_name TEXT,
    complaint_type TEXT NOT NULL CHECK (complaint_type IN ('speed_up', 'cancel', 'refill', 'deposit', 'needs_review')),
    custom_tab_id UUID REFERENCES support_followup_tabs(id) ON DELETE SET NULL,
    user_message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Sent', 'Completed', 'Cancelled', 'Rejected')),
    rejection_reason TEXT,
    last_notified_status TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Service-level tri-state refill override (NULL = Auto from name, TRUE = Force Yes, FALSE = Force No)
ALTER TABLE services
ADD COLUMN IF NOT EXISTS ai_refill_override BOOLEAN DEFAULT NULL;

-- Indexes for fast admin queries & duplicate prevention
CREATE INDEX IF NOT EXISTS idx_support_followups_status_provider
ON support_followups (status, provider_slug, complaint_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_followups_order_open
ON support_followups (order_id)
WHERE status IN ('Pending', 'Sent');

CREATE UNIQUE INDEX IF NOT EXISTS uq_support_followups_open_order_type
ON support_followups (order_id, complaint_type)
WHERE order_id IS NOT NULL AND status IN ('Pending', 'Sent');

-- 4. Admin-only RLS
ALTER TABLE support_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_followup_tabs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage support_followups" ON support_followups;
CREATE POLICY "Admins manage support_followups"
    ON support_followups FOR ALL
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins manage support_followup_tabs" ON support_followup_tabs;
CREATE POLICY "Admins manage support_followup_tabs"
    ON support_followup_tabs FOR ALL
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- 5. Auto-complete / auto-cancel open Speed Up & Cancel follow-ups when order status changes
CREATE OR REPLACE FUNCTION sync_support_followups_on_order_status()
RETURNS TRIGGER AS $$
DECLARE
    v_item RECORD;
    v_admin_id UUID;
    v_new_status TEXT;
    v_msg TEXT;
    v_display_id TEXT;
BEGIN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NEW;
    END IF;

    IF NEW.status = 'completed' THEN
        v_new_status := 'Completed';
    ELSIF NEW.status IN ('canceled', 'cancelled', 'refunded') THEN
        v_new_status := 'Cancelled';
    ELSE
        RETURN NEW;
    END IF;

    SELECT id INTO v_admin_id FROM profiles WHERE role = 'admin' LIMIT 1;

    -- Only auto-finalize speed_up and cancel items (NOT refill, since order was already completed)
    FOR v_item IN
        SELECT id, conversation_id, provider_order_id, order_id, complaint_type, last_notified_status
        FROM support_followups
        WHERE order_id = NEW.id
          AND complaint_type IN ('speed_up', 'cancel')
          AND status IN ('Pending', 'Sent')
    LOOP
        UPDATE support_followups
        SET status = v_new_status,
            resolved_at = NOW(),
            updated_at = NOW(),
            last_notified_status = v_new_status
        WHERE id = v_item.id;

        IF v_item.conversation_id IS NOT NULL
           AND v_admin_id IS NOT NULL
           AND v_item.last_notified_status IS DISTINCT FROM v_new_status THEN
            v_display_id := COALESCE(NULLIF(TRIM(v_item.provider_order_id), ''), v_item.order_id::text);
            IF v_new_status = 'Completed' THEN
                v_msg := 'Order ' || v_display_id || ' has been completed.';
            ELSE
                v_msg := 'Order ' || v_display_id || ' has been cancelled.';
            END IF;

            INSERT INTO messages (conversation_id, sender_id, sender_role, content, is_ai_generated)
            VALUES (v_item.conversation_id, v_admin_id, 'admin', v_msg, TRUE);

            UPDATE conversations
            SET last_message_at = NOW(), updated_at = NOW()
            WHERE id = v_item.conversation_id;
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS sync_support_followups_on_order_status_trigger ON orders;
CREATE TRIGGER sync_support_followups_on_order_status_trigger
    AFTER UPDATE OF status ON orders
    FOR EACH ROW
    EXECUTE FUNCTION sync_support_followups_on_order_status();
