import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

// Read backend .env
let envPath = '.env';
if (!fs.existsSync(envPath)) envPath = 'backend/.env';
const content = fs.readFileSync(envPath, 'utf8').replace(/\x00/g, '');
const env = content.split('\n').reduce((acc, line) => {
    const [k, ...v] = line.split('=');
    if (k && v.length) acc[k.trim()] = v.join('=').trim();
    return acc;
}, {});

const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

const TODAY_START = '2026-10-24T00:00:00.000Z';

function normalizePhone(phone) {
    if (!phone) return '';
    let cleaned = String(phone).replace(/\D/g, '');
    if (cleaned.startsWith('233') && cleaned.length === 12) {
        cleaned = '0' + cleaned.substring(3);
    } else if (cleaned.length === 9) {
        cleaned = '0' + cleaned;
    }
    return cleaned;
}

async function fetchAll(table, select, filterField, filterValue, isNullFilter = false) {
    let allData = [];
    let page = 0;
    const pageSize = 1000;
    while (true) {
        let query = supabase
            .from(table)
            .select(select);
        
        if (isNullFilter) {
            query = query.is(filterField, null);
        } else if (filterField && filterValue) {
            query = query.gte(filterField, filterValue);
        }

        const { data, error } = await query.range(page * pageSize, (page + 1) * pageSize - 1);
        if (error) {
            console.error(`Error fetching from ${table}:`, error.message);
            break;
        }
        if (!data || data.length === 0) break;
        allData = allData.concat(data);
        if (data.length < pageSize) break;
        page++;
    }
    return allData;
}

