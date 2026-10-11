-- ==============================================================================
-- MIGRATION: 248_customer_targeting_sms_system.sql
-- DESCRIPTION: BoostUpGH Customer Intelligence, Segmentation & SMS Marketing System
-- LOCATION: /admin/marketing
-- SAFETY: Strictly ADDITIVE. No existing tables, columns, or triggers are modified.
-- ==============================================================================

-- 1. CONFIGURATION TABLE
CREATE TABLE IF NOT EXISTS public.tg_config (
    key VARCHAR(64) PRIMARY KEY,
    value TEXT NOT NULL,
    description TEXT,
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed default configuration
INSERT INTO public.tg_config (key, value, description) VALUES
    ('ACTIVE_WINDOW_DAYS', '14', 'Window in days to determine recent activity'),
    ('FREQ_DEPOSITOR_MIN', '3', 'Minimum successful deposits in 90 days for frequent depositor'),
    ('REPEAT_BUYER_MIN', '3', 'Minimum successful orders in 90 days for repeat buyer'),
    ('MIN_DEPOSITS_FOR_PERSONAL_GAP', '4', 'Minimum deposits required to compute user-specific median gap'),
    ('OVERDUE_RATIO', '2.0', 'Multiplier of typical interval beyond which a user is overdue'),
    ('DORMANT_DAYS', '30', 'Days of zero activity to classify as dormant/inactive'),
    ('COOLDOWN_DAYS', '7', 'Minimum days between marketing messages to a single recipient'),
    ('SUFFICIENCY_FACTOR', '1.0', 'Multiplier of expected order cost to consider balance sufficient'),
    ('SMS_UNIT_PRICE_GHS', '0.00', 'Cost in GHS per 160-char SMS segment (0 = unconfigured)'),
    ('DEFAULT_HOLDOUT_PCT', '10', 'Default holdout group percentage (10% to 20%)'),
    ('SMALL_AUDIENCE_HOLDOUT_PCT', '20', 'Holdout percentage for audiences under threshold'),
    ('SMALL_AUDIENCE_THRESHOLD', '3000', 'Audience size below which 20% holdout applies')
ON CONFLICT (key) DO UPDATE 
SET description = EXCLUDED.description;

-- 2. SUPPRESSION LIST (OPT-OUTS, COMPLAINTS, BOUNCES)
CREATE TABLE IF NOT EXISTS public.tg_suppression (
    id BIGSERIAL PRIMARY KEY,
    phone_e164 VARCHAR(32) NOT NULL UNIQUE,
    reason VARCHAR(32) NOT NULL DEFAULT 'opt_out', -- opt_out, complaint, invalid, bounced, manual
    source VARCHAR(32) NOT NULL DEFAULT 'admin',   -- admin, sms_stop, support, import
    notes TEXT,
    added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    added_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_tg_suppression_phone ON public.tg_suppression(phone_e164);

-- 3. AUDIT LOG FOR MARKETING ACTIONS
CREATE TABLE IF NOT EXISTS public.tg_audit_log (
    id BIGSERIAL PRIMARY KEY,
    actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    action VARCHAR(64) NOT NULL,
    entity VARCHAR(64) NOT NULL,
    entity_id TEXT,
    details JSONB DEFAULT '{}'::jsonb,
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_tg_audit_log_created ON public.tg_audit_log(created_at DESC);

-- 4. MATERIALIZED CUSTOMER FEATURES SNAPSHOT
CREATE TABLE IF NOT EXISTS public.tg_customer_features_daily (
    snapshot_date DATE NOT NULL,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    phone_e164 VARCHAR(32),
    raw_phone TEXT,
    verified_balance NUMERIC NOT NULL DEFAULT 0.00,
    balance_state VARCHAR(24) NOT NULL DEFAULT 'ZERO', -- ZERO, LOW, SUFFICIENT_FOR_USUAL, UNKNOWN
    expected_order_cost NUMERIC DEFAULT 0.00,
    days_of_cover NUMERIC,
    
    -- Deposits
    deposits_lifetime INT DEFAULT 0,
    deposits_90d INT DEFAULT 0,
    total_deposit_amount NUMERIC DEFAULT 0.00,
    last_deposit_at TIMESTAMPTZ,
    last_deposit_amount NUMERIC,
    median_deposit_gap_days NUMERIC,
    overdue_ratio NUMERIC,
    
    -- Orders
    orders_lifetime INT DEFAULT 0,
    orders_90d INT DEFAULT 0,
    total_spend NUMERIC DEFAULT 0.00,
    last_order_at TIMESTAMPTZ,
    last_order_amount NUMERIC,
    order_overdue_ratio NUMERIC,
    
    -- Engagement
    active_days_14 INT DEFAULT 0,
    last_active_at TIMESTAMPTZ,
    
    -- Payment attempts
    attempts_unresolved INT DEFAULT 0,
    attempts_abandoned_30d INT DEFAULT 0,
    
    -- Shortfall inference
    target_service_id UUID,
    target_service_name TEXT,
    target_confidence VARCHAR(16) DEFAULT 'none', -- high, medium, low, none
    target_price NUMERIC,
    shortfall NUMERIC DEFAULT 0.00,
    
    -- Segments & Priority
    primary_segment INT NOT NULL DEFAULT 11,
    segment_tags INT[] DEFAULT ARRAY[]::INT[],
    priority_category VARCHAR(24) DEFAULT 'insufficient_data', -- high, medium, low, insufficient_data
    selection_reason TEXT,
    is_eligible BOOLEAN DEFAULT TRUE,
    ineligibility_reasons TEXT[] DEFAULT ARRAY[]::TEXT[],
    
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (snapshot_date, user_id)
);

CREATE INDEX IF NOT EXISTS ix_tg_features_segment ON public.tg_customer_features_daily(snapshot_date, primary_segment);
CREATE INDEX IF NOT EXISTS ix_tg_features_balance ON public.tg_customer_features_daily(snapshot_date, verified_balance);
CREATE INDEX IF NOT EXISTS ix_tg_features_priority ON public.tg_customer_features_daily(snapshot_date, priority_category);
CREATE INDEX IF NOT EXISTS ix_tg_features_phone ON public.tg_customer_features_daily(phone_e164);

-- 5. CAMPAIGNS TABLE
CREATE TABLE IF NOT EXISTS public.tg_campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    objective VARCHAR(32) NOT NULL DEFAULT 'deposit', -- deposit, order, winback, custom
    segment_codes INT[] NOT NULL,
    filters JSONB DEFAULT '{}'::jsonb,
    message_template TEXT NOT NULL,
    message_hash VARCHAR(64),
    status VARCHAR(24) NOT NULL DEFAULT 'draft', -- draft, frozen, exported, closed
    deposit_window_days INT NOT NULL DEFAULT 7,
    order_window_days INT NOT NULL DEFAULT 14,
    holdout_pct INT NOT NULL DEFAULT 10,
    sms_unit_price NUMERIC DEFAULT 0.00,
    
    total_eligible INT DEFAULT 0,
    treatment_count INT DEFAULT 0,
    holdout_count INT DEFAULT 0,
    
    snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
    exported_at TIMESTAMPTZ,
    exported_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    valid_until TIMESTAMPTZ,
    
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. CAMPAIGN RECIPIENTS (TREATMENT VS HOLDOUT)
CREATE TABLE IF NOT EXISTS public.tg_campaign_recipients (
    id BIGSERIAL PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES public.tg_campaigns(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    phone_e164 VARCHAR(32) NOT NULL,
    person_key VARCHAR(32) NOT NULL, -- Deduplication key (normalized phone)
    arm VARCHAR(16) NOT NULL,         -- 'treatment' or 'holdout'
    segment_primary INT NOT NULL,
    priority_category VARCHAR(24),
    balance_at_selection NUMERIC NOT NULL,
    selection_reason TEXT,
    rendered_message TEXT,
    
    recheck_status VARCHAR(24) DEFAULT 'valid', -- valid, excluded_new_deposit, excluded_opt_out, excluded_balance_change
    excluded_reason TEXT,
    exported_in_csv BOOLEAN DEFAULT FALSE,
    dlr_status VARCHAR(24) DEFAULT 'unreported', -- sent, delivered, failed, unreported
    dlr_at TIMESTAMPTZ,
    
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_tg_campaign_recipient UNIQUE (campaign_id, person_key)
);

CREATE INDEX IF NOT EXISTS ix_tg_recipients_camp_arm ON public.tg_campaign_recipients(campaign_id, arm);
CREATE INDEX IF NOT EXISTS ix_tg_recipients_user ON public.tg_campaign_recipients(user_id);

-- 7. CAMPAIGN OUTCOMES & INCREMENTAL MEASUREMENT
CREATE TABLE IF NOT EXISTS public.tg_campaign_outcomes (
    campaign_id UUID PRIMARY KEY REFERENCES public.tg_campaigns(id) ON DELETE CASCADE,
    computed_at TIMESTAMPTZ DEFAULT NOW(),
    treatment_recipients INT DEFAULT 0,
    holdout_recipients INT DEFAULT 0,
    
    treatment_depositors INT DEFAULT 0,
    holdout_depositors INT DEFAULT 0,
    treatment_deposit_rate NUMERIC DEFAULT 0.00,
    holdout_deposit_rate NUMERIC DEFAULT 0.00,
    incremental_depositors NUMERIC DEFAULT 0.00,
    
    treatment_deposit_total NUMERIC DEFAULT 0.00,
    holdout_deposit_total NUMERIC DEFAULT 0.00,
    treatment_orders_count INT DEFAULT 0,
    holdout_orders_count INT DEFAULT 0,
    treatment_order_spend NUMERIC DEFAULT 0.00,
    holdout_order_spend NUMERIC DEFAULT 0.00,
    
    estimated_sms_cost NUMERIC DEFAULT 0.00,
    incremental_margin NUMERIC DEFAULT 0.00,
    incremental_roi NUMERIC DEFAULT 0.00,
    confidence_95_low NUMERIC,
    confidence_95_high NUMERIC
);

-- ==============================================================================
-- HELPER FUNCTIONS & RPCS
-- ==============================================================================

-- Normalizes Ghanaian & International phone numbers to E.164 (+233XXXXXXXXX)
CREATE OR REPLACE FUNCTION public.tg_normalize_phone(p_raw TEXT)
RETURNS TEXT
IMMUTABLE
AS $$
DECLARE
    v_clean TEXT;
BEGIN
    IF p_raw IS NULL OR TRIM(p_raw) = '' THEN
        RETURN NULL;
    END IF;
    -- Remove non-digits
    v_clean := regexp_replace(p_raw, '\D', '', 'g');
    
    -- Handle Ghanaian formats
    IF v_clean ~ '^0[235][0-9]{8}$' THEN
        RETURN '+233' || substr(v_clean, 2);
    ELSIF v_clean ~ '^233[235][0-9]{8}$' THEN
        RETURN '+' || v_clean;
    ELSIF v_clean ~ '^[235][0-9]{8}$' THEN
        RETURN '+233' || v_clean;
    ELSIF length(v_clean) >= 10 THEN
        -- International format with at least 10 digits
        RETURN '+' || v_clean;
    ELSE
        RETURN NULL; -- Invalid length
    END IF;
END;
$$ LANGUAGE plpgsql;

-- Set-based feature computation RPC for 100k+ users
CREATE OR REPLACE FUNCTION public.tg_refresh_customer_features(p_snapshot_date DATE DEFAULT CURRENT_DATE)
RETURNS JSON
SECURITY DEFINER
AS $$
DECLARE
    v_count INT := 0;
    v_active_days INT := 14;
    v_freq_dep_min INT := 3;
    v_repeat_buy_min INT := 3;
    v_overdue_ratio NUMERIC := 2.0;
    v_dormant_days INT := 30;
BEGIN
    -- Read configs
    SELECT COALESCE(value::INT, 14) INTO v_active_days FROM public.tg_config WHERE key = 'ACTIVE_WINDOW_DAYS';
    SELECT COALESCE(value::INT, 3) INTO v_freq_dep_min FROM public.tg_config WHERE key = 'FREQ_DEPOSITOR_MIN';
    SELECT COALESCE(value::INT, 3) INTO v_repeat_buy_min FROM public.tg_config WHERE key = 'REPEAT_BUYER_MIN';
    SELECT COALESCE(value::NUMERIC, 2.0) INTO v_overdue_ratio FROM public.tg_config WHERE key = 'OVERDUE_RATIO';
    SELECT COALESCE(value::INT, 30) INTO v_dormant_days FROM public.tg_config WHERE key = 'DORMANT_DAYS';

    -- Build snapshot into tg_customer_features_daily
    INSERT INTO public.tg_customer_features_daily (
        snapshot_date,
        user_id,
        phone_e164,
        raw_phone,
        verified_balance,
        balance_state,
        expected_order_cost,
        days_of_cover,
        deposits_lifetime,
        deposits_90d,
        total_deposit_amount,
        last_deposit_at,
        last_deposit_amount,
        median_deposit_gap_days,
        overdue_ratio,
        orders_lifetime,
        orders_90d,
        total_spend,
        last_order_at,
        last_order_amount,
        order_overdue_ratio,
        active_days_14,
        last_active_at,
        attempts_unresolved,
        attempts_abandoned_30d,
        target_service_id,
        target_service_name,
        target_confidence,
        target_price,
        shortfall,
        primary_segment,
        segment_tags,
        priority_category,
        selection_reason,
        is_eligible,
        ineligibility_reasons,
        updated_at
    )
    WITH dep_stats AS (
        SELECT 
            t.user_id,
            COUNT(*) FILTER (WHERE t.status = 'approved') as dep_count,
            COUNT(*) FILTER (WHERE t.status = 'approved' AND t.created_at >= NOW() - INTERVAL '90 days') as dep_90d,
            COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'approved'), 0) as dep_total,
            MAX(t.created_at) FILTER (WHERE t.status = 'approved') as last_dep_at,
            (ARRAY_AGG(t.amount ORDER BY t.created_at DESC) FILTER (WHERE t.status = 'approved'))[1] as last_dep_amt,
            COUNT(*) FILTER (WHERE t.status = 'pending') as unresolved_count,
            COUNT(*) FILTER (WHERE t.status IN ('rejected', 'expired') AND t.created_at >= NOW() - INTERVAL '30 days') as abandoned_30d
        FROM public.transactions t
        WHERE t.type = 'deposit'
        GROUP BY t.user_id
    ),
    ord_stats AS (
        SELECT 
            o.user_id,
            COUNT(*) as ord_count,
            COUNT(*) FILTER (WHERE o.created_at >= NOW() - INTERVAL '90 days') as ord_90d,
            COALESCE(SUM(o.total_cost), 0) as ord_total_spend,
            MAX(o.created_at) as last_ord_at,
            (ARRAY_AGG(o.total_cost ORDER BY o.created_at DESC))[1] as last_ord_amt,
            COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY o.total_cost), 15.00) as expected_cost,
            (ARRAY_AGG(o.service_id ORDER BY o.created_at DESC))[1] as last_service_id
        FROM public.orders o
        GROUP BY o.user_id
    ),
    active_stats AS (
        SELECT 
            al.user_id,
            COUNT(DISTINCT al.created_at::date) as active_days_14,
            MAX(al.created_at) as last_active_log
        FROM public.activity_logs al
        WHERE al.created_at >= NOW() - INTERVAL '14 days'
          AND al.user_id IS NOT NULL
        GROUP BY al.user_id
    ),
    base_users AS (
        SELECT 
            p.id as user_id,
            p.phone_number as raw_phone,
            public.tg_normalize_phone(p.phone_number) as phone_e164,
            COALESCE(p.balance, 0.00) as verified_balance,
            p.role,
            p.created_at as registered_at,
            GREATEST(p.last_seen_at, act.last_active_log, ord.last_ord_at, dep.last_dep_at) as effective_last_active,
            COALESCE(dep.dep_count, 0) as dep_count,
            COALESCE(dep.dep_90d, 0) as dep_90d,
            COALESCE(dep.dep_total, 0) as dep_total,
            dep.last_dep_at,
            dep.last_dep_amt,
            COALESCE(dep.unresolved_count, 0) as unresolved_count,
            COALESCE(dep.abandoned_30d, 0) as abandoned_30d,
            COALESCE(ord.ord_count, 0) as ord_count,
            COALESCE(ord.ord_90d, 0) as ord_90d,
            COALESCE(ord.ord_total_spend, 0) as ord_total_spend,
            ord.last_ord_at,
            ord.last_ord_amt,
            COALESCE(ord.expected_cost, 15.00) as expected_cost,
            ord.last_service_id,
            COALESCE(act.active_days_14, CASE WHEN p.last_seen_at >= NOW() - INTERVAL '14 days' THEN 1 ELSE 0 END) as active_days_14,
            sup.id IS NOT NULL as is_suppressed,
            ban.user_id IS NOT NULL as is_banned
        FROM public.profiles p
        LEFT JOIN dep_stats dep ON dep.user_id = p.id
        LEFT JOIN ord_stats ord ON ord.user_id = p.id
        LEFT JOIN active_stats act ON act.user_id = p.id
        LEFT JOIN public.tg_suppression sup ON sup.phone_e164 = public.tg_normalize_phone(p.phone_number)
        LEFT JOIN public.banned_users ban ON ban.user_id = p.id
    ),
    classified AS (
        SELECT 
            b.*,
            -- Balance state
            CASE 
                WHEN b.verified_balance = 0 THEN 'ZERO'
                WHEN b.verified_balance > 0 AND b.verified_balance < b.expected_cost THEN 'LOW'
                ELSE 'SUFFICIENT_FOR_USUAL'
            END as bal_state,
            
            -- Gap calculations
            CASE 
                WHEN b.dep_count >= 2 AND b.last_dep_at IS NOT NULL THEN
                    GREATEST(1.0, EXTRACT(EPOCH FROM (b.last_dep_at - b.registered_at)) / (86400 * GREATEST(1, b.dep_count - 1)))
                ELSE 14.0
            END as med_dep_gap,
            
            CASE 
                WHEN b.last_dep_at IS NOT NULL THEN
                    EXTRACT(EPOCH FROM (NOW() - b.last_dep_at)) / 86400.0
                ELSE NULL
            END as days_since_dep,
            
            CASE 
                WHEN b.last_ord_at IS NOT NULL THEN
                    EXTRACT(EPOCH FROM (NOW() - b.last_ord_at)) / 86400.0
                ELSE NULL
            END as days_since_ord,
            
            -- Service lookup
            srv.name as svc_name,
            srv.rate as svc_rate,
            srv.rate_unit as svc_rate_unit
        FROM base_users b
        LEFT JOIN public.services srv ON srv.id = b.last_service_id
    )
    SELECT 
        p_snapshot_date,
        c.user_id,
        c.phone_e164,
        c.raw_phone,
        c.verified_balance,
        c.bal_state,
        c.expected_cost,
        CASE WHEN c.ord_total_spend > 0 AND c.verified_balance > 0 
             THEN ROUND((c.verified_balance / (c.ord_total_spend / 30.0)), 1) 
             ELSE NULL END,
        c.dep_count,
        c.dep_90d,
        c.dep_total,
        c.last_dep_at,
        c.last_dep_amt,
        ROUND(c.med_dep_gap, 1),
        CASE WHEN c.days_since_dep IS NOT NULL AND c.med_dep_gap > 0 
             THEN ROUND((c.days_since_dep / c.med_dep_gap)::numeric, 1) 
             ELSE NULL END,
        c.ord_count,
        c.ord_90d,
        c.ord_total_spend,
        c.last_ord_at,
        c.last_ord_amt,
        CASE WHEN c.days_since_ord IS NOT NULL 
             THEN ROUND((c.days_since_ord / 14.0)::numeric, 1) 
             ELSE NULL END,
        c.active_days_14,
        c.effective_last_active,
        c.unresolved_count,
        c.abandoned_30d,
        
        -- Target service & Shortfall
        c.last_service_id,
        c.svc_name,
        CASE WHEN c.last_service_id IS NOT NULL THEN 'medium' ELSE 'none' END,
        COALESCE(c.svc_rate, 0.00),
        GREATEST(0.00, COALESCE(c.svc_rate, 0.00) - c.verified_balance),
        
        -- PRIMARY SEGMENT RESOLUTION (Priority: 12 -> 5 -> 1 -> 2 -> 6 -> 4 -> 10 -> 3 -> 9 -> 8 -> 7 -> 11)
        CASE 
            WHEN c.unresolved_count > 0 THEN 12
            WHEN c.abandoned_30d > 0 AND c.bal_state IN ('ZERO', 'LOW') THEN 5
            WHEN c.dep_90d >= v_freq_dep_min AND c.bal_state IN ('ZERO', 'LOW') AND (c.days_since_ord <= 14 OR c.active_days_14 > 0) THEN 1
            WHEN c.ord_90d >= v_repeat_buy_min AND (c.bal_state IN ('ZERO', 'LOW') OR c.verified_balance < c.expected_cost) THEN 2
            WHEN c.verified_balance > 0 AND c.active_days_14 >= 3 AND c.last_service_id IS NOT NULL AND (COALESCE(c.svc_rate, 0.00) - c.verified_balance) > 0 THEN 6
            WHEN c.dep_count >= 1 AND c.bal_state IN ('ZERO', 'LOW') AND (c.active_days_14 > 0 OR c.effective_last_active >= NOW() - INTERVAL '14 days') THEN 4
            WHEN c.dep_count = 0 AND (c.active_days_14 > 0 OR c.effective_last_active >= NOW() - INTERVAL '14 days' OR c.abandoned_30d > 0) THEN 10
            WHEN c.dep_count >= v_freq_dep_min AND (c.days_since_dep / GREATEST(1.0, c.med_dep_gap)) >= v_overdue_ratio AND c.days_since_dep <= 180 AND c.bal_state IN ('ZERO', 'LOW') THEN 3
            WHEN c.ord_count >= v_repeat_buy_min AND c.days_since_ord >= 14 THEN 9
            WHEN c.dep_count = 1 THEN 8
            WHEN c.bal_state = 'SUFFICIENT_FOR_USUAL' AND (c.days_since_ord >= 21 OR c.days_since_ord IS NULL) THEN 7
            ELSE 11
        END as primary_segment,
        
        -- Segment tags (Array of all applicable segments)
        ARRAY_REMOVE(ARRAY[
            CASE WHEN c.unresolved_count > 0 THEN 12 ELSE NULL END,
            CASE WHEN c.abandoned_30d > 0 AND c.bal_state IN ('ZERO', 'LOW') THEN 5 ELSE NULL END,
            CASE WHEN c.dep_90d >= v_freq_dep_min AND c.bal_state IN ('ZERO', 'LOW') THEN 1 ELSE NULL END,
            CASE WHEN c.ord_90d >= v_repeat_buy_min AND c.bal_state IN ('ZERO', 'LOW') THEN 2 ELSE NULL END,
            CASE WHEN c.verified_balance > 0 AND c.active_days_14 >= 1 THEN 6 ELSE NULL END,
            CASE WHEN c.dep_count >= 1 AND c.bal_state IN ('ZERO', 'LOW') AND c.active_days_14 > 0 THEN 4 ELSE NULL END,
            CASE WHEN c.dep_count = 0 AND (c.active_days_14 > 0 OR c.effective_last_active >= NOW() - INTERVAL '14 days') THEN 10 ELSE NULL END,
            CASE WHEN c.dep_count >= v_freq_dep_min AND (c.days_since_dep / GREATEST(1.0, c.med_dep_gap)) >= v_overdue_ratio THEN 3 ELSE NULL END,
            CASE WHEN c.ord_count >= v_repeat_buy_min AND c.days_since_ord >= 14 THEN 9 ELSE NULL END,
            CASE WHEN c.dep_count = 1 THEN 8 ELSE NULL END,
            CASE WHEN c.bal_state = 'SUFFICIENT_FOR_USUAL' THEN 7 ELSE NULL END,
            CASE WHEN c.dep_count = 0 AND (c.active_days_14 = 0 AND (c.effective_last_active IS NULL OR c.effective_last_active < NOW() - INTERVAL '30 days')) THEN 11 ELSE NULL END
        ], NULL) as segment_tags,
        
        -- Priority Category
        CASE 
            WHEN c.unresolved_count > 0 THEN 'insufficient_data'
            WHEN c.abandoned_30d > 0 THEN 'high'
            WHEN c.dep_90d >= v_freq_dep_min AND c.bal_state IN ('ZERO', 'LOW') THEN 'high'
            WHEN c.ord_90d >= v_repeat_buy_min AND c.bal_state IN ('ZERO', 'LOW') THEN 'high'
            WHEN c.dep_count >= 1 AND c.active_days_14 > 0 THEN 'medium'
            WHEN c.dep_count = 0 AND c.active_days_14 > 0 THEN 'medium'
            WHEN c.dep_count = 1 THEN 'medium'
            WHEN c.dep_count = 0 AND (c.effective_last_active IS NULL OR c.effective_last_active < NOW() - INTERVAL '30 days') THEN 'low'
            ELSE 'medium'
        END as priority_cat,
        
        -- Selection reason
        CASE 
            WHEN c.unresolved_count > 0 THEN 'Has unresolved payment attempts (support queue, marketing held)'
            WHEN c.abandoned_30d > 0 THEN 'Abandoned or failed top-up attempt in last 30 days'
            WHEN c.dep_90d >= v_freq_dep_min AND c.bal_state IN ('ZERO', 'LOW') THEN 'Frequent depositor (' || c.dep_90d || ' in 90d) with low balance GHS ' || c.verified_balance
            WHEN c.ord_90d >= v_repeat_buy_min THEN 'Repeat buyer (' || c.ord_90d || ' orders) needing top-up'
            WHEN c.dep_count = 0 AND c.active_days_14 > 0 THEN 'Active registered user with zero deposits'
            WHEN c.dep_count = 1 THEN 'First-time depositor (1 deposit made)'
            WHEN c.bal_state = 'SUFFICIENT_FOR_USUAL' THEN 'Has sufficient funds (GHS ' || c.verified_balance || ') but inactive'
            ELSE 'Customer profile evaluated against current behavior'
        END as sel_reason,
        
        -- Eligibility & Reasons
        (c.phone_e164 IS NOT NULL AND NOT c.is_suppressed AND NOT c.is_banned AND c.unresolved_count = 0) as is_eligible,
        ARRAY_REMOVE(ARRAY[
            CASE WHEN c.phone_e164 IS NULL THEN 'invalid_phone' ELSE NULL END,
            CASE WHEN c.is_suppressed THEN 'opted_out' ELSE NULL END,
            CASE WHEN c.is_banned THEN 'account_banned' ELSE NULL END,
            CASE WHEN c.unresolved_count > 0 THEN 'unresolved_payment_hold' ELSE NULL END
        ], NULL) as ineligibility_reasons,
        
        NOW()
    FROM classified c
    ON CONFLICT (snapshot_date, user_id) DO UPDATE SET
        phone_e164 = EXCLUDED.phone_e164,
        raw_phone = EXCLUDED.raw_phone,
        verified_balance = EXCLUDED.verified_balance,
        balance_state = EXCLUDED.balance_state,
        expected_order_cost = EXCLUDED.expected_order_cost,
        days_of_cover = EXCLUDED.days_of_cover,
        deposits_lifetime = EXCLUDED.deposits_lifetime,
        deposits_90d = EXCLUDED.deposits_90d,
        total_deposit_amount = EXCLUDED.total_deposit_amount,
        last_deposit_at = EXCLUDED.last_deposit_at,
        last_deposit_amount = EXCLUDED.last_deposit_amount,
        median_deposit_gap_days = EXCLUDED.median_deposit_gap_days,
        overdue_ratio = EXCLUDED.overdue_ratio,
        orders_lifetime = EXCLUDED.orders_lifetime,
        orders_90d = EXCLUDED.orders_90d,
        total_spend = EXCLUDED.total_spend,
        last_order_at = EXCLUDED.last_order_at,
        last_order_amount = EXCLUDED.last_order_amount,
        order_overdue_ratio = EXCLUDED.order_overdue_ratio,
        active_days_14 = EXCLUDED.active_days_14,
        last_active_at = EXCLUDED.last_active_at,
        attempts_unresolved = EXCLUDED.attempts_unresolved,
        attempts_abandoned_30d = EXCLUDED.attempts_abandoned_30d,
        target_service_id = EXCLUDED.target_service_id,
        target_service_name = EXCLUDED.target_service_name,
        target_confidence = EXCLUDED.target_confidence,
        target_price = EXCLUDED.target_price,
        shortfall = EXCLUDED.shortfall,
        primary_segment = EXCLUDED.primary_segment,
        segment_tags = EXCLUDED.segment_tags,
        priority_category = EXCLUDED.priority_category,
        selection_reason = EXCLUDED.selection_reason,
        is_eligible = EXCLUDED.is_eligible,
        ineligibility_reasons = EXCLUDED.ineligibility_reasons,
        updated_at = NOW();

    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN json_build_object(
        'success', true,
        'snapshot_date', p_snapshot_date,
        'users_processed', v_count,
        'refreshed_at', NOW()
    );
