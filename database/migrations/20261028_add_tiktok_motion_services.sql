-- 20261028_add_tiktok_motion_services.sql
-- Migration: Add TikTok Likes & Saves Motion Automation Services and send_to_pc columns

-- 1. Ensure send_to_pc column exists on services and promotion_packages
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS send_to_pc BOOLEAN DEFAULT FALSE;
ALTER TABLE public.promotion_packages ADD COLUMN IF NOT EXISTS send_to_pc BOOLEAN DEFAULT FALSE;

-- 2. Upsert TikTok Motion Services
INSERT INTO public.services (
    id,
    platform,
    service_type,
    name,
    rate,
    rate_unit,
    min_quantity,
    max_quantity,
    enabled,
    display_order,
    description,
    custom_provider_service_ids,
    send_to_pc
) VALUES 
(
    'b428d011-8c44-48bf-a621-e01d1c810001',
    'tiktok',
    'tiktok_motion_likes',
    'TikTok Likes [Real Motion Automation]',
    15.00,
    1000,
    1,
    50,
    true,
    1,
    'Instant high quality real TikTok Likes executed directly via TikTok Motion PC automation across active accounts.',
    '{"tiktok_motion": "like"}'::jsonb,
    true
),
(
    'b428d011-8c44-48bf-a621-e01d1c810002',
    'tiktok',
    'tiktok_motion_saves',
    'TikTok Saves & Favorites [Real Motion Automation]',
    15.00,
    1000,
    1,
    50,
    true,
    2,
    'Instant high quality real TikTok Saves & Favorites executed directly via TikTok Motion PC automation across active accounts.',
    '{"tiktok_motion": "save"}'::jsonb,
    true
)
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    service_type = EXCLUDED.service_type,
    rate = EXCLUDED.rate,
    rate_unit = EXCLUDED.rate_unit,
    min_quantity = EXCLUDED.min_quantity,
    max_quantity = EXCLUDED.max_quantity,
    enabled = EXCLUDED.enabled,
    description = EXCLUDED.description,
    custom_provider_service_ids = EXCLUDED.custom_provider_service_ids,
    send_to_pc = EXCLUDED.send_to_pc;
