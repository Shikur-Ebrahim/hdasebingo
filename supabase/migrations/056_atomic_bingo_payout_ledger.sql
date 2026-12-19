-- Migration 056: Atomic & Idempotent Bingo Winner Payout Ledger
-- Guarantees every winning Bingo prize, split-win payout, rematch refund, waiter payout,
-- and room commission is credited atomically in PostgreSQL and tracked by unique
-- (game_id, target_key, payout_type) so a winner's reward can NEVER be lost or duplicated.

CREATE TABLE IF NOT EXISTS public.bingo_payout_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id TEXT NOT NULL,
  target_key TEXT NOT NULL,
  user_id UUID NULL,
  telegram_id TEXT NULL,
  payout_type TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  win_increment INTEGER NOT NULL DEFAULT 0,
  cartela_number INTEGER NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (game_id, target_key, payout_type)
);

CREATE INDEX IF NOT EXISTS idx_bingo_payout_ledger_game ON public.bingo_payout_ledger(game_id);
CREATE INDEX IF NOT EXISTS idx_bingo_payout_ledger_tid ON public.bingo_payout_ledger(telegram_id, created_at DESC);

ALTER TABLE public.bingo_payout_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_bingo_payout_ledger" ON public.bingo_payout_ledger;
CREATE POLICY "anon_bingo_payout_ledger" ON public.bingo_payout_ledger FOR ALL TO anon USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.credit_bingo_payout_atomic(
  p_game_id TEXT,
  p_telegram_id TEXT DEFAULT NULL,
  p_user_id TEXT DEFAULT NULL,
  p_amount NUMERIC DEFAULT 0,
  p_win_inc INTEGER DEFAULT 0,
  p_payout_type TEXT DEFAULT 'win',
  p_cartela_number INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_game_id TEXT := BTRIM(COALESCE(p_game_id, ''));
  v_tid TEXT := NULLIF(BTRIM(COALESCE(p_telegram_id, '')), '');
  v_uid_txt TEXT := NULLIF(BTRIM(COALESCE(p_user_id, '')), '');
  v_uid UUID := NULL;
  v_target_key TEXT;
  v_type TEXT := COALESCE(NULLIF(BTRIM(p_payout_type), ''), 'win');
  v_amt NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(p_amount, 0))::NUMERIC, 2);
  v_win_inc INTEGER := GREATEST(0, COALESCE(p_win_inc, 0));
  v_inserted_id UUID;
  v_user_row RECORD;
BEGIN
  IF v_game_id = '' THEN
    RAISE EXCEPTION 'game_id is required for credit_bingo_payout_atomic';
  END IF;

  IF v_uid_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_uid := v_uid_txt::UUID;
  END IF;

  v_target_key := COALESCE(v_tid, v_uid_txt, '');
  IF v_target_key = '' THEN
    RAISE EXCEPTION 'telegram_id or user_id is required';
  END IF;

  -- Idempotency claim: if this (game_id, target_key, payout_type) was already credited, return immediately
  INSERT INTO public.bingo_payout_ledger (
    game_id, target_key, user_id, telegram_id, payout_type, amount, win_increment, cartela_number
  ) VALUES (
    v_game_id, v_target_key, v_uid, v_tid, v_type, v_amt, v_win_inc, p_cartela_number
  )
  ON CONFLICT (game_id, target_key, payout_type) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    SELECT id, telegram_id, main_balance, total_wins
    INTO v_user_row
    FROM public.users
    WHERE (v_tid IS NOT NULL AND telegram_id::TEXT = v_tid)
       OR (v_uid IS NOT NULL AND id = v_uid)
    LIMIT 1;

    RETURN jsonb_build_object(
      'success', TRUE,
      'already_credited', TRUE,
      'amount', v_amt,
      'main_balance', COALESCE(v_user_row.main_balance, 0),
      'total_wins', COALESCE(v_user_row.total_wins, 0)
    );
  END IF;

  -- Atomically credit user balance & total_wins inside the same transaction
  UPDATE public.users
  SET main_balance = ROUND((COALESCE(main_balance, 0) + v_amt)::NUMERIC, 2),
      total_wins = COALESCE(total_wins, 0) + v_win_inc,
      updated_at = NOW()
  WHERE (v_tid IS NOT NULL AND telegram_id::TEXT = v_tid)
     OR (v_uid IS NOT NULL AND id = v_uid)
  RETURNING id, telegram_id, main_balance, total_wins INTO v_user_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found for payout (telegram_id=%, user_id=%)', v_tid, v_uid_txt;
  END IF;

  UPDATE public.bingo_payout_ledger
  SET user_id = COALESCE(user_id, v_user_row.id),
      telegram_id = COALESCE(telegram_id, v_user_row.telegram_id::TEXT)
  WHERE id = v_inserted_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'already_credited', FALSE,
    'ledger_id', v_inserted_id,
    'amount', v_amt,
    'main_balance', v_user_row.main_balance,
    'total_wins', v_user_row.total_wins
  );
END;
$$;