END;
$$ LANGUAGE plpgsql;

-- Overview statistics RPC for /admin/marketing
CREATE OR REPLACE FUNCTION public.tg_get_marketing_overview(p_snapshot_date DATE DEFAULT CURRENT_DATE)
RETURNS JSON
SECURITY DEFINER
AS $$
DECLARE
    v_overview JSON;
    v_date DATE := p_snapshot_date;
BEGIN
    -- Check if today's snapshot exists, otherwise use latest snapshot
    IF NOT EXISTS (SELECT 1 FROM public.tg_customer_features_daily WHERE snapshot_date = v_date LIMIT 1) THEN
        SELECT MAX(snapshot_date) INTO v_date FROM public.tg_customer_features_daily;
    END IF;

    IF v_date IS NULL THEN
        -- Run on-demand refresh if empty
        PERFORM public.tg_refresh_customer_features(CURRENT_DATE);
        v_date := CURRENT_DATE;
    END IF;

    SELECT json_build_object(
        'snapshot_date', v_date,
        'total_registered', COUNT(*),
        'total_with_phone', COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL),
        'total_eligible', COUNT(*) FILTER (WHERE is_eligible = TRUE),
        'total_never_deposited', COUNT(*) FILTER (WHERE deposits_lifetime = 0),
        'total_deposited_before', COUNT(*) FILTER (WHERE deposits_lifetime > 0),
        'total_zero_balance', COUNT(*) FILTER (WHERE verified_balance = 0),
        'total_positive_balance', COUNT(*) FILTER (WHERE verified_balance > 0),
        'total_low_balance', COUNT(*) FILTER (WHERE balance_state = 'LOW'),
        'total_recent_active', COUNT(*) FILTER (WHERE active_days_14 > 0),
        'total_unresolved_or_abandoned', COUNT(*) FILTER (WHERE attempts_unresolved > 0 OR attempts_abandoned_30d > 0),
        'total_repeat_buyers', COUNT(*) FILTER (WHERE orders_lifetime >= 3),
        'total_dormant', COUNT(*) FILTER (WHERE primary_segment = 11),
        'segment_counts', json_build_object(
            's1', COUNT(*) FILTER (WHERE primary_segment = 1),
            's2', COUNT(*) FILTER (WHERE primary_segment = 2),
            's3', COUNT(*) FILTER (WHERE primary_segment = 3),
            's4', COUNT(*) FILTER (WHERE primary_segment = 4),
            's5', COUNT(*) FILTER (WHERE primary_segment = 5),
            's6', COUNT(*) FILTER (WHERE primary_segment = 6),
            's7', COUNT(*) FILTER (WHERE primary_segment = 7),
            's8', COUNT(*) FILTER (WHERE primary_segment = 8),
            's9', COUNT(*) FILTER (WHERE primary_segment = 9),
            's10', COUNT(*) FILTER (WHERE primary_segment = 10),
            's11', COUNT(*) FILTER (WHERE primary_segment = 11),
            's12', COUNT(*) FILTER (WHERE primary_segment = 12)
        ),
        'suppression_count', (SELECT COUNT(*) FROM public.tg_suppression),
        'audit_log_count', (SELECT COUNT(*) FROM public.tg_audit_log)
    ) INTO v_overview
    FROM public.tg_customer_features_daily
    WHERE snapshot_date = v_date;

    RETURN v_overview;
