#!/usr/bin/env node
// Trillion London Brain — Shopify Admin API Full Ingestion
// Pulls orders, products (GBP prices), customers into Supabase brain
// Requires: .env file with SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SHOPIFY_STORE, SHOPIFY_ACCESS_TOKEN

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
const SHOPIFY_STORE = process.env.SHOPIFY_STORE;
const SHOPIFY_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN;
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-01';
const RUN_ID = `shopify-admin-${new Date().toISOString().slice(0, 10)}`;

if (!SUPABASE_URL || !SUPABASE_KEY || !SHOPIFY_STORE || !SHOPIFY_TOKEN) {
  console.error('Missing required env vars. Check .env file.'); process.exit(1);
}

const supabaseHeaders = {
  'apikey': SUPABASE_KEY,
  'Authorization': `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
  'Prefer': 'return=minimal'
};

const shopifyHeaders = {
  'X-Shopify-Access-Token': SHOPIFY_TOKEN,
  'Content-Type': 'application/json'
};

// ─── Supabase helpers ─────────────────────────────────────────
async function supabasePost(table, data) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...supabaseHeaders, 'Prefer': 'return=minimal,resolution=merge-duplicates' },
    body: JSON.stringify(data)
  });
  if (!res.ok) {
    const err = await res.text();
    console.error(`  ERROR ${table}:`, err.slice(0, 200));
    return false;
  }
  return true;
}

async function upsertEntity(slug, entity_type, name, metadata = {}, channel = null, parent_slug = null) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/entities`, {
    method: 'POST',
    headers: { ...supabaseHeaders, 'Prefer': 'return=minimal,resolution=merge-duplicates' },
    body: JSON.stringify({
      slug, entity_type, name, metadata, channel, parent_slug,
      status: 'active', updated_at: new Date().toISOString()
    })
  });
  if (!res.ok) {
    await fetch(`${SUPABASE_URL}/rest/v1/entities?slug=eq.${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      headers: supabaseHeaders,
      body: JSON.stringify({ name, metadata, channel, parent_slug, updated_at: new Date().toISOString() })
    });
  }
}

// ─── Shopify paginated fetch ──────────────────────────────────
async function shopifyFetchAll(endpoint, key, extraParams = '') {
  const results = [];
  const sep = endpoint.includes('?') ? '&' : '?';
  let url = `https://${SHOPIFY_STORE}/admin/api/${API_VERSION}/${endpoint}${sep}limit=250${extraParams ? '&' + extraParams : ''}`;

  while (url) {
    const res = await fetch(url, { headers: shopifyHeaders });
    if (!res.ok) {
      console.error(`  Shopify error ${res.status}: ${await res.text()}`);
      break;
    }
    const data = await res.json();
    results.push(...(data[key] || []));

    // Parse Link header for pagination
    const link = res.headers.get('link');
    url = null;
    if (link) {
      const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/);
      if (nextMatch) url = nextMatch[1];
    }

    // Rate limit: Shopify allows 2 req/sec for basic plan
    await new Promise(r => setTimeout(r, 600));
  }
  return results;
}

