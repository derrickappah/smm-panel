-- =====================================================================================
-- Migration: 20261015173500_enable_rls_on_customer_targeting_tables.sql
--
-- Security Hardening:
-- 1. Enable Row Level Security (RLS) on all customer targeting (tg_*) tables.
-- 2. Revoke all privileges from anon and unauthenticated public roles.
-- 3. Explicitly grant service_role full access.
-- 4. Create RLS policies restricting authenticated access to administrators (is_admin()).
-- =====================================================================================

-- 1. Enable RLS on all 7 target tables
ALTER TABLE public.tg_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tg_campaign_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tg_campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tg_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tg_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tg_customer_features_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tg_suppression ENABLE ROW LEVEL SECURITY;

-- 2. Revoke all direct privileges from public, anon and authenticated roles
REVOKE ALL ON TABLE public.tg_audit_log FROM anon, authenticated, public;
REVOKE ALL ON TABLE public.tg_campaign_outcomes FROM anon, authenticated, public;
REVOKE ALL ON TABLE public.tg_campaign_recipients FROM anon, authenticated, public;
REVOKE ALL ON TABLE public.tg_campaigns FROM anon, authenticated, public;
REVOKE ALL ON TABLE public.tg_config FROM anon, authenticated, public;
REVOKE ALL ON TABLE public.tg_customer_features_daily FROM anon, authenticated, public;
REVOKE ALL ON TABLE public.tg_suppression FROM anon, authenticated, public;

-- 3. Grant access to service_role explicitly
GRANT ALL ON TABLE public.tg_audit_log TO service_role;
GRANT ALL ON TABLE public.tg_campaign_outcomes TO service_role;
GRANT ALL ON TABLE public.tg_campaign_recipients TO service_role;
GRANT ALL ON TABLE public.tg_campaigns TO service_role;
GRANT ALL ON TABLE public.tg_config TO service_role;
GRANT ALL ON TABLE public.tg_customer_features_daily TO service_role;
GRANT ALL ON TABLE public.tg_suppression TO service_role;

-- 4. Grant authenticated roles access subject to RLS policies
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_audit_log TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_campaign_outcomes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_campaign_recipients TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_campaigns TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_config TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_customer_features_daily TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tg_suppression TO authenticated;

-- 5. Add Admin-only access policies
CREATE POLICY admin_full_access ON public.tg_audit_log FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY admin_full_access ON public.tg_campaign_outcomes FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY admin_full_access ON public.tg_campaign_recipients FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY admin_full_access ON public.tg_campaigns FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY admin_full_access ON public.tg_config FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY admin_full_access ON public.tg_customer_features_daily FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY admin_full_access ON public.tg_suppression FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
