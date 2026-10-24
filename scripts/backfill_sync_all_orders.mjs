import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

// Parse .env
const envFile = fs.readFileSync('.env', 'utf8');
envFile.split(/\r?\n/).forEach(line => {
  const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (match) {
    let val = match[2] || '';
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.substring(1, val.length - 1);
    }
    process.env[match[1]] = val;
  }
});

const { getConfig } = await import('../api/utils/config.js');
const {
  mapSMMGenStatus,
  mapSMMCostStatus,
  mapJBSMMPanelStatus,
  mapWorldOfSMMStatus,
  mapG1618Status,
  mapOldSMMStatus,
  mapApiOwnerStatus,
  mapTikstaStatus,
  mapSmmRajaStatus,
  mapSmmTakeStatus,
  mapQuickMediaStatus
} = await import('../api/utils/statusMapping.js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function handleAutomaticRefund(order, statusInfo, mappedStatus) {
  try {
    let refundAmount = 0;
    let refundType = 'full';
    let remains = 0;

    const isFullRefundStatus = ['canceled', 'cancelled', 'refunded', 'refunds'].includes(mappedStatus);
    if (isFullRefundStatus) {
      refundAmount = parseFloat(order.total_cost || 0);
      refundType = 'full';
      remains = parseInt(statusInfo?.remains || order.quantity || 0, 10);
    } else if (mappedStatus === 'partial') {
      remains = parseInt(statusInfo?.remains || 0, 10);
      const quantity = parseInt(order.quantity || 1, 10);
      const totalCost = parseFloat(order.total_cost || 0);

      if (remains > 0 && quantity > 0) {
        refundAmount = (totalCost / quantity) * remains;
        refundAmount = Math.round((refundAmount + Number.EPSILON) * 100) / 100;
        if (refundAmount > totalCost) refundAmount = totalCost;
        refundType = 'partial';
      } else {
        return null;
      }
    } else {
      return null;
    }

    if (refundAmount <= 0) return null;

    const { data, error } = await supabase.rpc('process_automatic_refund', {
      p_order_id: order.id,
      p_refund_amount: refundAmount,
      p_refund_type: refundType,
      p_remains: remains,
      p_provider_error: `Provider ${mappedStatus} (backfill sync)`,
      p_error_details: JSON.stringify(statusInfo || {})
    });

    if (error) {
      console.error(`[Refund Error] Order ${order.id}:`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[Refund Exception] Order ${order.id}:`, err.message);
    return false;
  }
}

async function runBackfill() {
  console.log('=== Starting Bulk Order Status Backfill ===');
  const startTime = Date.now();

  const [
    g1618Url, g1618Key,
    apiownerUrl, apiownerKey,
    oldsmmUrl, oldsmmKey,
    smmcostUrl, smmcostKey,
    smmgenUrl, smmgenKey,
    quickmediaUrl, quickmediaKey
  ] = await Promise.all([
    getConfig('G1618_API_URL', 'https://g1618.com/api/v2'),
    getConfig('G1618_API_KEY'),
    getConfig('APIOWNER_API_URL', 'https://apiowner.com/api/v2'),
    getConfig('APIOWNER_API_KEY'),
    getConfig('OLDSMM_API_URL', 'https://oldsmm.com/api/v2'),
    getConfig('OLDSMM_API_KEY'),
    getConfig('SMMCOST_API_URL', 'https://smmcost.com/api/v2'),
    getConfig('SMMCOST_API_KEY'),
    getConfig('SMMGEN_API_URL', 'https://my.smmgen.com/api/v2'),
    getConfig('SMMGEN_API_KEY'),
    getConfig('QUICKMEDIA_API_URL', 'https://thequickmediasoft.com/api/v2'),
    getConfig('QUICKMEDIA_API_KEY')
  ]);

  console.log('Provider Credentials Loaded:');
  console.log({
    g1618: { url: g1618Url, hasKey: !!g1618Key },
    apiowner: { url: apiownerUrl, hasKey: !!apiownerKey },
    oldsmm: { url: oldsmmUrl, hasKey: !!oldsmmKey },
    smmcost: { url: smmcostUrl, hasKey: !!smmcostKey },
    smmgen: { url: smmgenUrl, hasKey: !!smmgenKey },
    quickmedia: { url: quickmediaUrl, hasKey: !!quickmediaKey }
  });

  const overallStats = {
    totalChecked: 0,
    completed: 0,
    refunded: 0,
    partial: 0,
    inProgress: 0,
    unchanged: 0,
    errors: 0
  };

  const processProviderOrders = async (providerName, orderIdField, apiUrl, apiKey, mapper, isJson = false) => {
    if (!apiKey) {
      console.warn(`[${providerName}] Skipping: No API key configured`);
      return;
    }

    console.log(`\n--- Processing ${providerName} ---`);
    let hasMore = true;
    const CHUNK_SIZE = 100;
    const seenOrderIds = new Set();
    const runTimestamp = new Date().toISOString();

    while (hasMore) {
      const { data: orders, error } = await supabase
        .from('orders')
        .select('id, status, quantity, total_cost, ' + orderIdField)
        .in('status', ['pending', 'processing', 'in progress'])
        .not(orderIdField, 'is', null)
        .neq(orderIdField, '')
        .order('last_status_check', { ascending: true, nullsFirst: true })
        .limit(CHUNK_SIZE);

      if (error) {
        console.error(`[${providerName}] Error fetching orders:`, error.message);
        break;
      }

      if (!orders || orders.length === 0) {
        console.log(`[${providerName}] No unfinalized orders found.`);
        hasMore = false;
        break;
      }

      // Filter out orders already checked during this run
      const unseenOrders = (orders || []).filter(o => !seenOrderIds.has(o.id));

      if (unseenOrders.length === 0) {
        console.log(`[${providerName}] All unfinalized orders have been checked in this run.`);
        hasMore = false;
        break;
      }

      const validOrders = unseenOrders.filter(o => 
        o[orderIdField] && 
        o[orderIdField] !== o.id && 
        !String(o[orderIdField]).toLowerCase().includes('not placed')
      );

      // Track all unseen orders so we don't repeat them
      unseenOrders.forEach(o => seenOrderIds.add(o.id));

      if (validOrders.length === 0) {
        await supabase.from('orders').update({ last_status_check: new Date().toISOString() }).in('id', unseenOrders.map(o => o.id));
        continue;
      }

      console.log(`[${providerName}] Checking batch of ${validOrders.length} orders...`);
      const ids = validOrders.map(o => o[orderIdField]).join(',');

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15000);
        let response;
        if (isJson) {
          response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: apiKey, action: 'status', orders: ids }),
            signal: controller.signal
          });
        } else {
          const form = new URLSearchParams();
          form.append('key', apiKey);
          form.append('action', 'status');
          form.append('orders', ids);
          response = await fetch(apiUrl, { method: 'POST', body: form, signal: controller.signal });
        }
        clearTimeout(timeoutId);

        const data = await response.json();
        if (!data || data.error) {
          console.error(`[${providerName}] API Error:`, data?.error || 'Empty response');
          // Update last_status_check so we don't fetch the exact same batch again
          await supabase.from('orders').update({ last_status_check: new Date().toISOString() }).in('id', validOrders.map(o => o.id));
          break;
        }

        const completedIds = [];
        const inProgressIds = [];
        const unchangedIds = [];

        for (const order of validOrders) {
          overallStats.totalChecked++;
          const pId = String(order[orderIdField]);
          const statusInfo = data[pId];

          if (statusInfo && !statusInfo.error) {
            const rawStatus = statusInfo.status || statusInfo.Status;
            const mappedStatus = mapper(rawStatus);

            if (mappedStatus === 'completed') {
              completedIds.push(order.id);
              overallStats.completed++;
            } else if (['canceled', 'cancelled', 'refunded', 'refunds'].includes(mappedStatus)) {
              const res = await handleAutomaticRefund(order, statusInfo, 'canceled');
              if (res) overallStats.refunded++;
              else unchangedIds.push(order.id);
            } else if (mappedStatus === 'partial') {
              const res = await handleAutomaticRefund(order, statusInfo, 'partial');
              if (res) overallStats.partial++;
              else unchangedIds.push(order.id);
            } else if (['in progress', 'processing', 'pending'].includes(mappedStatus)) {
              if (order.status !== mappedStatus) {
                inProgressIds.push(order.id);
              } else {
                unchangedIds.push(order.id);
              }
              overallStats.inProgress++;
            } else {
              unchangedIds.push(order.id);
            }
          } else {
            unchangedIds.push(order.id);
          }
        }

        const dbTasks = [];
        const nowIso = new Date().toISOString();

        if (completedIds.length > 0) {
          dbTasks.push(
            supabase.from('orders').update({
              status: 'completed',
              completed_at: nowIso,
              last_status_check: nowIso,
              updated_at: nowIso
            }).in('id', completedIds)
          );
        }

        if (inProgressIds.length > 0) {
          dbTasks.push(
            supabase.from('orders').update({
              status: 'in progress',
              last_status_check: nowIso,
              updated_at: nowIso
            }).in('id', inProgressIds)
          );
        }

        if (unchangedIds.length > 0) {
          dbTasks.push(
            supabase.from('orders').update({
              last_status_check: nowIso
            }).in('id', unchangedIds)
          );
        }

        await Promise.all(dbTasks);
        console.log(`[${providerName}] Batch results: ${completedIds.length} completed, ${inProgressIds.length} in-progress, ${unchangedIds.length} unchanged.`);

        if (orders.length < CHUNK_SIZE) {
          hasMore = false;
        }

        // Delay 500ms between batches to respect provider rate limits
        await new Promise(r => setTimeout(r, 500));

      } catch (err) {
        console.error(`[${providerName}] Batch error:`, err.message);
        overallStats.errors++;
        await supabase.from('orders').update({ last_status_check: new Date().toISOString() }).in('id', validOrders.map(o => o.id));
        hasMore = false;
      }
    }
  };

  // Run backfill across all major active providers
  await processProviderOrders('G1618', 'g1618_order_id', g1618Url, g1618Key, mapG1618Status);
  await processProviderOrders('ApiOwner', 'apiowner_order_id', apiownerUrl, apiownerKey, mapApiOwnerStatus);
  await processProviderOrders('OldSMM', 'oldsmm_order_id', oldsmmUrl, oldsmmKey, mapOldSMMStatus);
  await processProviderOrders('SMMCost', 'smmcost_order_id', smmcostUrl, smmcostKey, mapSMMCostStatus);
  await processProviderOrders('SMMGen', 'smmgen_order_id', smmgenUrl, smmgenKey, mapSMMGenStatus);
  await processProviderOrders('QuickMedia', 'quickmedia_order_id', quickmediaUrl, quickmediaKey, mapQuickMediaStatus);

  const durationSec = Math.round((Date.now() - startTime) / 1000);
  console.log('\n=============================================');
  console.log(`=== Backfill Complete in ${durationSec}s ===`);
  console.log(`Total Orders Checked: ${overallStats.totalChecked}`);
  console.log(`Marked Completed:     ${overallStats.completed}`);
  console.log(`Refunded (Canceled):  ${overallStats.refunded}`);
  console.log(`Partial Refunds:      ${overallStats.partial}`);
  console.log(`In Progress:          ${overallStats.inProgress}`);
  console.log(`Unchanged:            ${overallStats.unchanged}`);
  console.log('=============================================');
}

runBackfill();
