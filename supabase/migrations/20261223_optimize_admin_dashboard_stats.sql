-- Migration: 20261223_optimize_admin_dashboard_stats.sql
-- Description: Optimizes get_admin_dashboard_stats by consolidating ~25 separate
-- scalar subqueries over orders and transactions into single-pass FILTER aggregates,
-- and allows service_role alongside authenticated admins.

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_stats(
    p_date_range_start timestamp with time zone DEFAULT NULL::timestamp with time zone,
    p_date_range_end timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  result json;
  v_today_start timestamptz;
  v_today_end timestamptz;
  v_target_start timestamptz;
  v_target_end timestamptz;

  -- Aggregated records
  v_profiles record;
  v_orders record;
  v_all_time_orders bigint;
  v_all_time_revenue numeric;
  v_tx record;
  v_all_time_deposits_amount numeric;
  v_all_time_confirmed_deposits bigint;
  v_active_users bigint;
  v_open_tickets bigint;
  v_total_services bigint;
  v_recent_orders json;
  v_recent_deposits json;
  v_top_customers json;
BEGIN
  -- Strict Admin Authorization Check (allow service_role or authenticated admin)
  IF current_setting('role', true) <> 'service_role' AND NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'superadmin')
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required.';
  END IF;

  v_today_start := date_trunc('day', now());
  v_today_end := v_today_start + interval '1 day' - interval '1 millisecond';

  v_target_start := COALESCE(p_date_range_start, v_today_start);
  v_target_end := COALESCE(p_date_range_end, v_today_end);

  -- 1. Profiles (single pass for all-time, filtered, and target-day counts)
  SELECT
    COUNT(*) AS all_time_users,
    COUNT(*) FILTER (
      WHERE (p_date_range_start IS NULL OR created_at >= p_date_range_start)
        AND (p_date_range_end IS NULL OR created_at <= p_date_range_end)
    ) AS total_users,
    COUNT(*) FILTER (
      WHERE created_at >= v_target_start AND created_at <= v_target_end
    ) AS users_today
  INTO v_profiles
  FROM profiles;

  -- 2. Active users in target period
  SELECT COALESCE(COUNT(DISTINCT uid), 0)
  INTO v_active_users
  FROM (
    SELECT user_id AS uid FROM user_devices WHERE last_seen_at >= v_target_start AND last_seen_at <= v_target_end AND user_id IS NOT NULL
    UNION ALL
    SELECT id AS uid FROM profiles WHERE last_seen_at >= v_target_start AND last_seen_at <= v_target_end
    UNION ALL
    SELECT user_id AS uid FROM orders WHERE created_at >= v_target_start AND created_at <= v_target_end AND user_id IS NOT NULL
    UNION ALL
    SELECT user_id AS uid FROM transactions WHERE created_at >= v_target_start AND created_at <= v_target_end AND user_id IS NOT NULL
    UNION ALL
    SELECT user_id AS uid FROM activity_logs WHERE created_at >= v_target_start AND created_at <= v_target_end AND user_id IS NOT NULL
  ) active_union;

  -- 3. Orders (single pass over date-filtered slice; uses created_at index when bounded)
  SELECT
    COUNT(*) AS total_orders,
    COUNT(*) FILTER (WHERE created_at >= v_target_start AND created_at <= v_target_end) AS orders_today,
    COUNT(*) FILTER (WHERE status = 'completed') AS completed_orders,
    COUNT(*) FILTER (WHERE status IN ('processing', 'in progress')) AS processing_orders,
    COUNT(*) FILTER (WHERE status IN ('canceled', 'cancelled')) AS cancelled_orders,
    COUNT(*) FILTER (WHERE refund_status = 'succeeded') AS refunded_orders,
    COUNT(*) FILTER (WHERE refund_status = 'failed') AS failed_refunds,
    COALESCE(SUM(total_cost) FILTER (WHERE status = 'completed'), 0) AS total_revenue,
    COALESCE(SUM(total_cost) FILTER (WHERE status = 'completed' AND created_at >= v_target_start AND created_at <= v_target_end), 0) AS revenue_today,
    COALESCE(AVG(total_cost) FILTER (WHERE status = 'completed'), 0) AS average_order_value
  INTO v_orders
  FROM orders
  WHERE (p_date_range_start IS NULL OR created_at >= p_date_range_start)
    AND (p_date_range_end IS NULL OR created_at <= p_date_range_end);

  -- All-time orders (reuse filtered result if no date filter was passed)
  IF p_date_range_start IS NULL AND p_date_range_end IS NULL THEN
    v_all_time_orders := v_orders.total_orders;
    v_all_time_revenue := v_orders.total_revenue;
  ELSE
    SELECT
      COUNT(*),
      COALESCE(SUM(total_cost) FILTER (WHERE status = 'completed'), 0)
    INTO v_all_time_orders, v_all_time_revenue
    FROM orders;
  END IF;

  -- 4. Transactions / Deposits (single pass over date-filtered deposit slice)
  SELECT
    COUNT(*) AS total_transactions,
    COUNT(*) FILTER (WHERE status = 'pending') AS pending_deposits,
    COUNT(*) FILTER (WHERE status = 'approved') AS confirmed_deposits,
    COUNT(*) FILTER (WHERE status = 'rejected') AS rejected_deposits,
    COALESCE(SUM(amount) FILTER (WHERE status = 'approved'), 0) AS total_deposits,
    COUNT(*) FILTER (WHERE created_at >= v_target_start AND created_at <= v_target_end) AS deposits_today,
    COALESCE(SUM(amount) FILTER (WHERE status = 'approved' AND created_at >= v_target_start AND created_at <= v_target_end), 0) AS deposits_amount_today
  INTO v_tx
  FROM transactions
  WHERE type = 'deposit'
    AND (p_date_range_start IS NULL OR created_at >= p_date_range_start)
    AND (p_date_range_end IS NULL OR created_at <= p_date_range_end);

  -- All-time deposits (reuse filtered result if no date filter was passed)
  IF p_date_range_start IS NULL AND p_date_range_end IS NULL THEN
    v_all_time_deposits_amount := v_tx.total_deposits;
    v_all_time_confirmed_deposits := v_tx.confirmed_deposits;
  ELSE
    SELECT
      COALESCE(SUM(amount), 0),
      COUNT(*)
    INTO v_all_time_deposits_amount, v_all_time_confirmed_deposits
    FROM transactions
    WHERE type = 'deposit' AND status = 'approved';
  END IF;

  -- 5. Tickets & Services
  SELECT COALESCE(COUNT(*), 0)
  INTO v_open_tickets
  FROM tickets
  WHERE status = 'Pending'
    AND (p_date_range_start IS NULL OR created_at >= p_date_range_start)
    AND (p_date_range_end IS NULL OR created_at <= p_date_range_end);

  SELECT COALESCE(COUNT(*), 0)
  INTO v_total_services
  FROM services;

  -- 6. Recent orders (top 5)
  SELECT COALESCE(json_agg(row_to_json(ro)), '[]'::json)
  INTO v_recent_orders
  FROM (
    SELECT o.id, o.status, o.total_cost, o.quantity, o.created_at, o.promotion_package_id,
           json_build_object('name', s.name, 'service_type', s.service_type) AS services,
           json_build_object('name', pp.name, 'service_type', pp.service_type) AS promotion_packages,
           json_build_object('name', p.name, 'email', p.email) AS profiles
    FROM orders o
    LEFT JOIN services s ON o.service_id = s.id
    LEFT JOIN promotion_packages pp ON o.promotion_package_id = pp.id
    LEFT JOIN profiles p ON o.user_id = p.id
    WHERE (p_date_range_start IS NULL OR o.created_at >= p_date_range_start)
      AND (p_date_range_end IS NULL OR o.created_at <= p_date_range_end)
    ORDER BY o.created_at DESC
    LIMIT 5
  ) ro;

  -- 7. Recent deposits (top 5)
  SELECT COALESCE(json_agg(row_to_json(rd)), '[]'::json)
  INTO v_recent_deposits
  FROM (
    SELECT t.id, t.amount, t.status, t.created_at, t.deposit_method,
           json_build_object('name', p.name, 'email', p.email) AS profiles
    FROM transactions t
    LEFT JOIN profiles p ON t.user_id = p.id
    WHERE t.type = 'deposit'
      AND (p_date_range_start IS NULL OR t.created_at >= p_date_range_start)
      AND (p_date_range_end IS NULL OR t.created_at <= p_date_range_end)
    ORDER BY t.created_at DESC
    LIMIT 5
  ) rd;

  -- 8. Top customers (top 10)
  SELECT COALESCE(json_agg(row_to_json(tc)), '[]'::json)
  INTO v_top_customers
  FROM (
    SELECT t.user_id, SUM(t.amount) AS "totalDeposits", COUNT(*) AS "depositCount",
           COALESCE(p.name, p.email, 'Unknown User') AS name,
           COALESCE(p.email, '') AS email,
           ROW_NUMBER() OVER (ORDER BY SUM(t.amount) DESC) AS rank
    FROM transactions t
    LEFT JOIN profiles p ON t.user_id = p.id
    WHERE t.type = 'deposit' AND t.status = 'approved'
      AND (p_date_range_start IS NULL OR t.created_at >= p_date_range_start)
      AND (p_date_range_end IS NULL OR t.created_at <= p_date_range_end)
    GROUP BY t.user_id, p.name, p.email
    ORDER BY "totalDeposits" DESC
    LIMIT 10
  ) tc;

  result := json_build_object(
    'total_users', COALESCE(v_profiles.total_users, 0),
    'users_today', COALESCE(v_profiles.users_today, 0),
    'active_users_today', COALESCE(v_active_users, 0),
    'total_orders', COALESCE(v_orders.total_orders, 0),
    'orders_today', COALESCE(v_orders.orders_today, 0),
    'completed_orders', COALESCE(v_orders.completed_orders, 0),
    'processing_orders', COALESCE(v_orders.processing_orders, 0),
    'cancelled_orders', COALESCE(v_orders.cancelled_orders, 0),
    'refunded_orders', COALESCE(v_orders.refunded_orders, 0),
    'failed_refunds', COALESCE(v_orders.failed_refunds, 0),
    'total_revenue', COALESCE(v_orders.total_revenue, 0),
    'revenue_today', COALESCE(v_orders.revenue_today, 0),
    'pending_deposits', COALESCE(v_tx.pending_deposits, 0),
    'confirmed_deposits', COALESCE(v_tx.confirmed_deposits, 0),
    'rejected_deposits', COALESCE(v_tx.rejected_deposits, 0),
    'total_deposits', COALESCE(v_tx.total_deposits, 0),
    'total_deposits_amount', COALESCE(v_tx.total_deposits, 0),
    'deposits_today', COALESCE(v_tx.deposits_today, 0),
    'deposits_amount_today', COALESCE(v_tx.deposits_amount_today, 0),
    'total_transactions', COALESCE(v_tx.total_transactions, 0),
    'open_tickets', COALESCE(v_open_tickets, 0),
    'in_progress_tickets', 0,
    'resolved_tickets', 0,
    'total_services', COALESCE(v_total_services, 0),
    'average_order_value', COALESCE(v_orders.average_order_value, 0),
    'failed_orders', 0,

    'all_time_users', COALESCE(v_profiles.all_time_users, 0),
    'all_time_orders', COALESCE(v_all_time_orders, 0),
    'all_time_revenue', COALESCE(v_all_time_revenue, 0),
    'all_time_deposits_amount', COALESCE(v_all_time_deposits_amount, 0),
    'all_time_confirmed_deposits', COALESCE(v_all_time_confirmed_deposits, 0),

    'recent_orders', v_recent_orders,
    'recent_deposits', v_recent_deposits,
    'top_customers', v_top_customers
  );

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_dashboard_stats(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_admin_dashboard_stats(TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_stats(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_stats(TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
