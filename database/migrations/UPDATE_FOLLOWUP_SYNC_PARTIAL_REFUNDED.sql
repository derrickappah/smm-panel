-- Support partial and refunded outcomes in sync_support_followups_on_order_status()
-- Only notifies orders submitted to speed_up or cancel (never ordinary orders, never refill/needs_review)

CREATE OR REPLACE FUNCTION sync_support_followups_on_order_status()
RETURNS TRIGGER AS $$
DECLARE
    v_item RECORD;
    v_admin_id UUID;
    v_new_status TEXT;
    v_notify_key TEXT;
    v_msg TEXT;
    v_display_id TEXT;
BEGIN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NEW;
    END IF;

    -- Ignore transitions between active statuses (pending <-> processing <-> in progress)
    IF LOWER(NEW.status) = 'completed' THEN
        v_new_status := 'Completed';
        v_notify_key := 'Completed';
    ELSIF LOWER(NEW.status) = 'partial' THEN
        v_new_status := 'Completed';
        v_notify_key := 'Partial';
    ELSIF LOWER(NEW.status) = 'refunded' THEN
        v_new_status := 'Cancelled';
        v_notify_key := 'Refunded';
    ELSIF LOWER(NEW.status) IN ('canceled', 'cancelled') THEN
        v_new_status := 'Cancelled';
        v_notify_key := 'Cancelled';
    ELSE
        RETURN NEW;
    END IF;

    SELECT id INTO v_admin_id FROM profiles WHERE role = 'admin' LIMIT 1;

    -- ONLY notify orders explicitly submitted to speed_up or cancel (never ordinary orders, never refill/needs_review)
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
            last_notified_status = v_notify_key
        WHERE id = v_item.id;

        IF v_item.conversation_id IS NOT NULL
           AND v_admin_id IS NOT NULL
           AND v_item.last_notified_status IS DISTINCT FROM v_notify_key THEN
            v_display_id := COALESCE(NULLIF(TRIM(v_item.provider_order_id), ''), v_item.order_id::text);
            IF v_notify_key = 'Completed' THEN
                v_msg := 'Order ' || v_display_id || ' has been completed.';
            ELSIF v_notify_key = 'Partial' THEN
                v_msg := 'Order ' || v_display_id || ' was partially completed and the remaining amount has been refunded to your wallet.';
            ELSIF v_notify_key = 'Refunded' THEN
                v_msg := 'Order ' || v_display_id || ' has been refunded to your wallet.';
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
