-- Trillion London Brain — Seed Data Sources
-- Fashion/DTC data sources for scarves & clothing

INSERT INTO source_registry (
    source_system, display_name, pattern, schedule,
    dedup_strategy, dedup_window_minutes, default_confidence, entity_creation, is_active
) VALUES
    -- Amazon Seller Central
    ('amazon_seller', 'Amazon Seller Central', 'pattern_a', '0 8,14,20 * * *',
     'order_id+asin+date', 60, 0.95, 'with_review', true),

    -- Amazon Advertising (PPC/Sponsored)
    ('amazon_ads', 'Amazon Advertising', 'pattern_a', '0 9 * * *',
     'campaign_id+date', 1440, 0.90, 'never', true),

    -- Meta Ads (Facebook + Instagram)
    ('meta_ads', 'Meta Ads Manager', 'pattern_a', '0 9 * * *',
     'campaign_id+adset_id+date', 1440, 0.90, 'never', true),

    -- Google Ads
    ('google_ads', 'Google Ads', 'pattern_a', '0 9 * * *',
     'campaign_id+date', 1440, 0.90, 'never', true),

    -- Website / Shopify
    ('shopify', 'Shopify / Website', 'pattern_a', '0 8,14,20 * * *',
     'order_id+date', 60, 0.95, 'with_review', true),

    -- Supplier / Production tracking
    ('supplier_tracker', 'Supplier & Production', 'pattern_a', '0 10 * * 1',
     'po_number+supplier+date', 1440, 0.85, 'with_review', true),

    -- Inventory / Warehouse
    ('warehouse', 'Warehouse & FBA Inventory', 'pattern_a', '0 7 * * *',
     'sku+warehouse+date', 1440, 0.90, 'never', true),

    -- Product Reviews
    ('reviews', 'Customer Reviews', 'pattern_a', '0 10 * * *',
     'review_id+platform', NULL, 0.85, 'never', true),

    -- Financial / Accounting
    ('accounting', 'Accounting & P&L', 'pattern_a', '0 8 * * 1',
     'transaction_id+date', NULL, 0.95, 'never', true),

    -- Manual input (you or team entering data)
    ('manual', 'Manual Entry', 'pattern_a', NULL,
     'content_hash', NULL, 0.80, 'with_review', true),

    -- Intelligence engine (derived facts)
    ('intelligence-engine', 'Intelligence Engine', 'pattern_b', NULL,
     'entity+type+subtype', NULL, 1.00, 'never', true)

ON CONFLICT (source_system) DO NOTHING;
