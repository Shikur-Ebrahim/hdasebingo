-- Migration 043: Loyalty Rewards System
-- Allows admins to grant custom loyalty bonus rewards to specific players
-- Players see an attractive celebration popup on their Home screen in Amharic to claim it

CREATE TABLE IF NOT EXISTS public.loyalty_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id TEXT NOT NULL,
  amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  title TEXT DEFAULT 'የታማኝነት ሽልማት',
  message TEXT DEFAULT 'ውድ ደንበኛችን፣ በጨዋታችን ላይ ላሳዩት ታማኝነት የተበረከተ ልዩ የቦነስ ሽልማት!',
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'revoked')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  claimed_at TIMESTAMP WITH TIME ZONE NULL,
  created_by TEXT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_tid ON public.loyalty_rewards(telegram_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_status ON public.loyalty_rewards(status);

ALTER TABLE public.loyalty_rewards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_loyalty_rewards" ON public.loyalty_rewards;
CREATE POLICY "anon_loyalty_rewards" ON public.loyalty_rewards FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.loyalty_rewards REPLICA IDENTITY FULL;
