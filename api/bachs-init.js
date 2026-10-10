import { verifyAuth, getServiceRoleClient } from './utils/auth.js';
import { setCorsHeaders } from './utils/corsHeaders.js';
import { rateLimit } from './middleware/rateLimit.js';
import { getBachsConfig } from './utils/bachsConfig.js';
import { logUserAction, logSecurityEvent } from './utils/activityLogger.js';

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // 1. Velocity Control / Rate Limiting
    const limitCheck = await rateLimit(req, res);
    if (limitCheck?.blocked) {
      return res.status(429).json({ error: limitCheck.message || 'Too many deposit attempts. Please wait a moment.' });
    }

    // 2. Authenticate User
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

    const { amount, phone_number } = req.body;

    // 3. Amount Validation
    const depositAmount = parseFloat(amount);
    if (isNaN(depositAmount) || depositAmount <= 0) {
      return res.status(400).json({ error: 'Invalid deposit amount' });
    }

    const supabase = getServiceRoleClient();

    // 4. Check if user is banned
    const { data: bannedUser } = await supabase
      .from('banned_users')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (bannedUser) {
      await logSecurityEvent({
        action_type: 'BANNED_USER_DEPOSIT_ATTEMPT',
        description: `Banned user ${user.id} attempted to initiate Bachs deposit`,
        metadata: { user_id: user.id, amount: depositAmount },
        req
      });
      return res.status(403).json({ error: 'Account suspended. Deposits are disabled.' });
    }

    // 5. Load Bachs configuration
    const config = await getBachsConfig(supabase);

    if (!config.isEnabled) {
      return res.status(400).json({ error: 'Bachs payment method is currently disabled' });
    }

    if (depositAmount < config.minDeposit) {
      return res.status(400).json({
        error: `Minimum deposit amount for Bachs is ₵${config.minDeposit.toFixed(2)}`,
        min_amount: config.minDeposit
      });
    }

    if (depositAmount > 10000) {
      return res.status(400).json({
        error: 'Maximum deposit amount for Bachs is ₵10,000.00',
        max_amount: 10000
      });
    }

    // 6. Fetch user profile for metadata
    const { data: profile } = await supabase
      .from('profiles')
      .select('name, email, phone_number')
      .eq('id', user.id)
      .maybeSingle();

    const fullName = profile?.name || user.user_metadata?.full_name || 'Customer';
    const email = profile?.email || user.email || 'customer@boostupgh.com';
    const userPhone = phone_number || profile?.phone_number || '';

    // Convenience fee: flat ₵0.50 added to charged amount, credited exact entered amount
    const convenienceFee = 0.50;
    const totalCharged = (depositAmount + convenienceFee).toFixed(2);
    // Bachs instruction: "Money is always a decimal string at currency's precision (e.g. '29.00'). Never use minor units."
    const depositAmountStr = depositAmount.toFixed(2);

    // Generate unique internal reference
    const reference = `BACHS_${Date.now()}_${Math.random().toString(36).substring(2, 9).toUpperCase()}`;

    // 7. Create pending transaction in database
    const { data: transaction, error: insertError } = await supabase
      .from('transactions')
      .insert({
        user_id: user.id,
        amount: depositAmount, // Exact amount credited to balance
        type: 'deposit',
        status: 'pending',
        deposit_method: 'bachs',
        payment_method: 'bachs',
        bachs_reference: reference
      })
      .select('id, amount, status, deposit_method, created_at')
      .single();

    if (insertError) {
      console.error('[Bachs Init] Failed to create transaction:', insertError);
      return res.status(500).json({
        error: 'Failed to record deposit transaction',
        details: insertError.message || insertError
      });
    }

    // Determine host origin for callbacks
    let origin = req.headers.origin || req.headers['x-forwarded-host'] || 'https://boostupgh.com';
    if (!origin.startsWith('http://') && !origin.startsWith('https://')) {
      origin = `https://${origin}`;
    }

    const successUrl = `${origin}/payment/callback?method=bachs&reference=${reference}&tx_id=${transaction.id}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${origin}/dashboard`;

    // 8. Prepare Bachs Checkout Session payload
    // Bachs POST /v1/checkout-sessions
    const sessionPayload = {
      pricing: {
        currency: 'GHS',
        amount: totalCharged
      },
      payment_methods: ['card', 'mobile_money'],
      customer: {
        email: email,
        name: fullName,
        ...(userPhone ? { phone: userPhone } : {})
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        transaction_id: transaction.id,
        user_id: user.id,
        internal_reference: reference,
        credited_amount: depositAmountStr,
        convenience_fee: convenienceFee.toFixed(2)
      }
    };

    console.log('[Bachs Init] Calling Checkout Sessions API:', {
      url: config.checkoutSessionsUrl,
      reference,
      totalCharged,
      currency: 'GHS'
    });

    const bachsRes = await fetch(config.checkoutSessionsUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.secretKey}`
      },
      body: JSON.stringify(sessionPayload)
    });

    const responseText = await bachsRes.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch (parseErr) {
      console.error('[Bachs Init] Invalid response format from Bachs API:', responseText);
      await supabase
        .from('transactions')
        .update({ status: 'failed', bachs_status: 'Gateway Response Error' })
        .eq('id', transaction.id);
      return res.status(502).json({ error: 'Bachs payment gateway returned an invalid response' });
    }

    console.log('[Bachs Init] Bachs API response status:', bachsRes.status, 'data:', data);

    const checkoutUrl = data.checkout_url || data.url || data.hosted_url;
    const checkoutId = data.id || data.checkout_id;

    if (bachsRes.ok && (checkoutUrl || checkoutId)) {
      // Store checkout ID on transaction
      await supabase
        .from('transactions')
        .update({
          bachs_checkout_id: checkoutId,
          bachs_status: data.status || 'open'
        })
        .eq('id', transaction.id);

      await logUserAction({
        userId: user.id,
        action: 'INITIATE_BACHS_DEPOSIT',
        details: {
          transaction_id: transaction.id,
          reference,
          amount: depositAmount,
          total_charged: totalCharged,
          checkout_id: checkoutId
        }
      });

      return res.status(200).json({
        success: true,
        checkout_url: checkoutUrl,
        checkout_id: checkoutId,
        reference,
        transaction_id: transaction.id,
        amount: depositAmount,
        total_charged: parseFloat(totalCharged)
      });
    } else {
      const errorMessage = data.message || data.error?.message || data.error || 'Failed to initialize Bachs checkout session';
      console.error('[Bachs Init] Bachs creation failed:', data);

      await supabase
        .from('transactions')
        .update({
          status: 'failed',
          bachs_status: `Failed: ${errorMessage}`
        })
        .eq('id', transaction.id);

      return res.status(bachsRes.status || 400).json({
        error: errorMessage,
        details: data
      });
    }
  } catch (error) {
    console.error('[Bachs Init] Internal Server Error:', error);
    return res.status(500).json({
      error: 'Failed to initiate Bachs deposit. Please try again or contact support.'
    });
  }
}
