-- Migration 044: Set Default Bot Risk Percent to 0%
-- Updates default bot risk from 25% to 0% for all existing and future rooms

ALTER TABLE public.rooms ALTER COLUMN system_players_risk_percent SET DEFAULT 0;

-- Update existing rooms that are set to 25% or NULL to 0%
UPDATE public.rooms
SET system_players_risk_percent = 0
WHERE system_players_risk_percent = 25 OR system_players_risk_percent IS NULL;
