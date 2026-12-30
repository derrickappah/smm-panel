/**
 * Multi-Source Live Knowledge Retriever for BoostUpGH AI Support
 *
 * Unifies live Supabase knowledge tables on demand without bloating every prompt:
 * - service_notifications (active alerts/outages)
 * - updates (recent announcements with dates for conflict/authority resolution)
 * - faqs (keyword-matched FAQs)
 * - knowledge_base_articles (keyword-matched policy/help articles)
 * - combo_services (for combo orders)
 * - services (by Service ID or search query for `lookup_service`)
 */

import { parseServiceProfile } from './serviceKnowledge.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'has', 'had',
  'not', 'but', 'are', 'was', 'were', 'been', 'will', 'would', 'could', 'should',
  'can', 'cant', 'please', 'pls', 'kindly', 'hello', 'hey', 'hi', 'order', 'orders',
  'my', 'your', 'our', 'you', 'they', 'them', 'what', 'when', 'where', 'why', 'how',
  'still', 'just', 'now', 'today', 'about', 'into', 'want', 'need', 'help', 'issue',
]);

/**
 * Extract up to 4 meaningful search keywords from customer text.
 */
export function extractSearchKeywords(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  return Array.from(new Set(words)).slice(0, 4);
}

/**
 * Fetch active service notifications, recent updates, and keyword-matched FAQs / KB articles.
 */
export async function retrieveRelevantKnowledge(supabase, { userText = '' } = {}) {
  const result = {
    active_service_alerts: [],
    recent_updates: [],
    relevant_faqs: [],
    relevant_kb_articles: [],
    matching_admin_replies: [],
  };

  try {
    const keywords = extractSearchKeywords(userText);

    const [alertsRes, updatesRes] = await Promise.all([
      supabase
        .from('service_notifications')
        .select('title, message, created_at')
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(3)
        .then((r) => r, () => ({ data: null })),
      supabase
        .from('updates')
        .select('title, content, created_at')
        .order('created_at', { ascending: false })
        .limit(2)
        .then((r) => r, () => ({ data: null })),
    ]);

    if (alertsRes?.data?.length) {
      result.active_service_alerts = alertsRes.data.map((a) => ({
        title: a.title,
        message: String(a.message || '').slice(0, 300),
        date: a.created_at,
      }));
    }

    if (updatesRes?.data?.length) {
      result.recent_updates = updatesRes.data.map((u) => ({
        title: u.title,
        content: String(u.content || '').slice(0, 300),
        date: u.created_at,
      }));
    }

    if (keywords.length > 0) {
      const primary = keywords[0];
      const [faqsRes, kbRes, adminExRes] = await Promise.all([
        supabase
          .from('faqs')
          .select('question, answer, updated_at')
          .or(`question.ilike.%${primary}%,answer.ilike.%${primary}%`)
          .limit(3)
          .then((r) => r, () => ({ data: null })),
        supabase
          .from('knowledge_base_articles')
          .select('title, content, updated_at')
          .or(`title.ilike.%${primary}%,content.ilike.%${primary}%`)
          .limit(3)
          .then((r) => r, () => ({ data: null })),
        supabase
          .from('ai_admin_reply_examples')
          .select('category, user_pattern, admin_reply, frequency')
          .eq('enabled', true)
          .overlaps('keywords', keywords)
          .order('frequency', { ascending: false })
          .limit(4)
          .then((r) => r, () => ({ data: null })),
      ]);

      if (faqsRes?.data?.length) {
        result.relevant_faqs = faqsRes.data.map((f) => ({
          question: f.question,
          answer: String(f.answer || '').slice(0, 400),
          updated_at: f.updated_at,
        }));
      }

      if (kbRes?.data?.length) {
        result.relevant_kb_articles = kbRes.data.map((a) => ({
          title: a.title,
          content: String(a.content || '').slice(0, 500),
          updated_at: a.updated_at,
        }));
      }

      if (adminExRes?.data?.length) {
        result.matching_admin_replies = adminExRes.data.map((e) => ({
          category: e.category,
          when_user_says: e.user_pattern,
          exact_admin_reply: e.admin_reply,
        }));
      }
    }
  } catch (err) {
    console.warn('[KnowledgeRetriever] Warning:', err.message);
  }

  return result;
}

/**
 * Look up services by exact Service ID (UUID or api_service_id) or name query.
 * Used when Claude returns `lookup_service: [...]`.
 */
export async function fetchServicesByQuery(supabase, queries = []) {
  const cleanQueries = Array.from(new Set((queries || []).map((q) => String(q || '').trim()).filter(Boolean))).slice(0, 5);
  const found = [];

  for (const q of cleanQueries) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q);
    const isNum = /^\d+$/.test(q);

    let builder = supabase
      .from('services')
      .select('id, api_service_id, platform, service_type, name, rate, min_quantity, max_quantity, url_type, description, enabled, refill_enabled, cancel_enabled, ai_refill_override')
      .limit(3);

    if (isUuid) {
      builder = builder.eq('id', q);
    } else if (isNum) {
      builder = builder.eq('api_service_id', Number(q));
    } else {
      builder = builder.eq('enabled', true).ilike('name', `%${q}%`);
    }

    const { data } = await builder.then((r) => r, () => ({ data: null }));
    for (const s of data || []) {
      if (!found.some((x) => x.id === s.id)) {
        found.push({
          id: s.id,
          api_service_id: s.api_service_id,
          name: s.name,
          platform: s.platform,
          service_type: s.service_type,
          rate: s.rate,
          min_quantity: s.min_quantity,
          max_quantity: s.max_quantity,
          available: s.enabled !== false,
          description: s.description || '',
          refill_policy: parseServiceProfile(s),
        });
      }
    }
  }

  return found;
}
