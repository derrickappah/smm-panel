-- Lifetime Deposit Rewards System
-- Tracks cumulative approved deposits starting from a configurable launch timestamp (starts_at).
-- Users manually claim unlocked milestone bonuses into their wallet balance.

-- 1. Extend transactions_type_check to allow 'lifetime_reward'
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_type_check;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_type_check
  CHECK (type = ANY (ARRAY[
    'deposit'::text,
    'order'::text,
    'refund'::text,
    'referral_bonus'::text,
    'manual_adjustment'::text,
    'unknown'::text,
    'lifetime_reward'::text
  ]));

-- 2. Settings table (singleton row id = 1)
CREATE TABLE IF NOT EXISTS public.lifetime_reward_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  is_enabled boolean NOT NULL DEFAULT true,
  starts_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

INSERT INTO public.lifetime_reward_settings (id, is_enabled, starts_at)
VALUES (1, true, NOW())
ON CONFLICT (id) DO NOTHING;

-- 3. Milestone tiers table (starts empty; admin configures rules)
CREATE TABLE IF NOT EXISTS public.lifetime_reward_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_amount numeric(12,2) NOT NULL CHECK (target_amount > 0),
  reward_amount numeric(12,2) NOT NULL CHECK (reward_amount > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (target_amount)
);

-- 4. Claims ledger table (prevents double-claiming per user/tier)
CREATE TABLE IF NOT EXISTS public.lifetime_reward_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tier_id uuid NOT NULL REFERENCES public.lifetime_reward_tiers(id) ON DELETE CASCADE,
  target_amount_snapshot numeric(12,2) NOT NULL,
  reward_amount numeric(12,2) NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, tier_id)
);

CREATE INDEX IF NOT EXISTS idx_lifetime_reward_claims_user_id
  ON public.lifetime_reward_claims (user_id);

CREATE INDEX IF NOT EXISTS idx_lifetime_reward_claims_claimed_at
  ON public.lifetime_reward_claims (claimed_at DESC);

-- 5. Enable Row Level Security
ALTER TABLE public.lifetime_reward_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lifetime_reward_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lifetime_reward_claims ENABLE ROW LEVEL SECURITY;

-- Settings policies
DROP POLICY IF EXISTS "Authenticated users can view lifetime reward settings" ON public.lifetime_reward_settings;
CREATE POLICY "Authenticated users can view lifetime reward settings"
  ON public.lifetime_reward_settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Admins can manage lifetime reward settings" ON public.lifetime_reward_settings;
CREATE POLICY "Admins can manage lifetime reward settings"
  ON public.lifetime_reward_settings FOR ALL
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));

-- Tiers policies
DROP POLICY IF EXISTS "Authenticated users can view active lifetime reward tiers" ON public.lifetime_reward_tiers;
CREATE POLICY "Authenticated users can view active lifetime reward tiers"
  ON public.lifetime_reward_tiers FOR SELECT
  TO authenticated
  USING (is_active = true OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));

DROP POLICY IF EXISTS "Admins can manage lifetime reward tiers" ON public.lifetime_reward_tiers;
CREATE POLICY "Admins can manage lifetime reward tiers"
  ON public.lifetime_reward_tiers FOR ALL
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));

-- Claims policies
DROP POLICY IF EXISTS "Users can view own lifetime reward claims" ON public.lifetime_reward_claims;
CREATE POLICY "Users can view own lifetime reward claims"
  ON public.lifetime_reward_claims FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );

-- 6. RPC: get_lifetime_reward_progress()
CREATE OR REPLACE FUNCTION public.get_lifetime_reward_progress()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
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

  SELECT is_enabled, starts_at INTO v_settings
  FROM public.lifetime_reward_settings
  WHERE id = 1;

  IF NOT FOUND OR NOT v_settings.is_enabled THEN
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

  -- Sum all approved deposits on or after starts_at
  SELECT COALESCE(SUM(amount), 0)::numeric(12,2)
  INTO v_total_deposited
  FROM public.transactions
  WHERE user_id = v_user_id
    AND type = 'deposit'
    AND status = 'approved'
    AND created_at >= v_settings.starts_at;

  -- Build tier list ordered by target_amount ASC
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

  -- Find the next unreached (or next unclaimed) tier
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

GRANT EXECUTE ON FUNCTION public.get_lifetime_reward_progress() TO authenticated;

-- 7. RPC: claim_lifetime_reward(p_tier_id uuid)
CREATE OR REPLACE FUNCTION public.claim_lifetime_reward(p_tier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_settings record;
  v_tier record;
  v_total_deposited numeric(12,2) := 0;
  v_new_balance numeric(12,2);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT is_enabled, starts_at INTO v_settings
  FROM public.lifetime_reward_settings
  WHERE id = 1;

  IF NOT FOUND OR NOT v_settings.is_enabled THEN
    RAISE EXCEPTION 'Lifetime rewards are currently disabled';
  END IF;

  SELECT id, target_amount, reward_amount, is_active
  INTO v_tier
  FROM public.lifetime_reward_tiers
  WHERE id = p_tier_id;

  IF NOT FOUND OR NOT v_tier.is_active THEN
    RAISE EXCEPTION 'Reward tier not found or inactive';
  END IF;

  -- Lock user profile row to prevent race conditions
  PERFORM id FROM public.profiles WHERE id = v_user_id FOR UPDATE;

  -- Check if already claimed
  IF EXISTS (
    SELECT 1 FROM public.lifetime_reward_claims
    WHERE user_id = v_user_id AND tier_id = p_tier_id
  ) THEN
    RAISE EXCEPTION 'Reward tier already claimed';
  END IF;

  -- Calculate qualifying deposits since starts_at
  SELECT COALESCE(SUM(amount), 0)::numeric(12,2)
  INTO v_total_deposited
  FROM public.transactions
  WHERE user_id = v_user_id
    AND type = 'deposit'
    AND status = 'approved'
    AND created_at >= v_settings.starts_at;

  IF v_total_deposited < v_tier.target_amount THEN
    RAISE EXCEPTION 'You need GH₵% more in deposits to unlock this reward',
      TRIM(TO_CHAR(v_tier.target_amount - v_total_deposited, 'FM999999990.00'));
  END IF;

  -- Record claim
  INSERT INTO public.lifetime_reward_claims (
    user_id, tier_id, target_amount_snapshot, reward_amount
  ) VALUES (
    v_user_id, v_tier.id, v_tier.target_amount, v_tier.reward_amount
  );

  -- Credit user balance
  UPDATE public.profiles
  SET balance = COALESCE(balance, 0) + v_tier.reward_amount
  WHERE id = v_user_id
  RETURNING balance INTO v_new_balance;

  -- Record transaction ledger entry (type = 'lifetime_reward' so it never counts as a deposit)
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

GRANT EXECUTE ON FUNCTION public.claim_lifetime_reward(uuid) TO authenticated;