END;
$$ LANGUAGE plpgsql;

-- Customer Explorer query RPC
CREATE OR REPLACE FUNCTION public.tg_get_customers_explorer(
    p_segment INT DEFAULT NULL,
    p_search TEXT DEFAULT '',
    p_balance_state TEXT DEFAULT '',
    p_priority TEXT DEFAULT '',
    p_is_eligible BOOLEAN DEFAULT NULL,
    p_limit INT DEFAULT 50,
    p_offset INT DEFAULT 0,
    p_sort_field TEXT DEFAULT 'verified_balance',
    p_sort_order TEXT DEFAULT 'desc'
)
RETURNS TABLE (
    user_id UUID,
    raw_phone TEXT,
    phone_e164 TEXT,
    verified_balance NUMERIC,
    balance_state VARCHAR,
    deposits_lifetime INT,
    total_deposit_amount NUMERIC,
    orders_lifetime INT,
    total_spend NUMERIC,
    last_deposit_at TIMESTAMPTZ,
    last_order_at TIMESTAMPTZ,
    last_active_at TIMESTAMPTZ,
    primary_segment INT,
    priority_category VARCHAR,
    selection_reason TEXT,
    is_eligible BOOLEAN,
    ineligibility_reasons TEXT[],
    total_count BIGINT
)
SECURITY DEFINER
AS $$
DECLARE
    v_date DATE;