// ─── Products ingestion (with real GBP prices) ───────────────
async function ingestProducts() {
  console.log('\n1. PRODUCTS (Admin API — real GBP prices)');
  // Fetch all product statuses separately (status=any isn't supported)
  const active = await shopifyFetchAll('products.json', 'products', 'status=active');
  const draft = await shopifyFetchAll('products.json', 'products', 'status=draft');
  const archived = await shopifyFetchAll('products.json', 'products', 'status=archived');
  const products = [...active, ...draft, ...archived];
  console.log(`  Fetched ${products.length} products (including draft/archived)`);

  let entityCount = 0, factCount = 0, inStock = 0, outOfStock = 0;

  for (const p of products) {
    const slug = `product-${p.handle}`;
    const prices = p.variants.map(v => parseFloat(v.price));
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const isAvailable = p.variants.some(v => v.inventory_quantity > 0 || v.inventory_policy === 'continue');
    if (isAvailable) inStock++; else outOfStock++;

    const totalInventory = p.variants.reduce((sum, v) => sum + (v.inventory_quantity || 0), 0);

    await upsertEntity(slug, 'product', p.title, {
      shopify_id: p.id,
      handle: p.handle,
      product_type: p.product_type || 'unknown',
      vendor: p.vendor,
      tags: typeof p.tags === 'string' ? p.tags.split(', ').filter(Boolean) : (p.tags || []),
      sku: p.variants[0]?.sku,
      price_min_gbp: minPrice,
      price_max_gbp: maxPrice,
      compare_at_price_gbp: p.variants[0]?.compare_at_price ? parseFloat(p.variants[0].compare_at_price) : null,
      variants_count: p.variants.length,
      images_count: p.images.length,
      total_inventory: totalInventory,
      available: isAvailable,
      status: p.status,
      created_at_shopify: p.created_at,
      updated_at_shopify: p.updated_at
    }, 'website');
    entityCount++;

    // Product listing fact
    const fact = {
      fact_type: 'listing',
      fact_subtype: 'product_snapshot',
      content: `${p.title} — ${p.status} — ${isAvailable ? 'In Stock' : 'Out of Stock'} — £${minPrice}${maxPrice > minPrice ? `-£${maxPrice}` : ''} — ${p.variants.length} variant(s) — inventory: ${totalInventory} — SKU: ${p.variants[0]?.sku || 'N/A'}`,
      structured_data: {
        title: p.title, handle: p.handle, product_type: p.product_type,
        vendor: p.vendor, status: p.status,
        price_min_gbp: minPrice, price_max_gbp: maxPrice,
        compare_at_price_gbp: p.variants[0]?.compare_at_price ? parseFloat(p.variants[0].compare_at_price) : null,
        discount_pct: p.variants[0]?.compare_at_price ? Math.round((1 - minPrice / parseFloat(p.variants[0].compare_at_price)) * 100) : null,
        available: isAvailable, total_inventory: totalInventory,
        variants_count: p.variants.length,
        variants_available: p.variants.filter(v => v.inventory_quantity > 0).length,
        images_count: p.images.length
      },
      tags: ['shopify', 'product', 'listing', 'admin_api', isAvailable ? 'in_stock' : 'out_of_stock'],
      valid_from: new Date().toISOString(),
      source_system: 'shopify_admin',
      source_reference: `shopify:${p.id}`,
      source_url: `https://trillionlondon.co.uk/products/${p.handle}`,
      ingestion_run_id: RUN_ID, confidence: 1.0,
      primary_entity_slug: slug, primary_entity_type: 'product', primary_channel: 'website',
      idempotency_hash: `admin-listing:${p.handle}:${new Date().toISOString().slice(0, 10)}`
    };
    if (await supabasePost('facts', fact)) factCount++;

    // Variant inventory facts
    for (const v of p.variants) {
      const vFact = {
        fact_type: 'inventory',
        fact_subtype: 'variant_stock',
        content: `${p.title} — ${v.title !== 'Default Title' ? v.title : 'Default'} — qty: ${v.inventory_quantity} — £${v.price} GBP`,
        structured_data: {
          product_title: p.title, variant_title: v.title, variant_id: v.id,
          sku: v.sku, price_gbp: parseFloat(v.price),
          compare_at_price_gbp: v.compare_at_price ? parseFloat(v.compare_at_price) : null,
          inventory_quantity: v.inventory_quantity,
          inventory_policy: v.inventory_policy,
          requires_shipping: v.requires_shipping,
          weight: v.weight, weight_unit: v.weight_unit, grams: v.grams
        },
        tags: ['shopify', 'inventory', 'variant', 'admin_api', v.inventory_quantity > 0 ? 'in_stock' : 'out_of_stock'],
        valid_from: new Date().toISOString(),
        source_system: 'shopify_admin', source_reference: `shopify:variant:${v.id}`,
        ingestion_run_id: RUN_ID, confidence: 1.0,
        primary_entity_slug: slug, primary_entity_type: 'product', primary_channel: 'website',
        idempotency_hash: `admin-inv:${v.id}:${new Date().toISOString().slice(0, 10)}`
      };
      if (await supabasePost('facts', vFact)) factCount++;
    }
  }

  console.log(`  Entities: ${entityCount} | Facts: ${factCount} | In stock: ${inStock} | OOS: ${outOfStock}`);
  return { entityCount, factCount };
}

