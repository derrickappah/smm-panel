/**
 * Server-Side Authentication & Security Event Logging Endpoint
 * 
 * Path: /api/auth/log-event
 * 
 * Securely logs unauthenticated and pre-authentication security events
 * (failed logins, credential stuffing attempts, brute-force detections)
 * with verified IP and User-Agent headers into activity_logs and system_events.
 */

import { setCorsHeaders } from '../utils/corsHeaders.js';
import { logSecurityEvent, logActivity } from '../utils/activityLogger.js';
import { redis, evalRateLimit } from '../utils/redisClient.js';

// Per-container in-memory rate limiting map (max 40 log events per IP per minute -> 0 Redis commands)
const ipLogCounts = new Map();
if (typeof setInterval !== 'undefined') {
  const timer = setInterval(() => {
    ipLogCounts.clear();
  }, 60000);
  timer?.unref?.();
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const rawIp = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
    const ip = typeof rawIp === 'string' ? rawIp.split(',')[0].trim() : 'unknown';

    // Rate limit the logging endpoint itself in-memory to avoid burning Redis quota on normal login telemetry
    const count = ipLogCounts.get(ip) || 0;
    if (count >= 40) {
      return res.status(429).json({ error: 'Rate limit exceeded for log events' });
    }
    ipLogCounts.set(ip, count + 1);

    const {
      action_type,
      description,
      metadata = {},
      severity = 'security',
      email = null
    } = req.body || {};

    if (!action_type || !description) {
      return res.status(400).json({ error: 'action_type and description are required' });
    }

    // Whitelist allowed unauthenticated action types to prevent abuse
    const allowedActions = [
      'login_failed',
      'login_attempt',
      'password_reset_requested',
      'otp_failed',
      'suspicious_activity_client',
      'support_icon_click'
    ];

    if (!allowedActions.includes(action_type)) {
      return res.status(400).json({ error: 'Unauthorized action type for unauthenticated logging' });
    }

    // Sanitize metadata - ensure no passwords or sensitive tokens are stored
    const sanitizedMetadata = { ...metadata };
    delete sanitizedMetadata.password;
    delete sanitizedMetadata.token;
    delete sanitizedMetadata.secret;
    if (email) {
      sanitizedMetadata.email = String(email).trim().toLowerCase();
    }

    // Check for high-velocity brute-force / repeated login failures (1 atomic Lua command)
    let isHighVelocity = false;
    if (action_type === 'login_failed') {
      const failKey = `smm:auth:fail:${ip}:${sanitizedMetadata.email || 'unknown'}`;
      if (redis) {
        try {
          const failCount = await evalRateLimit(failKey, 300); // 5 min window
          if (failCount !== null && failCount >= 5) {
            isHighVelocity = true;
          }
        } catch (err) {}
      }
    }

    if (isHighVelocity) {
      await logActivity({
        user_id: null,
        action_type: 'HIGH_VELOCITY_LOGIN_FAILURES',
        description: `Multiple consecutive failed logins (5+) detected from IP ${ip} targeting account ${sanitizedMetadata.email || 'unknown'}`,
        metadata: {
          ip_address: ip,
          target_email: sanitizedMetadata.email || 'unknown',
          consecutive_failures: 5,
          timestamp: new Date().toISOString()
        },
        severity: 'warning',
        req
      });
    } else {
      await logActivity({
        user_id: null,
        action_type,
        entity_type: action_type === 'support_icon_click' ? 'floating_icon' : null,
        entity_id: action_type === 'support_icon_click' ? (sanitizedMetadata.icon || null) : null,
        description,
        metadata: sanitizedMetadata,
        severity: severity === 'info' ? 'info' : 'warning',
        req
      });
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error in /api/auth/log-event endpoint:', error);
    return res.status(500).json({ error: 'Internal server error while logging event' });
  }
}
