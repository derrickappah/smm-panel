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
    console.log('Connecting to Supabase at:', supabaseUrl);
    const todayStart = '2026-10-24T00:00:00.000Z';
    const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('type', 'deposit')
        .gte('created_at', todayStart)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('Query error:', error);
        return;
    }

    console.log(`Found ${data.length} deposit records created on/after ${todayStart}`);
    
    // Group by status
    const byStatus = {};
    const sumByStatus = {};
    for (const t of data) {
        byStatus[t.status] = (byStatus[t.status] || 0) + 1;
        sumByStatus[t.status] = (sumByStatus[t.status] || 0) + Number(t.amount || 0);
    }
    console.log('Counts by status:', byStatus);
    console.log('Sums by status (GHS):', sumByStatus);

    // Also check updated_at >= todayStart in case an older deposit was approved today!
    const { data: updatedToday, error: errUpdated } = await supabase
        .from('transactions')
        .select('*')
        .eq('type', 'deposit')
        .gte('updated_at', todayStart)
        .lt('created_at', todayStart);

    if (errUpdated) {
        console.error('Error fetching updatedToday:', errUpdated);
    } else {
        console.log(`Deposits created BEFORE today but updated TODAY: ${updatedToday?.length || 0}`);
        for (const t of (updatedToday || [])) {
            console.log(`  ID: ${t.id}, Created: ${t.created_at}, Updated: ${t.updated_at}, Status: ${t.status}, Amount: ${t.amount}, Method: ${t.deposit_method || t.gateway}`);
        }
    }

    // Inspect all approved/completed deposits today
    const approved = data.filter(t => t.status === 'completed' || t.status === 'approved' || t.status === 'success');
    console.log(`\n--- ALL SUCCESSFUL/APPROVED DEPOSITS TODAY (${approved.length} total) ---`);
    for (const t of approved) {
        console.log(`[${t.created_at}] ID: ${t.id} | Amount: ${t.amount} GHS | Status: ${t.status} | Method: ${t.deposit_method || 'N/A'} | Ref: ${t.paystack_reference || t.manual_reference || t.moolre_reference || t.korapay_reference || 'none'} | User: ${t.user_id}`);
    }

    // Check for exact ~1000 GHS deposits or deposits that sum to ~1000 GHS
    console.log('\n--- DEPOSITS CLOSE TO 1000 GHS TODAY (OR NOTABLE AMOUNTS >= 500 GHS) ---');
    for (const t of data) {
        if (Number(t.amount) >= 500) {
            console.log(`Amount: ${t.amount} GHS | Status: ${t.status} | Created: ${t.created_at} | Method: ${t.deposit_method} | User: ${t.user_id} | Ref: ${t.paystack_reference || t.moolre_reference || t.manual_reference}`);
        }
    }

    // Check for duplicate references or transactions
    console.log('\n--- CHECKING DUPLICATES ---');
    const refMap = new Map();
    for (const t of data) {
        const refs = [t.paystack_reference, t.manual_reference, t.moolre_reference, t.moolre_id, t.korapay_reference].filter(Boolean);
        for (const r of refs) {
            if (!refMap.has(r)) refMap.set(r, []);
            refMap.get(r).push(t);
        }
    }
    for (const [r, list] of refMap.entries()) {
        if (list.length > 1) {
            console.log(`Duplicate reference found: ${r} (${list.length} occurrences)`);
            for (const item of list) {
                console.log(`  - ID: ${item.id}, Status: ${item.status}, Amount: ${item.amount}, Created: ${item.created_at}`);
            }
        }
    }
}

run();
