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

    // 1. Check balance_audit_log if it exists
    console.log('--- Checking balance_audit_log today ---');
    try {
        const { data: balLogs, error: balErr } = await supabase
            .from('balance_audit_log')
            .select('*')
            .gte('created_at', todayStart)
            .order('created_at', { ascending: false });
        if (balErr) {
            console.log('balance_audit_log query error:', balErr.message);
        } else {
            console.log(`Found ${balLogs.length} balance_audit_log entries today:`);
            for (const log of balLogs) {
                console.log(JSON.stringify(log));
            }
        }
    } catch (e) {
        console.log('balance_audit_log not queryable:', e.message);
    }

    // 2. Check admin_audit_log or admin_logs
    console.log('\n--- Checking audit_logs / admin_logs today ---');
    for (const table of ['admin_audit_logs', 'audit_logs', 'admin_actions']) {
        const { data, error } = await supabase.from(table).select('*').gte('created_at', todayStart).limit(20);
        if (!error && data) {
            console.log(`Found entries in ${table}:`, data.length);
            console.log(data);
        }
    }

    // 3. Check transactions of amounts >= 100 GHS approved today
    console.log('\n--- Approved deposits today >= 100 GHS ---');
    const { data: highApproved, error: errHigh } = await supabase
        .from('transactions')
        .select('*')
        .eq('type', 'deposit')
        .eq('status', 'approved')
        .gte('created_at', todayStart)
        .gte('amount', 100)
        .order('amount', { ascending: false });

    if (highApproved) {
        console.log(`Found ${highApproved.length} approved deposits >= 100 GHS:`);
        for (const t of highApproved) {
            console.log(`Amount: ${t.amount} GHS | Created: ${t.created_at} | Method: ${t.deposit_method} | User: ${t.user_id} | Ref: ${t.paystack_reference || t.manual_reference || t.moolre_reference}`);
        }
    }

    // 4. Check the 3 users who initiated 1000 GHS deposits:
    const users1000 = ['ec8fa305-e8a5-4c79-b01a-51a6aea4234e', '23c8dd35-eb1e-4b73-9882-3b299c4de00e', '508fac87-19e8-4e91-820d-0c4b3ca9b8dc'];
    console.log('\n--- Profiles and transaction history of users who attempted 1000 GHS today ---');
    const { data: userProfiles } = await supabase
        .from('profiles')
        .select('id, name, email, phone_number, balance, created_at')
        .in('id', users1000);

    console.log('Profiles:', userProfiles);

    for (const uid of users1000) {
        const { data: userTxs } = await supabase
            .from('transactions')
            .select('*')
            .eq('user_id', uid)
            .gte('created_at', todayStart);
        console.log(`Transactions today for user ${uid}:`, userTxs);
    }
}

run();
