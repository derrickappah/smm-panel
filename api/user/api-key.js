/**
 * User API Key Management Endpoint
 *
 * GET  /api/user/api-key -> Returns the authenticated user's SMM v2 API key (auto-creating one if none exists)
 * POST /api/user/api-key -> Generates / rotates a new 48-character hex SMM v2 API key and invalidates Redis cache
 */

import crypto from 'crypto';
import { verifyAuth, getServiceRoleClient } from '../utils/auth.js';
import { setCorsHeaders } from '../utils/corsHeaders.js';
import { deleteCached, setCached } from '../utils/redisClient.js';
import { markApiKeyRevoked } from '../utils/securityCache.js';
import { logUserAction } from '../utils/activityLogger.js';

function generateNewApiKey() {
    // 48 hex characters (192 bits of entropy) - standard SMM panel API key format
    return crypto.randomBytes(24).toString('hex');
}

export default async function handler(req, res) {
    setCorsHeaders(req, res);
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Vary', 'Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        let user;
        try {
            const authResult = await verifyAuth(req);
            user = authResult.user;
        } catch (authError) {
            return res.status(401).json({
                error: 'Authentication required',
                message: authError.message
            });
        }

        const supabase = getServiceRoleClient();

        const { data: profile, error: fetchError } = await supabase
            .from('profiles')
            .select('id, email, name, role, balance, api_key, api_key_created_at')
            .eq('id', user.id)
            .maybeSingle();

        if (fetchError || !profile) {
            return res.status(404).json({ error: 'User profile not found' });
        }

        // GET: return existing key, or auto-generate one if the user doesn't have one yet
        if (req.method === 'GET' && profile.api_key) {
            return res.status(200).json({
                success: true,
                api_key: profile.api_key,
                api_key_created_at: profile.api_key_created_at
            });
        }

        // Either POST (rotate key) or GET when no key exists yet
        const oldApiKey = profile.api_key;
        const newApiKey = generateNewApiKey();
        const nowIso = new Date().toISOString();

        const { data: updatedProfile, error: updateError } = await supabase
            .from('profiles')
            .update({
                api_key: newApiKey,
                api_key_created_at: nowIso,
                updated_at: nowIso
            })
            .eq('id', user.id)
            .select('api_key, api_key_created_at')
            .single();

        if (updateError) {
            console.error('[API Key] Failed to update user API key:', updateError);
            return res.status(500).json({ error: 'Failed to generate API key' });
        }

        // Invalidate old key in shared security denylist + Redis cache, and warm new key cache
        if (oldApiKey) {
            await Promise.all([
                deleteCached(`smm:apikey:${oldApiKey}`),
                markApiKeyRevoked(oldApiKey, 900)
            ]).catch(() => {});
        }

        await setCached(
            `smm:apikey:${newApiKey}`,
            {
                id: profile.id,
                email: profile.email,
                name: profile.name,
                role: profile.role || 'user',
                api_key: newApiKey
            },
            300,
            { l1TtlSeconds: 60 }
        ).catch(() => {});

        await logUserAction({
            user_id: user.id,
            action_type: oldApiKey ? 'api_key_regenerated' : 'api_key_generated',
            entity_type: 'profile',
            entity_id: user.id,
            description: oldApiKey
                ? 'User regenerated their SMM v2 API key'
                : 'User generated their initial SMM v2 API key',
            metadata: { rotated: Boolean(oldApiKey) },
            req
        }).catch(() => {});

        return res.status(200).json({
            success: true,
            api_key: updatedProfile.api_key,
            api_key_created_at: updatedProfile.api_key_created_at,
            regenerated: Boolean(oldApiKey && req.method === 'POST')
        });
    } catch (error) {
        console.error('[API Key] Unexpected error:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
}