BEGIN
    SELECT MAX(snapshot_date) INTO v_date FROM public.tg_customer_features_daily;
    IF v_date IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    WITH filtered AS (
        SELECT 
            f.user_id,
            f.raw_phone,
            f.phone_e164,
            f.verified_balance,
            f.balance_state,
            f.deposits_lifetime,
            f.total_deposit_amount,
            f.orders_lifetime,
            f.total_spend,
            f.last_deposit_at,
            f.last_order_at,
            f.last_active_at,
            f.primary_segment,
            f.priority_category,
            f.selection_reason,
            f.is_eligible,
            f.ineligibility_reasons
        FROM public.tg_customer_features_daily f
        WHERE f.snapshot_date = v_date
          AND (p_segment IS NULL OR f.primary_segment = p_segment)
          AND (p_balance_state = '' OR f.balance_state = p_balance_state)
          AND (p_priority = '' OR f.priority_category = p_priority)
          AND (p_is_eligible IS NULL OR f.is_eligible = p_is_eligible)
          AND (
              p_search = '' 
              OR f.user_id::text ILIKE '%' || p_search || '%'
              OR COALESCE(f.raw_phone, '') ILIKE '%' || p_search || '%'
              OR COALESCE(f.phone_e164, '') ILIKE '%' || p_search || '%'
          )
    ),
    counted AS (
        SELECT COUNT(*) as t_count FROM filtered
    )
    SELECT 
        fl.*,
        c.t_count
    FROM filtered fl
    CROSS JOIN counted c
    ORDER BY 
        CASE WHEN p_sort_field = 'verified_balance' AND p_sort_order = 'asc' THEN fl.verified_balance END ASC,
        CASE WHEN p_sort_field = 'verified_balance' AND p_sort_order = 'desc' THEN fl.verified_balance END DESC,
        CASE WHEN p_sort_field = 'deposits_lifetime' AND p_sort_order = 'asc' THEN fl.deposits_lifetime END ASC,
        CASE WHEN p_sort_field = 'deposits_lifetime' AND p_sort_order = 'desc' THEN fl.deposits_lifetime END DESC,
        CASE WHEN p_sort_field = 'orders_lifetime' AND p_sort_order = 'asc' THEN fl.orders_lifetime END ASC,
        CASE WHEN p_sort_field = 'orders_lifetime' AND p_sort_order = 'desc' THEN fl.orders_lifetime END DESC,
        CASE WHEN p_sort_field = 'last_active_at' AND p_sort_order = 'asc' THEN fl.last_active_at END ASC NULLS FIRST,
        CASE WHEN p_sort_field = 'last_active_at' AND p_sort_order = 'desc' THEN fl.last_active_at END DESC NULLS LAST,
        fl.verified_balance DESC
    LIMIT p_limit
    OFFSET p_offset;
