#!/usr/bin/env node
// Trillion London Brain — Initial Shopify Public Data Ingestion
// Pulls product catalog from public Shopify JSON endpoints and loads into Supabase
// Requires: .env file with SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

const { readFileSync } = require('fs');
const { resolve } = require('path');

// Load .env
const envPath = resolve(__dirname, '.env');
try {
  const envContent = readFileSync(envPath, 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [key, ...vals] = trimmed.split('=');
    if (key && vals.length) process.env[key.trim()] = vals.join('=').trim();
  }
} catch (e) { console.error('Missing .env file — copy .env.example to .env and fill in keys'); process.exit(1); }

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const STORE_URL = 'https://trillionlondon.co.uk';
const RUN_ID = `shopify-public-${new Date().toISOString().slice(0,10)}`;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing required env vars. Check .env file.'); process.exit(1);
}

const headers = {
  'apikey': SUPABASE_KEY,
  'Authorization': `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
  'Prefer': 'return=minimal'
};

async function supabasePost(table, data) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...headers, 'Prefer': 'return=minimal,resolution=merge-duplicates' },
    body: JSON.stringify(data)
  });
  if (!res.ok) {
    const err = await res.text();
    console.error(`  ERROR inserting into ${table}:`, err);
    return false;
  }
  return true;
}

async function upsertEntity(slug, entity_type, name, metadata = {}, channel = null, parent_slug = null) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/entities`, {
    method: 'POST',
    headers: { ...headers, 'Prefer': 'return=minimal,resolution=merge-duplicates' },
    body: JSON.stringify({
      slug, entity_type, name, metadata, channel, parent_slug,
      status: 'active', updated_at: new Date().toISOString()
    })
  });
  if (!res.ok) {
    const err = await res.text();
    // Try PATCH if conflict
    const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/entities?slug=eq.${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name, metadata, channel, parent_slug, updated_at: new Date().toISOString() })
    });
    if (!patchRes.ok) console.error(`  ERROR upserting entity ${slug}:`, await patchRes.text());
  }
}

async function insertFact(fact) {
  return supabasePost('facts', fact);
}

async function fetchShopifyJSON(path) {
  const res = await fetch(`${STORE_URL}${path}`);
  if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
  return res.json();
}

async function fetchAllProducts() {
  const products = [];
  const collections = ['all-scarves', 'kaftans', 'sunglasses', 'silk-scarf-combo-sale',
    'lace-scarves', 'wool-scarves', 'hoodies', 'mens-hoodies', 'womens-hoodies',
    'mens-tshirts', 'womens-tshirts', 'mystery-box-1', 'holiday-bundles'];

  // First get root products
  try {
    const root = await fetchShopifyJSON('/products.json?limit=250');
    for (const p of root.products) {
      if (!products.find(x => x.handle === p.handle)) products.push(p);
    }
    console.log(`Root: ${root.products.length} products`);
  } catch (e) { console.error('Root fetch failed:', e.message); }

  // Then collection-specific
  for (const col of collections) {
    try {
      const data = await fetchShopifyJSON(`/collections/${col}/products.json?limit=250`);
      let added = 0;
      for (const p of data.products) {
        if (!products.find(x => x.handle === p.handle)) {
          products.push(p);
          added++;
        }
      }
      console.log(`Collection ${col}: ${data.products.length} products (${added} new)`);
    } catch (e) { console.error(`Collection ${col} failed:`, e.message); }
    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 500));
  }

  return products;
}

