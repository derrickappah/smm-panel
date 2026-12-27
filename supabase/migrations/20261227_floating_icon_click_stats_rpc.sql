-- Uncapped server-side aggregation for Floating Support & Reward Gift Icon Clicks
CREATE OR REPLACE FUNCTION public.get_floating_icon_click_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start_of_today timestamptz := date_trunc('day', NOW());
  v_seven_days_ago timestamptz := NOW() - interval '7 days';
  v_whatsapp_total bigint := 0;
  v_whatsapp_today bigint := 0;
  v_whatsapp_7d bigint := 0;
  v_telegram_total bigint := 0;
  v_telegram_today bigint := 0;
  v_telegram_7d bigint := 0;
  v_gift_total bigint := 0;
  v_gift_today bigint := 0;
  v_gift_7d bigint := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'whatsapp'),
    COUNT(*) FILTER (WHERE LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'whatsapp' AND created_at >= v_start_of_today),
    COUNT(*) FILTER (WHERE LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'whatsapp' AND created_at >= v_seven_days_ago),
    COUNT(*) FILTER (WHERE LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'telegram'),
    COUNT(*) FILTER (WHERE LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'telegram' AND created_at >= v_start_of_today),
    COUNT(*) FILTER (WHERE LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'telegram' AND created_at >= v_seven_days_ago),
    COUNT(*) FILTER (WHERE action_type = 'lifetime_reward_icon_click' OR LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'lifetime_reward_gift'),
    COUNT(*) FILTER (WHERE (action_type = 'lifetime_reward_icon_click' OR LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'lifetime_reward_gift') AND created_at >= v_start_of_today),
    COUNT(*) FILTER (WHERE (action_type = 'lifetime_reward_icon_click' OR LOWER(COALESCE(entity_id, metadata->>'icon', '')) = 'lifetime_reward_gift') AND created_at >= v_seven_days_ago)
  INTO
    v_whatsapp_total, v_whatsapp_today, v_whatsapp_7d,
    v_telegram_total, v_telegram_today, v_telegram_7d,
    v_gift_total, v_gift_today, v_gift_7d
  FROM public.activity_logs
  WHERE action_type IN ('support_icon_click', 'lifetime_reward_icon_click');

  RETURN jsonb_build_object(
    'total', v_whatsapp_total + v_telegram_total + v_gift_total,
    'whatsappTotal', v_whatsapp_total,
    'whatsappToday', v_whatsapp_today,
    'whatsapp7d', v_whatsapp_7d,
    'telegramTotal', v_telegram_total,
    'telegramToday', v_telegram_today,
    'telegram7d', v_telegram_7d,
    'giftTotal', v_gift_total,
    'giftToday', v_gift_today,
    'gift7d', v_gift_7d
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_floating_icon_click_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_floating_icon_click_stats() TO authenticated;
