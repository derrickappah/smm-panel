/**
 * Database-Backed Service Knowledge & Eligibility Engine (ERROR 15)
 *
 * Reads live `services` rows from Supabase (auto-updated whenever services are added/edited/removed),
 * normalizes Unicode small-caps / mathematical bold text, and computes structured guarantees,
 * refill periods, drop policies, special video-hide conditions, and link requirements.
 */

const SMALL_CAPS_MAP = {
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g',
  'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n',
  'ᴏ': 'o', 'ᴘ': 'p', 'ǫ': 'q', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u',
  'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y', 'ᴢ': 'z',
};

/**
 * Normalize Unicode Mathematical Bold/Italic and Small Caps into plain ASCII.
 * e.g. "ᴘᴇʀᴍᴀɴᴇɴᴛ ꜰᴏʀᴇᴠᴇʀ • ᴢᴇʀᴏ ᴅʀᴏᴘ" -> "permanent forever • zero drop"
 */
export function normalizeStyledText(input) {
  if (!input || typeof input !== 'string') return '';
  // NFKD converts Mathematical Bold/Italic (𝐏𝐄𝐑𝐌𝐀𝐍𝐄𝐍𝐓) to standard ASCII letters
  let out = input.normalize('NFKD');
  // Map Latin small-caps characters
  out = out.replace(/[ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡʏᴢ]/g, (ch) => SMALL_CAPS_MAP[ch] || ch);
  return out;
}

/**
 * Compute age in days from a timestamp (completed_at or created_at).
 */
function getAgeInDays(timestamp, nowMs = Date.now()) {
  if (!timestamp) return 0;
  const ms = new Date(timestamp).getTime();
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, (nowMs - ms) / (1000 * 60 * 60 * 24));
}

/**
 * Build a structured Service Profile directly from a live `services` row (and fallback `order`).
 */
export function parseServiceProfile(service = null, order = null) {
  const rawName = String(service?.name || order?.service_name || '').trim();
  const rawDesc = String(service?.description || '').trim();
  const normName = normalizeStyledText(rawName).toLowerCase();
  const normDesc = normalizeStyledText(rawDesc).toLowerCase();
  const combined = `${normName}\n${normDesc}`;

  // 1. Explicit no-refill / not guaranteed markers
  const explicitNoRefill = /\b(not\s+guaranteed|no\s+refill|non[\s-]?refill|no\s+guarantee|cannot\s+be\s+replaced|drops?\s+are\s+not\s+covered)\b/i.test(combined);

  // 2. Refill period detection (e.g. "60 days", "30 days", "lifetime")
  let refillPeriodDays = null;
  const dayMatch = combined.match(/\b(\d{1,3})\s*days?\b.*?(refill|replac|drop|guarant|♻)/i)
    || combined.match(/(refill|replac|drop|guarant|♻).*?\b(\d{1,3})\s*days?\b/i);
  if (dayMatch) {
    const num = Number(dayMatch[1]) || Number(dayMatch[2]);
    if (num > 0 && num <= 365) refillPeriodDays = num;
  }

  // 3. Drop tier & guarantee
  const hasPermanent = /\b(permanent|zero\s+drop|never\s+drops?|no[\s-]?drops?|non[\s-]?drop)\b/i.test(combined);
  const hasLowDrop = /\blow\s+drop\b/i.test(combined);
  const hasHighDrop = /\b(high\s+drop|it\s+can\s+drop)\b/i.test(combined);

  let dropTier = 'unknown';
  if (hasPermanent && !explicitNoRefill) dropTier = 'permanent';
  else if (hasLowDrop) dropTier = 'low_drop';
  else if (hasHighDrop || explicitNoRefill) dropTier = 'high_drop';

  // 4. Special TikTok video-hiding condition ("Only Me" for 3 or 5 days)
  const requiresVideoHide = /\bonly\s+me\b/i.test(normDesc) && /\b(3\s*(or|to|-)\s*5\s*days?|hide\s+(the\s+)?video)\b/i.test(normDesc);

  // 5. Link type requirement
  let linkTypeRequired = 'unknown';
  const urlType = String(service?.url_type || '').toLowerCase();
  if (urlType === 'profile' || /\b(page\s+link|profile\s+link)\b/i.test(combined)) {
    linkTypeRequired = 'profile';
  } else if (urlType === 'video' || urlType === 'post' || /\b(video\s+link|post\s+link)\b/i.test(combined)) {
    linkTypeRequired = 'video';
  } else if (/\bfollow/i.test(normName)) {
    linkTypeRequired = 'profile';
  } else if (/\b(like|view|comment|share|save)\b/i.test(normName)) {
    linkTypeRequired = 'video';
  }

  // 6. Special TikTok tutorial-video rule (range services like 4k-10k, 1k-4k, 9k-12k, 16k-20k or post_order_video_enabled)
  const hasRangeInName = /\b\d+\s*k?\s*[-–]\s*\d+\s*k?\b/i.test(normName);
  const isTikTokLikesOrViews = /\btiktok\b/i.test(normName) && /\b(likes?|views?)\b/i.test(normName);
  const mentionsVideoOrRequest = /\b(watch\s+the\s+vid(eo|oe)|accept\s+the\s+request|permanent)\b/i.test(combined);
  const requiresTutorialVideo =
    service?.post_order_video_enabled === true ||
    (isTikTokLikesOrViews && hasRangeInName && mentionsVideoOrRequest);
  const tutorialVideoUrl = requiresTutorialVideo
    ? (service?.post_order_video_url || 'https://vt.tiktok.com/YSJHH5RBW8/')
    : null;

  // 7. Determine refillability (admin override > explicit no-refill > guarantee/refill period)
  const override = service?.ai_refill_override;
  let isRefillable = false;
  if (override === true) {
    isRefillable = true;
  } else if (override === false) {
    isRefillable = false;
  } else if (explicitNoRefill) {
    isRefillable = false;
  } else if (requiresVideoHide && !/\bpermanent\b/i.test(normName) && !refillPeriodDays) {
    // Non-permanent likes that require video hiding are NOT refillable
    isRefillable = false;
  } else if (hasPermanent || refillPeriodDays !== null) {
    isRefillable = true;
    if (hasPermanent && refillPeriodDays === null) {
      refillPeriodDays = 'lifetime';
    }
  }

  return {
    service_id: service?.id || order?.service_id || null,
    service_name: rawName,
    platform: service?.platform || null,
    service_type: service?.service_type || null,
    drop_tier: dropTier,
    has_guarantee: isRefillable,
    is_refillable: isRefillable,
    refill_period_days: refillPeriodDays,
    requires_video_hide: requiresVideoHide,
    requires_tutorial_video: requiresTutorialVideo,
    tutorial_video_url: tutorialVideoUrl,
    link_type_required: linkTypeRequired,
    raw_description: rawDesc,
  };
}

