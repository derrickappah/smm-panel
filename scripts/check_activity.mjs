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

    // 1. Check activity_logs for admin actions today
    console.log('--- activity_logs today ---');
    const { data: actLogs, error: actErr } = await supabase
        .from('activity_logs')
        .select('*')
        .gte('created_at', todayStart)
        .order('created_at', { ascending: false });

    if (actErr) {
        console.log('activity_logs error:', actErr.message);
    } else {
        console.log(`Found ${actLogs?.length || 0} activity logs today.`);
        const adminLogs = (actLogs || []).filter(l => 
            l.action_type?.includes('admin') || 
            l.action_type?.includes('deposit') || 
            l.action_type?.includes('verify') ||
            l.action_type?.includes('balance') ||
            l.action_type?.includes('refund') ||
            l.action_type?.includes('manual')
        );
        console.log(`Found ${adminLogs.length} relevant activity logs:`);
        for (const l of adminLogs) {
            console.log(`[${l.created_at}] Action: ${l.action_type} | Desc: ${l.description} | Details: ${JSON.stringify(l.details || l.metadata || {})}`);
        }
    }

    // 2. Check all deposit transactions today grouped by user and look at users with total deposits >= 500 GHS
    console.log('\n--- Users with total approved deposits today >= 200 GHS ---');
    const { data: approvedTxs } = await supabase
        .from('transactions')
        .select('id, user_id, amount, deposit_method, created_at, status, paystack_reference, moolre_id, moolre_reference, hubtel_transaction_id')
        .eq('type', 'deposit')
        .eq('status', 'approved')
        .gte('created_at', todayStart);

    const userMap = new Map();
    for (const t of (approvedTxs || [])) {
        if (!userMap.has(t.user_id)) userMap.set(t.user_id, { count: 0, total: 0, txs: [] });
        const u = userMap.get(t.user_id);
        u.count++;
        u.total += Number(t.amount || 0);
        u.txs.push(t);
    }

    const sortedUsers = [...userMap.entries()].sort((a, b) => b[1].total - a[1].total);
    for (const [userId, stats] of sortedUsers) {
        if (stats.total >= 100) {
            console.log(`User ${userId}: Total = ${stats.total.toFixed(2)} GHS (${stats.count} txs)`);
            for (const tx of stats.txs) {
                console.log(`    Tx: ${tx.id} | Amt: ${tx.amount} GHS | Method: ${tx.deposit_method} | Time: ${tx.created_at} | Ref: ${tx.moolre_reference || tx.hubtel_transaction_id || tx.moolre_id || tx.paystack_reference}`);
            }
        }
    }
}

run();
