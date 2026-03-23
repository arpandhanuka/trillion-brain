# Trillion London Brain — Onboarding Guide

Welcome to the Trillion London operations setup. This guide will get you fully set up to manage the store, social channels, content creation, and the company brain (data intelligence system).

---

## Step 1: Sign Up (Your Own Accounts)

These are accounts you create yourself:

### Claude Code (AI Agent)
- **Sign up:** https://claude.ai/signup
- **Plan:** Pro ($20/mo) or Max ($100/mo) — Max recommended for heavy use
- **Then install Claude Code CLI:**
  ```bash
  npm install -g @anthropic-ai/claude-code
  ```
- This is your AI agent for querying the brain, running data syncs, analyzing orders/products/customers, and managing workflows.

### HeyGen (AI Video)
- **Sign up:** https://www.heygen.com/
- **Plan:** Choose based on video needs
- Used for creating product videos, social content, and marketing materials.

---

## Step 2: Shared Account Logins

These are shared accounts — Arpan will provide the passwords.

### Shopify Admin (Store Management)
- **URL:** https://admin.shopify.com/store/trillion-london
- **Email:** assistant@amishilondon.com
- **What you can do:** Manage products, orders, customers, discounts, shipping, analytics, apps
- **Store:** trillionlondon.co.uk

### Meta Business Suite (Facebook Ads + Shop)
- **URL:** https://business.facebook.com
- **Login:** Same as Facebook account (linked to Trillion.London page)
- **Business ID:** 5238371566258460
- **Commerce Manager:** https://business.facebook.com/commerce/1404751580110367/
- **What you can do:** Run ads, manage Facebook shop, view insights, manage catalogue, track pixel events

### Instagram
- **URL:** https://www.instagram.com
- **Account:** @trillion.london
- **What you can do:** Post content, stories, reels, respond to DMs, manage tagged products
- **Note:** This is a Professional (Business) account

### Facebook Page
- **Page:** Trillion.London
- **Page ID:** 148920198304146
- **Access via:** Meta Business Suite (same login)

---

## Step 3: Get the Brain Files

Clone the repo and get the `.env` file from Arpan:

```bash
git clone https://github.com/arpandhanuka/trillion-brain.git
cd trillion-brain
# Ask Arpan for the .env file and place it in the root
```

The repo contains:

```
trillion-brain/
  ingest_shopify_admin.js    # Full Shopify data sync (orders, products, customers)
  ingest_shopify_public.js   # Public catalog sync (no auth needed)
  sql/                       # Database schema
  supabase/                  # Supabase migrations
```

### Running a Data Sync

Pull latest data from Shopify into the brain:
```bash
cd trillion-brain
node ingest_shopify_admin.js
```

This pulls:
- All products with GBP prices and inventory
- All orders (full history, 1,900+)
- Customer data
- Monthly revenue summaries

---

## Step 4: Using Claude Code with the Brain

Once Claude Code is installed, you can ask it questions about the business:

```bash
claude
```

Example queries:
- "What are the top selling products this month?"
- "Show me customer geographic breakdown"
- "Which products are out of stock?"
- "What's the revenue trend over the last 6 months?"
- "Run the Shopify data sync"

Claude has access to the full brain via Supabase.

---

## Key Reference Info

| Item | Value |
|---|---|
| **Company** | Gratitude Fashion Limited |
| **Store** | trillionlondon.co.uk |
| **Shopify handle** | trillion-london |
| **Currency** | GBP |
| **Address** | 25 Green Street, London W1K 7AX |
| **Customer email** | orders@trillionlondon.co.uk |
| **Instagram** | @trillion.london |
| **Facebook** | Trillion.London |
| **Meta Pixel ID** | 1417980115343213 |
| **Ad Account** | 699902678859297 |

---

## What's Connected

| System | Status | Data in Brain |
|---|---|---|
| Shopify Admin API | Connected (full read+write) | 161 products, 1,903 orders, 1,739 customers |
| Klaviyo | Connected | Email/SMS marketing, flows, campaigns, segments |
| Facebook Shop | Active | 124 products synced |
| Instagram Shop | Not yet connected | Pending — needs IG-to-Page link from mobile app |
| Meta Ads | Active | Can create/manage campaigns |
| Google Ads | Not connected | — |

## API Keys

All API keys are stored in the `.env` file (not committed to git). Ask Arpan for the `.env` file or copy `.env.example` and fill in the values.

---

## Pending Setup (for Arpan)

- [ ] Link @trillion.london Instagram to Trillion.London Facebook Page (must be done from Instagram mobile app: Edit Profile > Page)
- [ ] Once linked, connect Instagram as shop channel in Commerce Manager
- [ ] Connect Google Ads data to brain
- [ ] Set up daily automated Shopify sync
