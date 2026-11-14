-- =============================================================================
-- Migration 276: Lock Down profiles.api_key Column Privileges
-- Description:
--   1. Revoke direct SELECT / INSERT / UPDATE on `api_key` and `api_key_created_at`
--      from `anon` and `authenticated` roles so that ONLY the backend `service_role`
--      (/api/user/api-key and /api/v2) can ever read or write API keys.
--   2. Update `validate_profile_update()` so even if table-level privileges are
--      ever changed in the future, non-service_role callers cannot modify `api_key`.
-- =============================================================================

BEGIN;

-- 1. Replace table-level SELECT/INSERT/UPDATE for anon & authenticated with
--    explicit column-level grants that EXCLUDE `api_key` and `api_key_created_at`.
REVOKE SELECT, INSERT, UPDATE ON public.profiles FROM anon;
REVOKE SELECT, INSERT, UPDATE ON public.profiles FROM authenticated;

GRANT SELECT (
    id,
    email,
    name,
    balance,
    role,
    created_at,
    updated_at,
    phone_number,
    referral_code,
    referred_by,
    terms_accepted_at,
    last_seen_at,
    sessions_revoked_at
) ON public.profiles TO anon, authenticated;

GRANT INSERT (
    id,
    email,
    name,
    balance,
    role,
    created_at,
    updated_at,
    phone_number,
    referral_code,
    referred_by,
    terms_accepted_at,
    last_seen_at,
    sessions_revoked_at
) ON public.profiles TO authenticated;

GRANT UPDATE (
    id,
    email,
    name,
    balance,
    role,
    created_at,
    updated_at,
    phone_number,
    referral_code,
    referred_by,
    terms_accepted_at,
    last_seen_at,
    sessions_revoked_at
) ON public.profiles TO authenticated;

-- Ensure service_role retains full access to all columns including api_key
GRANT ALL ON public.profiles TO service_role;

-- 2. Harden validate_profile_update() so api_key can ONLY be modified by service_role
CREATE OR REPLACE FUNCTION public.validate_profile_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF (NEW.balance IS DISTINCT FROM OLD.balance OR NEW.role IS DISTINCT FROM OLD.role) THEN
        IF (auth.role() IN ('authenticated', 'anon')) AND NOT public.is_admin() THEN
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
            WHERE public.normalize_phone(phone_number) = public.normalize_phone(NEW.phone_number)
              AND id != NEW.id
        ) THEN
            RAISE EXCEPTION 'This phone number is already registered to another account.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

COMMIT;
