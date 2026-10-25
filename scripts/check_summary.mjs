import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const content = fs.readFileSync('.env', 'utf8').replace(/\x00/g, '');
const env = content.split('\n').reduce((acc, line) => {
    const [k, ...v] = line.split('=');
    if (k && v.length) acc[k.trim()] = v.join('=').trim().replace(/^['"]|['"]$/g, '');
    return acc;
}, {});

const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

async function run() {
    const todayStart = '2026-10-24T00:00:00.000Z';

    // 1. Look for all balance_audit_log entries with change_amount >= 50
    console.log('--- Large balance credits today (change_amount >= 50) ---');
    const { data: largeCredits } = await supabase
        .from('balance_audit_log')
        .select('*')
        .gte('created_at', todayStart)
        .gte('change_amount', 50)
        .order('change_amount', { ascending: false });

    console.log(`Found ${largeCredits?.length || 0} large credits:`);
    for (const c of (largeCredits || [])) {
        console.log(`User: ${c.user_id} | Old: ${c.old_balance} | New: ${c.new_balance} | Change: +${c.change_amount} | Reason: ${c.change_reason} | Tx: ${c.transaction_id} | Time: ${c.created_at}`);
    }

    // 2. Look for all transactions approved today >= 50
    console.log('\n--- Approved deposits today >= 50 GHS ---');
    const { data: appTxs } = await supabase
        .from('transactions')
        .select('id, user_id, amount, status, deposit_method, created_at, updated_at, moolre_id, paystack_reference, hubtel_transaction_id')
        .eq('type', 'deposit')
        .eq('status', 'approved')
        .gte('created_at', todayStart)
        .gte('amount', 50)
        .order('amount', { ascending: false });

    console.log(`Found ${appTxs?.length || 0} approved deposits >= 50 GHS:`);
    for (const t of (appTxs || [])) {
        console.log(`Amount: ${t.amount} GHS | Method: ${t.deposit_method} | Created: ${t.created_at} | Updated: ${t.updated_at} | TxID: ${t.id} | User: ${t.user_id}`);
    }

    // 3. What is total deposits breakdown by deposit_method today?
    console.log('\n--- Total Approved Deposits Today by deposit_method ---');
    const { data: allApproved } = await supabase
        .from('transactions')
        .select('id, amount, deposit_method')
        .eq('type', 'deposit')
        .eq('status', 'approved')
        .gte('created_at', todayStart);

    const byMethod = {};
    const countByMethod = {};
    let totalAll = 0;
    for (const t of (allApproved || [])) {
        const m = t.deposit_method || 'unknown';
        byMethod[m] = (byMethod[m] || 0) + Number(t.amount || 0);
        countByMethod[m] = (countByMethod[m] || 0) + 1;
        totalAll += Number(t.amount || 0);
    }
    console.log('Total approved amount:', totalAll, 'GHS across', allApproved?.length, 'transactions');
    for (const m of Object.keys(byMethod)) {
        console.log(`  ${m}: ${byMethod[m].toFixed(2)} GHS (${countByMethod[m]} transactions)`);
    }

    // 4. Did any expired transactions get approved without updating status, or vice-versa?
    // Check if any transactions updated to approved today where created_at was today or before
    const { data: allApprovedUpdatedToday } = await supabase
        .from('transactions')
        .select('id, amount, status, deposit_method, created_at, updated_at')
        .eq('type', 'deposit')
        .eq('status', 'approved')
        .gte('updated_at', todayStart);

    console.log('\nTotal transactions marked approved with updated_at >= today:', allApprovedUpdatedToday?.length);
    let totalUpdatedToday = 0;
    for (const t of (allApprovedUpdatedToday || [])) {
        totalUpdatedToday += Number(t.amount || 0);
    }
    console.log('Sum of transactions marked approved with updated_at >= today:', totalUpdatedToday, 'GHS');
}

run();
