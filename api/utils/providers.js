/**
 * SMM Provider Utility
 * 
 * Centralizes interaction with different SMM provider APIs.
 */

import { getCached, setCached } from './redisClient.js';
import { getConfig } from './config.js';

const REQUEST_TIMEOUT = 30000;

async function getProviderCredentials(provider, defaultUrl = 'https://smmgen.com/api/v2') {
    const p = provider.toUpperCase();
    const url = await getConfig(`${p}_API_URL`, defaultUrl);
    const key = await getConfig(`${p}_API_KEY`, '');
    return { url, key };
}

/**
 * Places an order with a specific provider
 * @param {string} provider - 'smmgen', 'jbsmmpanel', or 'smmcost'
 * @param {Object} params - { service, link, quantity }
 * @returns {Promise<Object>} Provider response
 */
export async function placeProviderOrder(provider, params) {
    const { service, link, quantity, comments } = params;

    switch (provider.toLowerCase()) {
        case 'smmgen':
            return await placeSMMGenOrder(service, link, quantity, comments);
        case 'jbsmmpanel':
            return await placeJBSMMPanelOrder(service, link, quantity, comments);
        case 'smmcost':
            return await placeSMMCostOrder(service, link, quantity, comments);
        case 'worldofsmm':
            return await placeWorldOfSMMOrder(service, link, quantity, comments);
        case 'g1618':
            return await placeG1618Order(service, link, quantity, comments);
        case 'oldsmm':
            return await placeOldSMMOrder(service, link, quantity, comments);
        case 'apiowner':
            return await placeApiOwnerOrder(service, link, quantity, comments);
        case 'tiksta':
            return await placeTikstaOrder(service, link, quantity, comments);
        case 'smmraja':
            return await placeSmmRajaOrder(service, link, quantity, comments);
        case 'smmtake':
            return await placeSmmTakeOrder(service, link, quantity, comments);
        case 'quickmedia':
            return await placeQuickMediaOrder(service, link, quantity, comments);
        default: {
            const { getDynamicProviderBySlug, placeDynamicOrder } = await import('./dynamicProviderClient.js');
            const dynamicProvider = await getDynamicProviderBySlug(provider.toLowerCase());
            if (dynamicProvider && dynamicProvider.status === 'active') {
                return await placeDynamicOrder(dynamicProvider, params);
            }
            throw new Error(`Unsupported provider: ${provider}`);
        }
    }
}

/**
 * Searches for an existing order with matching parameters at the provider.
 * This is used to prevent double orders during retries.
 * 
 * @param {string} provider - 'smmgen', 'jbsmmpanel', or 'smmcost'
 * @param {Object} params - { service, link, quantity, maxAgeMins }
 * @returns {Promise<Object|null>} Matching order or null
 */
export async function findMatchingProviderOrder(provider, params) {
    const { service, link, quantity, maxAgeMins = 120 } = params;

    try {
        // Fetch last 100 orders from the provider
        const recentOrders = await fetchProviderOrders(provider, 100);

        if (!recentOrders || recentOrders.length === 0) return null;

        const normalizedLink = link.trim().toLowerCase();
        const now = Date.now();
        const maxAgeMs = maxAgeMins * 60 * 1000;

        // Find match in recent orders
        const match = recentOrders.find(o => {
            // Basic matching criteria
            const linkMatch = o.link.trim().toLowerCase() === normalizedLink;
            const quantityMatch = parseInt(o.quantity) === parseInt(quantity);
            const serviceMatch = String(o.service) === String(service);

            if (!linkMatch || !quantityMatch || !serviceMatch) return false;

            // Time sanity check (if date is available)
            if (o.date) {
                const orderDate = new Date(o.date).getTime();
                if (now - orderDate > maxAgeMs) return false;
            }

            return true;
        });

        return match || null;
    } catch (error) {
        console.error(`[PROVIDER RECON] Failed to find matching order at ${provider}:`, error.message);
        // On error, we return null to allow the caller to decide whether to risk a duplicate or fail
        return null;
    }
}

/**
 * Fetches order status from a specific provider (with 30-second Redis cache)
 * @param {string} provider - 'smmgen', 'jbsmmpanel', or 'smmcost'
 * @param {string|number} providerOrderId - ID assigned by the provider
 * @returns {Promise<Object>} Status response
 */
