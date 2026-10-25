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

    // 1. Check order_refunds table created today
    console.log('--- order_refunds created today ---');
    try {
        const { data: refunds, error: refErr } = await supabase
            .from('order_refunds')
            .select('*')
            .gte('created_at', todayStart);

        if (refErr) {
            console.log('order_refunds error:', refErr.message);
        } else {
            const sumRefunds = (refunds || []).reduce((acc, r) => acc + Number(r.amount || 0), 0);
            console.log(`Total order_refunds count today: ${refunds.length}, Total amount: ${sumRefunds.toFixed(2)} GHS`);
            // Check breakdown around 17:00 - 18:00
            const backfillRefunds = refunds.filter(r => r.created_at >= '2026-10-24T17:00:00Z' && r.created_at <= '2026-10-24T18:00:00Z');
            const sumBackfill = backfillRefunds.reduce((acc, r) => acc + Number(r.amount || 0), 0);
            console.log(`Refunds between 17:00 and 18:00: count=${backfillRefunds.length}, amount=${sumBackfill.toFixed(2)} GHS`);
        }
    } catch (e) {
        console.log('order_refunds table exception:', e.message);
    }

    // 2. Check balance_audit_log positive adjustments today where transaction_id IS NULL
    console.log('\n--- Balance credits without transaction_id today (e.g. refunds/admin adjustments) ---');
    const { data: nullTxCredits } = await supabase
        .from('balance_audit_log')
        .select('*')
        .gte('created_at', todayStart)
        .is('transaction_id', null)
        .gt('change_amount', 0);

    const sumNullTx = (nullTxCredits || []).reduce((acc, c) => acc + Number(c.change_amount || 0), 0);
    console.log(`Count: ${nullTxCredits?.length || 0}, Total credited to wallets: ${sumNullTx.toFixed(2)} GHS`);

    // Group by hour
    const byHour = {};
    for (const c of (nullTxCredits || [])) {
        const hour = c.created_at.substring(0, 13);
        byHour[hour] = (byHour[hour] || 0) + Number(c.change_amount || 0);
    }
    console.log('Credits by hour:', byHour);

    // 3. Check all transactions where type != 'deposit' or type is strange
    console.log('\n--- All transaction types today ---');
    const { data: allTypes } = await supabase
        .from('transactions')
        .select('type, status, amount')
        .gte('created_at', todayStart);

    const typeSummary = {};
    for (const t of (allTypes || [])) {
        const key = `${t.type}_${t.status}`;
        typeSummary[key] = (typeSummary[key] || 0) + Number(t.amount || 0);
    }
    console.log('Transaction sums by type & status:', typeSummary);
}

run();
