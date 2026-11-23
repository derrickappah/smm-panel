import { verifyAuth, getServiceRoleClient } from './utils/auth.js';
import { setCorsHeaders } from './utils/corsHeaders.js';

const ALLOWED_REDIRECT_HOSTS = new Set([
  'www.boostupgh.com',
  'boostupgh.com',
  'localhost'
]);

const ALLOWED_CALLBACK_HOSTS = new Set([
  'www.boostupgh.com',
  'boostupgh.com',
  'spihsvdchouynfbsotwq.supabase.co'
]);

function validateTrustedUrl(rawUrl, allowedHosts, defaultUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: true, url: defaultUrl };
  }
  let normalized = rawUrl.trim();
  if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
    normalized = `https://${normalized}`;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
      return { valid: false, url: null };
    }
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
      return { valid: false, url: null };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, url: null };
  }
}


export default async function handler(req, res) {
  // Enable CORS
  setCorsHeaders(req, res);

  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Authenticate user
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



    const {
      email,
      externalref,
      callback,
      redirect,
      reusable = '0',
      metadata = {}
    } = req.body;

    // Validate required fields
    if (!externalref || typeof externalref !== 'string') {
      return res.status(400).json({
        error: 'Missing required field: externalref is required'
      });
    }

    // Bind checkout strictly to the authenticated user's pending deposit row
    const supabase = getServiceRoleClient();
    const { data: transaction, error: txError } = await supabase
      .from('transactions')
      .select('id, user_id, amount, status, deposit_method, moolre_reference')
      .eq('moolre_reference', externalref.trim())
      .eq('user_id', user.id)
      .maybeSingle();

    if (txError || !transaction) {
      return res.status(404).json({
        error: 'Pending deposit transaction not found for this account'
      });
    }

    if (transaction.status !== 'pending') {
      return res.status(400).json({
        error: `Deposit transaction is not pending (current status: ${transaction.status})`
      });
    }

    if (transaction.deposit_method && transaction.deposit_method !== 'moolre_web') {
      return res.status(400).json({
        error: 'Deposit transaction is not configured for Moolre Web'
      });
    }

    const authoritativeAmount = Number(transaction.amount);
    if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0) {
      return res.status(400).json({
        error: 'Invalid deposit amount on transaction record'
      });
    }

    // Sanitize and ensure a valid email address for Moolre API (some users register with phone or have invalid email strings)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const candidateEmail = String(email || user?.email || '').trim().replace(/\s+/g, '');
    const safeEmail = emailRegex.test(candidateEmail)
      ? candidateEmail
      : (emailRegex.test(String(user?.email || '').trim())
          ? String(user.email).trim()
          : `user-${String(user?.id || 'customer').slice(0, 8)}@boostupgh.com`);

    // Get Moolre credentials from environment variables (never allow client override of accountnumber)
    const moolreApiUser = process.env.MOOLRE_API_USER;
    const moolreApiPubkey = process.env.MOOLRE_API_PUBKEY;
    const moolreAccountNumber = process.env.MOOLRE_ACCOUNT_NUMBER;

    if (!moolreApiUser || !moolreApiPubkey || !moolreAccountNumber) {
      console.error('Moolre credentials are not configured');
      return res.status(500).json({
        error: 'Moolre is not configured on the server. Please contact support.'
      });
    }

    // Validate redirect and callback URLs against trusted hosts
    const redirectCheck = validateTrustedUrl(
      redirect,
      ALLOWED_REDIRECT_HOSTS,
      'https://www.boostupgh.com/dashboard'
    );
    if (!redirectCheck.valid) {
      return res.status(400).json({ error: 'Invalid redirect URL host' });
    }

    const callbackCheck = validateTrustedUrl(
      callback,
      ALLOWED_CALLBACK_HOSTS,
      'https://www.boostupgh.com/api/moolre-web-callback'
    );
    if (!callbackCheck.valid) {
      return res.status(400).json({ error: 'Invalid callback URL host' });
    }

    const moolreRequest = {
      type: 1,
      amount: authoritativeAmount.toString(),
      email: safeEmail,
      externalref: transaction.moolre_reference,
      callback: callbackCheck.url,
      redirect: redirectCheck.url,
      reusable: reusable === '1' ? '1' : '0',
      currency: 'GHS',
      accountnumber: moolreAccountNumber,
      metadata: {
        ...(metadata && typeof metadata === 'object' ? metadata : {}),
        transaction_id: transaction.id,
        user_id: user.id
      }
    };

    console.log('Sending request to Moolre API:', {
      url: 'https://api.moolre.com/embed/link',
      request: {
        ...moolreRequest,
        accountnumber: moolreAccountNumber ? '***' : undefined
      },
      headers: {
        'X-API-USER': moolreApiUser ? '***' : undefined,
        'X-API-PUBKEY': moolreApiPubkey ? '***' : undefined
      }
    });

    // Make request to Moolre embed/link API (with 1 retry on transient network failure)
    let moolreResponse;
    const moolreFetchOpts = {
      method: 'POST',
      headers: {
        'X-API-USER': moolreApiUser,
        'X-API-PUBKEY': moolreApiPubkey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(moolreRequest)
    };
    try {
      try {
        moolreResponse = await fetch('https://api.moolre.com/embed/link', moolreFetchOpts);
      } catch {
        await new Promise(r => setTimeout(r, 700));
        moolreResponse = await fetch('https://api.moolre.com/embed/link', moolreFetchOpts);
      }
    } catch (fetchError) {
      console.warn('Network error calling Moolre API:', fetchError.message);
      return res.status(502).json({
        success: false,
        error: 'Failed to connect to Moolre API. Please try again in a moment.',
        message: fetchError.message
      });
    }

    let moolreData;
    try {
      const responseText = await moolreResponse.text();
      console.log('Raw Moolre API response text:', responseText);

      if (!responseText || responseText.trim() === '') {
        throw new Error('Empty response from Moolre API');
      }

      moolreData = JSON.parse(responseText);
    } catch (parseError) {
      console.error('Failed to parse Moolre API response:', parseError);
      return res.status(500).json({
        success: false,
        error: 'Invalid response from Moolre API',
        message: parseError.message,
        status: moolreResponse.status,
        statusText: moolreResponse.statusText
      });
    }

    console.log('Moolre API response status:', moolreResponse.status);
    console.log('Moolre API response data:', JSON.stringify(moolreData, null, 2));

    // POS09 code indicates successful payment link generation
    const isSuccessCode = moolreData.code === 'POS09' ||
      moolreData.code === '200' ||
      moolreData.code?.startsWith('200');

    // Check for Moolre error codes (similar to regular Moolre API)
    // But exclude POS09 which is actually a success code
    if (moolreData.code && !isSuccessCode) {
      console.error('Moolre API error code:', moolreData.code, moolreData);
      return res.status(moolreResponse.status || 500).json({
        success: false,
        error: moolreData.message || moolreData.error || moolreData.msg || 'Failed to initialize Moolre Web payment',
        code: moolreData.code,
        details: moolreData
      });
    }

    if (!moolreResponse.ok && !isSuccessCode) {
      console.error('Moolre API HTTP error:', moolreData);
      return res.status(moolreResponse.status || 500).json({
        success: false,
        error: moolreData.message || moolreData.error || moolreData.msg || 'Failed to initialize Moolre Web payment',
        details: moolreData
      });
    }

    // Helper function to recursively search for URLs/links in an object
    const findLinkInObject = (obj, depth = 0, maxDepth = 5) => {
      if (depth > maxDepth || !obj || typeof obj !== 'object') return null;

      // Check common link field names
      const linkFields = ['link', 'url', 'payment_link', 'paymentUrl', 'pos_link', 'payment_url', 'checkout_url', 'redirect_url'];
      for (const field of linkFields) {
        if (obj[field] && typeof obj[field] === 'string' && (obj[field].startsWith('http://') || obj[field].startsWith('https://'))) {
          return obj[field];
        }
      }

      // Recursively search in nested objects and arrays
      for (const key in obj) {
        if (obj.hasOwnProperty(key)) {
          const value = obj[key];
          if (typeof value === 'object' && value !== null) {
            const found = findLinkInObject(value, depth + 1, maxDepth);
            if (found) return found;
          }
        }
      }

      return null;
    };

    // Check if response contains a payment link - try multiple possible response structures
    // Also check in details object for POS09 responses
    let paymentLink = moolreData.link ||
      moolreData.data?.link ||
      moolreData.details?.link ||
      moolreData.url ||
      moolreData.data?.url ||
      moolreData.details?.url ||
      moolreData.payment_link ||
      moolreData.data?.payment_link ||
      moolreData.details?.payment_link ||
      moolreData.paymentUrl ||
      moolreData.data?.paymentUrl ||
      moolreData.details?.paymentUrl ||
      moolreData.pos_link ||
      moolreData.data?.pos_link ||
      moolreData.details?.pos_link;

    // If not found in common locations, do a deep search
    if (!paymentLink) {
      console.log('Payment link not found in common locations, performing deep search...');
      paymentLink = findLinkInObject(moolreData);
      if (paymentLink) {
        console.log('Found payment link via deep search:', paymentLink);
      }
    }

    if (!paymentLink) {
      // If POS09 code indicates success but no link found, log the full structure for debugging
      if (isSuccessCode) {
        console.warn('POS09 success code but payment link not found. Full response:', JSON.stringify(moolreData, null, 2));
        // Log all string values that might be URLs
        const allStrings = [];
        const extractStrings = (obj, path = '') => {
          if (!obj || typeof obj !== 'object') return;
          for (const key in obj) {
            if (obj.hasOwnProperty(key)) {
              const value = obj[key];
              const currentPath = path ? `${path}.${key}` : key;
              if (typeof value === 'string') {
                if (value.startsWith('http://') || value.startsWith('https://')) {
                  allStrings.push({ path: currentPath, value });
                }
              } else if (typeof value === 'object' && value !== null) {
                extractStrings(value, currentPath);
              }
            }
          }
        };
        extractStrings(moolreData);
        console.log('All URLs found in response:', allStrings);

        // If we found any URLs, use the first one (likely the payment link)
        if (allStrings.length > 0) {
          const foundUrl = allStrings[0].value;
          console.log('Using first URL found as payment link:', foundUrl);
          return res.status(200).json({
            success: true,
            payment_link: foundUrl,
            reference: externalref,
            code: moolreData.code,
            data: moolreData
          });
        }
      }

      console.error('Moolre API response missing payment link. Full response:', JSON.stringify(moolreData, null, 2));
      return res.status(500).json({
        success: false,
        error: isSuccessCode ? 'Payment link generated but not found in response' : 'Failed to get payment link from Moolre',
        code: moolreData.code,
        details: moolreData,
        message: 'The Moolre API response did not contain a payment link. Please check the API response structure.'
      });
    }

    // Return success response with payment link
    return res.status(200).json({
      success: true,
      payment_link: paymentLink,
      reference: externalref,
      code: moolreData.code,
      data: moolreData
    });

  } catch (error) {
    console.error('Error initializing Moolre Web payment:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to initialize payment',
      message: error.message
    });
  }
}
