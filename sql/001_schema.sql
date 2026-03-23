-- Trillion London Brain — Core Schema
-- Fashion/DTC: design → outsource production → sell on Amazon/channels → market on Meta/Google

-- Enable pgvector for semantic search
CREATE EXTENSION IF NOT EXISTS vector;

-- =========================================================================
-- 1. Entities — products, suppliers, marketplaces, campaigns, collections
-- =========================================================================
CREATE TABLE IF NOT EXISTS entities (
    slug            TEXT PRIMARY KEY,
    entity_type     TEXT NOT NULL,
    -- entity_type values:
    --   product        = individual product (scarf, jacket, etc.)
    --   variant        = size/color variant of a product
    --   collection     = seasonal/thematic collection
    --   supplier       = production partner / manufacturer
    --   marketplace    = sales channel (amazon_uk, amazon_us, website, etc.)
    --   campaign       = ad campaign (meta, google, etc.)
    --   material       = fabric/material type
    name            TEXT NOT NULL,
    status          TEXT DEFAULT 'active',
    metadata        JSONB DEFAULT '{}',
    parent_slug     TEXT REFERENCES entities(slug),
    channel         TEXT,   -- sales channel context (amazon_uk, amazon_us, website, wholesale)
    created_at      TIMESTAMPTZ DEFAULT now(),
    updated_at      TIMESTAMPTZ DEFAULT now(),
    notes           TEXT
);

CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(entity_type);
CREATE INDEX IF NOT EXISTS idx_entities_channel ON entities(channel);
CREATE INDEX IF NOT EXISTS idx_entities_parent ON entities(parent_slug);
CREATE INDEX IF NOT EXISTS idx_entities_status ON entities(status);
CREATE INDEX IF NOT EXISTS idx_entities_metadata ON entities USING gin(metadata);

-- Entity relationships (product→supplier, product→collection, campaign→product, etc.)
CREATE TABLE IF NOT EXISTS entity_relationships (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_slug       TEXT NOT NULL REFERENCES entities(slug),
    to_slug         TEXT NOT NULL REFERENCES entities(slug),
    relationship    TEXT NOT NULL,
    -- relationship values:
    --   produced_by, sold_on, part_of_collection, promoted_by,
    --   variant_of, made_from, bundled_with
    metadata        JSONB DEFAULT '{}',
    effective_from  TIMESTAMPTZ DEFAULT now(),
    effective_until TIMESTAMPTZ,
    created_at      TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT no_self_relationship CHECK (from_slug != to_slug)
);

CREATE INDEX IF NOT EXISTS idx_rel_from ON entity_relationships(from_slug);
CREATE INDEX IF NOT EXISTS idx_rel_to ON entity_relationships(to_slug);
CREATE INDEX IF NOT EXISTS idx_rel_type ON entity_relationships(relationship);
CREATE INDEX IF NOT EXISTS idx_rel_active ON entity_relationships(effective_until) WHERE effective_until IS NULL;

