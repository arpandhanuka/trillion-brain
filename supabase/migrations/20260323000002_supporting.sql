-- Trillion London Brain — Supporting Infrastructure
-- Source registry, pipeline tracking, error handling

-- =========================================================================
-- 1. Source registry — catalog of data sources with ingestion rules
-- =========================================================================
CREATE TABLE IF NOT EXISTS source_registry (
    source_system       TEXT PRIMARY KEY,
    display_name        TEXT NOT NULL,
    pattern             TEXT NOT NULL,
    schedule            TEXT,
    dedup_strategy      TEXT NOT NULL,
    dedup_window_minutes INTEGER,
    default_confidence  FLOAT NOT NULL,
    entity_creation     TEXT DEFAULT 'never',
    is_active           BOOLEAN DEFAULT true,
    last_successful_run TIMESTAMPTZ,
    metadata            JSONB DEFAULT '{}'
);

-- =========================================================================
-- 2. Raw ingestion log — raw payloads from sources
-- =========================================================================
CREATE TABLE IF NOT EXISTS raw_ingestion_log (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingestion_run_id    TEXT NOT NULL,
    source_system       TEXT NOT NULL,
    raw_payload         JSONB NOT NULL,
    raw_format          TEXT DEFAULT 'json',
    source_identifier   TEXT,
    received_at         TIMESTAMPTZ DEFAULT now(),
    processed           BOOLEAN DEFAULT false,
    processed_at        TIMESTAMPTZ,
    facts_created       INTEGER DEFAULT 0,
    error_message       TEXT
);

CREATE INDEX IF NOT EXISTS idx_raw_source ON raw_ingestion_log(source_system);
CREATE INDEX IF NOT EXISTS idx_raw_run ON raw_ingestion_log(ingestion_run_id);
CREATE INDEX IF NOT EXISTS idx_raw_unprocessed ON raw_ingestion_log(processed) WHERE processed = false;

-- =========================================================================
-- 3. Pipeline runs — metadata for each ingestion run
-- =========================================================================
CREATE TABLE IF NOT EXISTS pipeline_runs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingestion_run_id TEXT NOT NULL UNIQUE,
    source_system   TEXT NOT NULL,
    pattern         TEXT NOT NULL,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ,
    status          TEXT DEFAULT 'running',
    rows_extracted      INTEGER DEFAULT 0,
    rows_normalized     INTEGER DEFAULT 0,
    facts_created       INTEGER DEFAULT 0,
    facts_skipped       INTEGER DEFAULT 0,
    facts_superseded    INTEGER DEFAULT 0,
    facts_failed        INTEGER DEFAULT 0,
    entities_resolved   INTEGER DEFAULT 0,
    entities_unresolved INTEGER DEFAULT 0,
    embeddings_queued   INTEGER DEFAULT 0,
    error_summary       TEXT,
    latency_ms          INTEGER,
    metadata            JSONB DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_pr_source ON pipeline_runs(source_system);
CREATE INDEX IF NOT EXISTS idx_pr_status ON pipeline_runs(status);
CREATE INDEX IF NOT EXISTS idx_pr_started ON pipeline_runs(started_at);

-- =========================================================================
-- 4. Ingestion errors — dead letter queue
-- =========================================================================
CREATE TABLE IF NOT EXISTS ingestion_errors (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingestion_run_id    TEXT NOT NULL,
    source_system       TEXT NOT NULL,
    stage               TEXT NOT NULL,
    error_type          TEXT NOT NULL,
    error_message       TEXT NOT NULL,
    raw_payload         JSONB,
    entity_mention      TEXT,
    resolved            BOOLEAN DEFAULT false,
    resolved_at         TIMESTAMPTZ,
    resolved_by         TEXT,
    resolution_action   TEXT,
    created_at          TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ie_unresolved ON ingestion_errors(resolved) WHERE resolved = false;
CREATE INDEX IF NOT EXISTS idx_ie_source ON ingestion_errors(source_system);
CREATE INDEX IF NOT EXISTS idx_ie_stage ON ingestion_errors(stage);
CREATE INDEX IF NOT EXISTS idx_ie_type ON ingestion_errors(error_type);