export async function fetchProviderOrderStatus(provider, providerOrderId) {
    if (!providerOrderId) throw new Error('Provider Order ID is required');

    const cacheKey = `order_status:${provider.toLowerCase()}:${providerOrderId}`;
    const cachedStatus = await getCached(cacheKey);
    if (cachedStatus) {
        return cachedStatus;
    }

    let statusResult = null;
    switch (provider.toLowerCase()) {
        case 'smmgen':
            statusResult = await fetchSMMGenStatus(providerOrderId);
            break;
        case 'jbsmmpanel':
            statusResult = await fetchJBSMMPanelStatus(providerOrderId);
            break;
        case 'smmcost':
            statusResult = await fetchSMMCostStatus(providerOrderId);
            break;
        case 'worldofsmm':
            statusResult = await fetchWorldOfSMMStatus(providerOrderId);
            break;
        case 'g1618':
            statusResult = await fetchG1618Status(providerOrderId);
            break;
        case 'oldsmm':
            statusResult = await fetchOldSMMStatus(providerOrderId);
            break;
        case 'apiowner':
            statusResult = await fetchApiOwnerStatus(providerOrderId);
            break;
        case 'tiksta':
            statusResult = await fetchTikstaStatus(providerOrderId);
            break;
        case 'smmraja':
            statusResult = await fetchSmmRajaStatus(providerOrderId);
            break;
        case 'smmtake':
            statusResult = await fetchSmmTakeStatus(providerOrderId);
            break;
        case 'quickmedia':
            statusResult = await fetchQuickMediaStatus(providerOrderId);
            break;
        default: {
            const { getDynamicProviderBySlug, fetchDynamicStatus } = await import('./dynamicProviderClient.js');
            const dynamicProvider = await getDynamicProviderBySlug(provider.toLowerCase());
            if (dynamicProvider && dynamicProvider.status === 'active') {
                statusResult = await fetchDynamicStatus(dynamicProvider, providerOrderId);
                break;
            }
            throw new Error(`Unsupported status check provider: ${provider}`);
        }
    }

    if (statusResult) {
        await setCached(cacheKey, statusResult, 30);
    }
    return statusResult;
}



/**
 * Fetches recent orders from a provider (for reconciliation)
 * @param {string} provider - Provider name
 * @param {number} limit - Max orders to fetch (default 100)
 * @returns {Promise<Array>} List of orders { id, service, link, quantity, status, charge }
 */
export async function fetchProviderOrders(provider, limit = 100) {
    switch (provider.toLowerCase()) {
        case 'smmgen':
            return await fetchSMMGenRecentOrders(limit);
        case 'jbsmmpanel':
            return await fetchJBSMMPanelRecentOrders(limit);
        case 'smmcost':
            return await fetchSMMCostRecentOrders(limit);
        case 'worldofsmm':
            return await fetchWorldOfSMMRecentOrders(limit);
        case 'g1618':
            return await fetchG1618RecentOrders(limit);
        case 'oldsmm':
            return await fetchOldSMMRecentOrders(limit);
        case 'apiowner':
            return await fetchApiOwnerRecentOrders(limit);
        case 'tiksta':
            return await fetchTikstaRecentOrders(limit);
        case 'smmraja':
            return await fetchSmmRajaRecentOrders(limit);
        case 'smmtake':
            return await fetchSmmTakeRecentOrders(limit);
        case 'quickmedia':
            return await fetchQuickMediaRecentOrders(limit);
        default:
            console.warn(`Provider ${provider} does not support order listing.`);
            return [];
    }
}

async function fetchSMMGenRecentOrders(limit) {
    const { url: SMMGEN_API_URL, key: SMMGEN_API_KEY } = await getProviderCredentials('smmgen', 'https://smmgen.com/api/v2');

    if (!SMMGEN_API_KEY) return [];

    try {
        const response = await fetch(SMMGEN_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                key: SMMGEN_API_KEY,
                action: 'orders',
                limit: limit
            })
        });

        if (!response.ok) return [];
        const data = await response.json();
        // Normalize
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date // often YYYY-MM-DD HH:mm:ss
        })) : [];
    } catch (e) {
        console.error('SMMGen fetch orders failed:', e);
        return [];
    }
}

async function fetchJBSMMPanelRecentOrders(limit) {
    const { url: JBSMMPANEL_API_URL, key: JBSMMPANEL_API_KEY } = await getProviderCredentials('jbsmmpanel', 'https://jbsmmpanel.com/api/v2');

    if (!JBSMMPANEL_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: JBSMMPANEL_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(JBSMMPANEL_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('JBSMM fetch orders failed:', e);
        return [];
    }
}

async function fetchSMMCostRecentOrders(limit) {
    const { url: SMMCOST_API_URL, key: SMMCOST_API_KEY } = await getProviderCredentials('smmcost', 'https://api.smmcost.com');

    if (!SMMCOST_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: SMMCOST_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(SMMCOST_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('SMMCost fetch orders failed:', e);
        return [];
    }
}

async function fetchSMMGenStatus(providerOrderId) {
    const { url: SMMGEN_API_URL, key: SMMGEN_API_KEY } = await getProviderCredentials('smmgen', 'https://smmgen.com/api/v2');

    if (!SMMGEN_API_KEY) throw new Error('SMMGen API key not configured');

    const response = await fetch(SMMGEN_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            key: SMMGEN_API_KEY,
            action: 'status',
            order: providerOrderId
        })
    });

    if (!response.ok) throw new Error(`SMMGen API error: ${response.status}`);
    return await response.json();
}