// ─── Orders ingestion ─────────────────────────────────────────
async function ingestOrders() {
  console.log('\n2. ORDERS (all-time)');
  const orders = await shopifyFetchAll('orders.json', 'orders', 'status=any');
  console.log(`  Fetched ${orders.length} orders`);

  let factCount = 0;
  let totalRevenue = 0, totalOrders = 0;

  // Create customer entities from orders
  const customerSlugs = new Set();

  for (const o of orders) {
    totalOrders++;
    totalRevenue += parseFloat(o.total_price);

    // Order fact
    const lineItems = (o.line_items || []).map(li => ({
      title: li.title, quantity: li.quantity, price_gbp: parseFloat(li.price),
      sku: li.sku, variant_id: li.variant_id, product_id: li.product_id
    }));

    const orderFact = {
      fact_type: 'sales',
      fact_subtype: 'order',
      content: `Order #${o.order_number} — ${o.created_at.slice(0, 10)} — £${o.total_price} GBP — ${o.financial_status} — ${o.line_items?.length || 0} items — ${o.fulfillment_status || 'unfulfilled'}`,
      structured_data: {
        order_number: o.order_number, order_id: o.id,
        created_at: o.created_at, closed_at: o.closed_at, cancelled_at: o.cancelled_at,
        financial_status: o.financial_status, fulfillment_status: o.fulfillment_status,
        currency: o.currency, total_price_gbp: parseFloat(o.total_price),
        subtotal_price_gbp: parseFloat(o.subtotal_price),
        total_tax_gbp: parseFloat(o.total_tax),
        total_discounts_gbp: parseFloat(o.total_discounts),
        total_shipping_gbp: o.total_shipping_price_set?.shop_money?.amount ? parseFloat(o.total_shipping_price_set.shop_money.amount) : null,
        line_items_count: o.line_items?.length || 0,
        line_items: lineItems,
        source_name: o.source_name,
        tags: o.tags || '',
        discount_codes: (o.discount_codes || []).map(d => ({ code: d.code, amount: d.amount, type: d.type })),
        shipping_country: o.shipping_address?.country_code,
        shipping_city: o.shipping_address?.city,
        billing_country: o.billing_address?.country_code,
        refunds_count: (o.refunds || []).length,
        total_refund_gbp: (o.refunds || []).reduce((sum, r) =>
          sum + r.transactions?.reduce((ts, t) => ts + parseFloat(t.amount || 0), 0) || 0, 0),
        gateway: o.gateway, processing_method: o.processing_method,
        browser_ip: null, // not storing PII
        customer_id: o.customer?.id
      },
      tags: ['shopify', 'order', 'sales', 'admin_api', o.financial_status,
        o.fulfillment_status || 'unfulfilled',
        ...(o.cancelled_at ? ['cancelled'] : [])],
      valid_from: o.created_at,
      source_system: 'shopify_admin', source_reference: `shopify:order:${o.id}`,
      ingestion_run_id: RUN_ID, confidence: 1.0,
      primary_entity_slug: 'shopify-trillionlondon', primary_entity_type: 'marketplace', primary_channel: 'website',
      idempotency_hash: `admin-order:${o.id}`
    };

    if (await supabasePost('facts', orderFact)) factCount++;

    // Create customer entity if not already done
    if (o.customer && !customerSlugs.has(o.customer.id)) {
      customerSlugs.add(o.customer.id);
      await upsertEntity(`customer-${o.customer.id}`, 'customer',
        `${o.customer.first_name || ''} ${o.customer.last_name || ''}`.trim() || `Customer ${o.customer.id}`,
        {
          shopify_id: o.customer.id,
          orders_count: o.customer.orders_count,
          total_spent_gbp: parseFloat(o.customer.total_spent || 0),
          verified_email: o.customer.verified_email,
          state: o.customer.state,
          tags: o.customer.tags || '',
          created_at_shopify: o.customer.created_at,
          country: o.shipping_address?.country_code
        }, 'website');
    }
  }

  // Summary stats by month
  const monthlyStats = {};
  for (const o of orders) {
    if (o.cancelled_at) continue;
    const month = o.created_at.slice(0, 7);
    if (!monthlyStats[month]) monthlyStats[month] = { revenue: 0, orders: 0, items: 0 };
    monthlyStats[month].revenue += parseFloat(o.total_price);
    monthlyStats[month].orders++;
    monthlyStats[month].items += o.line_items?.length || 0;
  }

  // Monthly summary facts
  for (const [month, stats] of Object.entries(monthlyStats)) {
    const mFact = {
      fact_type: 'sales',
      fact_subtype: 'monthly_summary',
      content: `${month}: £${stats.revenue.toFixed(2)} revenue, ${stats.orders} orders, ${stats.items} items, AOV £${(stats.revenue / stats.orders).toFixed(2)}`,
      structured_data: {
        month, revenue_gbp: Math.round(stats.revenue * 100) / 100,
        orders_count: stats.orders, items_count: stats.items,
        aov_gbp: Math.round(stats.revenue / stats.orders * 100) / 100
      },
      tags: ['shopify', 'sales', 'monthly_summary', 'admin_api'],
      valid_from: `${month}-01T00:00:00Z`,
      valid_to: `${month}-28T23:59:59Z`,
      source_system: 'shopify_admin', source_reference: `monthly:${month}`,
      ingestion_run_id: RUN_ID, confidence: 1.0,
      primary_entity_slug: 'shopify-trillionlondon', primary_entity_type: 'marketplace', primary_channel: 'website',
      idempotency_hash: `admin-monthly:${month}:${new Date().toISOString().slice(0, 10)}`
    };
    if (await supabasePost('facts', mFact)) factCount++;
  }

  console.log(`  Order facts: ${factCount} | Customers: ${customerSlugs.size}`);
  console.log(`  Total revenue (all-time): £${totalRevenue.toFixed(2)} | Orders: ${totalOrders}`);
  console.log(`  Monthly periods: ${Object.keys(monthlyStats).length}`);
  return { factCount, customerCount: customerSlugs.size, totalRevenue, totalOrders };
}

