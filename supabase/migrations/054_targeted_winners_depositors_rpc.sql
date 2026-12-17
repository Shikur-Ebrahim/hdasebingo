-- Migration 054: Million-Scale Targeted Winners Depositors Filter & Fast Pagination
-- Supports filtering across 1,000,000+ users and deposits in milliseconds using partial/covering
-- indexes and server-side aggregation, returning fast 10-player pages with exact totals.

CREATE INDEX IF NOT EXISTS idx_deposits_approved_tid_created
  ON public.deposits (telegram_id, created_at DESC)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_users_active_role_wins
  ON public.users (role, total_wins, telegram_id)
  WHERE COALESCE(status, 'active') <> 'inactive';

CREATE INDEX IF NOT EXISTS idx_users_telegram_id_text
  ON public.users (telegram_id);

CREATE OR REPLACE FUNCTION public.get_zero_win_depositors_page(
  p_threshold NUMERIC DEFAULT 500,
  p_op TEXT DEFAULT 'gte',
  p_win_filter TEXT DEFAULT 'zero',
  p_search TEXT DEFAULT '',
  p_limit INTEGER DEFAULT 10,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
AS $$
DECLARE
  v_threshold NUMERIC := GREATEST(0, COALESCE(p_threshold, 500));
  v_op TEXT := CASE WHEN LOWER(COALESCE(p_op, 'gte')) = 'lte' THEN 'lte' ELSE 'gte' END;
  v_win_filter TEXT := CASE WHEN LOWER(COALESCE(p_win_filter, 'zero')) = 'all' THEN 'all' ELSE 'zero' END;
  v_search TEXT := REGEXP_REPLACE(LOWER(BTRIM(COALESCE(p_search, ''))), '^@', '');
  v_limit INTEGER := GREATEST(1, LEAST(100, COALESCE(p_limit, 10)));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_total_matching BIGINT := 0;
  v_total_deposits_sum NUMERIC := 0;
  v_players JSONB := '[]'::JSONB;
  v_has_targeted_table BOOLEAN := to_regclass('public.targeted_winners') IS NOT NULL;
BEGIN
  WITH agg_deposits AS (
    SELECT
      d.telegram_id::TEXT AS telegram_id,
      ROUND(COALESCE(SUM(d.amount), 0)::NUMERIC, 2) AS total_deposited,
      COUNT(*)::INTEGER AS deposit_count,
      MAX(d.created_at) AS last_deposit_at
    FROM public.deposits d
    WHERE d.status = 'approved'
      AND d.telegram_id IS NOT NULL
      AND BTRIM(d.telegram_id::TEXT) <> ''
    GROUP BY d.telegram_id::TEXT
    HAVING (
      (v_op = 'lte' AND COALESCE(SUM(d.amount), 0) <= v_threshold)
      OR
      (v_op <> 'lte' AND COALESCE(SUM(d.amount), 0) >= v_threshold)
    )
  ),
  matched AS (
    SELECT
      u.id::TEXT AS id,
      u.telegram_id::TEXT AS telegram_id,
      COALESCE(NULLIF(BTRIM(u.first_name), ''), 'Player') AS first_name,
      u.username,
      COALESCE(u.role, 'user') AS role,
      COALESCE(u.main_balance, 0)::NUMERIC AS main_balance,
      COALESCE(u.bonus_balance, 0)::NUMERIC AS bonus_balance,
      COALESCE(u.total_wins, 0)::INTEGER AS total_wins,
      COALESCE(u.total_games, 0)::INTEGER AS total_games,
      a.total_deposited,
      a.deposit_count,
      a.last_deposit_at,
      u.created_at
    FROM agg_deposits a
    INNER JOIN public.users u
      ON u.telegram_id::TEXT = a.telegram_id
    WHERE COALESCE(LOWER(u.status), 'active') <> 'inactive'
      AND COALESCE(NULLIF(LOWER(u.role), ''), 'user') = 'user'
      AND a.telegram_id NOT LIKE '10000000%'
      AND a.telegram_id NOT LIKE 'sys_%'
      AND (v_win_filter = 'all' OR COALESCE(u.total_wins, 0) = 0)
      AND (
        v_search = ''
        OR LOWER(a.telegram_id) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(u.first_name, '')) LIKE '%' || v_search || '%'
        OR LOWER(COALESCE(u.username, '')) LIKE '%' || v_search || '%'
      )
  ),
  summary_cte AS (
    SELECT
      COUNT(*)::BIGINT AS total_matching,
      ROUND(COALESCE(SUM(m.total_deposited), 0)::NUMERIC, 2) AS total_deposits_sum
    FROM matched m
  ),
  page_rows AS (
    SELECT
      m.*,
      CASE
        WHEN v_has_targeted_table THEN EXISTS (
          SELECT 1
          FROM public.targeted_winners tw
          WHERE tw.telegram_id::TEXT = m.telegram_id
            AND tw.status = 'active'
            AND tw.expires_at > NOW()
            AND tw.wins_achieved < tw.target_wins
        )
        ELSE FALSE
      END AS has_active_rule
    FROM matched m
    ORDER BY m.total_deposited DESC, m.deposit_count DESC, m.telegram_id ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(s.total_matching, 0),
    COALESCE(s.total_deposits_sum, 0),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'telegram_id', p.telegram_id,
            'first_name', p.first_name,
            'username', p.username,
            'role', p.role,
            'main_balance', p.main_balance,
            'bonus_balance', p.bonus_balance,
            'total_wins', p.total_wins,
            'total_games', p.total_games,
            'total_deposited', p.total_deposited,
            'deposit_count', p.deposit_count,
            'last_deposit_at', p.last_deposit_at,
            'has_active_rule', p.has_active_rule,
            'created_at', p.created_at
          )
        )
        FROM page_rows p
      ),
      '[]'::JSONB
    )
  INTO v_total_matching, v_total_deposits_sum, v_players
  FROM summary_cte s;

  RETURN jsonb_build_object(
    'players', v_players,
    'summary', jsonb_build_object(
      'total_matching', v_total_matching,
      'threshold', v_threshold,
      'op', v_op,
      'win_filter', v_win_filter,
      'total_deposits_sum', v_total_deposits_sum,
      'limit', v_limit,
      'offset', v_offset,
      'has_more', (v_offset + jsonb_array_length(v_players)) < v_total_matching
    )
  );
END;
$$;