async function fetchJBSMMPanelStatus(providerOrderId) {
    const { url: JBSMMPANEL_API_URL, key: JBSMMPANEL_API_KEY } = await getProviderCredentials('jbsmmpanel', 'https://jbsmmpanel.com/api/v2');

    if (!JBSMMPANEL_API_KEY) throw new Error('JBSMMPanel API key not configured');

    const requestBody = new URLSearchParams({
        key: JBSMMPANEL_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(JBSMMPANEL_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`JBSMMPanel API error: ${response.status}`);
    return await response.json();
}

async function fetchSMMCostStatus(providerOrderId) {
    const { url: SMMCOST_API_URL, key: SMMCOST_API_KEY } = await getProviderCredentials('smmcost', 'https://api.smmcost.com');

    if (!SMMCOST_API_KEY) throw new Error('SMMCost API key not configured');

    const requestBody = new URLSearchParams({
        key: SMMCOST_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(SMMCOST_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`SMMCost API error: ${response.status}`);
    return await response.json();
}

async function placeSMMGenOrder(service, link, quantity, comments) {
    const { url: SMMGEN_API_URL, key: SMMGEN_API_KEY } = await getProviderCredentials('smmgen', 'https://smmgen.com/api/v2');

    if (!SMMGEN_API_KEY) throw new Error('SMMGen API key not configured');

    const response = await fetch(SMMGEN_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            key: SMMGEN_API_KEY,
            action: 'add',
            service: String(service).trim(),
            link: link.trim(),
            quantity: parseInt(quantity, 10),
            comments: comments ? String(comments).trim() : undefined
        })
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `SMMGen API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] smmgen: ${errorMessage}`, { status: response.status, details: errorData });

        // Add full response data to the error object
        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function placeJBSMMPanelOrder(service, link, quantity, comments) {
    const { url: JBSMMPANEL_API_URL, key: JBSMMPANEL_API_KEY } = await getProviderCredentials('jbsmmpanel', 'https://jbsmmpanel.com/api/v2');

    if (!JBSMMPANEL_API_KEY) throw new Error('JBSMMPanel API key not configured');

    const params = {
        key: JBSMMPANEL_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(JBSMMPANEL_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `JBSMMPanel API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] jbsmmpanel: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function placeSMMCostOrder(service, link, quantity, comments) {
    const { url: SMMCOST_API_URL, key: SMMCOST_API_KEY } = await getProviderCredentials('smmcost', 'https://api.smmcost.com');

    if (!SMMCOST_API_KEY) throw new Error('SMMCost API key not configured');

    const params = {
        key: SMMCOST_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(SMMCOST_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `SMMCost API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] smmcost: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchWorldOfSMMRecentOrders(limit) {
    const { url: WORLDOFSMM_API_URL, key: WORLDOFSMM_API_KEY } = await getProviderCredentials('worldofsmm', 'https://worldofsmm.com/api/v2');

    if (!WORLDOFSMM_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: WORLDOFSMM_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(WORLDOFSMM_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('World of SMM fetch orders failed:', e);
        return [];
    }
}

async function fetchWorldOfSMMStatus(providerOrderId) {
    const { url: WORLDOFSMM_API_URL, key: WORLDOFSMM_API_KEY } = await getProviderCredentials('worldofsmm', 'https://worldofsmm.com/api/v2');

    if (!WORLDOFSMM_API_KEY) throw new Error('World of SMM API key not configured');

    const requestBody = new URLSearchParams({
        key: WORLDOFSMM_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(WORLDOFSMM_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`World of SMM API error: ${response.status}`);
    return await response.json();
}

async function placeWorldOfSMMOrder(service, link, quantity, comments) {
    const { url: WORLDOFSMM_API_URL, key: WORLDOFSMM_API_KEY } = await getProviderCredentials('worldofsmm', 'https://worldofsmm.com/api/v2');

    if (!WORLDOFSMM_API_KEY) throw new Error('World of SMM API key not configured');

    const params = {
        key: WORLDOFSMM_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(WORLDOFSMM_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `World of SMM API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] worldofsmm: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

/**
 * Extracts Provider Order ID from success response
 * Supports both extractOrderId(response) and extractOrderId(provider, response)
 */
export function extractOrderId(providerOrResponse, maybeResponse) {
    const response = maybeResponse !== undefined ? maybeResponse : providerOrResponse;
    if (!response) return null;
    if (typeof response === 'number' || (typeof response === 'string' && /^\d+$/.test(response.trim()))) {
        return String(response).trim();
    }
    return response.order || response.order_id || response.orderId || (response.data && (response.data.order || response.data.order_id || response.data.id)) || response.id || null;
}

async function fetchG1618RecentOrders(limit) {
    const { url: G1618_API_URL, key: G1618_API_KEY } = await getProviderCredentials('g1618', 'https://g1618.com/api/v2');

    if (!G1618_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: G1618_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(G1618_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('G1618 fetch orders failed:', e);
        return [];
    }
}

async function fetchG1618Status(providerOrderId) {
    const { url: G1618_API_URL, key: G1618_API_KEY } = await getProviderCredentials('g1618', 'https://g1618.com/api/v2');

    if (!G1618_API_KEY) throw new Error('G1618 API key not configured');

    const requestBody = new URLSearchParams({
        key: G1618_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(G1618_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`G1618 API error: ${response.status}`);
    return await response.json();
}

async function placeG1618Order(service, link, quantity, comments) {
    const { url: G1618_API_URL, key: G1618_API_KEY } = await getProviderCredentials('g1618', 'https://g1618.com/api/v2');

    if (!G1618_API_KEY) throw new Error('G1618 API key not configured');

    const params = {
        key: G1618_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(G1618_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `G1618 API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] g1618: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchOldSMMRecentOrders(limit) {
    const { url: OLDSMM_API_URL, key: OLDSMM_API_KEY } = await getProviderCredentials('oldsmm', 'https://oldsmm.com/api/v2');

    if (!OLDSMM_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: OLDSMM_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(OLDSMM_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('OldSMM fetch orders failed:', e);
        return [];
    }
}

async function fetchOldSMMStatus(providerOrderId) {
    const { url: OLDSMM_API_URL, key: OLDSMM_API_KEY } = await getProviderCredentials('oldsmm', 'https://oldsmm.com/api/v2');

    if (!OLDSMM_API_KEY) throw new Error('OldSMM API key not configured');

    const requestBody = new URLSearchParams({
        key: OLDSMM_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(OLDSMM_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`OldSMM API error: ${response.status}`);
    return await response.json();
}

async function placeOldSMMOrder(service, link, quantity, comments) {
    const { url: OLDSMM_API_URL, key: OLDSMM_API_KEY } = await getProviderCredentials('oldsmm', 'https://oldsmm.com/api/v2');

    if (!OLDSMM_API_KEY) throw new Error('OldSMM API key not configured');

    const params = {
        key: OLDSMM_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(OLDSMM_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `OldSMM API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] oldsmm: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchApiOwnerRecentOrders(limit) {
    const { url: APIOWNER_API_URL, key: APIOWNER_API_KEY } = await getProviderCredentials('apiowner', 'https://apiowner.com/api/v2');

    if (!APIOWNER_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: APIOWNER_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(APIOWNER_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('ApiOwner fetch orders failed:', e);
        return [];
    }
}

async function fetchApiOwnerStatus(providerOrderId) {
    const { url: APIOWNER_API_URL, key: APIOWNER_API_KEY } = await getProviderCredentials('apiowner', 'https://apiowner.com/api/v2');

    if (!APIOWNER_API_KEY) throw new Error('ApiOwner API key not configured');

    const requestBody = new URLSearchParams({
        key: APIOWNER_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(APIOWNER_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`ApiOwner API error: ${response.status}`);
    return await response.json();
}

async function placeApiOwnerOrder(service, link, quantity, comments) {
    const { url: APIOWNER_API_URL, key: APIOWNER_API_KEY } = await getProviderCredentials('apiowner', 'https://apiowner.com/api/v2');

    if (!APIOWNER_API_KEY) throw new Error('ApiOwner API key not configured');

    const params = {
        key: APIOWNER_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(APIOWNER_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `ApiOwner API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] apiowner: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchTikstaRecentOrders(limit) {
    const { url: TIKSTA_API_URL, key: TIKSTA_API_KEY } = await getProviderCredentials('tiksta', 'https://tiksta.com/api/v2');

    if (!TIKSTA_API_KEY) return [];

    try {
        const params = new URLSearchParams({
            key: TIKSTA_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(TIKSTA_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('Tiksta fetch orders failed:', e);
        return [];
    }
}

async function fetchTikstaStatus(providerOrderId) {
    const { url: TIKSTA_API_URL, key: TIKSTA_API_KEY } = await getProviderCredentials('tiksta', 'https://tiksta.com/api/v2');

    if (!TIKSTA_API_KEY) throw new Error('Tiksta API key not configured');

    const requestBody = new URLSearchParams({
        key: TIKSTA_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(TIKSTA_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`Tiksta API error: ${response.status}`);
    return await response.json();
}

async function placeTikstaOrder(service, link, quantity, comments) {
    const { url: TIKSTA_API_URL, key: TIKSTA_API_KEY } = await getProviderCredentials('tiksta', 'https://tiksta.com/api/v2');

    if (!TIKSTA_API_KEY) throw new Error('Tiksta API key not configured');

    const params = {
        key: TIKSTA_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(TIKSTA_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `Tiksta API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] tiksta: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchSmmRajaRecentOrders(limit) {
    try {
        const { url: SMMRAJA_API_URL, key: SMMRAJA_API_KEY } = await getProviderCredentials('smmraja', 'https://www.smmraja.com/api/v3');

        if (!SMMRAJA_API_KEY) {
            console.warn('SMM Raja API key not configured, skipping order fetch');
            return [];
        }

        const params = new URLSearchParams({
            key: SMMRAJA_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(SMMRAJA_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('SMM Raja fetch orders failed:', e);
        return [];
    }
}

async function fetchSmmRajaStatus(providerOrderId) {
    const { url: SMMRAJA_API_URL, key: SMMRAJA_API_KEY } = await getProviderCredentials('smmraja', 'https://www.smmraja.com/api/v3');

    if (!SMMRAJA_API_KEY) throw new Error('SMM Raja API key not configured');

    const requestBody = new URLSearchParams({
        key: SMMRAJA_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(SMMRAJA_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`SMM Raja API error: ${response.status}`);
    return await response.json();
}

async function placeSmmRajaOrder(service, link, quantity, comments) {
    const { url: SMMRAJA_API_URL, key: SMMRAJA_API_KEY } = await getProviderCredentials('smmraja', 'https://www.smmraja.com/api/v3');

    if (!SMMRAJA_API_KEY) throw new Error('SMM Raja API key not configured');

    const params = {
        key: SMMRAJA_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(SMMRAJA_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `SMM Raja API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] smmraja: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchSmmTakeRecentOrders(limit) {
    try {
        const { url: SMMTAKE_API_URL, key: SMMTAKE_API_KEY } = await getProviderCredentials('smmtake', 'https://smmtake.com/api/v2');

        if (!SMMTAKE_API_KEY) {
            console.warn('SMM Take API key not configured, skipping order fetch');
            return [];
        }

        const params = new URLSearchParams({
            key: SMMTAKE_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(SMMTAKE_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('SMM Take fetch orders failed:', e);
        return [];
    }
}

async function fetchSmmTakeStatus(providerOrderId) {
    const { url: SMMTAKE_API_URL, key: SMMTAKE_API_KEY } = await getProviderCredentials('smmtake', 'https://smmtake.com/api/v2');

    if (!SMMTAKE_API_KEY) throw new Error('SMM Take API key not configured');

    const requestBody = new URLSearchParams({
        key: SMMTAKE_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(SMMTAKE_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`SMM Take API error: ${response.status}`);
    return await response.json();
}

async function placeSmmTakeOrder(service, link, quantity, comments) {
    const { url: SMMTAKE_API_URL, key: SMMTAKE_API_KEY } = await getProviderCredentials('smmtake', 'https://smmtake.com/api/v2');

    if (!SMMTAKE_API_KEY) throw new Error('SMM Take API key not configured');

    const params = {
        key: SMMTAKE_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(SMMTAKE_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `SMM Take API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] smmtake: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

async function fetchQuickMediaRecentOrders(limit) {
    try {
        const { url: QUICKMEDIA_API_URL, key: QUICKMEDIA_API_KEY } = await getProviderCredentials('quickmedia', 'https://thequickmediasoft.com/api/v2');

        if (!QUICKMEDIA_API_KEY) {
            console.warn('QuickMedia API key not configured, skipping order fetch');
            return [];
        }

        const params = new URLSearchParams({
            key: QUICKMEDIA_API_KEY,
            action: 'orders',
            limit: String(limit)
        });

        const response = await fetch(QUICKMEDIA_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params
        });

        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data) ? data.map(o => ({
            id: String(o.order),
            service: String(o.service),
            link: o.link,
            quantity: parseInt(o.quantity),
            status: o.status,
            charge: parseFloat(o.charge),
            date: o.date
        })) : [];
    } catch (e) {
        console.error('QuickMedia fetch orders failed:', e);
        return [];
    }
}

async function fetchQuickMediaStatus(providerOrderId) {
    const { url: QUICKMEDIA_API_URL, key: QUICKMEDIA_API_KEY } = await getProviderCredentials('quickmedia', 'https://thequickmediasoft.com/api/v2');

    if (!QUICKMEDIA_API_KEY) throw new Error('QuickMedia API key not configured');

    const requestBody = new URLSearchParams({
        key: QUICKMEDIA_API_KEY,
        action: 'status',
        order: String(providerOrderId)
    }).toString();

    const response = await fetch(QUICKMEDIA_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) throw new Error(`QuickMedia API error: ${response.status}`);
    return await response.json();
}

async function placeQuickMediaOrder(service, link, quantity, comments) {
    const { url: QUICKMEDIA_API_URL, key: QUICKMEDIA_API_KEY } = await getProviderCredentials('quickmedia', 'https://thequickmediasoft.com/api/v2');

    if (!QUICKMEDIA_API_KEY) throw new Error('QuickMedia API key not configured');

    const params = {
        key: QUICKMEDIA_API_KEY,
        action: 'add',
        service: String(service).trim(),
        link: link.trim(),
        quantity: String(quantity)
    };

    if (comments) {
        params.comments = String(comments).trim();
    }

    const requestBody = new URLSearchParams(params).toString();

    const response = await fetch(QUICKMEDIA_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: requestBody
    });

    if (!response.ok) {
        let errorData;
        try {
            errorData = await response.json();
        } catch (e) {
            errorData = { rawResponse: await response.text().catch(() => 'No response body') };
        }

        const errorMessage = errorData.error || errorData.message || `QuickMedia API error: ${response.status}`;
        console.error(`[PROVIDER FAILURE] quickmedia: ${errorMessage}`, { status: response.status, details: errorData });

        const error = new Error(errorMessage);
        error.providerDetails = errorData;
        error.providerStatus = response.status;
        throw error;
    }

    return await response.json();
}

/* ------------------------------------------------------------------------- *
 * Order cancellation
 *
 * Every upstream panel we integrate with implements the standard SMM API
 * "cancel" action:
 *
 *   key    - provider API key
 *   action - "cancel"
 *   orders - provider order IDs, comma separated (up to 100 per call)
 *
 * The panel answers with an array of `{ order, cancel }` entries where
 * `cancel: 1` means the cancellation was accepted and
 * `cancel: { error: "..." }` means it was rejected.
 * ------------------------------------------------------------------------- */

const PROVIDER_CANCEL_ENDPOINTS = {
    smmgen: { defaultUrl: 'https://smmgen.com/api/v2', json: true },
    smmcost: { defaultUrl: 'https://api.smmcost.com', json: true },
    jbsmmpanel: { defaultUrl: 'https://jbsmmpanel.com/api/v2' },
    worldofsmm: { defaultUrl: 'https://worldofsmm.com/api/v2' },
    g1618: { defaultUrl: 'https://g1618.com/api/v2' },
    oldsmm: { defaultUrl: 'https://oldsmm.com/api/v2' },
    apiowner: { defaultUrl: 'https://apiowner.com/api/v2' },
    tiksta: { defaultUrl: 'https://tiksta.com/api/v2' },
    smmraja: { defaultUrl: 'https://www.smmraja.com/api/v3' },
    smmtake: { defaultUrl: 'https://smmtake.com/api/v2' },
    quickmedia: { defaultUrl: 'https://thequickmediasoft.com/api/v2' }
};

/**
 * Whether the provider exposes the standard cancel action.
 */
export function providerSupportsCancel(provider) {
    return Object.prototype.hasOwnProperty.call(PROVIDER_CANCEL_ENDPOINTS, String(provider || '').toLowerCase());
}

/**
 * Sends a cancel request for one or more orders to a provider.
 *
 * @param {string} provider - Provider slug
 * @param {Array<string|number>} providerOrderIds - Provider order IDs (max 100)
 * @returns {Promise<any>} Raw parsed provider payload
 */
export async function cancelProviderOrders(provider, providerOrderIds) {
    const slug = String(provider || '').toLowerCase();
    const ids = (Array.isArray(providerOrderIds) ? providerOrderIds : [providerOrderIds])
        .map(id => String(id).trim())
        .filter(Boolean)
        .slice(0, 100);

    if (ids.length === 0) throw new Error('No provider order IDs supplied');

    const endpoint = PROVIDER_CANCEL_ENDPOINTS[slug];
    let apiUrl;
    let apiKey;

    if (endpoint) {
        const credentials = await getProviderCredentials(slug, endpoint.defaultUrl);
        apiUrl = credentials.url;
        apiKey = credentials.key;
    } else {
        // Dynamic (database managed) providers
        const { getDynamicProviderBySlug } = await import('./dynamicProviderClient.js');
        const dynamicProvider = await getDynamicProviderBySlug(slug);
        if (!dynamicProvider || dynamicProvider.status !== 'active') {
            throw new Error(`Unsupported cancel provider: ${provider}`);
        }
        apiUrl = dynamicProvider.api_url;
        apiKey = dynamicProvider.api_key;
    }

    if (!apiKey || String(apiKey).includes('PLACEHOLDER')) {
        throw new Error(`${provider} API key not configured`);
    }

    const payload = {
        key: apiKey,
        action: 'cancel',
        orders: ids.join(',')
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': endpoint?.json ? 'application/json' : 'application/x-www-form-urlencoded' },
            body: endpoint?.json ? JSON.stringify(payload) : new URLSearchParams(payload).toString(),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        let data = null;
        try {
            data = await response.json();
        } catch (jsonError) {
            data = null;
        }

        if (!response.ok) {
            const error = new Error(data?.error || data?.message || `${provider} cancel failed with status ${response.status}`);
            error.providerDetails = data;
            error.providerStatus = response.status;
            throw error;
        }

        if (!data) {
            throw new Error(`${provider} returned an empty cancel response`);
        }

        return data;
    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            const timeoutError = new Error(`${provider} cancel request timed out`);
            timeoutError.timeout = true;
            throw timeoutError;
        }
        throw error;
    }
}

/**
 * Normalizes the many shapes a panel may answer a cancel request with into
 * `Map<providerOrderId, { accepted, error }>`.
 *
 * Handles: `[{ order, cancel }]`, `{ "<id>": { cancel } }`, `{ order, cancel }`
 * and a bare `{ cancel: 1 }` / `{ error: "..." }` for single-order requests.
 *
 * @param {any} payload - Raw provider payload
 * @param {Array<string|number>} requestedIds - IDs that were sent to the provider
 * @returns {Map<string, {accepted: boolean, error: string|null}>}
 */
export function normalizeCancelResponse(payload, requestedIds = []) {
    const ids = (requestedIds || []).map(id => String(id).trim()).filter(Boolean);
    const results = new Map();
    const onlyId = ids.length === 1 ? ids[0] : null;

    const readValue = (value) => {
        if (value === undefined || value === null) {
            return { accepted: false, error: 'Provider did not return a cancel result' };
        }
        if (typeof value === 'object') {
            if (value.error) return { accepted: false, error: String(value.error) };
            if (value.message && value.cancel === undefined) return { accepted: false, error: String(value.message) };
            if (value.cancel !== undefined) return readValue(value.cancel);
            if (value.status !== undefined) return readValue(value.status);
            if (value.success !== undefined) return readValue(value.success);
            return { accepted: false, error: 'Unexpected cancel response from provider' };
        }
        const text = String(value).trim();
        const lowered = text.toLowerCase();
        if (['1', 'true', 'yes', 'success', 'accepted', 'queued', 'ok'].includes(lowered)) {
            return { accepted: true, error: null };
        }
        if (['0', 'false', 'no', 'rejected'].includes(lowered)) {
            return { accepted: false, error: 'Cancel rejected by provider' };
        }
        return { accepted: false, error: text || 'Cancel rejected by provider' };
    };

    const assign = (rawId, rawValue) => {
        const key = rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
            ? String(rawId).trim()
            : onlyId;
        if (!key) return;
        results.set(key, readValue(rawValue));
    };

    if (Array.isArray(payload)) {
        payload.forEach(entry => {
            if (entry && typeof entry === 'object') {
                assign(entry.order ?? entry.id ?? entry.order_id, entry.cancel !== undefined ? entry.cancel : entry);
            } else {
                assign(null, entry);
            }
        });
    } else if (payload && typeof payload === 'object') {
        const hasEntryShape = payload.cancel !== undefined || payload.error !== undefined;
        if (hasEntryShape) {
            assign(payload.order ?? payload.id ?? null, payload.cancel !== undefined ? payload.cancel : payload.error);
        } else {
            Object.entries(payload).forEach(([key, value]) => {
                if (ids.length === 0 || ids.includes(key)) assign(key, value);
            });
        }
    } else {
        assign(null, payload);
    }

    // Any requested ID the panel did not answer for is treated as unresolved.
    ids.forEach(id => {
        if (!results.has(id)) results.set(id, { accepted: false, error: 'Provider did not return a cancel result' });
    });

    return results;
}



/* ------------------------------------------------------------------------- *
 * Extended SMM v2 Order Placement (All 15 Order Types), Batch Status & Refill
 * ------------------------------------------------------------------------- */

const EXTRA_ORDER_PARAM_KEYS = [
    'runs',
    'interval',
    'usernames',
    'hashtags',
    'hashtag',
    'username',
    'media',
    'answer_number',
    'groups',
    'min',
    'max',
    'posts',
    'old_posts',
    'delay',
    'expiry',
    'country',
    'device',
    'type_of_traffic',
    'google_keyword',
    'referring_url'
];

/**
 * Places an order with any built-in or dynamic provider, forwarding all
 * standard and extended SMM v2 parameters across all 15 order types.
 */
export async function placeProviderOrderExtended(provider, params = {}) {
    const slug = String(provider || '').toLowerCase().trim();
    const hasExtra = EXTRA_ORDER_PARAM_KEYS.some(
        k => params[k] !== undefined && params[k] !== null && String(params[k]).trim() !== ''
    );

    if (!hasExtra) {
        return await placeProviderOrder(slug, params);
    }

    const endpoint = PROVIDER_CANCEL_ENDPOINTS[slug];
    if (!endpoint) {
        const { getDynamicProviderBySlug, placeDynamicOrder } = await import('./dynamicProviderClient.js');
        const dynamicProvider = await getDynamicProviderBySlug(slug);
        if (dynamicProvider && dynamicProvider.status === 'active') {
            return await placeDynamicOrder(dynamicProvider, params);
        }
        throw new Error(`Unsupported provider: ${provider}`);
    }

    const { url: apiUrl, key: apiKey } = await getProviderCredentials(slug, endpoint.defaultUrl);
    if (!apiKey || String(apiKey).includes('PLACEHOLDER')) {
        throw new Error(`${provider} API key not configured`);
    }

    const payload = {
        key: apiKey,
        action: 'add',
        service: String(params.service).trim()
    };

    if (params.link !== undefined && params.link !== null && String(params.link).trim() !== '') {
        payload.link = String(params.link).trim();
    }
    if (params.quantity !== undefined && params.quantity !== null && String(params.quantity).trim() !== '') {
        payload.quantity = endpoint.json ? parseInt(params.quantity, 10) : String(params.quantity);
    }
    if (params.comments !== undefined && params.comments !== null && String(params.comments).trim() !== '') {
        payload.comments = Array.isArray(params.comments) ? params.comments.join('\n') : String(params.comments).trim();
    }

    for (const k of EXTRA_ORDER_PARAM_KEYS) {
        const val = params[k];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
            payload[k] = Array.isArray(val) ? val.join('\n') : String(val).trim();
        }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': endpoint.json ? 'application/json' : 'application/x-www-form-urlencoded' },
            body: endpoint.json ? JSON.stringify(payload) : new URLSearchParams(payload).toString(),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        let data = null;
        try {
            data = await response.json();
        } catch {
            data = null;
        }

        if (!response.ok) {
            const errorMessage = data?.error || data?.message || `${provider} API error: ${response.status}`;
            const error = new Error(errorMessage);
            error.providerDetails = data;
            error.providerStatus = response.status;
            throw error;
        }

        return data;
    } catch (err) {
        clearTimeout(timeoutId);
        throw err;
    }
}

/**
 * Resolves API URL, API key, and JSON mode for any built-in or dynamic provider.
 */
export async function resolveProviderConnection(provider) {
    const slug = String(provider || '').toLowerCase().trim();
    const endpoint = PROVIDER_CANCEL_ENDPOINTS[slug];
    if (endpoint) {
        const { url, key } = await getProviderCredentials(slug, endpoint.defaultUrl);
        return { slug, apiUrl: url, apiKey: key, isJson: !!endpoint.json };
    }
    const { getDynamicProviderBySlug } = await import('./dynamicProviderClient.js');
    const dynamicProvider = await getDynamicProviderBySlug(slug);
    if (!dynamicProvider || dynamicProvider.status !== 'active') {
        throw new Error(`Unsupported provider: ${provider}`);
    }
    return {
        slug,
        apiUrl: dynamicProvider.api_url,
        apiKey: dynamicProvider.api_key,
        isJson: false
    };
}

/**
 * Creates a refill request at the upstream provider for one or more provider order IDs.
 *
 * @param {string} provider - Provider slug
 * @param {Array<string|number>|string|number} providerOrderIds - Single ID or array of IDs (max 100)
 * @returns {Promise<any>} Raw parsed provider response
 */
export async function createProviderRefill(provider, providerOrderIds) {
    const isBulk = Array.isArray(providerOrderIds);
    const ids = (isBulk ? providerOrderIds : [providerOrderIds])
        .map(id => String(id).trim())
        .filter(Boolean)
        .slice(0, 100);

    if (ids.length === 0) throw new Error('No provider order IDs supplied for refill');

    const { apiUrl, apiKey, isJson } = await resolveProviderConnection(provider);
    if (!apiKey || String(apiKey).includes('PLACEHOLDER')) {
        throw new Error(`${provider} API key not configured`);
    }

    const payload = {
        key: apiKey,
        action: 'refill'
    };

    if (isBulk && ids.length > 1) {
        payload.orders = ids.join(',');
    } else {
        payload.order = ids[0];
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': isJson ? 'application/json' : 'application/x-www-form-urlencoded' },
            body: isJson ? JSON.stringify(payload) : new URLSearchParams(payload).toString(),
            signal: controller.signal
        });

        clearTimeout(timeoutId);
        const data = await response.json().catch(() => null);
        if (!response.ok && !data) {
            throw new Error(`${provider} refill failed with status ${response.status}`);
        }
        return data;
    } catch (err) {
        clearTimeout(timeoutId);
        throw err;
    }
}

/**
 * Fetches refill status from the upstream provider for one or more provider refill IDs.
 *
 * @param {string} provider - Provider slug
 * @param {Array<string|number>|string|number} providerRefillIds - Single ID or array of IDs (max 100)
 * @returns {Promise<any>} Raw parsed provider response
 */
export async function fetchProviderRefillStatus(provider, providerRefillIds) {
    const isBulk = Array.isArray(providerRefillIds);
    const ids = (isBulk ? providerRefillIds : [providerRefillIds])
        .map(id => String(id).trim())
        .filter(Boolean)
        .slice(0, 100);

    if (ids.length === 0) throw new Error('No provider refill IDs supplied');

    const { apiUrl, apiKey, isJson } = await resolveProviderConnection(provider);
    if (!apiKey || String(apiKey).includes('PLACEHOLDER')) {
        throw new Error(`${provider} API key not configured`);
    }

    const payload = {
        key: apiKey,
        action: 'refill_status'
    };

    if (isBulk && ids.length > 1) {
        payload.refills = ids.join(',');
    } else {
        payload.refill = ids[0];
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': isJson ? 'application/json' : 'application/x-www-form-urlencoded' },
            body: isJson ? JSON.stringify(payload) : new URLSearchParams(payload).toString(),
            signal: controller.signal
        });

        clearTimeout(timeoutId);
        const data = await response.json().catch(() => null);
        if (!response.ok && !data) {
            throw new Error(`${provider} refill_status failed with status ${response.status}`);
        }
        return data;
    } catch (err) {
        clearTimeout(timeoutId);
        throw err;
    }
}

/**
 * Normalizes upstream refill creation response into Map<providerOrderId, { refillId, error }>.
 */
export function normalizeRefillCreateResponse(payload, requestedIds = []) {
    const ids = (requestedIds || []).map(id => String(id).trim()).filter(Boolean);
    const results = new Map();
    const onlyId = ids.length === 1 ? ids[0] : null;

    const parseEntry = (val) => {
        if (val === undefined || val === null) {
            return { refillId: null, error: 'Refill not available' };
        }
        if (typeof val === 'object') {
            if (val.error) return { refillId: null, error: String(val.error) };
            if (val.refill !== undefined) return parseEntry(val.refill);
            if (val.id !== undefined) return { refillId: String(val.id), error: null };
            return { refillId: null, error: 'Refill rejected by provider' };
        }
        return { refillId: String(val).trim(), error: null };
    };

    if (Array.isArray(payload)) {
        for (const item of payload) {
            if (item && typeof item === 'object') {
                const oid = String(item.order ?? item.order_id ?? item.id ?? onlyId ?? '').trim();
                if (oid) {
                    results.set(oid, parseEntry(item.refill !== undefined ? item.refill : item));
                }
            }
        }
    } else if (payload && typeof payload === 'object') {
        if (payload.refill !== undefined || payload.error !== undefined) {
            const oid = String(payload.order ?? onlyId ?? '').trim();
            if (oid) {
                results.set(oid, parseEntry(payload.error ? { error: payload.error } : payload.refill));
            }
        } else {
            for (const [k, v] of Object.entries(payload)) {
                results.set(String(k).trim(), parseEntry(v));
            }
        }
    }

    for (const id of ids) {
        if (!results.has(id)) {
            results.set(id, { refillId: null, error: 'Refill not available for this order' });
        }
    }

    return results;
}