async function run() {
    console.log(`=== Fetching Active Users / Site Visitors for Today (${TODAY_START}) ===\n`);

    const userMap = new Map();

    function addOrUpdateUser(id, data = {}, source = '') {
        if (!id) return;
        const existing = userMap.get(id) || {
            id,
            name: '',
            phone_number: '',
            email: '',
            sources: new Set(),
            last_activity: null
        };

        if (data.name && (!existing.name || existing.name === 'user' || existing.name === 'Unknown')) {
            existing.name = data.name.trim();
        }
        if (data.phone_number && !existing.phone_number) {
            existing.phone_number = data.phone_number.trim();
        }
        if (data.email && !existing.email) {
            existing.email = data.email.trim();
        }
        if (source) existing.sources.add(source);

        const activityDate = data.last_seen_at || data.created_at || data.updated_at;
        if (activityDate) {
            if (!existing.last_activity || new Date(activityDate) > new Date(existing.last_activity)) {
                existing.last_activity = activityDate;
            }
        }
        userMap.set(id, existing);
    }

    // 1. Profiles with last_seen_at today
    console.log('1. Fetching profiles with last_seen_at today...');
    const pLastSeen = await fetchAll('profiles', 'id, name, phone_number, email, last_seen_at, updated_at, created_at', 'last_seen_at', TODAY_START);
    console.log(`   -> Found ${pLastSeen.length} records`);
    pLastSeen.forEach(p => addOrUpdateUser(p.id, p, 'Site Visit (last_seen_at)'));

    // 2. Profiles with updated_at today
    console.log('2. Fetching profiles with updated_at today...');
    const pUpdated = await fetchAll('profiles', 'id, name, phone_number, email, last_seen_at, updated_at, created_at', 'updated_at', TODAY_START);
    console.log(`   -> Found ${pUpdated.length} records`);
    pUpdated.forEach(p => addOrUpdateUser(p.id, p, 'Profile Updated Today'));

    // 3. Profiles created today
    console.log('3. Fetching profiles created today...');
    const pCreated = await fetchAll('profiles', 'id, name, phone_number, email, last_seen_at, updated_at, created_at', 'created_at', TODAY_START);
    console.log(`   -> Found ${pCreated.length} records`);
    pCreated.forEach(p => addOrUpdateUser(p.id, p, 'New Account Registered Today'));

    // 4. User Devices active today
    console.log('4. Fetching user devices active today...');
    const devLastSeen = await fetchAll('user_devices', 'user_id, last_seen_at, updated_at', 'last_seen_at', TODAY_START);
    console.log(`   -> Found ${devLastSeen.length} devices active today`);
    devLastSeen.forEach(d => {
        if (d.user_id) addOrUpdateUser(d.user_id, { last_seen_at: d.last_seen_at || d.updated_at }, 'Device Active Today');
    });

    // 5. Orders created today
    console.log('5. Fetching orders created today...');
    const orders = await fetchAll('orders', 'user_id, created_at', 'created_at', TODAY_START);
    console.log(`   -> Found ${orders.length} orders today`);
    orders.forEach(o => {
        if (o.user_id) addOrUpdateUser(o.user_id, { created_at: o.created_at }, 'Placed Order Today');
    });

    // 6. Transactions today
    console.log('6. Fetching transactions today...');
    const tx = await fetchAll('transactions', 'user_id, momo_number, created_at, updated_at', 'created_at', TODAY_START);
    console.log(`   -> Found ${tx.length} transactions today`);
    tx.forEach(t => {
        if (t.user_id) {
            const extra = { created_at: t.created_at, updated_at: t.updated_at };
            if (t.momo_number) extra.phone_number = t.momo_number;
            addOrUpdateUser(t.user_id, extra, 'Transaction / Deposit Today');
        }
    });

    // 7. Activity logs today
    console.log('7. Fetching activity logs today...');
    const actLogs = await fetchAll('activity_logs', 'id, user_id, action_type, metadata, created_at', 'created_at', TODAY_START);
    console.log(`   -> Found ${actLogs.length} activity logs today`);

    const unlinkedAttemptIdentifiers = new Map();

    actLogs.forEach(a => {
        const actionDesc = a.action_type || 'Activity Log';
        if (a.user_id) {
            addOrUpdateUser(a.user_id, { created_at: a.created_at }, actionDesc);
        }

        const m = a.metadata || {};
        const rawId = (
            m.phone ||
            m.email ||
            m.attempted_identifier ||
            m.target_email ||
            m.identifier ||
            ''
        ).toString().trim();

        if (rawId) {
            const key = rawId.toLowerCase();
            const existing = unlinkedAttemptIdentifiers.get(key) || {
                identifier: rawId,
                sources: new Set(),
                last_activity: a.created_at
            };
            existing.sources.add(actionDesc);
            if (new Date(a.created_at) > new Date(existing.last_activity)) {
                existing.last_activity = a.created_at;
            }
            unlinkedAttemptIdentifiers.set(key, existing);
        }
    });

    console.log(`\nAccumulated ${userMap.size} distinct user IDs from events and devices.`);

    // 8. Enrich profile details for all collected user IDs
    const allUserIds = Array.from(userMap.keys());
    console.log(`Enriching profile details for ${allUserIds.length} users...`);
    const chunkSize = 200;
    for (let i = 0; i < allUserIds.length; i += chunkSize) {
        const chunk = allUserIds.slice(i, i + chunkSize);
        const { data, error } = await supabase
            .from('profiles')
            .select('id, name, phone_number, email, last_seen_at')
            .in('id', chunk);

        if (data) {
            data.forEach(p => {
                const u = userMap.get(p.id);
                if (u) {
                    if (p.name && (!u.name || u.name === 'user' || u.name === 'Unknown')) u.name = p.name;
                    if (p.phone_number && !u.phone_number) u.phone_number = p.phone_number;
                    if (p.email && !u.email) u.email = p.email;
                    if (p.last_seen_at && (!u.last_activity || new Date(p.last_seen_at) > new Date(u.last_activity))) {
                        u.last_activity = p.last_seen_at;
                    }
                }
            });
        }
    }

    // 9. Match login attempts from unlinked activity logs
    console.log(`Processing ${unlinkedAttemptIdentifiers.size} login attempt identifiers...`);
    const attemptKeys = Array.from(unlinkedAttemptIdentifiers.keys());
    const attemptEmails = attemptKeys.filter(k => k.includes('@'));
    const attemptPhones = attemptKeys.filter(k => !k.includes('@')).map(k => normalizePhone(k)).filter(Boolean);

    const emailToProfile = new Map();
    for (let i = 0; i < attemptEmails.length; i += chunkSize) {
        const chunk = attemptEmails.slice(i, i + chunkSize);
        const { data } = await supabase
            .from('profiles')
            .select('id, name, phone_number, email')
            .in('email', chunk);
        if (data) {
            data.forEach(p => {
                if (p.email) emailToProfile.set(p.email.toLowerCase(), p);
            });
        }
    }

    const phoneToProfile = new Map();
    for (let i = 0; i < attemptPhones.length; i += chunkSize) {
        const chunk = attemptPhones.slice(i, i + chunkSize);
        const { data } = await supabase
            .from('profiles')
            .select('id, name, phone_number, email')
            .in('phone_number', chunk);
        if (data) {
            data.forEach(p => {
                const norm = normalizePhone(p.phone_number);
                if (norm) phoneToProfile.set(norm, p);
            });
        }
    }

    const unlinkedAttemptUsers = [];
    for (const [key, attempt] of unlinkedAttemptIdentifiers.entries()) {
        let matchedProfile = null;
        if (key.includes('@')) {
            matchedProfile = emailToProfile.get(key);
        } else {
            const norm = normalizePhone(key);
            matchedProfile = phoneToProfile.get(norm);
        }

        if (matchedProfile) {
            Array.from(attempt.sources).forEach(src => {
                addOrUpdateUser(matchedProfile.id, {
                    name: matchedProfile.name,
                    phone_number: matchedProfile.phone_number,
                    email: matchedProfile.email,
                    last_seen_at: attempt.last_activity
                }, `Login Attempt (${src})`);
            });
        } else {
            const isEmail = key.includes('@');
            const cleanPhone = !isEmail ? normalizePhone(attempt.identifier) : '';
            unlinkedAttemptUsers.push({
                id: 'attempt-' + key,
                name: isEmail ? key.split('@')[0] : 'Visitor (' + attempt.identifier + ')',
                phone_number: cleanPhone || '',
                email: isEmail ? key : '',
                sources: Array.from(attempt.sources).map(s => `Login Attempt (${s})`),
                last_activity: attempt.last_activity,
                is_unregistered_attempt: true
            });
        }
    }

    // 10. Secondary check: for users still missing phone_number, check transactions table
    const usersWithoutPhone = Array.from(userMap.values()).filter(u => !u.phone_number);
    console.log(`Checking past transactions for ${usersWithoutPhone.length} users with missing phone...`);
    const missingIds = usersWithoutPhone.map(u => u.id);
    for (let i = 0; i < missingIds.length; i += chunkSize) {
        const chunk = missingIds.slice(i, i + chunkSize);
        const { data } = await supabase
            .from('transactions')
            .select('user_id, momo_number')
            .in('user_id', chunk)
            .not('momo_number', 'is', null);
        if (data) {
            data.forEach(t => {
                const u = userMap.get(t.user_id);
                if (u && !u.phone_number && t.momo_number) {
                    u.phone_number = t.momo_number;
                }
            });
        }
    }

    // Build complete list
    const finalUsers = [];
    for (const u of userMap.values()) {
        let name = (u.name || '').trim();
        if (!name || name === 'user' || name === 'Unknown') {
            if (u.email) {
                name = u.email.split('@')[0];
            } else if (u.phone_number) {
                name = 'User ' + u.phone_number;
            } else {
                name = 'User ' + u.id.substring(0, 8);
            }
        }

        finalUsers.push({
            id: u.id,
            name: name,
            phone_number: u.phone_number || '',
            email: u.email || '',
            activity_sources: Array.from(u.sources).join('; '),
            last_activity: u.last_activity || TODAY_START,
            is_unregistered_attempt: false
        });
    }

    unlinkedAttemptUsers.forEach(u => {
        finalUsers.push({
            id: u.id,
            name: u.name,
            phone_number: u.phone_number,
            email: u.email,
            activity_sources: u.sources.join('; '),
            last_activity: u.last_activity,
            is_unregistered_attempt: true
        });
    });

    // Deduplicate
    const dedupedMap = new Map();
    for (const user of finalUsers) {
        const normPhone = normalizePhone(user.phone_number);
        const emailKey = (user.email || '').toLowerCase().trim();
        const primaryKey = normPhone || emailKey || user.id;

        if (dedupedMap.has(primaryKey)) {
            const existing = dedupedMap.get(primaryKey);
            if (!existing.phone_number && user.phone_number) existing.phone_number = user.phone_number;
            if ((!existing.name || existing.name.startsWith('User ')) && user.name && !user.name.startsWith('User ')) existing.name = user.name;
            if (!existing.email && user.email) existing.email = user.email;
            existing.activity_sources += '; ' + user.activity_sources;
            if (new Date(user.last_activity) > new Date(existing.last_activity)) {
                existing.last_activity = user.last_activity;
            }
        } else {
            dedupedMap.set(primaryKey, { ...user });
        }
    }

    const uniqueUsers = Array.from(dedupedMap.values()).sort((a, b) => {
        return new Date(b.last_activity) - new Date(a.last_activity);
    });

    const withPhone = uniqueUsers.filter(u => u.phone_number && u.phone_number.trim() !== '');

    console.log(`\n================ SUMMARY ================`);
    console.log(`Total Unique Active Users/Visitors Today: ${uniqueUsers.length}`);
    console.log(`Visitors with Phone Number: ${withPhone.length}`);
    console.log(`Visitors without Phone Number: ${uniqueUsers.length - withPhone.length}`);

    // CSV export
    function escapeCsv(val) {
        if (val === null || val === undefined) return '""';
        const str = String(val).replace(/"/g, '""');
        return `"${str}"`;
    }

    const csvHeader = ['Name', 'Phone Number', 'Email', 'Last Activity (UTC)', 'Activity Types / Actions', 'Account Status'];
    const csvRows = uniqueUsers.map(u => [
        escapeCsv(u.name),
        escapeCsv(u.phone_number),
        escapeCsv(u.email),
        escapeCsv(u.last_activity),
        escapeCsv(u.activity_sources),
        escapeCsv(u.is_unregistered_attempt ? 'Attempted Login (Unregistered)' : 'Registered User')
    ].join(','));

    const csvContent = [csvHeader.join(','), ...csvRows].join('\n');
    const csvFilename = 'active_users_today_2026-10-24.csv';
    const jsonFilename = 'active_users_today_2026-10-24.json';

    fs.writeFileSync(csvFilename, csvContent, 'utf8');
    fs.writeFileSync(jsonFilename, JSON.stringify(uniqueUsers, null, 2), 'utf8');

    console.log(`\nSaved CSV to ${csvFilename}`);
    console.log(`Saved JSON to ${jsonFilename}`);

    // Print summary stats
    const withPhoneAndName = withPhone.map(u => ({
        Name: u.name,
        'Phone Number': u.phone_number,
        Email: u.email,
        'Last Active': u.last_activity
    }));

    fs.writeFileSync('users_with_phone_today.json', JSON.stringify(withPhoneAndName, null, 2), 'utf8');
}

run().catch(console.error);