/**
 * Evaluate a drop / refill complaint against the live Service Profile, order age,
 * and nuanced user message conditions (e.g. "hid for 3 days, still dropping").
 */
export function evaluateDropComplaint(order, service = null, userText = '', nowMs = Date.now()) {
  const profile = parseServiceProfile(service, order);
  const displayId = order?.order_id_queried || order?.provider_order_id || order?.id || '';
  const normUser = normalizeStyledText(userText).toLowerCase();

  // Nuanced 3-day video-hide condition:
  // If service uses the 3-5 day "Only Me" hide rule and user says they hid for 3 days & still dropping
  if (
    profile.requires_video_hide &&
    /\b(hid|hide|hidden)\b/i.test(normUser) &&
    /\b(3|three)\s*days?\b/i.test(normUser)
  ) {
    return {
      action: 'hide_more_days',
      profile,
      reply: 'Please hide the video again for another 2 days. If the likes continue dropping, kindly contact us.',
    };
  }

  // Eligible refill service
  if (profile.is_refillable) {
    // Check time-bounded refill window (e.g., 30 days or 60 days)
    if (typeof profile.refill_period_days === 'number') {
      const refTime = order?.completed_at || order?.created_at;
      const ageDays = getAgeInDays(refTime, nowMs);
      if (ageDays > profile.refill_period_days) {
        return {
          action: 'refill_expired',
          profile,
          reply: `Order #${displayId} is past its ${profile.refill_period_days}-day refill period, so drops can no longer be replaced.`,
        };
      }
    }
    return {
      action: 'queue_refill',
      profile,
      reply: `Sorry about the drop. Your order #${displayId} has been submitted for refill.`,
    };
  }

  // Non-refillable Likes with video-hide instructions in description
  const isLikes = /\blike/i.test(normalizeStyledText(profile.service_name));
  const isFollowers = /\bfollow/i.test(normalizeStyledText(profile.service_name));

  if (isLikes) {
    if (profile.requires_video_hide) {
      return {
        action: 'send_instructions',
        profile,
        instructions: 'After likes complete, hide the video to "Only me" for 3-5 days so they stay permanent.',
        reply: 'After likes complete, hide the video to "Only me" for 3-5 days so they stay permanent.',
      };
    }
    if (profile.raw_description.length >= 15) {
      return {
        action: 'send_instructions',
        profile,
        instructions: profile.raw_description,
        reply: `Order #${displayId} is a no-refill service. Kindly follow the service description instructions to prevent drops.`,
      };
    }
    return {
      action: 'needs_review',
      profile,
      reason: 'Likes service without refill guarantee is missing description instructions',
    };
  }

  if (isFollowers) {
    return {
      action: 'decline_recommend_permanent',
      profile,
      reply: `Your order #${displayId} is a no-refill service, so drops are not covered. Kindly choose a Permanent or refill-guaranteed followers service next time.`,
    };
  }

  return {
    action: 'needs_review',
    profile,
    reason: 'Unclear service guarantee or drop policy',
  };
}