async function main() {
  console.log('=== Trillion London Brain — Shopify Public Ingestion ===\n');

  // 1. Create marketplace entity
  console.log('1. Creating marketplace entities...');
  await upsertEntity('shopify-trillionlondon', 'marketplace', 'Shopify - trillionlondon.co.uk', {
    platform: 'shopify',
    store_handle: 'trillion-london',
    domain: 'trillionlondon.co.uk',
    legal_entity: 'Gratitude Fashion Limited',
    socials: {
      instagram: 'https://www.instagram.com/trillion.london/',
      facebook: 'https://www.facebook.com/profile.php?id=100083592481435',
      pinterest: 'https://pin.it/39kje8E',
      tiktok: 'https://www.tiktok.com/@trillion.london'
    },
    payment_methods: ['amex', 'apple_pay', 'bancontact', 'diners_club', 'google_pay', 'ideal', 'mastercard', 'paypal', 'union_pay', 'visa'],
    review_count: 194,
    review_rating: 4.46
  }, 'website');

  // 2. Fetch collections
  console.log('\n2. Fetching collections...');
  let collections = [];
  try {
    const colData = await fetchShopifyJSON('/collections.json');
    collections = colData.collections;
    console.log(`  Found ${collections.length} collections`);
  } catch (e) { console.error('Collections fetch failed:', e.message); }

  // Create collection entities
  for (const col of collections) {
    await upsertEntity(`collection-${col.handle}`, 'collection', col.title, {
      shopify_id: col.id,
      handle: col.handle,
      published_at: col.published_at,
      updated_at: col.updated_at,
      body_html_length: col.body_html ? col.body_html.length : 0
    }, 'website');
  }
  console.log(`  Created ${collections.length} collection entities`);

  // 3. Fetch all products
  console.log('\n3. Fetching products from all collections...');
  const products = await fetchAllProducts();
  console.log(`\n  Total unique products: ${products.length}`);

  // 4. Create product entities and listing facts
  console.log('\n4. Creating product entities and listing facts...');
  let entityCount = 0;
  let factCount = 0;
  let inStockCount = 0;
  let outOfStockCount = 0;

  for (const product of products) {
    const slug = `product-${product.handle}`;
    const mainVariant = product.variants[0];
    const isAvailable = product.variants.some(v => v.available);
    const prices = product.variants.map(v => parseFloat(v.price));
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);

    if (isAvailable) inStockCount++; else outOfStockCount++;

    // Create product entity
    await upsertEntity(slug, 'product', product.title, {
      shopify_id: product.id,
      handle: product.handle,
      product_type: product.product_type || 'unknown',
      vendor: product.vendor,
      tags: Array.isArray(product.tags) ? product.tags : (product.tags ? String(product.tags).split(', ') : []),
      sku: mainVariant.sku,
      price_min: minPrice,
      price_max: maxPrice,
      compare_at_price: mainVariant.compare_at_price ? parseFloat(mainVariant.compare_at_price) : null,
      variants_count: product.variants.length,
      images_count: product.images.length,
      available: isAvailable,
      created_at_shopify: product.created_at,
      updated_at_shopify: product.updated_at
    }, 'website');
    entityCount++;

    // Create listing fact (current state of the product)
    const fact = {
      fact_type: 'listing',
      fact_subtype: 'product_snapshot',
      content: `${product.title} — ${isAvailable ? 'In Stock' : 'Out of Stock'} — £${minPrice}${maxPrice > minPrice ? `-£${maxPrice}` : ''} — ${product.variants.length} variant(s) — SKU: ${mainVariant.sku || 'N/A'}`,
      structured_data: {
        title: product.title,
        handle: product.handle,
        product_type: product.product_type,
        vendor: product.vendor,
        price_min_gbp: minPrice,
        price_max_gbp: maxPrice,
        compare_at_price_gbp: mainVariant.compare_at_price ? parseFloat(mainVariant.compare_at_price) : null,
        discount_pct: mainVariant.compare_at_price ? Math.round((1 - minPrice / parseFloat(mainVariant.compare_at_price)) * 100) : null,
        available: isAvailable,
        variants_count: product.variants.length,
        variants_available: product.variants.filter(v => v.available).length,
        variants_out_of_stock: product.variants.filter(v => !v.available).length,
        sku: mainVariant.sku,
        tags: Array.isArray(product.tags) ? product.tags : (product.tags ? String(product.tags).split(', ') : []),
        images_count: product.images.length
      },
      tags: ['shopify', 'product', 'listing', isAvailable ? 'in_stock' : 'out_of_stock'],
      valid_from: new Date().toISOString(),
      source_system: 'shopify',
      source_reference: `shopify:${product.id}`,
      source_url: `${STORE_URL}/products/${product.handle}`,
      ingestion_run_id: RUN_ID,
      confidence: 0.95,
      primary_entity_slug: slug,
      primary_entity_type: 'product',
      primary_channel: 'website',
      idempotency_hash: `listing:${product.handle}:${new Date().toISOString().slice(0,10)}`
    };

    if (await insertFact(fact)) factCount++;

    // Create inventory fact for each variant
    for (const variant of product.variants) {
      const invFact = {
        fact_type: 'inventory',
        fact_subtype: 'variant_availability',
        content: `${product.title} — ${variant.title !== 'Default Title' ? variant.title : 'Default'} — ${variant.available ? 'Available' : 'Unavailable'} — £${variant.price}`,
        structured_data: {
          product_title: product.title,
          variant_title: variant.title,
          variant_id: variant.id,
          sku: variant.sku,
          price_gbp: parseFloat(variant.price),
          compare_at_price_gbp: variant.compare_at_price ? parseFloat(variant.compare_at_price) : null,
          available: variant.available,
          requires_shipping: variant.requires_shipping,
          weight: variant.weight,
          weight_unit: variant.weight_unit
        },
        tags: ['shopify', 'inventory', 'variant', variant.available ? 'in_stock' : 'out_of_stock'],
        valid_from: new Date().toISOString(),
        source_system: 'shopify',
        source_reference: `shopify:variant:${variant.id}`,
        ingestion_run_id: RUN_ID,
        confidence: 0.95,
        primary_entity_slug: slug,
        primary_entity_type: 'product',
        primary_channel: 'website',
        idempotency_hash: `inv:${variant.id}:${new Date().toISOString().slice(0,10)}`
      };

      if (await insertFact(invFact)) factCount++;
    }
  }

  // 5. Create a catalog summary fact
  const summaryFact = {
    fact_type: 'listing',
    fact_subtype: 'catalog_summary',
    content: `Trillion London catalog: ${products.length} products, ${inStockCount} in stock, ${outOfStockCount} out of stock, ${collections.length} collections. Scraped from public Shopify API on ${new Date().toISOString().slice(0,10)}.`,
    structured_data: {
      total_products: products.length,
      in_stock: inStockCount,
      out_of_stock: outOfStockCount,
      stock_rate_pct: Math.round(inStockCount / products.length * 100),
      collections_count: collections.length,
      product_types: [...new Set(products.map(p => p.product_type).filter(Boolean))],
      vendors: [...new Set(products.map(p => p.vendor))],
      price_range: {
        min: Math.min(...products.flatMap(p => p.variants.map(v => parseFloat(v.price)))),
        max: Math.max(...products.flatMap(p => p.variants.map(v => parseFloat(v.price))))
      }
    },
    tags: ['shopify', 'catalog', 'summary'],
    valid_from: new Date().toISOString(),
    source_system: 'shopify',
    source_reference: `catalog-summary:${new Date().toISOString().slice(0,10)}`,
    ingestion_run_id: RUN_ID,
    confidence: 0.95,
    primary_entity_slug: 'shopify-trillionlondon',
    primary_entity_type: 'marketplace',
    primary_channel: 'website',
    idempotency_hash: `catalog-summary:${new Date().toISOString().slice(0,10)}`
  };
  await insertFact(summaryFact);
  factCount++;

  // 6. Log pipeline run
  await supabasePost('pipeline_runs', {
    ingestion_run_id: RUN_ID,
    source_system: 'shopify',
    pattern: 'pattern_a',
    started_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    status: 'done',
    rows_extracted: products.length,
    rows_normalized: products.length,
    facts_created: factCount,
    entities_resolved: entityCount,
    metadata: { source: 'public_api', store: 'trillionlondon.co.uk' }
  });

  console.log(`\n=== DONE ===`);
  console.log(`Entities created: ${entityCount} products + ${collections.length} collections + 1 marketplace`);
  console.log(`Facts created: ${factCount}`);
  console.log(`In stock: ${inStockCount} | Out of stock: ${outOfStockCount}`);
  console.log(`Pipeline run: ${RUN_ID}`);
}

main().catch(console.error);
