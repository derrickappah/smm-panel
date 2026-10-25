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

    const { count, error } = await supabase
        .from('transactions')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', todayStart);

    console.log('Total transactions in transactions table created today:', count);

    // Fetch ALL transactions with pagination
    let all = [];
    let page = 0;
    while (true) {
        const { data, error } = await supabase
            .from('transactions')
            .select('id, user_id, amount, type, status, deposit_method, created_at, updated_at, moolre_id, moolre_reference, hubtel_transaction_id')
            .gte('created_at', todayStart)
            .range(page * 1000, (page + 1) * 1000 - 1);
        if (error || !data || data.length === 0) break;
        all.push(...data);
        page++;
    }
    console.log('Fetched total transactions today:', all.length);

    const breakdown = {};
    for (const t of all) {
        const key = `${t.type}_${t.status}`;
        if (!breakdown[key]) breakdown[key] = { count: 0, sum: 0 };
        breakdown[key].count++;
        breakdown[key].sum += Number(t.amount || 0);
    }
    console.log('Breakdown:', breakdown);

    // Check deposits by gateway
    const depositsApproved = all.filter(t => t.type === 'deposit' && t.status === 'approved');
    console.log(`Total deposit approved: ${depositsApproved.length} txs, Sum = ${depositsApproved.reduce((a, b) => a + Number(b.amount || 0), 0)} GHS`);

    const gw = {};
    for (const d of depositsApproved) {
        const m = d.deposit_method || 'none';
        gw[m] = (gw[m] || 0) + Number(d.amount || 0);
    }
    console.log('Approved deposits by gateway:', gw);
}

run();
