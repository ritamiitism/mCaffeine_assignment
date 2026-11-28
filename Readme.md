<img width="1535" height="697" alt="image" src="https://github.com/user-attachments/assets/c0dda063-43a0-407d-a2cf-58c61212e939" />
<img width="1535" height="675" alt="image" src="https://github.com/user-attachments/assets/27aca9ad-e436-4046-825c-58ef5e75ca77" />
<img width="1532" height="636" alt="image" src="https://github.com/user-attachments/assets/e859977a-c848-464a-bd84-8ccd2d51090e" />






# Shopify Technical Assignment — Full-Stack & Architecture Suite

A comprehensive three-part Shopify engineering solution covering reusable storefront theme development, GraphQL-powered product & inventory management APIs, and a centralized multi-store activity & audit logging platform.

---

## Table of Contents

1. [Repository Overview & Structure](#repository-overview--structure)
2. [Prerequisites](#prerequisites)
3. [Quick Start](#quick-start)
4. [Part 1: Shopify Theme & Frontend (`part-1-theme`)](#part-1-shopify-theme--frontend-part-1-theme)
5. [Part 2: Backend & Shopify Product API (`part-2-api`)](#part-2-backend--shopify-product-api-part-2-api)
6. [Part 3: Centralized Multi-Store Audit Logs (`part-3-audit-logs`)](#part-3-centralized-multi-store-audit-logs-part-3-audit-logs)
7. [Security, Testing & Verification](#security-testing--verification)
8. [Sub-Project Documentation](#sub-project-documentation)

---

## Repository Overview & Structure

This repository is organized as a multi-component workspace containing standalone implementations for each part of the assignment along with shared SQLite persistence for the audit log prototype:

```text
mCaffeine_assignment-main/
├── package.json                          # Root workspace metadata & scripts
├── package-lock.json
├── data/                                 # Local SQLite database storage for Part 3
│   └── master-logs.db
├── part-1-theme/                         # Part 1: Shopify Online Store 2.0 Theme & Section
│   ├── README.md                         # Detailed theme, metafield & performance guide
│   ├── assets/
│   │   ├── section-multipurpose-listing.css
│   │   └── section-multipurpose-listing.js
│   ├── config/
│   │   ├── settings_data.json
│   │   └── settings_schema.json
│   ├── layout/
│   │   └── theme.liquid
│   ├── locales/
│   │   └── en.default.json
│   ├── sections/
│   │   ├── multipurpose-listing.liquid   # Reusable multi-content listing section
│   │   └── main-*.liquid                 # Standard Online Store 2.0 templates
│   ├── snippets/
│   │   └── multipurpose-listing-card.liquid
│   └── templates/
│       ├── index.json
│       └── page.listing-demo.json        # Demo template showcasing all 4 content types
├── part-2-api/                           # Part 2: Node.js + GraphQL Product Management API
│   ├── README.md                         # API reference, GraphQL & Shopify setup guide
│   ├── .env.example
│   ├── package.json
│   ├── postman/
│   │   └── Shopify-Product-Management-API.postman_collection.json
│   ├── src/
│   │   ├── app.js
│   │   ├── server.js
│   │   ├── clients/shopifyGraphqlClient.js
│   │   ├── config/env.js
│   │   ├── graphql/                      # Product queries, product & inventory mutations
│   │   ├── middleware/                   # Webhook HMAC, App Proxy verification & error handling
│   │   ├── routes/                       # Product, Storefront & Webhook endpoints
│   │   ├── services/                     # Business logic & idempotent webhook processing
│   │   ├── storage/webhookStore.js
│   │   ├── utils/                        # Structured logger & custom error classes
│   │   └── validation/schemas.js
│   └── tests/
│       └── api.test.js                   # Automated endpoint & webhook verification tests
└── part-3-audit-logs/                    # Part 3: Multi-Store Master Logs MVP & Dashboard
    ├── README.md                         # System architecture, limitations & walkthrough guide
    ├── .env.example
    ├── package.json
    ├── public/                           # Centralized Audit Dashboard (HTML/CSS/Vanilla JS)
    │   ├── index.html
    │   ├── app.js
    │   └── styles.css
    ├── src/
    │   ├── app.js
    │   ├── server.js
    │   ├── config/env.js
    │   ├── db/
    │   │   ├── database.js
    │   │   └── migrations/001_initial.sql
    │   ├── routes/                       # Store onboarding, webhook ingestion & activity query APIs
    │   ├── services/                     # Audit normalization, diffing, async queue & Events API client
    │   ├── storage/auditRepository.js
    │   ├── utils/                        # Crypto/HMAC helpers, IST time conversion & logger
    │   └── validation/schemas.js
    └── tests/
        └── api.test.js                   # Integration tests for ingestion, diffs & querying
```

---

## Prerequisites

- **Node.js**: `v18.x` or `v20.x` LTS
- **npm**: `v9.x` or higher
- **Shopify CLI**: `v3.x` (required for previewing/deploying `part-1-theme`)
- **Shopify Partner Account & Development Store**: Required for testing live Admin GraphQL APIs, App Proxy routes, and Webhook deliveries (never use a live production store).
- **Tunneling Tool** (optional for live webhooks): `ngrok` or Cloudflare Tunnel to expose local Node servers to Shopify webhooks.

---

## Quick Start

Install dependencies across the root workspace and backend services:

```bash
# 1. Install root dependencies (if applicable)
npm install

# 2. Install Part 2 API dependencies
cd part-2-api && npm install && cp .env.example .env

# 3. Install Part 3 Audit Logs dependencies
cd ../part-3-audit-logs && npm install && cp .env.example .env
```

> **Note:** Populate the `.env` files in `part-2-api/` and `part-3-audit-logs/` with your development store domain, Admin API access token, and app client/webhook secret before starting the servers.

---

## Part 1: Shopify Theme & Frontend (`part-1-theme`)

A modular Online Store 2.0 theme featuring a reusable, responsive **Multipurpose Listing** section (`sections/multipurpose-listing.liquid`) capable of dynamically rendering four distinct Shopify resource types in a horizontal carousel or grid.

### Key Capabilities
- **Supported Content Types**:
  - **Products**: Featured image, title, price, compare-at price badge/strikethrough (when on sale), and product URL.
  - **Collections**: Collection image, title, optional description, and collection URL.
  - **Blog Articles**: Featured image, article title, formatted publish date, excerpt, and article URL.
  - **Pages**: Page title, optional metafield/featured image & excerpt fallback, and page URL.
- **Merchant Theme Editor Controls**: Configurable heading, subheading, content-type selector, max items, desktop columns, mobile card width/items per view, card gap, background/text colors, slider toggle, arrow visibility toggle, and "View All" CTA button.
- **Scoped Vanilla JS & CSS**: Encapsulated in `assets/section-multipurpose-listing.js` and `assets/section-multipurpose-listing.css` to support multiple independent section instances on the same page without global selector collisions or horizontal page overflow.
- **Accessibility & Performance**: Semantic HTML, keyboard-accessible previous/next controls with boundary disabled states, responsive `image_url` sizing, and native lazy loading.
- **Metafields & Dynamic Sources**: Configured to work with custom product/collection metafield definitions and JSON templates (`templates/page.listing-demo.json`).

### Running Locally
```bash
cd part-1-theme
shopify theme dev --store=<your-dev-store>.myshopify.com
```

---

## Part 2: Backend & Shopify Product API (`part-2-api`)

A Node.js & Express backend service integrating with the **Shopify Admin GraphQL API** for product lifecycle management, location-aware inventory updates, storefront app proxy requests, and idempotent webhook ingestion.

### Key Capabilities
- **GraphQL-First Architecture**: Dedicated query and mutation modules (`src/graphql/`) separating product metadata operations (`productCreate`, `productUpdate`) from Shopify's distinct inventory/location model (`inventorySetQuantities` / inventory item & location resolution).
- **Resilient GraphQL Client**: `shopifyGraphqlClient.js` handles Shopify API error envelopes, `userErrors`, HTTP `429` throttling, and transient network retries with exponential backoff.
- **Security & Validation**:
  - Raw-body HMAC-SHA256 verification (`verifyShopifyWebhook.js`) for incoming webhooks.
  - Query signature verification (`verifyAppProxy.js`) for storefront App Proxy requests.
  - Request payload validation via `src/validation/schemas.js`.
- **Idempotent Webhook Processing**: Deduplicates incoming `products/update` webhook deliveries via `X-Shopify-Webhook-Id` in `webhookStore.js`.

### API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/products` | Fetch products via GraphQL with cursor pagination (`after`/`before`) and `status` filtering (`ACTIVE`, `DRAFT`, `ARCHIVED`). |
| `POST` | `/api/products` | Create a product with variants, pricing, and initial location-scoped inventory quantities. |
| `PUT` | `/api/products/:id` | Update product details, status, variant pricing, and inventory quantities at a specified location. |
| `POST` | `/api/webhooks/products-update` | Receive, verify HMAC, validate, and idempotently record `products/update` webhooks. |
| `GET` | `/api/storefront/*` | App Proxy endpoints verified via Shopify proxy signature middleware. |

### Running & Testing
```bash
cd part-2-api
npm start          # Starts API server
npm test           # Runs automated Jest/Supertest test suite
```
Import `part-2-api/postman/Shopify-Product-Management-API.postman_collection.json` into Postman to test all endpoints with pre-configured environment variables.

---

## Part 3: Centralized Multi-Store Audit Logs (`part-3-audit-logs`)

A multi-tenant proof-of-concept Master Logs platform and web dashboard that ingests store events across connected Shopify stores, normalizes activity records, tracks actor attribution, computes field-level diffs, and displays timestamps in **Indian Standard Time (`Asia/Kolkata` / IST)**.

### Key Capabilities
- **Multi-Store Onboarding & Isolation**: Register multiple Shopify stores (`POST /api/stores/connect`), encrypt/protect token references (`src/utils/crypto.js`), and isolate tenant logs.
- **Event Ingestion & Async Queue**: Receives signed Shopify webhooks (`POST /api/webhooks/shopify`), deduplicates deliveries, and processes events through an in-memory retry queue (`queueService.js`).
- **Actor Attribution & Enrichment**: Resolves actor identity and actor type (Staff, App, API Integration, Deployment Pipeline) using webhook metadata and supplementary Shopify Admin Events API queries (`shopifyEventsClient.js`), explicitly labeling unattributed events as `Unknown / not supplied by event source` rather than guessing.
- **Before/After Field-Level Diffs**: Computes structured field changes (`diffService.js`) where snapshot or payload data is available.
- **Centralized Dashboard (`public/`)**:
  - Filter by store, date/time range (IST), activity category, action type, and actor type.
  - Search by resource name, resource ID, or description.
  - Paginated activity feed with an inspection modal/drawer showing raw metadata and before/after diffs.
  - Summary metrics and CSV export (`GET /api/activities/export`).

### API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/stores/connect` | Register and authorize a Shopify store tenant. |
| `GET` | `/api/stores` | List all connected stores and connection statuses. |
| `POST` | `/api/webhooks/shopify` | Ingest, verify HMAC, deduplicate, and enqueue Shopify webhook events. |
| `GET` | `/api/activities` | Query normalized audit logs with multi-facet filtering, search, and pagination. |
| `GET` | `/api/activities/:id` | Retrieve full activity details, actor metadata, and field-level diffs. |
| `GET` | `/api/activities/summary` | Fetch dashboard KPIs and category/store breakdowns. |
| `GET` | `/api/activities/export` | Export filtered audit logs as a downloadable CSV file. |

### Running & Testing
```bash
cd part-3-audit-logs
npm start          # Initializes SQLite migrations and serves API + Dashboard UI
npm test           # Runs automated audit log & webhook pipeline tests
```
Once running, open `http://localhost:<PORT>` (default `3002`, check `.env.example`) in your browser to access the Master Logs Dashboard.

### Known Platform Limitations (Documented by Design)
- **Actor Attribution**: Standard Shopify resource webhooks (e.g., `products/update`) omit human staff user IDs; actor attribution relies on supplementary Shopify Events API queries where permitted or is explicitly marked unknown.
- **Before/After Values**: Shopify webhooks send post-mutation resource state rather than prior state; diffs are generated against previously stored snapshots or available event metadata. Deleted resources may lack full pre-deletion snapshots if created prior to app installation.
- **Theme & Code Changes**: Shopify Admin theme editor changes and Git/CI deployments expose differing granularity; production deployments require dedicated Git provider webhooks alongside Shopify theme events.

---

## Security, Testing & Verification

- **Credential Management**: No live access tokens, API secrets, or private keys are committed to this repository. Reference `.env.example` in Parts 2 and 3 for required environment variables.
- **Webhook Authenticity**: Both backend services verify `X-Shopify-Hmac-Sha256` against the raw request buffer using timing-safe comparison before parsing or persisting payloads.
- **Automated Test Suites**:
  - Run `npm test` inside `part-2-api/` to verify product CRUD, GraphQL error/retry handling, pagination, and webhook idempotency.
  - Run `npm test` inside `part-3-audit-logs/` to verify store onboarding, HMAC verification, diff calculation, IST formatting, and dashboard query filters.

---

## Sub-Project Documentation

For deep-dive architectural walkthroughs, required Shopify API scopes, database schemas, and troubleshooting steps, refer to each component's dedicated README:

- **[Part 1 README (`part-1-theme/README.md`)](./part-1-theme/README.md)** — Section schema settings, metafield setup, dynamic sources, and performance notes.
- **[Part 2 README (`part-2-api/README.md`)](./part-2-api/README.md)** — Shopify API version decisions, required scopes, GraphQL operations, and Postman setup.
- **[Part 3 README (`part-3-audit-logs/README.md`)](./part-3-audit-logs/README.md)** — Multi-store scaling architecture, event coverage matrix, actor resolution strategy, and production roadmap.
