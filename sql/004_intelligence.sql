-- Trillion London Brain — Intelligence Layer
-- Issues, alerts, enriched states, outcomes, freshness monitoring

-- =========================================================================
-- 1. Issues — alert issue tracking (aggregates repeated firings)
-- =========================================================================
CREATE TABLE IF NOT EXISTS issues (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_key       TEXT NOT NULL,           -- e.g. "low-stock:scarf-cashmere-navy"
    rule_slug       TEXT NOT NULL,           -- alert rule that governs this issue
    entity_slug     TEXT NOT NULL,           -- primary entity
    status          TEXT NOT NULL DEFAULT 'active',  -- active, resolved, suppressed
    severity        TEXT NOT NULL DEFAULT 'warning', -- critical, warning, watch

    -- Temporal tracking
    first_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_fired_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_resolved_at TIMESTAMPTZ,
    resolved_at     TIMESTAMPTZ,

    -- Recurrence tracking
    fire_count      INTEGER NOT NULL DEFAULT 1,
    resolve_count   INTEGER NOT NULL DEFAULT 0,
    reopen_count    INTEGER NOT NULL DEFAULT 0,
    is_reopened     BOOLEAN NOT NULL DEFAULT false,

    -- Duration tracking
    total_active_seconds BIGINT NOT NULL DEFAULT 0,
    current_active_since TIMESTAMPTZ,

    -- Outcome memory
    last_resolution_type  TEXT,    -- manual_action, self_resolved, suppressed, false_alarm
    last_action_taken     TEXT,
    last_resolution_duration_hours FLOAT,
    usefulness_score      FLOAT,

    -- Metadata
    metadata        JSONB DEFAULT '{}',
    created_at      TIMESTAMPTZ DEFAULT now(),
    updated_at      TIMESTAMPTZ DEFAULT now(),

    CONSTRAINT unique_scope UNIQUE(scope_key)
);

CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status);
CREATE INDEX IF NOT EXISTS idx_issues_entity ON issues(entity_slug);
CREATE INDEX IF NOT EXISTS idx_issues_rule ON issues(rule_slug);
CREATE INDEX IF NOT EXISTS idx_issues_severity ON issues(severity);
CREATE INDEX IF NOT EXISTS idx_issues_active ON issues(status, last_fired_at) WHERE status = 'active';

-- Add FK from facts.issue_id to issues
ALTER TABLE facts ADD CONSTRAINT fk_facts_issue FOREIGN KEY (issue_id) REFERENCES issues(id);

