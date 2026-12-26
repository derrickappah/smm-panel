-- Security & Business Logic Hardening for Lifetime Deposit Rewards
-- 1. Revoke PUBLIC/anon execute on RPCs
REVOKE ALL ON FUNCTION public.get_lifetime_reward_progress() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_lifetime_reward(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_lifetime_reward_progress() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_lifetime_reward(uuid) TO authenticated;

-- 2. Revoke direct write privileges on lifetime_reward_claims (only claim_lifetime_reward RPC may insert)
REVOKE INSERT, UPDATE, DELETE ON public.lifetime_reward_claims FROM PUBLIC, anon, authenticated;

-- 3. Prevent deleting a tier that already has claims (ON DELETE RESTRICT instead of CASCADE)
--    This preserves audit history and prevents delete-and-recreate re-claiming exploits.
ALTER TABLE public.lifetime_reward_claims
  DROP CONSTRAINT IF EXISTS lifetime_reward_claims_tier_id_fkey;

ALTER TABLE public.lifetime_reward_claims
  ADD CONSTRAINT lifetime_reward_claims_tier_id_fkey
  FOREIGN KEY (tier_id)
  REFERENCES public.lifetime_reward_tiers(id)
  ON DELETE RESTRICT;

-- 4. Harden get_lifetime_reward_progress() with strict deposit filters & banned-role block
CREATE OR REPLACE FUNCTION public.get_lifetime_reward_progress()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_role text;
  v_settings record;
  v_total_deposited numeric(12,2) := 0;
  v_tiers jsonb := '[]'::jsonb;
  v_unclaimed_count integer := 0;
  v_total_tiers integer := 0;
  v_claimed_tiers integer := 0;
  v_next_tier jsonb := NULL;
  v_amount_to_go numeric(12,2) := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('enabled', false, 'tiers', '[]'::jsonb);
  END IF;

  SELECT role INTO v_user_role
  FROM public.profiles
  WHERE id = v_user_id;

  SELECT is_enabled, starts_at, allowed_roles INTO v_settings
  FROM public.lifetime_reward_settings
  WHERE id = 1;

  IF NOT FOUND
     OR NOT v_settings.is_enabled
     OR v_user_role IS NULL
     OR v_user_role = 'banned'
     OR NOT (v_user_role = ANY(COALESCE(v_settings.allowed_roles, ARRAY[]::text[]))) THEN
    RETURN jsonb_build_object(
      'enabled', false,
      'starts_at', COALESCE(v_settings.starts_at, NOW()),
      'total_deposited', 0,
      'tiers', '[]'::jsonb,
      'unclaimed_count', 0,
      'all_claimed', false,
      'next_tier', NULL,
      'amount_to_go', 0
    );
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

  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'target_amount', t.target_amount,
        'reward_amount', t.reward_amount,
        'unlocked', (v_total_deposited >= t.target_amount),
        'claimed', (c.id IS NOT NULL),
        'claimed_at', c.claimed_at
      ) ORDER BY t.target_amount ASC
    ), '[]'::jsonb),
    COUNT(*),
    COUNT(*) FILTER (WHERE c.id IS NOT NULL),
    COUNT(*) FILTER (WHERE v_total_deposited >= t.target_amount AND c.id IS NULL)
  INTO v_tiers, v_total_tiers, v_claimed_tiers, v_unclaimed_count
  FROM public.lifetime_reward_tiers t
  LEFT JOIN public.lifetime_reward_claims c
    ON c.tier_id = t.id AND c.user_id = v_user_id
  WHERE t.is_active = true;

  SELECT jsonb_build_object(
    'id', t.id,
    'target_amount', t.target_amount,
    'reward_amount', t.reward_amount
  ),
  GREATEST(t.target_amount - v_total_deposited, 0)::numeric(12,2)
  INTO v_next_tier, v_amount_to_go
  FROM public.lifetime_reward_tiers t
  LEFT JOIN public.lifetime_reward_claims c
    ON c.tier_id = t.id AND c.user_id = v_user_id
  WHERE t.is_active = true
    AND c.id IS NULL
  ORDER BY t.target_amount ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'enabled', true,
    'starts_at', v_settings.starts_at,
    'total_deposited', v_total_deposited,
    'tiers', v_tiers,
    'unclaimed_count', v_unclaimed_count,
    'all_claimed', (v_total_tiers > 0 AND v_claimed_tiers = v_total_tiers),
    'next_tier', v_next_tier,
    'amount_to_go', COALESCE(v_amount_to_go, 0)
  );
END;
$$;

-- 5. Harden claim_lifetime_reward() with FOR UPDATE + FOR SHARE locks, banned block, and strict deposit filters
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

  -- Lock user profile row to serialize concurrent claim attempts
  SELECT role INTO v_user_role
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF v_user_role IS NULL
     OR v_user_role = 'banned'
     OR NOT (v_user_role = ANY(COALESCE(v_settings.allowed_roles, ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'Your account role is not eligible for lifetime rewards';
  END IF;

  -- Lock tier row in share mode so it cannot be modified mid-claim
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

  UPDATE public.profiles
  SET balance = COALESCE(balance, 0) + v_tier.reward_amount
  WHERE id = v_user_id
  RETURNING balance INTO v_new_balance;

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
