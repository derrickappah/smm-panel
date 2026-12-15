-- Migration: 276_fix_korapay_public_settings_rls.sql
-- Description: Add missing Korapay GHS/NGN, payment_methods_order, and telegram_account keys
--              to the public whitelist RLS policy on public.app_settings so non-admin users
--              can see Korapay NG (Nigeria - NGN) and Korapay GH (Ghana - GHS) payment methods.

BEGIN;

DROP POLICY IF EXISTS "rls_app_settings_public_whitelist" ON public.app_settings;

CREATE POLICY "rls_app_settings_public_whitelist"
  ON public.app_settings FOR SELECT TO anon, authenticated
  USING (
    key = ANY (ARRAY[
      'payment_method_paystack_enabled'::text,
      'payment_method_manual_enabled'::text,
      'payment_method_hubtel_enabled'::text,
      'payment_method_korapay_enabled'::text,
      'payment_method_korapay_ghs_enabled'::text,
      'payment_method_korapay_ngn_enabled'::text,
      'payment_method_moolre_enabled'::text,
      'payment_method_moolre_web_enabled'::text,
      'payment_method_expresspay_enabled'::text,
      'payment_method_bachs_enabled'::text,
      'payment_methods_order'::text,
      'payment_method_paystack_min_deposit'::text,
      'payment_method_manual_min_deposit'::text,
      'payment_method_hubtel_min_deposit'::text,
      'payment_method_korapay_min_deposit'::text,
      'payment_method_korapay_ghs_min_deposit'::text,
      'payment_method_korapay_ngn_min_deposit'::text,
      'payment_method_moolre_min_deposit'::text,
      'payment_method_moolre_web_min_deposit'::text,
      'payment_method_expresspay_min_deposit'::text,
      'payment_method_bachs_min_deposit'::text,
      'manual_deposit_phone_number'::text,
      'manual_deposit_account_name'::text,
      'manual_deposit_instructions'::text,
      'whatsapp_number'::text,
      'telegram_account'::text,
      'terms_and_conditions'::text,
      'require_captcha'::text,
      'require_otp'::text,
      'require_phone_verification'::text,
      'moolre_sender_id'::text,
      'support_phone_number'::text
    ])
  );

COMMIT;
