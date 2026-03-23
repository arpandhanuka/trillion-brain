-- Trillion London Brain — RLS & Permissions
-- Public access (same pattern as IGPL brain — single-owner, no multi-tenancy needed)

-- Enable RLS on all tables
ALTER TABLE entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE fact_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE raw_ingestion_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingestion_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE intelligence_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE enriched_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_freshness ENABLE ROW LEVEL SECURITY;

-- Permissive policies (single owner — full access via anon/service_role)
CREATE POLICY "Full access" ON entities FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON entity_relationships FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON facts FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON fact_entities FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON entity_aliases FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON source_registry FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON raw_ingestion_log FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON pipeline_runs FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON ingestion_errors FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON issues FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON intelligence_runs FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON enriched_states FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON outcomes FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Full access" ON source_freshness FOR ALL USING (true) WITH CHECK (true);

-- Grant access to all roles
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;

-- Set match_facts to security invoker
ALTER FUNCTION match_facts SECURITY INVOKER;