-- =========================================================================
-- 2. Facts — every data point ingested into the brain
-- =========================================================================
CREATE TABLE IF NOT EXISTS facts (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fact_type               TEXT NOT NULL,
    -- fact_type values:
    --   sales           = orders, revenue, returns, refunds
    --   inventory       = stock levels, reorder, FBA/warehouse
    --   ad_performance  = impressions, clicks, spend, ROAS, CPA
    --   supplier_order  = PO status, production tracking, delivery
    --   product_review  = customer reviews, ratings, sentiment
    --   financial       = revenue, COGS, margins, P&L, cash flow
    --   production      = manufacturing status, quality, lead times
    --   listing         = product listing health, SEO, content score
    --   competitor      = competitor pricing, positioning, reviews
    fact_subtype            TEXT,
    schema_name             TEXT,
    schema_version          INTEGER DEFAULT 1,
    content                 TEXT NOT NULL,
    structured_data         JSONB,
    tags                    TEXT[] DEFAULT '{}',
    valid_from              TIMESTAMPTZ NOT NULL,
    valid_to                TIMESTAMPTZ,
    recorded_at             TIMESTAMPTZ DEFAULT now(),
    confidence              FLOAT DEFAULT 1.0,
    importance              FLOAT,
    source_system           TEXT NOT NULL,
    source_reference        TEXT,
    source_url              TEXT,
    evidence_snippet        TEXT,
    ingestion_run_id        TEXT,
    created_by              TEXT,
    fact_status             TEXT DEFAULT 'active',
    supersedes_fact_id      UUID REFERENCES facts(id),
    superseded_by_fact_id   UUID REFERENCES facts(id),
    correction_of_fact_id   UUID REFERENCES facts(id),
    derived_from_fact_ids   UUID[],

    -- Embeddings
    embedding_text          TEXT,
    embedding               vector(1536),
    embedding_status        TEXT DEFAULT 'pending',
    embedding_error         TEXT,
    embedded_at             TIMESTAMPTZ,

    -- Deduplication
    idempotency_hash        TEXT,

    -- Denormalized entity reference
    primary_entity_slug     TEXT,
    primary_entity_type     TEXT,
    primary_channel         TEXT,  -- which sales channel this fact relates to

    -- Issue linking
    issue_id                UUID,

    created_at              TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_facts_type ON facts(fact_type);
CREATE INDEX IF NOT EXISTS idx_facts_subtype ON facts(fact_subtype);
CREATE INDEX IF NOT EXISTS idx_facts_status ON facts(fact_status);
CREATE INDEX IF NOT EXISTS idx_facts_valid_from ON facts(valid_from);
CREATE INDEX IF NOT EXISTS idx_facts_recorded_at ON facts(recorded_at);
CREATE INDEX IF NOT EXISTS idx_facts_source ON facts(source_system);
CREATE INDEX IF NOT EXISTS idx_facts_primary_entity ON facts(primary_entity_slug);
CREATE INDEX IF NOT EXISTS idx_facts_primary_channel ON facts(primary_channel);
CREATE INDEX IF NOT EXISTS idx_facts_tags ON facts USING gin(tags);
CREATE INDEX IF NOT EXISTS idx_facts_structured ON facts USING gin(structured_data);
CREATE INDEX IF NOT EXISTS idx_facts_ingestion ON facts(ingestion_run_id);
CREATE INDEX IF NOT EXISTS idx_facts_supersedes ON facts(supersedes_fact_id);
CREATE INDEX IF NOT EXISTS idx_facts_correction ON facts(correction_of_fact_id);
CREATE INDEX IF NOT EXISTS idx_facts_idemp ON facts(idempotency_hash) WHERE fact_status = 'active';
CREATE INDEX IF NOT EXISTS idx_facts_embed_pending ON facts(embedding_status) WHERE embedding_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_facts_issue ON facts(issue_id) WHERE issue_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_facts_derived ON facts USING gin(derived_from_fact_ids) WHERE derived_from_fact_ids IS NOT NULL;

-- Fact-entity linking (many-to-many with roles)
CREATE TABLE IF NOT EXISTS fact_entities (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fact_id         UUID NOT NULL REFERENCES facts(id),
    entity_slug     TEXT NOT NULL REFERENCES entities(slug),
    role            TEXT NOT NULL,
    -- role values: subject, product, supplier, marketplace, campaign, material
    is_primary      BOOLEAN DEFAULT false,
    UNIQUE(fact_id, entity_slug, role)
);

CREATE INDEX IF NOT EXISTS idx_fe_fact ON fact_entities(fact_id);
CREATE INDEX IF NOT EXISTS idx_fe_entity ON fact_entities(entity_slug);
CREATE INDEX IF NOT EXISTS idx_fe_role ON fact_entities(role);
CREATE INDEX IF NOT EXISTS idx_fe_primary ON fact_entities(is_primary) WHERE is_primary = true;

-- Entity aliases (handle name variations across sources)
CREATE TABLE IF NOT EXISTS entity_aliases (
    alias           TEXT NOT NULL,
    entity_slug     TEXT NOT NULL REFERENCES entities(slug),
    source_system   TEXT,
    confidence      FLOAT DEFAULT 1.0,
    created_at      TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (alias, entity_slug)
);

CREATE INDEX IF NOT EXISTS idx_alias_lookup ON entity_aliases(alias);
CREATE INDEX IF NOT EXISTS idx_alias_entity ON entity_aliases(entity_slug);