END;
$$ LANGUAGE plpgsql;

-- Campaign Freeze RPC (Stratified Holdout Assignment & Deduplication by Phone)
CREATE OR REPLACE FUNCTION public.tg_freeze_campaign(
    p_name TEXT,
    p_objective VARCHAR,
    p_segment_codes INT[],
    p_filters JSONB,
    p_message_template TEXT,
    p_holdout_pct INT DEFAULT 10,
    p_max_recipients INT DEFAULT 5000,
    p_admin_id UUID DEFAULT NULL
)
RETURNS JSON
SECURITY DEFINER
AS $$
DECLARE
    v_campaign_id UUID;
    v_date DATE;
    v_eligible_count INT := 0;
    v_treatment_count INT := 0;
    v_holdout_count INT := 0;
    v_sms_unit_price NUMERIC := 0.00;
BEGIN
    SELECT MAX(snapshot_date) INTO v_date FROM public.tg_customer_features_daily;
    IF v_date IS NULL THEN
        RAISE EXCEPTION 'No feature snapshot found. Please refresh features first.';
    END IF;

    -- Fetch unit price
    SELECT COALESCE(value::NUMERIC, 0.00) INTO v_sms_unit_price 
    FROM public.tg_config 
    WHERE key = 'SMS_UNIT_PRICE_GHS';

    -- Create Campaign Draft
    INSERT INTO public.tg_campaigns (
        name,
        objective,
        segment_codes,
        filters,
        message_template,
        message_hash,
        status,
        holdout_pct,
        sms_unit_price,
        snapshot_date,
        created_by,
        valid_until
    ) VALUES (
        p_name,
        p_objective,
        p_segment_codes,
        p_filters,
        p_message_template,
        md5(p_message_template),
        'frozen',
        p_holdout_pct,
        v_sms_unit_price,
        v_date,
        p_admin_id,
        NOW() + INTERVAL '24 hours'
    ) RETURNING id INTO v_campaign_id;

    -- Insert Recipients with Stratified Deterministic Hash Holdout & Deduplication by Phone
    WITH candidate_pool AS (
        SELECT DISTINCT ON (f.phone_e164)
            f.user_id,
            f.phone_e164,
            f.primary_segment,
            f.priority_category,
            f.verified_balance,
            f.selection_reason,
            f.effective_last_active
        FROM public.tg_customer_features_daily f
        WHERE f.snapshot_date = v_date
          AND f.primary_segment = ANY(p_segment_codes)
          AND f.is_eligible = TRUE
          AND f.phone_e164 IS NOT NULL
        ORDER BY f.phone_e164, f.effective_last_active DESC NULLS LAST, f.verified_balance DESC
    ),
    limited_pool AS (
        SELECT *
        FROM candidate_pool
        ORDER BY 
            CASE priority_category WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
            verified_balance ASC
        LIMIT p_max_recipients
    )
    INSERT INTO public.tg_campaign_recipients (
        campaign_id,
        user_id,
        phone_e164,
        person_key,
        arm,
        segment_primary,
        priority_category,
        balance_at_selection,
        selection_reason,
        rendered_message,
        recheck_status
    )
    SELECT 
        v_campaign_id,
        lp.user_id,
        lp.phone_e164,
        lp.phone_e164, -- person_key
        -- Deterministic seeded hash for holdout assignment
        CASE 
            WHEN ('x' || substr(md5(v_campaign_id::text || ':' || lp.phone_e164), 1, 8))::bit(32)::bigint % 100 < p_holdout_pct 
            THEN 'holdout' 
            ELSE 'treatment' 
        END as arm,
        lp.primary_segment,
        lp.priority_category,
        lp.verified_balance,
        lp.selection_reason,
        -- Render message template with available merge tags
        replace(
            replace(p_message_template, '{{balance}}', 'GHS ' || to_char(lp.verified_balance, 'FM999,990.00')),
            '{{user_id}}', substr(lp.user_id::text, 1, 8)
        ),
        'valid'
    FROM limited_pool lp;

    -- Count arms
    SELECT 
        COUNT(*),
        COUNT(*) FILTER (WHERE arm = 'treatment'),
        COUNT(*) FILTER (WHERE arm = 'holdout')
    INTO v_eligible_count, v_treatment_count, v_holdout_count
    FROM public.tg_campaign_recipients
    WHERE campaign_id = v_campaign_id;

    -- Update campaign counts
    UPDATE public.tg_campaigns
    SET 
        total_eligible = v_eligible_count,
        treatment_count = v_treatment_count,
        holdout_count = v_holdout_count
    WHERE id = v_campaign_id;

    -- Log action in audit table
    INSERT INTO public.tg_audit_log (actor_id, action, entity, entity_id, details)
    VALUES (
        p_admin_id,
        'freeze_campaign',
        'tg_campaigns',
        v_campaign_id::text,
        json_build_object(
            'campaign_name', p_name,
            'segments', p_segment_codes,
            'total_eligible', v_eligible_count,
            'treatment', v_treatment_count,
            'holdout', v_holdout_count
        )
    );

    RETURN json_build_object(
        'success', true,
        'campaign_id', v_campaign_id,
        'total_eligible', v_eligible_count,
        'treatment_count', v_treatment_count,
        'holdout_count', v_holdout_count,
        'valid_until', NOW() + INTERVAL '24 hours'
    );
