-- 036: A/B experiments run from /admin → Experiments.
--
-- What each variant looks like is defined in code (packages/contracts/src/experiments.ts).
-- These tables hold when an experiment runs, for whom, and what happened.
--
-- Privacy: a visitor is stored only as unit_hash, a keyed hash of the experiment id and a
-- random key kept on their device, so one person can't be linked across experiments or to
-- an account. Rows are written only when activity measurement is on in /admin and for the
-- person (the same two switches as analytics.events) and are deleted after 30 days.
-- Results are kept as a snapshot of counts when an experiment stops.

CREATE TABLE IF NOT EXISTS experiments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key TEXT NOT NULL CHECK (char_length(template_key) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  hypothesis TEXT NOT NULL DEFAULT '' CHECK (char_length(hypothesis) <= 1000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'paused', 'stopped')),
  surfaces TEXT[] NOT NULL DEFAULT ARRAY['web', 'app'],
  variants JSONB NOT NULL,
  primary_metric TEXT NOT NULL,
  guardrail_metrics TEXT[] NOT NULL DEFAULT '{}',
  traffic_percent INTEGER NOT NULL DEFAULT 100 CHECK (traffic_percent BETWEEN 1 AND 100),
  baseline_rate NUMERIC(6, 5) NOT NULL CHECK (baseline_rate > 0 AND baseline_rate < 1),
  min_detectable_effect NUMERIC(6, 4) NOT NULL CHECK (min_detectable_effect > 0 AND min_detectable_effect <= 5),
  planned_units_per_variant INTEGER NOT NULL CHECK (planned_units_per_variant > 0),
  duration_days INTEGER NOT NULL DEFAULT 14 CHECK (duration_days BETWEEN 7 AND 28),
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  stopped_at TIMESTAMPTZ,
  stop_reason TEXT CHECK (stop_reason IN ('staff', 'time_up')),
  decision TEXT CHECK (char_length(decision) <= 80),
  decision_note TEXT CHECK (char_length(decision_note) <= 2000),
  results_snapshot JSONB,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Only one live copy of each experiment at a time, or two would fight over the same screen.
CREATE UNIQUE INDEX IF NOT EXISTS experiments_one_live_idx ON experiments (template_key) WHERE status IN ('running', 'paused');
CREATE INDEX IF NOT EXISTS experiments_status_idx ON experiments (status, created_at DESC);

CREATE TABLE IF NOT EXISTS experiment_units (
  experiment_id UUID NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  unit_hash TEXT NOT NULL CHECK (char_length(unit_hash) = 40),
  variant_key TEXT NOT NULL,
  surface TEXT NOT NULL CHECK (surface IN ('web', 'app')),
  first_exposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (experiment_id, unit_hash)
);
CREATE INDEX IF NOT EXISTS experiment_units_variant_idx ON experiment_units (experiment_id, variant_key);
CREATE INDEX IF NOT EXISTS experiment_units_age_idx ON experiment_units (first_exposed_at);

CREATE TABLE IF NOT EXISTS experiment_conversions (
  experiment_id UUID NOT NULL,
  unit_hash TEXT NOT NULL,
  metric TEXT NOT NULL,
  converted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (experiment_id, unit_hash, metric),
  FOREIGN KEY (experiment_id, unit_hash) REFERENCES experiment_units (experiment_id, unit_hash) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS experiment_conversions_metric_idx ON experiment_conversions (experiment_id, metric);
