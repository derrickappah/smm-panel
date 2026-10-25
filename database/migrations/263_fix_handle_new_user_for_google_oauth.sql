-- Migration: Fix handle_new_user trigger for Google OAuth (no phone)
-- Google OAuth users won't have a phone_number in raw_user_meta_data.
-- For OAuth providers (google, github, etc), allow signup without phone.
-- Phone can be collected later on first dashboard visit.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    user_name TEXT;
    user_phone TEXT;
    normalized_phone TEXT;
    referral_code_from_meta TEXT;
    referrer_id UUID;
    generated_code TEXT;
    terms_accepted_at TIMESTAMPTZ;
    v_provider TEXT;
BEGIN
    -- Detect OAuth provider (google, github, etc.)
    v_provider := COALESCE(NEW.raw_app_meta_data->>'provider', 'email');

    -- Extract and normalize phone number from metadata
    user_phone := NULLIF(TRIM(NEW.raw_user_meta_data->>'phone_number'), '');
    normalized_phone := regexp_replace(COALESCE(user_phone, ''), '\D', '', 'g');
    IF normalized_phone = '' THEN
        normalized_phone := NULL;
    END IF;

    -- STRICT CHECK: Only enforce phone requirement for email/password signups
    -- OAuth providers (google, etc.) skip this check — phone collected post-signup
    IF v_provider = 'email' THEN
        IF user_phone IS NULL OR normalized_phone IS NULL OR length(normalized_phone) < 10 THEN
            RAISE EXCEPTION 'A valid phone number (at least 10 digits) is required to register an account.';
        END IF;
    END IF;

    -- Get basic user info with safe defaults
    -- For OAuth: prefer full_name > name > email prefix
    user_name := COALESCE(
        NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
        NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
        SPLIT_PART(COALESCE(NEW.email, ''), '@', 1)
    );
    
    -- Truncate long names
    IF length(user_name) > 120 THEN
        user_name := left(user_name, 120);
    END IF;

    -- Extract terms acceptance timestamp from metadata
    BEGIN
        terms_accepted_at := (NEW.raw_user_meta_data->>'terms_accepted_at')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
        terms_accepted_at := NOW();
    END;
    IF terms_accepted_at IS NULL THEN
        terms_accepted_at := NOW();
    END IF;

    -- Generate referral code
    BEGIN
        IF EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE n.nspname = 'public' AND p.proname = 'generate_referral_code'
        ) THEN
            generated_code := generate_referral_code();
        END IF;
    EXCEPTION WHEN OTHERS THEN
        generated_code := NULL;
    END;
    
    IF generated_code IS NULL OR generated_code = '' OR length(generated_code) < 4 THEN
        generated_code := 'REF' || upper(substr(md5(random()::text || clock_timestamp()::text || NEW.id::text), 1, 8));
    END IF;

    -- Get referral code from metadata
    referral_code_from_meta := upper(trim(COALESCE(
        NULLIF(TRIM(NEW.raw_user_meta_data->>'referral_code'), ''),
        ''
    )));
    referrer_id := NULL;
    
    IF referral_code_from_meta != '' AND length(referral_code_from_meta) >= 3 THEN
        BEGIN
            SELECT id INTO referrer_id
            FROM profiles
            WHERE upper(trim(COALESCE(referral_code, ''))) = referral_code_from_meta
            AND id != NEW.id
            LIMIT 1;
        EXCEPTION WHEN OTHERS THEN
            referrer_id := NULL;
        END;
    END IF;

    -- Insert profile — phone_number is NULL for OAuth users (can be set later)
    INSERT INTO public.profiles (
        id,
        email,
        name,
        phone_number,
        balance,
        role,
        referral_code,
        referred_by,
        terms_accepted_at
    )
    VALUES (
        NEW.id,
        NEW.email,
        user_name,
        normalized_phone,  -- NULL for OAuth users
        0.0,
        'user',
        generated_code,
        referrer_id,
        terms_accepted_at
    )
    ON CONFLICT (id) DO UPDATE SET
        email     = COALESCE(EXCLUDED.email, profiles.email),
        name      = COALESCE(profiles.name, EXCLUDED.name),
        phone_number = COALESCE(profiles.phone_number, EXCLUDED.phone_number),
        terms_accepted_at = COALESCE(profiles.terms_accepted_at, EXCLUDED.terms_accepted_at),
        updated_at = now();

    -- Create referral record if applicable
    IF referrer_id IS NOT NULL AND referrer_id != NEW.id THEN
        BEGIN
            INSERT INTO public.referrals (referrer_id, referee_id)
            VALUES (referrer_id, NEW.id)
            ON CONFLICT (referee_id) DO NOTHING;
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'Referral insert failed: %', SQLERRM;
        END;
    END IF;

    RETURN NEW;
END;
$function$;