-- =========================================================================
-- 2. Intelligence runs — analyzer execution tracking
-- =========================================================================
CREATE TABLE IF NOT EXISTS intelligence_runs (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id                  TEXT NOT NULL UNIQUE,
    run_tier                TEXT NOT NULL,
    trigger_type            TEXT NOT NULL,
    trigger_source          TEXT,
    started_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at            TIMESTAMPTZ,
    status                  TEXT DEFAULT 'running',
    analyzers_run           TEXT[] DEFAULT '{}',
    facts_evaluated         INTEGER DEFAULT 0,
    enriched_created        INTEGER DEFAULT 0,
    enriched_updated        INTEGER DEFAULT 0,
    enriched_resolved       INTEGER DEFAULT 0,
    alerts_created          INTEGER DEFAULT 0,
    alerts_escalated        INTEGER DEFAULT 0,
    alerts_resolved         INTEGER DEFAULT 0,
    claude_calls            INTEGER DEFAULT 0,
    claude_input_tokens     INTEGER DEFAULT 0,
    claude_output_tokens    INTEGER DEFAULT 0,
    claude_cost_usd         FLOAT DEFAULT 0.0,
    error_summary           TEXT,
    metadata                JSONB DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_ir_tier    ON intelligence_runs(run_tier);
CREATE INDEX IF NOT EXISTS idx_ir_status  ON intelligence_runs(status);
CREATE INDEX IF NOT EXISTS idx_ir_started ON intelligence_runs(started_at);

-- =========================================================================
-- 3. Enriched states — persistent analysis state per fact
-- =========================================================================
CREATE TABLE IF NOT EXISTS enriched_states (
    enriched_fact_id        UUID PRIMARY KEY REFERENCES facts(id),
    chain_id                UUID NOT NULL,
    intel_state             TEXT NOT NULL DEFAULT 'active',
    severity                TEXT NOT NULL DEFAULT 'medium',
    first_seen_at           TIMESTAMPTZ NOT NULL,
    last_seen_at            TIMESTAMPTZ NOT NULL,
    last_evaluated_at       TIMESTAMPTZ NOT NULL,
    resolved_at             TIMESTAMPTZ,
    continues_from_id       UUID REFERENCES facts(id),
    recurrence_count        INTEGER DEFAULT 0,
    reopen_count            INTEGER DEFAULT 0,
    consecutive_clear_runs  INTEGER DEFAULT 0,
    entity_slug             TEXT NOT NULL,
    entity_type             TEXT,
    channel                 TEXT,       -- sales channel context
    fact_type               TEXT NOT NULL,
    fact_subtype            TEXT,
    economic_impact_gbp     FLOAT,      -- GBP not Rs for UK business
    urgency_score           FLOAT,
    confidence_floor        FLOAT,
    transition_log          JSONB DEFAULT '[]',
    created_at              TIMESTAMPTZ DEFAULT now(),
    updated_at              TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_es_state     ON enriched_states(intel_state);
CREATE INDEX IF NOT EXISTS idx_es_severity  ON enriched_states(severity);
CREATE INDEX IF NOT EXISTS idx_es_entity    ON enriched_states(entity_slug);
CREATE INDEX IF NOT EXISTS idx_es_channel   ON enriched_states(channel);
CREATE INDEX IF NOT EXISTS idx_es_fact_type ON enriched_states(fact_type);
CREATE INDEX IF NOT EXISTS idx_es_chain     ON enriched_states(chain_id);
CREATE INDEX IF NOT EXISTS idx_es_active    ON enriched_states(last_seen_at)
    WHERE intel_state IN ('active', 'escalated', 'reopened');
CREATE INDEX IF NOT EXISTS idx_es_urgency   ON enriched_states(urgency_score DESC NULLS LAST)
    WHERE urgency_score IS NOT NULL;

-- =========================================================================
-- 4. Outcomes — feedback loop: what happened after an enrichment
-- =========================================================================
CREATE TABLE IF NOT EXISTS outcomes (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enriched_fact_id        UUID NOT NULL REFERENCES facts(id),
    outcome_type            TEXT NOT NULL,
    consequence_fact_ids    UUID[],
    days_to_outcome         FLOAT,
    feedback_source         TEXT NOT NULL,
    notes                   TEXT,
    recorded_at             TIMESTAMPTZ DEFAULT now(),
    recorded_by             TEXT
);

CREATE INDEX IF NOT EXISTS idx_outcomes_fact     ON outcomes(enriched_fact_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_type     ON outcomes(outcome_type);
CREATE INDEX IF NOT EXISTS idx_outcomes_recorded ON outcomes(recorded_at);

-- =========================================================================
-- 5. Source freshness — staleness monitor
-- =========================================================================
CREATE TABLE IF NOT EXISTS source_freshness (
    source_system           TEXT NOT NULL REFERENCES source_registry(source_system),
    scope                   TEXT NOT NULL DEFAULT 'global',
    last_fact_at            TIMESTAMPTZ,
    last_run_at             TIMESTAMPTZ,
    expected_interval_min   INTEGER NOT NULL,
    current_gap_min         INTEGER,
    status                  TEXT DEFAULT 'unknown',
    updated_at              TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (source_system, scope)
);

CREATE INDEX IF NOT EXISTS idx_sf_status ON source_freshness(status);
CREATE INDEX IF NOT EXISTS idx_sf_stale  ON source_freshness(updated_at)
    WHERE status IN ('stale', 'missing');

-- =========================================================================
-- 6. Vector similarity search function
-- =========================================================================
CREATE OR REPLACE FUNCTION match_facts(
    query_embedding vector(1536),
    match_count int DEFAULT 5,
    match_threshold float DEFAULT 0.75,
    filter_fact_types text[] DEFAULT NULL,
    filter_entity text DEFAULT NULL
)
RETURNS TABLE(
    id uuid,
    content text,
    fact_type text,
    fact_subtype text,
    structured_data jsonb,
    valid_from timestamptz,
    primary_entity_slug text,
    similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        f.id,
        f.content,
        f.fact_type,
        f.fact_subtype,
        f.structured_data,
        f.valid_from,
        f.primary_entity_slug,
        1 - (f.embedding <=> query_embedding) AS similarity
    FROM facts f
    WHERE f.embedding IS NOT NULL
      AND f.fact_status = 'active'
      AND f.embedding_status = 'done'
      AND (filter_fact_types IS NULL OR f.fact_type = ANY(filter_fact_types))
      AND (filter_entity IS NULL OR f.primary_entity_slug = filter_entity)
      AND 1 - (f.embedding <=> query_embedding) > match_threshold
    ORDER BY f.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;
