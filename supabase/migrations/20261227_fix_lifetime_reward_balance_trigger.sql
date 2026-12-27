-- Allow claim_lifetime_reward() SECURITY DEFINER RPC to credit profiles.balance
-- while keeping tr_validate_profile_update strictly blocking direct client balance/role edits.

CREATE OR REPLACE FUNCTION public.validate_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF (NEW.role IS DISTINCT FROM OLD.role) THEN
        IF (auth.role() IN ('authenticated', 'anon')) AND NOT (SELECT public.is_admin()) THEN
            RAISE EXCEPTION 'Security Violation: Direct modification of balance or role is forbidden.';
        END IF;
    END IF;

    IF (NEW.balance IS DISTINCT FROM OLD.balance) THEN
        IF (auth.role() IN ('authenticated', 'anon'))
           AND NOT (SELECT public.is_admin())
           AND COALESCE(current_setting('app.lifetime_reward_claim', true), '') <> 'true' THEN
            RAISE EXCEPTION 'Security Violation: Direct modification of balance or role is forbidden.';
        END IF;
    END IF;

    IF (NEW.api_key IS DISTINCT FROM OLD.api_key OR NEW.api_key_created_at IS DISTINCT FROM OLD.api_key_created_at) THEN
        IF auth.role() IN ('authenticated', 'anon') THEN
            RAISE EXCEPTION 'Security Violation: API keys can only be rotated via the server API.';
        END IF;
    END IF;

    IF (NEW.phone_number IS DISTINCT FROM OLD.phone_number AND NEW.phone_number IS NOT NULL AND TRIM(NEW.phone_number) != '') THEN
        IF EXISTS (
            SELECT 1 FROM public.profiles
            WHERE phone_number IS NOT NULL
              AND phone_number <> ''
              AND public.normalize_phone(phone_number) = public.normalize_phone(NEW.phone_number)
              AND id != NEW.id
        ) THEN
            RAISE EXCEPTION 'This phone number is already registered to another account.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_lifetime_reward(p_tier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_role text;
  v_settings record;
  v_tier record;
  v_total_deposited numeric(12,2) := 0;
  v_new_balance numeric(12,2);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_tier_id IS NULL THEN
    RAISE EXCEPTION 'Invalid reward tier';
  END IF;

  SELECT is_enabled, starts_at, allowed_roles INTO v_settings
  FROM public.lifetime_reward_settings
  WHERE id = 1;

  IF NOT FOUND OR NOT v_settings.is_enabled THEN
    RAISE EXCEPTION 'Lifetime rewards are currently disabled';
  END IF;

  SELECT role INTO v_user_role
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF v_user_role IS NULL
     OR v_user_role = 'banned'
     OR NOT (v_user_role = ANY(COALESCE(v_settings.allowed_roles, ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'Your account role is not eligible for lifetime rewards';
  END IF;

  SELECT id, target_amount, reward_amount, is_active
  INTO v_tier
  FROM public.lifetime_reward_tiers
  WHERE id = p_tier_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_tier.is_active THEN
    RAISE EXCEPTION 'Reward tier not found or inactive';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.lifetime_reward_claims
    WHERE user_id = v_user_id AND tier_id = p_tier_id
  ) THEN
    RAISE EXCEPTION 'Reward tier already claimed';
  END IF;

  SELECT COALESCE(SUM(amount), 0)::numeric(12,2)
  INTO v_total_deposited
  FROM public.transactions
  WHERE user_id = v_user_id
    AND type = 'deposit'
    AND status = 'approved'
    AND amount > 0
    AND COALESCE(deposit_method, '') <> 'ref_bonus'
    AND created_at >= v_settings.starts_at;

  IF v_total_deposited < v_tier.target_amount THEN
    RAISE EXCEPTION 'You need GH₵% more in deposits to unlock this reward',
      TRIM(TO_CHAR(v_tier.target_amount - v_total_deposited, 'FM999999990.00'));
  END IF;

  INSERT INTO public.lifetime_reward_claims (
    user_id, tier_id, target_amount_snapshot, reward_amount
  ) VALUES (
    v_user_id, v_tier.id, v_tier.target_amount, v_tier.reward_amount
  );

  -- Authorize this transaction-local balance credit for tr_validate_profile_update
  PERFORM set_config('app.lifetime_reward_claim', 'true', true);

  UPDATE public.profiles
  SET balance = COALESCE(balance, 0) + v_tier.reward_amount
  WHERE id = v_user_id
  RETURNING balance INTO v_new_balance;

  -- Immediately clear the flag
  PERFORM set_config('app.lifetime_reward_claim', '', true);

  INSERT INTO public.transactions (
    user_id,
    amount,
    type,
    status,
    description,
    created_at,
    updated_at
  ) VALUES (
    v_user_id,
    v_tier.reward_amount,
    'lifetime_reward',
    'approved',
    'Lifetime Deposit Reward (GH₵' || TRIM(TO_CHAR(v_tier.target_amount, 'FM999999990.##')) || ' milestone)',
    NOW(),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'tier_id', v_tier.id,
    'reward_amount', v_tier.reward_amount,
    'new_balance', v_new_balance,
    'message', 'GH₵' || TRIM(TO_CHAR(v_tier.reward_amount, 'FM999999990.##')) || ' bonus added to your balance!'
  );
END;
$$;
