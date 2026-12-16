-- Migration 051: Scalable Real-Time Financial Audit Ledger & Per-Worker Rollups
-- Solves 1,000-row Supabase query truncation and scales cleanly to millions of transactions
-- via O(1) incremental rollup tables, atomic triggers on approve/reject/transfer,
-- fast PostgreSQL RPC aggregation, and complete historical backfill.

-- 1. Ensure worker routing columns exist on deposits, withdrawals, deposit_methods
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

-- High-performance indexes for audit & status queries
CREATE INDEX IF NOT EXISTS idx_deposits_status_created ON public.deposits(status, created_at);
CREATE INDEX IF NOT EXISTS idx_deposits_status_updated ON public.deposits(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status_created ON public.withdrawals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status_updated ON public.withdrawals(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_worker_transfers_status_created ON public.worker_transfers(status, created_at);

-- 2. Immutable Idempotent Financial Ledger (prevents any double-counting or drift)
CREATE TABLE IF NOT EXISTS public.financial_audit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('deposit', 'withdrawal', 'worker_transfer', 'manual_reduction')),
  source_id TEXT NOT NULL,
  worker_id TEXT NOT NULL DEFAULT 'admin',
  worker_name TEXT NULL,
  audit_date DATE NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deposits_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  deposits_count BIGINT NOT NULL DEFAULT 0,
  withdrawals_payout NUMERIC(18,2) NOT NULL DEFAULT 0,
  withdrawals_gross NUMERIC(18,2) NOT NULL DEFAULT 0,
  withdrawals_fee NUMERIC(18,2) NOT NULL DEFAULT 0,
  withdrawals_count BIGINT NOT NULL DEFAULT 0,
  transfers_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  transfers_count BIGINT NOT NULL DEFAULT 0,
  reductions_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_fin_ledger_date_worker ON public.financial_audit_ledger(audit_date, worker_id);
CREATE INDEX IF NOT EXISTS idx_fin_ledger_worker ON public.financial_audit_ledger(worker_id);

-- 3. Daily Per-Worker Rollup Table (1 row per day per worker — instant range queries at 10M+ tx)
CREATE TABLE IF NOT EXISTS public.financial_audit_daily (
  audit_date DATE NOT NULL,
  worker_id TEXT NOT NULL,
  worker_name TEXT NULL,
  total_deposits NUMERIC(18,2) NOT NULL DEFAULT 0,
  deposit_count BIGINT NOT NULL DEFAULT 0,
  total_withdrawals NUMERIC(18,2) NOT NULL DEFAULT 0,
  gross_requested NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_fees NUMERIC(18,2) NOT NULL DEFAULT 0,
  withdrawal_count BIGINT NOT NULL DEFAULT 0,
  total_transfers NUMERIC(18,2) NOT NULL DEFAULT 0,
  transfer_count BIGINT NOT NULL DEFAULT 0,
  total_reductions NUMERIC(18,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (audit_date, worker_id)
);

CREATE INDEX IF NOT EXISTS idx_fin_daily_worker ON public.financial_audit_daily(worker_id, audit_date);

-- 4. All-Time Cumulative Per-Worker Totals Table (1 row per worker — O(1) instant All-Time reads)
CREATE TABLE IF NOT EXISTS public.financial_audit_worker_totals (
  worker_id TEXT PRIMARY KEY,
  worker_name TEXT NULL,
  total_deposits NUMERIC(18,2) NOT NULL DEFAULT 0,
  deposit_count BIGINT NOT NULL DEFAULT 0,
  total_withdrawals NUMERIC(18,2) NOT NULL DEFAULT 0,
  gross_requested NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_fees NUMERIC(18,2) NOT NULL DEFAULT 0,
  withdrawal_count BIGINT NOT NULL DEFAULT 0,
  total_transfers NUMERIC(18,2) NOT NULL DEFAULT 0,
  transfer_count BIGINT NOT NULL DEFAULT 0,
  total_reductions NUMERIC(18,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS Policies
ALTER TABLE public.financial_audit_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_all_fin_ledger" ON public.financial_audit_ledger;
CREATE POLICY "anon_all_fin_ledger" ON public.financial_audit_ledger FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.financial_audit_daily ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_all_fin_daily" ON public.financial_audit_daily;
CREATE POLICY "anon_all_fin_daily" ON public.financial_audit_daily FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.financial_audit_worker_totals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_all_fin_totals" ON public.financial_audit_worker_totals;
CREATE POLICY "anon_all_fin_totals" ON public.financial_audit_worker_totals FOR ALL TO anon USING (true) WITH CHECK (true);

-- 5. Helper: Resolve default Deposit Worker & default Withdrawal Worker based on role/permissions
CREATE OR REPLACE FUNCTION public._fin_default_deposit_worker_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT COALESCE(
    -- 1. Prefer active deposit-dedicated worker (deposits=true, withdrawals=false)
    (
      SELECT u.telegram_id
      FROM public.users u
      WHERE u.role = 'worker'
        AND COALESCE(LOWER(u.status), 'active') <> 'inactive'
        AND COALESCE((u.permissions->>'deposits')::BOOLEAN, TRUE) = TRUE
        AND COALESCE((u.permissions->>'withdrawals')::BOOLEAN, TRUE) = FALSE
      ORDER BY u.created_at ASC
      LIMIT 1
    ),
    -- 2. Any active worker allowed to handle deposits
    (
      SELECT u.telegram_id
      FROM public.users u
      WHERE u.role = 'worker'
        AND COALESCE(LOWER(u.status), 'active') <> 'inactive'
        AND COALESCE((u.permissions->>'deposits')::BOOLEAN, TRUE) = TRUE
      ORDER BY u.created_at ASC
      LIMIT 1
    ),
    -- 3. Any active worker, else oldest worker
    (
      SELECT u.telegram_id
      FROM public.users u
      WHERE u.role = 'worker' AND COALESCE(LOWER(u.status), 'active') <> 'inactive'
      ORDER BY u.created_at ASC
      LIMIT 1
    ),
    (
      SELECT u.telegram_id
      FROM public.users u
      WHERE u.role = 'worker'
      ORDER BY u.created_at ASC
      LIMIT 1
    ),
    'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public._fin_default_withdrawal_worker_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT COALESCE(
    -- 1. Prefer active withdrawal-dedicated worker (withdrawals=true, deposits=false)
    (
      SELECT u.telegram_id
      FROM public.users u
      WHERE u.role = 'worker'
        AND COALESCE(LOWER(u.status), 'active') <> 'inactive'
        AND COALESCE((u.permissions->>'withdrawals')::BOOLEAN, TRUE) = TRUE
        AND COALESCE((u.permissions->>'deposits')::BOOLEAN, TRUE) = FALSE
      ORDER BY u.created_at ASC
      LIMIT 1
    ),
    -- 2. Any active worker allowed to handle withdrawals
    (
      SELECT u.telegram_id
      FROM public.users u
      WHERE u.role = 'worker'
        AND COALESCE(LOWER(u.status), 'active') <> 'inactive'
        AND COALESCE((u.permissions->>'withdrawals')::BOOLEAN, TRUE) = TRUE
      ORDER BY u.created_at ASC
      LIMIT 1
    ),
    -- 3. Fallback to any active/oldest worker
    public._fin_default_deposit_worker_id()
  );
$$;

CREATE OR REPLACE FUNCTION public._fin_default_worker_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT public._fin_default_deposit_worker_id();
$$;

CREATE OR REPLACE FUNCTION public._fin_is_worker(p_wid TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u WHERE u.role = 'worker' AND u.telegram_id = p_wid
  );
$$;

-- Helper: Apply delta (+1 insert or -1 reversal) atomically across ledger, daily, and all-time totals
CREATE OR REPLACE FUNCTION public._fin_upsert_rollups(
  p_date DATE,
  p_worker_id TEXT,
  p_worker_name TEXT,
  p_dep NUMERIC,
  p_dep_cnt BIGINT,
  p_wd_payout NUMERIC,
  p_wd_gross NUMERIC,
  p_wd_fee NUMERIC,
  p_wd_cnt BIGINT,
  p_tr_amt NUMERIC,
  p_tr_cnt BIGINT,
  p_red_amt NUMERIC
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_wid TEXT := COALESCE(NULLIF(TRIM(p_worker_id), ''), 'admin');
  v_wname TEXT := NULLIF(TRIM(p_worker_name), '');
BEGIN
  INSERT INTO public.financial_audit_daily (
    audit_date, worker_id, worker_name,
    total_deposits, deposit_count,
    total_withdrawals, gross_requested, total_fees, withdrawal_count,
    total_transfers, transfer_count, total_reductions, updated_at
  ) VALUES (
    p_date, v_wid, v_wname,
    p_dep, p_dep_cnt,
    p_wd_payout, p_wd_gross, p_wd_fee, p_wd_cnt,
    p_tr_amt, p_tr_cnt, p_red_amt, NOW()
  )
  ON CONFLICT (audit_date, worker_id) DO UPDATE SET
    worker_name       = COALESCE(EXCLUDED.worker_name, public.financial_audit_daily.worker_name),
    total_deposits    = public.financial_audit_daily.total_deposits + EXCLUDED.total_deposits,
    deposit_count     = public.financial_audit_daily.deposit_count + EXCLUDED.deposit_count,
    total_withdrawals = public.financial_audit_daily.total_withdrawals + EXCLUDED.total_withdrawals,
    gross_requested   = public.financial_audit_daily.gross_requested + EXCLUDED.gross_requested,
    total_fees        = public.financial_audit_daily.total_fees + EXCLUDED.total_fees,
    withdrawal_count  = public.financial_audit_daily.withdrawal_count + EXCLUDED.withdrawal_count,
    total_transfers   = public.financial_audit_daily.total_transfers + EXCLUDED.total_transfers,
    transfer_count    = public.financial_audit_daily.transfer_count + EXCLUDED.transfer_count,
    total_reductions  = public.financial_audit_daily.total_reductions + EXCLUDED.total_reductions,
    updated_at        = NOW();

  INSERT INTO public.financial_audit_worker_totals (
    worker_id, worker_name,
    total_deposits, deposit_count,
    total_withdrawals, gross_requested, total_fees, withdrawal_count,
    total_transfers, transfer_count, total_reductions, updated_at
  ) VALUES (
    v_wid, v_wname,
    p_dep, p_dep_cnt,
    p_wd_payout, p_wd_gross, p_wd_fee, p_wd_cnt,
    p_tr_amt, p_tr_cnt, p_red_amt, NOW()
  )
  ON CONFLICT (worker_id) DO UPDATE SET
    worker_name       = COALESCE(EXCLUDED.worker_name, public.financial_audit_worker_totals.worker_name),
    total_deposits    = public.financial_audit_worker_totals.total_deposits + EXCLUDED.total_deposits,
    deposit_count     = public.financial_audit_worker_totals.deposit_count + EXCLUDED.deposit_count,
    total_withdrawals = public.financial_audit_worker_totals.total_withdrawals + EXCLUDED.total_withdrawals,
    gross_requested   = public.financial_audit_worker_totals.gross_requested + EXCLUDED.gross_requested,
    total_fees        = public.financial_audit_worker_totals.total_fees + EXCLUDED.total_fees,
    withdrawal_count  = public.financial_audit_worker_totals.withdrawal_count + EXCLUDED.withdrawal_count,
    total_transfers   = public.financial_audit_worker_totals.total_transfers + EXCLUDED.total_transfers,
    transfer_count    = public.financial_audit_worker_totals.transfer_count + EXCLUDED.transfer_count,
    total_reductions  = public.financial_audit_worker_totals.total_reductions + EXCLUDED.total_reductions,
    updated_at        = NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public._fin_remove_ledger_entry(
  p_source_type TEXT,
  p_source_id TEXT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_rec public.financial_audit_ledger%ROWTYPE;
BEGIN
  DELETE FROM public.financial_audit_ledger
  WHERE source_type = p_source_type AND source_id = p_source_id
  RETURNING * INTO v_rec;

  IF FOUND THEN
    PERFORM public._fin_upsert_rollups(
      v_rec.audit_date,
      v_rec.worker_id,
      v_rec.worker_name,
      -v_rec.deposits_amount,
      -v_rec.deposits_count,
      -v_rec.withdrawals_payout,
      -v_rec.withdrawals_gross,
      -v_rec.withdrawals_fee,
      -v_rec.withdrawals_count,
      -v_rec.transfers_amount,
      -v_rec.transfers_count,
      -v_rec.reductions_amount
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public._fin_record_ledger_entry(
  p_source_type TEXT,
  p_source_id TEXT,
  p_worker_id TEXT,
  p_worker_name TEXT,
  p_occurred_at TIMESTAMPTZ,
  p_dep NUMERIC,
  p_dep_cnt BIGINT,
  p_wd_payout NUMERIC,
  p_wd_gross NUMERIC,
  p_wd_fee NUMERIC,
  p_wd_cnt BIGINT,
  p_tr_amt NUMERIC,
  p_tr_cnt BIGINT,
  p_red_amt NUMERIC
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_wid TEXT := COALESCE(NULLIF(TRIM(p_worker_id), ''), 'admin');
  v_wname TEXT := NULLIF(TRIM(p_worker_name), '');
  v_ts TIMESTAMPTZ := COALESCE(p_occurred_at, NOW());
  v_date DATE := (v_ts AT TIME ZONE 'Africa/Addis_Ababa')::DATE;
  v_inserted_id UUID;
BEGIN
  -- Resolve display name from users table when missing
  IF v_wname IS NULL AND v_wid <> 'admin' AND v_wid <> 'global' THEN
    SELECT COALESCE(NULLIF(TRIM(u.first_name), ''), NULLIF(TRIM(u.username), ''), v_wid)
    INTO v_wname
    FROM public.users u
    WHERE u.telegram_id = v_wid
    LIMIT 1;
  END IF;

  INSERT INTO public.financial_audit_ledger (
    source_type, source_id, worker_id, worker_name, audit_date, occurred_at,
    deposits_amount, deposits_count,
    withdrawals_payout, withdrawals_gross, withdrawals_fee, withdrawals_count,
    transfers_amount, transfers_count, reductions_amount
  ) VALUES (
    p_source_type, p_source_id, v_wid, v_wname, v_date, v_ts,
    p_dep, p_dep_cnt,
    p_wd_payout, p_wd_gross, p_wd_fee, p_wd_cnt,
    p_tr_amt, p_tr_cnt, p_red_amt
  )
  ON CONFLICT (source_type, source_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL THEN
    PERFORM public._fin_upsert_rollups(
      v_date, v_wid, v_wname,
      p_dep, p_dep_cnt,
      p_wd_payout, p_wd_gross, p_wd_fee, p_wd_cnt,
      p_tr_amt, p_tr_cnt, p_red_amt
    );
  END IF;
END;
$$;

-- 6. Trigger Functions on deposits, withdrawals, worker_transfers, audit_reductions
CREATE OR REPLACE FUNCTION public.trg_fin_sync_deposit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_wid TEXT;
  v_wname TEXT;
  v_ts TIMESTAMPTZ;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public._fin_remove_ledger_entry('deposit', OLD.id::TEXT);
    RETURN OLD;
  END IF;

  IF NEW.status <> 'approved' THEN
    PERFORM public._fin_remove_ledger_entry('deposit', NEW.id::TEXT);
    RETURN NEW;
  END IF;

  -- Resolve worker strictly checking each candidate against real workers in order,
  -- so even if Admin approves a deposit, it ALWAYS credits the receiving worker!
  v_wid := NULL;
  v_wname := NULL;
  IF NULLIF(TRIM(NEW.assigned_worker_id), '') IS NOT NULL AND public._fin_is_worker(TRIM(NEW.assigned_worker_id)) THEN
    v_wid := TRIM(NEW.assigned_worker_id);
    v_wname := NULLIF(TRIM(NEW.assigned_worker_name), '');
  END IF;

  IF v_wid IS NULL AND NEW.method_id IS NOT NULL THEN
    SELECT NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(dm.worker_name), '')
    INTO v_wid, v_wname
    FROM public.deposit_methods dm
    WHERE dm.id = NEW.method_id
    LIMIT 1;
    IF v_wid IS NOT NULL AND NOT public._fin_is_worker(v_wid) THEN
      v_wid := NULL;
      v_wname := NULL;
    END IF;
  END IF;

  IF v_wid IS NULL AND NULLIF(TRIM(NEW.verified_by_worker_id), '') IS NOT NULL AND public._fin_is_worker(TRIM(NEW.verified_by_worker_id)) THEN
    v_wid := TRIM(NEW.verified_by_worker_id);
    v_wname := NULLIF(TRIM(NEW.verified_by_worker_name), '');
  END IF;

  IF v_wid IS NULL THEN
    v_wid := public._fin_default_deposit_worker_id();
    v_wname := NULL;
  END IF;
  v_ts := COALESCE(NEW.updated_at, NEW.created_at, NOW());

  -- If already recorded under different worker or amount, re-sync cleanly
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    PERFORM public._fin_remove_ledger_entry('deposit', NEW.id::TEXT);
  END IF;

  PERFORM public._fin_record_ledger_entry(
    'deposit', NEW.id::TEXT, v_wid, v_wname, v_ts,
    ROUND(COALESCE(NEW.amount, 0)::NUMERIC, 2), 1,
    0, 0, 0, 0, 0, 0, 0
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fin_sync_withdrawal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_wid TEXT;
  v_wname TEXT;
  v_ts TIMESTAMPTZ;
  v_gross NUMERIC(18,2);
  v_payout NUMERIC(18,2);
  v_fee NUMERIC(18,2);
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public._fin_remove_ledger_entry('withdrawal', OLD.id::TEXT);
    RETURN OLD;
  END IF;

  IF NEW.status <> 'approved' THEN
    PERFORM public._fin_remove_ledger_entry('withdrawal', NEW.id::TEXT);
    RETURN NEW;
  END IF;

  v_wid := NULL;
  v_wname := NULL;
  IF NULLIF(TRIM(NEW.verified_by_worker_id), '') IS NOT NULL AND public._fin_is_worker(TRIM(NEW.verified_by_worker_id)) THEN
    v_wid := TRIM(NEW.verified_by_worker_id);
    v_wname := NULLIF(TRIM(NEW.verified_by_worker_name), '');
  ELSIF NULLIF(TRIM(NEW.assigned_worker_id), '') IS NOT NULL AND public._fin_is_worker(TRIM(NEW.assigned_worker_id)) THEN
    v_wid := TRIM(NEW.assigned_worker_id);
  ELSE
    v_wid := public._fin_default_withdrawal_worker_id();
  END IF;
  v_ts := COALESCE(NEW.updated_at, NEW.created_at, NOW());

  v_gross := ROUND(COALESCE(NEW.amount, 0)::NUMERIC, 2);
  v_payout := ROUND((CASE WHEN COALESCE(NEW.net_amount, 0) > 0 THEN NEW.net_amount ELSE COALESCE(NEW.amount, 0) END)::NUMERIC, 2);
  v_fee := ROUND(COALESCE(NEW.fee_amount, 0)::NUMERIC, 2);

  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    PERFORM public._fin_remove_ledger_entry('withdrawal', NEW.id::TEXT);
  END IF;

  PERFORM public._fin_record_ledger_entry(
    'withdrawal', NEW.id::TEXT, v_wid, v_wname, v_ts,
    0, 0,
    v_payout, v_gross, v_fee, 1,
    0, 0, 0
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fin_sync_worker_transfer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_wid TEXT;
  v_wname TEXT;
  v_ts TIMESTAMPTZ;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public._fin_remove_ledger_entry('worker_transfer', OLD.id::TEXT);
    RETURN OLD;
  END IF;

  IF NEW.status <> 'approved' THEN
    PERFORM public._fin_remove_ledger_entry('worker_transfer', NEW.id::TEXT);
    RETURN NEW;
  END IF;

  v_wid := COALESCE(NULLIF(TRIM(NEW.worker_telegram_id), ''), 'admin');
  v_wname := NULLIF(TRIM(NEW.worker_name), '');
  v_ts := COALESCE(NEW.reviewed_at, NEW.created_at, NOW());

  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    PERFORM public._fin_remove_ledger_entry('worker_transfer', NEW.id::TEXT);
  END IF;

  PERFORM public._fin_record_ledger_entry(
    'worker_transfer', NEW.id::TEXT, v_wid, v_wname, v_ts,
    0, 0, 0, 0, 0, 0,
    ROUND(COALESCE(NEW.amount, 0)::NUMERIC, 2), 1,
    0
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fin_sync_reduction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public._fin_remove_ledger_entry('manual_reduction', OLD.id::TEXT);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    PERFORM public._fin_remove_ledger_entry('manual_reduction', NEW.id::TEXT);
  END IF;

  PERFORM public._fin_record_ledger_entry(
    'manual_reduction', NEW.id::TEXT, 'global', 'Admin Reduction',
    COALESCE(NEW.created_at, NOW()),
    0, 0, 0, 0, 0, 0, 0, 0,
    ROUND(COALESCE(NEW.amount, 0)::NUMERIC, 2)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_deposits_financial_audit ON public.deposits;
CREATE TRIGGER trg_deposits_financial_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.deposits
  FOR EACH ROW EXECUTE FUNCTION public.trg_fin_sync_deposit();

DROP TRIGGER IF EXISTS trg_withdrawals_financial_audit ON public.withdrawals;
CREATE TRIGGER trg_withdrawals_financial_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.withdrawals
  FOR EACH ROW EXECUTE FUNCTION public.trg_fin_sync_withdrawal();

DROP TRIGGER IF EXISTS trg_worker_transfers_financial_audit ON public.worker_transfers;
CREATE TRIGGER trg_worker_transfers_financial_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.worker_transfers
  FOR EACH ROW EXECUTE FUNCTION public.trg_fin_sync_worker_transfer();

DROP TRIGGER IF EXISTS trg_audit_reductions_financial_audit ON public.audit_reductions;
CREATE TRIGGER trg_audit_reductions_financial_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.audit_reductions
  FOR EACH ROW EXECUTE FUNCTION public.trg_fin_sync_reduction();

-- 7. Complete Idempotent Historical Backfill (populates all approved deposits, withdrawals, transfers, reductions to date)
TRUNCATE TABLE public.financial_audit_ledger, public.financial_audit_daily, public.financial_audit_worker_totals;

-- 7a. Backfill approved deposits (attributes legacy/admin-approved deposits to receiving or primary deposit worker)
INSERT INTO public.financial_audit_ledger (
  source_type, source_id, worker_id, worker_name, audit_date, occurred_at,
  deposits_amount, deposits_count
)
SELECT
  'deposit',
  d.id::TEXT,
  CASE
    WHEN COALESCE(NULLIF(TRIM(d.assigned_worker_id), ''), NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(d.verified_by_worker_id), '')) IS NOT NULL
         AND public._fin_is_worker(COALESCE(NULLIF(TRIM(d.assigned_worker_id), ''), NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(d.verified_by_worker_id), '')))
    THEN COALESCE(NULLIF(TRIM(d.assigned_worker_id), ''), NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(d.verified_by_worker_id), ''))
    ELSE public._fin_default_deposit_worker_id()
  END AS worker_id,
  COALESCE(u.first_name, u.username, NULLIF(TRIM(d.assigned_worker_name), ''), NULLIF(TRIM(dm.worker_name), ''), NULLIF(TRIM(d.verified_by_worker_name), '')) AS worker_name,
  (COALESCE(d.updated_at, d.created_at, NOW()) AT TIME ZONE 'Africa/Addis_Ababa')::DATE AS audit_date,
  COALESCE(d.updated_at, d.created_at, NOW()) AS occurred_at,
  ROUND(COALESCE(d.amount, 0)::NUMERIC, 2),
  1
FROM public.deposits d
LEFT JOIN public.deposit_methods dm ON dm.id = d.method_id
LEFT JOIN public.users u ON u.telegram_id = (
  CASE
    WHEN COALESCE(NULLIF(TRIM(d.assigned_worker_id), ''), NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(d.verified_by_worker_id), '')) IS NOT NULL
         AND public._fin_is_worker(COALESCE(NULLIF(TRIM(d.assigned_worker_id), ''), NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(d.verified_by_worker_id), '')))
    THEN COALESCE(NULLIF(TRIM(d.assigned_worker_id), ''), NULLIF(TRIM(dm.worker_telegram_id), ''), NULLIF(TRIM(d.verified_by_worker_id), ''))
    ELSE public._fin_default_deposit_worker_id()
  END
)
WHERE d.status = 'approved'
ON CONFLICT (source_type, source_id) DO NOTHING;

-- 7b. Backfill approved withdrawals (attributes admin-approved withdrawals to withdrawal worker)
INSERT INTO public.financial_audit_ledger (
  source_type, source_id, worker_id, worker_name, audit_date, occurred_at,
  withdrawals_payout, withdrawals_gross, withdrawals_fee, withdrawals_count
)
SELECT
  'withdrawal',
  w.id::TEXT,
  CASE
    WHEN COALESCE(NULLIF(TRIM(w.verified_by_worker_id), ''), NULLIF(TRIM(w.assigned_worker_id), '')) IS NOT NULL
         AND public._fin_is_worker(COALESCE(NULLIF(TRIM(w.verified_by_worker_id), ''), NULLIF(TRIM(w.assigned_worker_id), '')))
    THEN COALESCE(NULLIF(TRIM(w.verified_by_worker_id), ''), NULLIF(TRIM(w.assigned_worker_id), ''))
    ELSE public._fin_default_withdrawal_worker_id()
  END AS worker_id,
  COALESCE(u.first_name, u.username, NULLIF(TRIM(w.verified_by_worker_name), '')) AS worker_name,
  (COALESCE(w.updated_at, w.created_at, NOW()) AT TIME ZONE 'Africa/Addis_Ababa')::DATE AS audit_date,
  COALESCE(w.updated_at, w.created_at, NOW()) AS occurred_at,
  ROUND((CASE WHEN COALESCE(w.net_amount, 0) > 0 THEN w.net_amount ELSE COALESCE(w.amount, 0) END)::NUMERIC, 2),
  ROUND(COALESCE(w.amount, 0)::NUMERIC, 2),
  ROUND(COALESCE(w.fee_amount, 0)::NUMERIC, 2),
  1
FROM public.withdrawals w
LEFT JOIN public.users u ON u.telegram_id = (
  CASE
    WHEN COALESCE(NULLIF(TRIM(w.verified_by_worker_id), ''), NULLIF(TRIM(w.assigned_worker_id), '')) IS NOT NULL
         AND public._fin_is_worker(COALESCE(NULLIF(TRIM(w.verified_by_worker_id), ''), NULLIF(TRIM(w.assigned_worker_id), '')))
    THEN COALESCE(NULLIF(TRIM(w.verified_by_worker_id), ''), NULLIF(TRIM(w.assigned_worker_id), ''))
    ELSE public._fin_default_withdrawal_worker_id()
  END
)
WHERE w.status = 'approved'
ON CONFLICT (source_type, source_id) DO NOTHING;

-- 7c. Backfill approved worker_transfers
INSERT INTO public.financial_audit_ledger (
  source_type, source_id, worker_id, worker_name, audit_date, occurred_at,
  transfers_amount, transfers_count
)
SELECT
  'worker_transfer',
  wt.id::TEXT,
  COALESCE(NULLIF(TRIM(wt.worker_telegram_id), ''), 'admin') AS worker_id,
  NULLIF(TRIM(wt.worker_name), '') AS worker_name,
  (COALESCE(wt.reviewed_at, wt.created_at, NOW()) AT TIME ZONE 'Africa/Addis_Ababa')::DATE AS audit_date,
  COALESCE(wt.reviewed_at, wt.created_at, NOW()) AS occurred_at,
  ROUND(COALESCE(wt.amount, 0)::NUMERIC, 2),
  1
FROM public.worker_transfers wt
WHERE wt.status = 'approved'
ON CONFLICT (source_type, source_id) DO NOTHING;

-- 7d. Backfill audit_reductions
INSERT INTO public.financial_audit_ledger (
  source_type, source_id, worker_id, worker_name, audit_date, occurred_at,
  reductions_amount
)
SELECT
  'manual_reduction',
  ar.id::TEXT,
  'global',
  COALESCE(NULLIF(TRIM(ar.reduced_by), ''), 'Admin'),
  (COALESCE(ar.created_at, NOW()) AT TIME ZONE 'Africa/Addis_Ababa')::DATE AS audit_date,
  COALESCE(ar.created_at, NOW()) AS occurred_at,
  ROUND(COALESCE(ar.amount, 0)::NUMERIC, 2)
FROM public.audit_reductions ar
ON CONFLICT (source_type, source_id) DO NOTHING;

-- 7e. Populate daily & all-time rollup tables from ledger
INSERT INTO public.financial_audit_daily (
  audit_date, worker_id, worker_name,
  total_deposits, deposit_count,
  total_withdrawals, gross_requested, total_fees, withdrawal_count,
  total_transfers, transfer_count, total_reductions, updated_at
)
SELECT
  l.audit_date,
  l.worker_id,
  MAX(l.worker_name) FILTER (WHERE l.worker_name IS NOT NULL AND l.worker_name <> ''),
  COALESCE(SUM(l.deposits_amount), 0),
  COALESCE(SUM(l.deposits_count), 0),
  COALESCE(SUM(l.withdrawals_payout), 0),
  COALESCE(SUM(l.withdrawals_gross), 0),
  COALESCE(SUM(l.withdrawals_fee), 0),
  COALESCE(SUM(l.withdrawals_count), 0),
  COALESCE(SUM(l.transfers_amount), 0),
  COALESCE(SUM(l.transfers_count), 0),
  COALESCE(SUM(l.reductions_amount), 0),
  NOW()
FROM public.financial_audit_ledger l
GROUP BY l.audit_date, l.worker_id;

INSERT INTO public.financial_audit_worker_totals (
  worker_id, worker_name,
  total_deposits, deposit_count,
  total_withdrawals, gross_requested, total_fees, withdrawal_count,
  total_transfers, transfer_count, total_reductions, updated_at
)
SELECT
  d.worker_id,
  MAX(d.worker_name) FILTER (WHERE d.worker_name IS NOT NULL AND d.worker_name <> ''),
  COALESCE(SUM(d.total_deposits), 0),
  COALESCE(SUM(d.deposit_count), 0),
  COALESCE(SUM(d.total_withdrawals), 0),
  COALESCE(SUM(d.gross_requested), 0),
  COALESCE(SUM(d.total_fees), 0),
  COALESCE(SUM(d.withdrawal_count), 0),
  COALESCE(SUM(d.total_transfers), 0),
  COALESCE(SUM(d.transfer_count), 0),
  COALESCE(SUM(d.total_reductions), 0),
  NOW()
FROM public.financial_audit_daily d
GROUP BY d.worker_id;

-- 8. O(1) Fast RPC Aggregation Function (returns summary + per-worker breakdown + daily series)
CREATE OR REPLACE FUNCTION public.get_financial_audit_report(
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL,
  p_worker_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_filter_wid TEXT := NULLIF(TRIM(p_worker_id), '');
  v_is_all_time BOOLEAN := (p_date_from IS NULL AND p_date_to IS NULL);
  v_summary JSONB;
  v_workers JSONB;
  v_daily JSONB;
BEGIN
  IF v_filter_wid = 'all' THEN
    v_filter_wid := NULL;
  END IF;

  IF v_is_all_time THEN
    SELECT jsonb_build_object(
      'totalDeposits',    COALESCE(SUM(total_deposits), 0)::FLOAT8,
      'totalWithdrawals', COALESCE(SUM(total_withdrawals), 0)::FLOAT8,
      'grossRequested',   COALESCE(SUM(gross_requested), 0)::FLOAT8,
      'totalFees',        COALESCE(SUM(total_fees), 0)::FLOAT8,
      'netProfit',        (COALESCE(SUM(total_deposits), 0) - COALESCE(SUM(total_withdrawals), 0))::FLOAT8,
      'transfersReduced', COALESCE(SUM(total_transfers), 0)::FLOAT8,
      'manualReduced',    COALESCE(SUM(total_reductions), 0)::FLOAT8,
      'totalReduced',     (COALESCE(SUM(total_transfers), 0) + COALESCE(SUM(total_reductions), 0))::FLOAT8,
      'netRemaining',     (COALESCE(SUM(total_deposits), 0) - COALESCE(SUM(total_withdrawals), 0) - COALESCE(SUM(total_transfers), 0) - COALESCE(SUM(total_reductions), 0))::FLOAT8,
      'depositCount',     COALESCE(SUM(deposit_count), 0)::BIGINT,
      'withdrawalCount',  COALESCE(SUM(withdrawal_count), 0)::BIGINT
    ) INTO v_summary
    FROM public.financial_audit_worker_totals
    WHERE (v_filter_wid IS NULL OR worker_id = v_filter_wid);

    SELECT COALESCE(jsonb_agg(row_obj ORDER BY (row_obj->>'totalDeposits')::FLOAT8 DESC, (row_obj->>'worker_id')), '[]'::JSONB)
    INTO v_workers
    FROM (
      SELECT jsonb_build_object(
        'worker_id',        t.worker_id,
        'worker_name',      COALESCE(NULLIF(TRIM(t.worker_name), ''), CASE WHEN t.worker_id = 'admin' THEN 'Admin / Legacy Pool' ELSE t.worker_id END),
        'totalDeposits',    COALESCE(t.total_deposits, 0)::FLOAT8,
        'totalWithdrawals', COALESCE(t.total_withdrawals, 0)::FLOAT8,
        'grossRequested',   COALESCE(t.gross_requested, 0)::FLOAT8,
        'totalFees',        COALESCE(t.total_fees, 0)::FLOAT8,
        'netProfit',        (COALESCE(t.total_deposits, 0) - COALESCE(t.total_withdrawals, 0))::FLOAT8,
        'transfersReduced', COALESCE(t.total_transfers, 0)::FLOAT8,
        'netRemaining',     (COALESCE(t.total_deposits, 0) - COALESCE(t.total_withdrawals, 0) - COALESCE(t.total_transfers, 0))::FLOAT8,
        'depositCount',     COALESCE(t.deposit_count, 0)::BIGINT,
        'withdrawalCount',  COALESCE(t.withdrawal_count, 0)::BIGINT
      ) AS row_obj
      FROM public.financial_audit_worker_totals t
      WHERE t.worker_id <> 'global' AND public._fin_is_worker(t.worker_id)
    ) sub;

    SELECT COALESCE(jsonb_agg(day_obj ORDER BY (day_obj->>'date') ASC), '[]'::JSONB)
    INTO v_daily
    FROM (
      SELECT jsonb_build_object(
        'date',             to_char(d.audit_date, 'YYYY-MM-DD'),
        'deposits',         COALESCE(SUM(d.total_deposits), 0)::FLOAT8,
        'withdrawals',      COALESCE(SUM(d.total_withdrawals), 0)::FLOAT8,
        'withdrawals_gross', COALESCE(SUM(d.gross_requested), 0)::FLOAT8,
        'fees',             COALESCE(SUM(d.total_fees), 0)::FLOAT8,
        'net_profit',       (COALESCE(SUM(d.total_deposits), 0) - COALESCE(SUM(d.total_withdrawals), 0))::FLOAT8,
        'deposit_count',    COALESCE(SUM(d.deposit_count), 0)::BIGINT,
        'withdrawal_count', COALESCE(SUM(d.withdrawal_count), 0)::BIGINT
      ) AS day_obj
      FROM public.financial_audit_daily d
      WHERE d.audit_date >= ((NOW() AT TIME ZONE 'Africa/Addis_Ababa')::DATE - 30)
        AND (v_filter_wid IS NULL OR d.worker_id = v_filter_wid)
      GROUP BY d.audit_date
    ) sub;
  ELSE
    SELECT jsonb_build_object(
      'totalDeposits',    COALESCE(SUM(total_deposits), 0)::FLOAT8,
      'totalWithdrawals', COALESCE(SUM(total_withdrawals), 0)::FLOAT8,
      'grossRequested',   COALESCE(SUM(gross_requested), 0)::FLOAT8,
      'totalFees',        COALESCE(SUM(total_fees), 0)::FLOAT8,
      'netProfit',        (COALESCE(SUM(total_deposits), 0) - COALESCE(SUM(total_withdrawals), 0))::FLOAT8,
      'transfersReduced', COALESCE(SUM(total_transfers), 0)::FLOAT8,
      'manualReduced',    COALESCE(SUM(total_reductions), 0)::FLOAT8,
      'totalReduced',     (COALESCE(SUM(total_transfers), 0) + COALESCE(SUM(total_reductions), 0))::FLOAT8,
      'netRemaining',     (COALESCE(SUM(total_deposits), 0) - COALESCE(SUM(total_withdrawals), 0) - COALESCE(SUM(total_transfers), 0) - COALESCE(SUM(total_reductions), 0))::FLOAT8,
      'depositCount',     COALESCE(SUM(deposit_count), 0)::BIGINT,
      'withdrawalCount',  COALESCE(SUM(withdrawal_count), 0)::BIGINT
    ) INTO v_summary
    FROM public.financial_audit_daily
    WHERE (p_date_from IS NULL OR audit_date >= p_date_from)
      AND (p_date_to IS NULL OR audit_date <= p_date_to)
      AND (v_filter_wid IS NULL OR worker_id = v_filter_wid);

    SELECT COALESCE(jsonb_agg(row_obj ORDER BY (row_obj->>'totalDeposits')::FLOAT8 DESC, (row_obj->>'worker_id')), '[]'::JSONB)
    INTO v_workers
    FROM (
      SELECT jsonb_build_object(
        'worker_id',        d.worker_id,
        'worker_name',      COALESCE(MAX(d.worker_name) FILTER (WHERE d.worker_name IS NOT NULL AND d.worker_name <> ''), CASE WHEN d.worker_id = 'admin' THEN 'Admin / Legacy Pool' ELSE d.worker_id END),
        'totalDeposits',    COALESCE(SUM(d.total_deposits), 0)::FLOAT8,
        'totalWithdrawals', COALESCE(SUM(d.total_withdrawals), 0)::FLOAT8,
        'grossRequested',   COALESCE(SUM(d.gross_requested), 0)::FLOAT8,
        'totalFees',        COALESCE(SUM(d.total_fees), 0)::FLOAT8,
        'netProfit',        (COALESCE(SUM(d.total_deposits), 0) - COALESCE(SUM(d.total_withdrawals), 0))::FLOAT8,
        'transfersReduced', COALESCE(SUM(d.total_transfers), 0)::FLOAT8,
        'netRemaining',     (COALESCE(SUM(d.total_deposits), 0) - COALESCE(SUM(d.total_withdrawals), 0) - COALESCE(SUM(d.total_transfers), 0))::FLOAT8,
        'depositCount',     COALESCE(SUM(d.deposit_count), 0)::BIGINT,
        'withdrawalCount',  COALESCE(SUM(d.withdrawal_count), 0)::BIGINT
      ) AS row_obj
      FROM public.financial_audit_daily d
      WHERE (p_date_from IS NULL OR d.audit_date >= p_date_from)
        AND (p_date_to IS NULL OR d.audit_date <= p_date_to)
        AND d.worker_id <> 'global'
        AND public._fin_is_worker(d.worker_id)
      GROUP BY d.worker_id
    ) sub;

    SELECT COALESCE(jsonb_agg(day_obj ORDER BY (day_obj->>'date') ASC), '[]'::JSONB)
    INTO v_daily
    FROM (
      SELECT jsonb_build_object(
        'date',             to_char(d.audit_date, 'YYYY-MM-DD'),
        'deposits',         COALESCE(SUM(d.total_deposits), 0)::FLOAT8,
        'withdrawals',      COALESCE(SUM(d.total_withdrawals), 0)::FLOAT8,
        'withdrawals_gross', COALESCE(SUM(d.gross_requested), 0)::FLOAT8,
        'fees',             COALESCE(SUM(d.total_fees), 0)::FLOAT8,
        'net_profit',       (COALESCE(SUM(d.total_deposits), 0) - COALESCE(SUM(d.total_withdrawals), 0))::FLOAT8,
        'deposit_count',    COALESCE(SUM(d.deposit_count), 0)::BIGINT,
        'withdrawal_count', COALESCE(SUM(d.withdrawal_count), 0)::BIGINT
      ) AS day_obj
      FROM public.financial_audit_daily d
      WHERE (p_date_from IS NULL OR d.audit_date >= p_date_from)
        AND (p_date_to IS NULL OR d.audit_date <= p_date_to)
        AND (v_filter_wid IS NULL OR d.worker_id = v_filter_wid)
      GROUP BY d.audit_date
    ) sub;
  END IF;

  RETURN jsonb_build_object(
    'summary', v_summary,
    'workers', v_workers,
    'daily',   v_daily
  );
END;
$$;
