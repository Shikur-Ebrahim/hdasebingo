-- Migration 052: Targeted User Win Rules (Admin Stake/Room Win Control)
-- Allows Admins to configure a specific player (by telegram_id) and stake (plus optional room)
-- to win 1 or more times within an expiry window (default 24h, configurable e.g. 2h/24h),
-- with configurable cooldown games between wins (e.g. 10 games later when target_wins >= 2),
-- using genuine Bingo call patterns (4 Corners, Middle/2nd Corners, or 1 Line).

CREATE TABLE IF NOT EXISTS public.targeted_winners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id TEXT NOT NULL,
  room_id UUID NULL,
  stake INTEGER NOT NULL CHECK (stake > 0),
  target_wins INTEGER NOT NULL DEFAULT 1 CHECK (target_wins >= 1),
  wins_achieved INTEGER NOT NULL DEFAULT 0 CHECK (wins_achieved >= 0),
  duration_hours NUMERIC(8,2) NOT NULL DEFAULT 24 CHECK (duration_hours > 0),
  gap_games INTEGER NOT NULL DEFAULT 10 CHECK (gap_games >= 0),
  games_since_last_win INTEGER NOT NULL DEFAULT 0 CHECK (games_since_last_win >= 0),
  total_games_observed INTEGER NOT NULL DEFAULT 0 CHECK (total_games_observed >= 0),
  pattern_preference TEXT NOT NULL DEFAULT 'random'
    CHECK (pattern_preference IN ('random', 'outer_corners', 'inner_corners', 'line')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'expired', 'cancelled')),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  last_won_at TIMESTAMP WITH TIME ZONE NULL,
  last_won_game_id TEXT NULL,
  last_won_pattern TEXT NULL,
  completed_at TIMESTAMP WITH TIME ZONE NULL,
  note TEXT NULL,
  created_by TEXT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_targeted_winners_status ON public.targeted_winners(status);
CREATE INDEX IF NOT EXISTS idx_targeted_winners_lookup ON public.targeted_winners(status, stake, telegram_id);
CREATE INDEX IF NOT EXISTS idx_targeted_winners_created ON public.targeted_winners(created_at DESC);

ALTER TABLE public.targeted_winners ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_targeted_winners" ON public.targeted_winners;
CREATE POLICY "anon_targeted_winners" ON public.targeted_winners FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.targeted_winners REPLICA IDENTITY FULL;
