-- Migration 050: 30-Minute Load-Balanced Worker Assignment Sessions for Deposits
-- Ensures each depositing user sees only ONE fairly selected worker's accounts at a time,
-- held consistently for 30 minutes while transferring & uploading proof.

CREATE TABLE IF NOT EXISTS public.deposit_worker_sessions (
  telegram_id TEXT PRIMARY KEY,
  worker_telegram_id TEXT NOT NULL,
  worker_name TEXT NULL,
  assigned_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deposit_worker_sessions_expires ON public.deposit_worker_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_deposit_worker_sessions_worker ON public.deposit_worker_sessions(worker_telegram_id);

ALTER TABLE public.deposit_worker_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_deposit_worker_sessions" ON public.deposit_worker_sessions;
CREATE POLICY "anon_deposit_worker_sessions" ON public.deposit_worker_sessions FOR ALL TO anon USING (true) WITH CHECK (true);
