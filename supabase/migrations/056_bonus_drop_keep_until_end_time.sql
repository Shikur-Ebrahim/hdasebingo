-- Migration 056: Keep Bonus Drop active & visible until ends_at even after all slots are claimed.
-- Prevents bonus button, progress bar, and claimed player feed from disappearing early.

CREATE OR REPLACE FUNCTION public.claim_bonus_drop_fast(
  p_drop_id UUID,
  p_telegram_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_tid TEXT := BTRIM(COALESCE(p_telegram_id, ''));
  v_drop RECORD;
  v_user RECORD;
  v_existing RECORD;
  v_real_count INTEGER;
  v_sys_count INTEGER;
  v_real_max INTEGER;
  v_sys_max INTEGER;
  v_total_max INTEGER;
  v_reward NUMERIC(10,2);
  v_new_real INTEGER;
  v_new_total INTEGER;
  v_next_status TEXT;
  v_new_bonus NUMERIC(12,2);
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_tid = '' THEN
    RAISE EXCEPTION 'Player telegram_id is required';
  END IF;

  -- Lock only this drop row for the duration of this transaction (~2ms)
  IF p_drop_id IS NOT NULL THEN
    SELECT * INTO v_drop FROM public.bonus_drops WHERE id = p_drop_id FOR UPDATE;
  ELSE
    SELECT * INTO v_drop
    FROM public.bonus_drops
    WHERE status = 'active'
      AND (ends_at IS NULL OR v_now < ends_at)
      AND COALESCE(real_claimed_count, 0) < COALESCE(real_max_claims, max_claims)
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active bonus drop available right now.';
  END IF;

  IF v_drop.status = 'cancelled' THEN
    RAISE EXCEPTION 'This bonus drop has been cancelled.';
  END IF;

  IF v_drop.starts_at IS NOT NULL AND v_now < v_drop.starts_at THEN
    RAISE EXCEPTION 'This bonus drop has not started yet.';
  END IF;

  IF v_drop.ends_at IS NOT NULL AND v_now >= v_drop.ends_at THEN
    RAISE EXCEPTION 'This bonus drop has ended.';
  END IF;

  -- Read user record
  SELECT id, telegram_id, first_name, username, COALESCE(bonus_balance, 0) AS bonus_balance
  INTO v_user
  FROM public.users
  WHERE telegram_id::TEXT = v_tid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player account not found.';
  END IF;

  v_real_max := GREATEST(1, COALESCE(v_drop.real_max_claims, v_drop.max_claims, 10));
  v_sys_max := GREATEST(0, COALESCE(v_drop.system_max_claims, GREATEST(0, COALESCE(v_drop.max_claims, 10) - v_real_max)));
  v_total_max := GREATEST(1, v_real_max + v_sys_max);
  v_reward := COALESCE(v_drop.reward_amount, 30);

  -- Check existing claim
  SELECT id, amount, claimed_at
  INTO v_existing
  FROM public.bonus_drop_claims
  WHERE drop_id = v_drop.id AND telegram_id::TEXT = v_tid
  LIMIT 1;

  IF FOUND THEN
    SELECT COUNT(*) FILTER (WHERE COALESCE(is_system, FALSE) = FALSE),
           COUNT(*) FILTER (WHERE COALESCE(is_system, FALSE) = TRUE)
    INTO v_real_count, v_sys_count
    FROM public.bonus_drop_claims
    WHERE drop_id = v_drop.id;

    v_real_count := GREATEST(COALESCE(v_drop.real_claimed_count, 0), COALESCE(v_real_count, 0));
    v_sys_count := GREATEST(COALESCE(v_drop.system_claimed_count, 0), COALESCE(v_sys_count, 0));

    RETURN jsonb_build_object(
      'success', TRUE,
      'already_claimed', TRUE,
      'amount', v_existing.amount,
      'new_bonus_balance', ROUND(v_user.bonus_balance::NUMERIC, 2),
      'drop', jsonb_build_object(
        'id', v_drop.id,
        'title', v_drop.title,
        'subtitle', v_drop.subtitle,
        'title_am', v_drop.title_am,
        'subtitle_am', v_drop.subtitle_am,
        'reward_amount', v_reward,
        'max_claims', v_total_max,
        'real_max_claims', v_real_max,
        'system_max_claims', v_sys_max,
        'real_claimed_count', v_real_count,
        'system_claimed_count', v_sys_count,
        'claimed_count', v_real_count + v_sys_count,
        'remaining_claims', GREATEST(0, v_total_max - (v_real_count + v_sys_count)),
        'real_remaining_claims', GREATEST(0, v_real_max - v_real_count),
        'ends_at', v_drop.ends_at,
        'status', CASE WHEN v_drop.ends_at IS NOT NULL AND v_now < v_drop.ends_at AND v_drop.status <> 'cancelled' THEN 'active' ELSE v_drop.status END
      )
    );
  END IF;

  -- Authoritative real vs system claim count for this drop
  SELECT COUNT(*) FILTER (WHERE COALESCE(is_system, FALSE) = FALSE),
         COUNT(*) FILTER (WHERE COALESCE(is_system, FALSE) = TRUE)
  INTO v_real_count, v_sys_count
  FROM public.bonus_drop_claims
  WHERE drop_id = v_drop.id;

  v_real_count := GREATEST(COALESCE(v_drop.real_claimed_count, 0), COALESCE(v_real_count, 0));
  v_sys_count := GREATEST(COALESCE(v_drop.system_claimed_count, 0), COALESCE(v_sys_count, 0));

  IF (v_drop.status = 'completed' AND (v_drop.ends_at IS NULL OR v_now >= v_drop.ends_at)) OR v_real_count >= v_real_max THEN
    RAISE EXCEPTION 'Sorry! All % bonus spots have already been claimed.', v_total_max;
  END IF;

  v_new_real := v_real_count + 1;
  v_new_total := v_new_real + v_sys_count;
  -- Keep status 'active' while ends_at is in the future so users can view progress & claimers until end time
  v_next_status := CASE
    WHEN v_drop.ends_at IS NOT NULL AND v_now < v_drop.ends_at THEN 'active'
    WHEN v_new_real >= v_real_max AND v_sys_count >= v_sys_max THEN 'completed'
    ELSE 'active'
  END;

  -- Insert real claim
  INSERT INTO public.bonus_drop_claims (
    id, drop_id, telegram_id, amount, first_name, username, is_system, system_player_id, claimed_at
  ) VALUES (
    gen_random_uuid(), v_drop.id, v_tid, v_reward, v_user.first_name, v_user.username, FALSE, NULL, v_now
  );

  -- Credit strictly to bonus_balance (never main_balance)
  v_new_bonus := ROUND((v_user.bonus_balance + v_reward)::NUMERIC, 2);
  UPDATE public.users
  SET bonus_balance = v_new_bonus
  WHERE id = v_user.id;

  -- Update drop counters
  UPDATE public.bonus_drops
  SET real_claimed_count = v_new_real,
      system_claimed_count = v_sys_count,
      claimed_count = v_new_total,
      status = v_next_status,
      updated_at = v_now
  WHERE id = v_drop.id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'already_claimed', FALSE,
    'amount', v_reward,
    'new_bonus_balance', v_new_bonus,
    'drop', jsonb_build_object(
      'id', v_drop.id,
      'title', v_drop.title,
      'subtitle', v_drop.subtitle,
      'title_am', v_drop.title_am,
      'subtitle_am', v_drop.subtitle_am,
      'reward_amount', v_reward,
      'max_claims', v_total_max,
      'real_max_claims', v_real_max,
      'system_max_claims', v_sys_max,
      'real_claimed_count', v_new_real,
      'system_claimed_count', v_sys_count,
      'claimed_count', v_new_total,
      'remaining_claims', GREATEST(0, v_total_max - v_new_total),
      'real_remaining_claims', GREATEST(0, v_real_max - v_new_real),
      'ends_at', v_drop.ends_at,
      'status', v_next_status
    )
  );
END;
$$;