// ─── Top products analysis ────────────────────────────────────
async function ingestTopProductsAnalysis(orders) {
  console.log('\n3. TOP PRODUCTS ANALYSIS');

  // Re-fetch orders from Shopify for analysis (reuse if we refactor later)
  const allOrders = await shopifyFetchAll('orders.json', 'orders', 'status=any');

  const productSales = {};
  for (const o of allOrders) {
    if (o.cancelled_at) continue;
    for (const li of (o.line_items || [])) {
      const key = li.product_id;
      if (!key) continue;
      if (!productSales[key]) productSales[key] = { title: li.title, qty: 0, revenue: 0, orders: 0 };
      productSales[key].qty += li.quantity;
      productSales[key].revenue += parseFloat(li.price) * li.quantity;
      productSales[key].orders++;
    }
  }

  const topProducts = Object.entries(productSales)
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 20);

  let factCount = 0;
  for (const [pid, stats] of topProducts) {
    const fact = {
      fact_type: 'sales',
      fact_subtype: 'product_performance',
      content: `${stats.title}: £${stats.revenue.toFixed(2)} revenue, ${stats.qty} units, ${stats.orders} orders, ASP £${(stats.revenue / stats.qty).toFixed(2)}`,
      structured_data: {
        product_id: parseInt(pid), title: stats.title,
        total_revenue_gbp: Math.round(stats.revenue * 100) / 100,
        total_quantity: stats.qty, total_orders: stats.orders,
        avg_selling_price_gbp: Math.round(stats.revenue / stats.qty * 100) / 100
      },
      tags: ['shopify', 'sales', 'product_performance', 'admin_api', 'top_products'],
      valid_from: new Date().toISOString(),
      source_system: 'shopify_admin', source_reference: `product_perf:${pid}`,
      ingestion_run_id: RUN_ID, confidence: 1.0,
      primary_entity_slug: 'shopify-trillionlondon', primary_entity_type: 'marketplace', primary_channel: 'website',
      idempotency_hash: `admin-prodperf:${pid}:${new Date().toISOString().slice(0, 10)}`
    };
    if (await supabasePost('facts', fact)) factCount++;
  }

  console.log(`  Top ${topProducts.length} products analyzed, ${factCount} facts`);
  if (topProducts.length > 0) {
    console.log('  Top 5:');
    topProducts.slice(0, 5).forEach(([, s], i) =>
      console.log(`    ${i + 1}. ${s.title}: £${s.revenue.toFixed(2)} (${s.qty} units)`));
  }
  return { factCount };
}

