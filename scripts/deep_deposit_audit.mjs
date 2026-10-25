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

    // Fetch all approved deposits today
    let allDeposits = [];
    let page = 0;
    while (true) {
        const { data, error } = await supabase
            .from('transactions')
            .select('*')
            .eq('type', 'deposit')
            .eq('status', 'approved')
            .gte('created_at', todayStart)
            .range(page * 1000, (page + 1) * 1000 - 1);
        if (error || !data || data.length === 0) break;
        allDeposits.push(...data);
        page++;
    }

    console.log(`Analyzing ${allDeposits.length} approved deposits today...`);

    // 1. Check for duplicate provider references
    const idMap = new Map();
    for (const d of allDeposits) {
        const keys = [
            d.moolre_reference,
            d.moolre_id,
            d.hubtel_transaction_id,
            d.client_reference,
            d.checkout_id,
            d.paystack_reference,
            d.provider_event_id
        ].filter(Boolean);

        for (const k of keys) {
            if (!idMap.has(k)) idMap.set(k, []);
            idMap.get(k).push(d);
        }
    }

    console.log('\n--- DUPLICATE GATEWAY REFERENCES ---');
    let dupCount = 0;
    for (const [k, list] of idMap.entries()) {
        if (list.length > 1) {
            dupCount++;
            console.log(`Duplicate Key [${k}]: ${list.length} transactions:`);
            for (const tx of list) {
                console.log(`  Tx ${tx.id} | User ${tx.user_id} | Amount ${tx.amount} | Method ${tx.deposit_method} | Created ${tx.created_at}`);
            }
        }
    }
    if (dupCount === 0) console.log('No duplicate gateway references found within approved deposits today.');

    // 2. Check also across ALL transactions in DB (not just today) for these references!
    console.log('\n--- CHECKING IF TODAY\'S APPROVED REFERENCES EXIST IN OLDER TRANSACTIONS ---');
    let crossDayDups = 0;
    for (const d of allDeposits) {
        const ref = d.hubtel_transaction_id || d.moolre_id || d.checkout_id;
        if (!ref) continue;
        const { data: older } = await supabase
            .from('transactions')
            .select('id, user_id, amount, status, created_at')
            .eq('type', 'deposit')
            .eq('status', 'approved')
            .lt('created_at', todayStart)
            .or(`hubtel_transaction_id.eq.${ref},moolre_id.eq.${ref},checkout_id.eq.${ref}`);
        if (older && older.length > 0) {
            crossDayDups++;
            console.log(`CROSS-DAY DUPLICATE! Today Tx ${d.id} (${d.amount} GHS) matches older Tx:`, older);
        }
    }
    if (crossDayDups === 0) console.log('No cross-day duplicates found.');

    // 3. Check for admin approved deposits today
    console.log('\n--- DEPOSITS WITH ADMIN APPROVAL OR MANUAL APPROVAL TODAY ---');
    const adminApproved = allDeposits.filter(d => d.admin_id || d.admin_approved_by || d.deposit_method === 'manual');
    console.log(`Admin/manual approved count: ${adminApproved.length}`);
    for (const d of adminApproved) {
        console.log(`Tx ${d.id} | Amount: ${d.amount} | User: ${d.user_id} | Admin: ${d.admin_id || d.admin_approved_by} | Method: ${d.deposit_method} | Ref: ${d.manual_reference || d.moolre_reference || d.hubtel_transaction_id}`);
    }

    // 4. Check for suspiciously identical deposits (same user, same amount, within 5 minutes)
    console.log('\n--- SUSPICIOUS RAPID DUPLICATE DEPOSITS (SAME USER & AMOUNT WITHIN 5 MINS) ---');
    // Group by user
    const byUser = new Map();
    for (const d of allDeposits) {
        if (!byUser.has(d.user_id)) byUser.set(d.user_id, []);
        byUser.get(d.user_id).push(d);
    }

    let rapidDupsTotal = 0;
    for (const [userId, txs] of byUser.entries()) {
        txs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
        for (let i = 0; i < txs.length; i++) {
            for (let j = i + 1; j < txs.length; j++) {
                const diffMs = Math.abs(new Date(txs[j].created_at) - new Date(txs[i].created_at));
                if (diffMs <= 5 * 60 * 1000 && Number(txs[i].amount) === Number(txs[j].amount)) {
                    console.log(`User ${userId}: Tx ${txs[i].id} & Tx ${txs[j].id} both ${txs[i].amount} GHS within ${(diffMs/1000).toFixed(0)}s!`);
                    console.log(`   Tx1: Method=${txs[i].deposit_method}, Ref=${txs[i].moolre_reference || txs[i].hubtel_transaction_id || txs[i].checkout_id}`);
                    console.log(`   Tx2: Method=${txs[j].deposit_method}, Ref=${txs[j].moolre_reference || txs[j].hubtel_transaction_id || txs[j].checkout_id}`);
                    rapidDupsTotal += Number(txs[j].amount);
                }
            }
        }
    }
    console.log(`Total sum of potential rapid duplicates: ${rapidDupsTotal} GHS`);

    // 5. Let's check amounts distribution
    console.log('\n--- AMOUNT DISTRIBUTION OF APPROVED DEPOSITS TODAY ---');
    const amtDist = {};
    for (const d of allDeposits) {
        const amt = Number(d.amount);
        amtDist[amt] = (amtDist[amt] || 0) + 1;
    }
    const sortedAmts = Object.keys(amtDist).map(Number).sort((a, b) => b - a);
    for (const a of sortedAmts) {
        console.log(`  ₵${a.toFixed(2)}: ${amtDist[a]} txs (Total: ₵${(a * amtDist[a]).toFixed(2)})`);
    }
}

run();