END;
$$ LANGUAGE plpgsql;

-- Live Revalidation RPC right before export
CREATE OR REPLACE FUNCTION public.tg_revalidate_campaign_recipients(p_campaign_id UUID)
RETURNS JSON
SECURITY DEFINER
AS $$
DECLARE
    v_excluded_count INT := 0;
    v_treatment_remaining INT := 0;
BEGIN
    -- Check for opt-outs, banned status, or post-freeze deposits
    UPDATE public.tg_campaign_recipients cr
    SET 
        recheck_status = 'excluded',
        excluded_reason = CASE 
            WHEN sup.id IS NOT NULL THEN 'opted_out_after_selection'
            WHEN p.balance < 0 THEN 'negative_balance'
            WHEN ban.user_id IS NOT NULL THEN 'account_banned'
            WHEN EXISTS (
                SELECT 1 FROM public.transactions t 
                WHERE t.user_id = cr.user_id 
                  AND t.type = 'deposit' 
                  AND t.status = 'approved' 
                  AND t.created_at >= cr.created_at
            ) THEN 'deposited_since_selection'
            ELSE 'recheck_failed'
        END
    FROM public.profiles p
    LEFT JOIN public.tg_suppression sup ON sup.phone_e164 = cr.phone_e164
    LEFT JOIN public.banned_users ban ON ban.user_id = p.id
    WHERE cr.campaign_id = p_campaign_id
      AND cr.user_id = p.id
      AND (
          sup.id IS NOT NULL 
          OR p.balance < 0
          OR ban.user_id IS NOT NULL
          OR EXISTS (
              SELECT 1 FROM public.transactions t 
              WHERE t.user_id = cr.user_id 
                AND t.type = 'deposit' 
                AND t.status = 'approved' 
                AND t.created_at >= cr.created_at
          )
      );

    GET DIAGNOSTICS v_excluded_count = ROW_COUNT;

    SELECT COUNT(*) INTO v_treatment_remaining
    FROM public.tg_campaign_recipients
    WHERE campaign_id = p_campaign_id 
      AND arm = 'treatment'
      AND recheck_status = 'valid';

    RETURN json_build_object(
        'success', true,
        'campaign_id', p_campaign_id,
        'excluded_count', v_excluded_count,
        'valid_treatment_remaining', v_treatment_remaining
    );
END;
$$ LANGUAGE plpgsql;
