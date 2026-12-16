-- Migration 049: Multi-Worker Routing for Deposits & Withdrawals
-- Allows Admin to assign each deposit method to a specific worker (required in Deposit Methods),
-- routes customer deposits & Telegram alerts strictly to that exact worker,
-- and tracks verified_by_worker_id/name on both deposits and withdrawals.

ALTER TABLE public.deposit_methods
  ADD COLUMN IF NOT EXISTS worker_telegram_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS worker_name TEXT NULL;

ALTER TABLE public.deposits
  ADD COLUMN IF NOT EXISTS assigned_worker_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS assigned_worker_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS verified_by_worker_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS verified_by_worker_name TEXT NULL;

ALTER TABLE public.withdrawals
  ADD COLUMN IF NOT EXISTS assigned_worker_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS verified_by_worker_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS verified_by_worker_name TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_deposit_methods_worker ON public.deposit_methods(worker_telegram_id);
CREATE INDEX IF NOT EXISTS idx_deposits_assigned_worker ON public.deposits(assigned_worker_id);
CREATE INDEX IF NOT EXISTS idx_deposits_verified_worker ON public.deposits(verified_by_worker_id);
CREATE INDEX IF NOT EXISTS idx_withdrawals_verified_worker ON public.withdrawals(verified_by_worker_id);