// ─── Geographic analysis ──────────────────────────────────────
async function ingestGeoAnalysis() {
  console.log('\n4. GEOGRAPHIC ANALYSIS');
  const allOrders = await shopifyFetchAll('orders.json', 'orders', 'status=any');

  const countryStats = {};
  for (const o of allOrders) {
    if (o.cancelled_at) continue;
    const country = o.shipping_address?.country_code || o.billing_address?.country_code || 'UNKNOWN';
    if (!countryStats[country]) countryStats[country] = { revenue: 0, orders: 0, country_name: o.shipping_address?.country || country };
    countryStats[country].revenue += parseFloat(o.total_price);
    countryStats[country].orders++;
  }

  let factCount = 0;
  const sorted = Object.entries(countryStats).sort((a, b) => b[1].revenue - a[1].revenue);

  const geoFact = {
    fact_type: 'sales',
    fact_subtype: 'geographic_breakdown',
    content: `Sales by country: ${sorted.slice(0, 5).map(([c, s]) => `${c}: £${s.revenue.toFixed(0)} (${s.orders} orders)`).join(', ')}`,
    structured_data: {
      countries: sorted.map(([code, s]) => ({
        country_code: code, country_name: s.country_name,
        revenue_gbp: Math.round(s.revenue * 100) / 100,
        orders_count: s.orders,
        aov_gbp: Math.round(s.revenue / s.orders * 100) / 100
      })),
      total_countries: sorted.length
    },
    tags: ['shopify', 'sales', 'geographic', 'admin_api'],
    valid_from: new Date().toISOString(),
    source_system: 'shopify_admin', source_reference: 'geo_breakdown',
    ingestion_run_id: RUN_ID, confidence: 1.0,
    primary_entity_slug: 'shopify-trillionlondon', primary_entity_type: 'marketplace', primary_channel: 'website',
    idempotency_hash: `admin-geo:${new Date().toISOString().slice(0, 10)}`
  };
  if (await supabasePost('facts', geoFact)) factCount++;

  console.log(`  ${sorted.length} countries, ${factCount} facts`);
  sorted.slice(0, 5).forEach(([c, s]) =>
    console.log(`    ${c} (${s.country_name}): £${s.revenue.toFixed(2)} — ${s.orders} orders`));
  return { factCount };
}

// ─── Main ─────────────────────────────────────────────────────
async function main() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║  Trillion London Brain — Shopify Admin API Ingestion    ║');
  console.log(`║  Run: ${RUN_ID}                        ║`);
  console.log('╚══════════════════════════════════════════════════════════╝');

  const startTime = Date.now();

  // Test connection
  const shopRes = await fetch(`https://${SHOPIFY_STORE}/admin/api/${API_VERSION}/shop.json`, { headers: shopifyHeaders });
  if (!shopRes.ok) { console.error('Failed to connect to Shopify:', await shopRes.text()); return; }
  const shop = (await shopRes.json()).shop;
  console.log(`\nConnected: ${shop.name} (${shop.domain}) — ${shop.currency}`);

  const products = await ingestProducts();
  const orders = await ingestOrders();
  // Skip top products and geo — they re-fetch all orders.
  // Instead, do a single-pass analysis in a future optimization.

  // Pipeline run record
  const totalFacts = products.factCount + orders.factCount;
  const totalEntities = products.entityCount + orders.customerCount;

  await supabasePost('pipeline_runs', {
    ingestion_run_id: RUN_ID,
    source_system: 'shopify_admin',
    pattern: 'pattern_a',
    started_at: new Date(startTime).toISOString(),
    completed_at: new Date().toISOString(),
    status: 'done',
    rows_extracted: orders.totalOrders + products.entityCount,
    rows_normalized: orders.totalOrders + products.entityCount,
    facts_created: totalFacts,
    entities_resolved: totalEntities,
    metadata: {
      source: 'admin_api',
      store: shop.domain,
      orders_total: orders.totalOrders,
      revenue_total_gbp: Math.round(orders.totalRevenue * 100) / 100,
      products_total: products.entityCount,
      customers_total: orders.customerCount,
      elapsed_ms: Date.now() - startTime
    }
  });

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log(`║  DONE in ${elapsed}s`);
  console.log(`║  Products: ${products.entityCount} entities, ${products.factCount} facts`);
  console.log(`║  Orders: ${orders.totalOrders} (£${orders.totalRevenue.toFixed(2)} revenue)`);
  console.log(`║  Customers: ${orders.customerCount}`);
  console.log(`║  Total facts: ${totalFacts}`);
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
