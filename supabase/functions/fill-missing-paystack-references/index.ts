import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200 });

  const authHeader = req.headers.get("Authorization") ?? "";
  const CRON_SECRET_TOKEN = Deno.env.get("CRON_SECRET_TOKEN");
  if (CRON_SECRET_TOKEN && !authHeader.includes(CRON_SECRET_TOKEN)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const PAYSTACK_SECRET_KEY = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!PAYSTACK_SECRET_KEY) {
    return new Response(JSON.stringify({ error: "PAYSTACK_SECRET_KEY not set" }), { status: 200 });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  try {
    const { data: pending, error: fetchErr } = await supabase
      .from("transactions")
      .select("id, amount, created_at")
      .eq("status", "pending")
      .eq("deposit_method", "paystack")
      .is("paystack_reference", null);

    if (fetchErr) throw fetchErr;

    let matchedCount = 0;
    for (const tx of pending || []) {
      try {
        const from = new Date(new Date(tx.created_at).getTime() - 60000).toISOString();
        const to = new Date(new Date(tx.created_at).getTime() + 120000).toISOString();
        const resp = await fetch(`https://api.paystack.co/transaction?from=${from}&to=${to}`, {
          headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` }
        });
        if (!resp.ok) continue;

        const data = await resp.json();
        const match = data?.data?.find((p: any) => p && Math.abs((p.amount / 100) - tx.amount) < 0.01 && p.status === "success");
        if (match && match.reference) {
          await supabase.from("transactions").update({ paystack_reference: match.reference }).eq("id", tx.id);
          await supabase.rpc("approve_deposit_transaction_universal_v2", {
            p_transaction_id: tx.id,
            p_payment_method: "paystack",
            p_payment_status: "success",
            p_payment_reference: match.reference,
            p_actual_amount: match.amount / 100
          });
          matchedCount++;
        }
      } catch (itemErr) {
        console.error(`Error processing tx ${tx.id}:`, itemErr);
      }
    }

    return new Response(JSON.stringify({ success: true, processed: pending?.length || 0, matched: matchedCount }), {
      headers: { "Content-Type": "application/json" },
      status: 200
    });
  } catch (err) {
    console.error("fill-missing-paystack-references error:", err);
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      headers: { "Content-Type": "application/json" },
      status: 500
    });
  }
});
