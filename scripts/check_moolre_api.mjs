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

async function getConfig(key) {
    if (env[key]) return env[key];
    const { data } = await supabase.from('app_settings').select('value').eq('key', key).single();
    return data?.value || null;
}

async function run() {
    const moolreApiUser = await getConfig('MOOLRE_API_USER');
    const moolreApiKey = await getConfig('MOOLRE_API_KEY') || await getConfig('MOOLRE_API_PUBKEY');
    const moolreAccountNumber = await getConfig('MOOLRE_ACCOUNT_NUMBER');

    console.log('Moolre config available:', {
        hasUser: !!moolreApiUser,
        hasKey: !!moolreApiKey,
        hasAccount: !!moolreAccountNumber
    });

    if (moolreApiUser && moolreApiKey && moolreAccountNumber) {
        try {
            console.log('Fetching transactions from Moolre for 2026-10-24...');
            const moolreResponse = await fetch('https://api.moolre.com/open/account/status', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-API-USER': moolreApiUser,
                    'X-API-KEY': moolreApiKey
                },
                body: JSON.stringify({
                    type: 2,
                    accountnumber: moolreAccountNumber,
                    startdate: '2026-10-24',
                    enddate: '2026-10-24',
                    limit: 1000
                })
            });
            const resData = await moolreResponse.json();
            console.log('Moolre response status:', resData.status, 'message:', resData.message);
            const txList = resData.data || resData.transactions || [];
            console.log(`Moolre returned ${txList.length} transactions for today.`);
            let moolreSum = 0;
            for (const tx of txList) {
                moolreSum += Number(tx.amount || tx.Amount || 0);
            }
            console.log(`Moolre total sum for today: ₵${moolreSum.toFixed(2)}`);
        } catch (e) {
            console.error('Error fetching Moolre:', e.message);
        }
    }

    // Also check Hubtel
    const hubtelClientId = await getConfig('HUBTEL_CLIENT_ID');
    const hubtelClientSecret = await getConfig('HUBTEL_CLIENT_SECRET');
    const hubtelPosId = await getConfig('HUBTEL_POS_ID');
    console.log('Hubtel config available:', {
        hasClientId: !!hubtelClientId,
        hasSecret: !!hubtelClientSecret,
        hasPos: !!hubtelPosId
    });
}

run();
