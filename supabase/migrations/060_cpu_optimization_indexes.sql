-- 060_cpu_optimization_indexes.sql
-- Safe, non-destructive indexes for reducing Supabase CPU usage.
-- Uses CREATE INDEX IF NOT EXISTS so it runs cleanly inside the Supabase SQL Editor.
-- All indexes are reversible with DROP INDEX IF EXISTS <index_name>;

-- 1. Partial composite index for the #1 highest-frequency query (8.67M+ calls):
--    SELECT ... FROM bingo_games WHERE room_id = ANY($1) AND status <> 'finished' ORDER BY created_at DESC
CREATE INDEX IF NOT EXISTS idx_bingo_games_active_room_created
  ON public.bingo_games (room_id, created_at DESC)
  WHERE status <> 'finished';

-- 2. Partial composite index for recent finished game celebration lookup:
--    SELECT ... FROM bingo_games WHERE room_id = $1 AND stake = $2 AND status = 'finished' ORDER BY finished_at DESC LIMIT 1
CREATE INDEX IF NOT EXISTS idx_bingo_games_room_stake_fin
  ON public.bingo_games (room_id, stake, finished_at DESC)
  WHERE status = 'finished';

-- 3. Composite index for BingoEngine watchdog queries:
--    WHERE status = 'calling' AND created_at < $1
CREATE INDEX IF NOT EXISTS idx_bingo_games_status_created
  ON public.bingo_games (status, created_at);

-- 4. Partial covering index for non-system participant lookup on finished games:
--    SELECT telegram_id FROM bingo_players WHERE game_id = $1 AND is_system = false
CREATE INDEX IF NOT EXISTS idx_bingo_players_game_real_tid
  ON public.bingo_players (game_id, telegram_id)
  WHERE is_system = false;
