# Part 3 — Centralized Multi-Store Shopify Master Logs

A centralized audit log system that tracks changes across multiple Shopify stores with field-level snapshot diffing, IST timestamps, actor attribution, real-time SSE streaming, CSV export, and a dark-themed web dashboard.

---

## Architecture Overview

```
┌────────────────────────────────────────────────────────────────────┐
│                        Ingest Sources                              │
│  ┌──────────────┐  ┌─────────────────┐  ┌───────────────────────┐ │
│  │ Shopify       │  │ CI/CD Pipeline  │  │ Custom App            │ │
│  │ Webhooks      │  │ (GitHub Actions)│  │ Instrumentation       │ │
│  │ HMAC verified │  │ Sig or token    │  │ X-Custom-Ingest-Key   │ │
│  └──────┬───────┘  └────────┬────────┘  └────────────┬──────────┘ │
│         └──────────────────┬┘                        │            │
│                            ▼                         │            │
│              ┌─────────────────────────┐             │            │
│              │   Retry Queue (3 retries│             │            │
│              │   + exponential backoff │◄────────────┘            │
│              │   + Dead Letter Queue)  │                          │
│              └───────────┬─────────────┘                          │
│                          │                                         │
│                          ▼                                         │
│         ┌────────────────────────────────┐                        │
│         │       AuditService             │                        │
│         │  - HMAC verification           │                        │
│         │  - Idempotency check           │                        │
│         │  - Snapshot diffing            │                        │
│         │  - Shopify Events API enrich   │                        │
│         │  - IST timestamp formatting    │                        │
│         │  - SSE broadcast               │                        │
│         └───────────────┬────────────────┘                        │
│                         │                                          │
│                         ▼                                          │
│         ┌────────────────────────────────┐                        │
│         │   SQLite DB (node:sqlite)      │                        │
│         │   WAL mode · AES-256-GCM       │                        │
│         │   tokens at rest               │                        │
│         └────────────────────────────────┘                        │
└────────────────────────────────────────────────────────────────────┘
                              │
              ┌───────────────┼─────────────────┐
              ▼               ▼                 ▼
        REST API        SSE Stream          Dashboard
      /api/activities  /activities/stream  /index.html
      /api/stores      EventSource         Dark theme
      /api/dlq         real-time push      IST display
      CSV export
```

---

## Database Schema (5 Tables)

| Table | Purpose |
|---|---|
| `stores` | Connected store registry; tokens/secrets encrypted at rest (AES-256-GCM) |
| `activities` | Canonical audit log — one row per event; includes diff status, actor attribution |
| `resource_snapshots` | Before/after snapshots per resource for field-level diffs |
| `webhook_deliveries` | Idempotency tracking for all inbound webhook deliveries |
| `dead_letter_events` | Failed events that exhausted retry budget |

---

## API Endpoints

### Health

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Service status, IST timezone info |

### Stores

| Method | Path | Description |
|---|---|---|
| GET | `/api/stores` | List all connected stores |
| POST | `/api/stores/connect` | Connect a new store (access token encrypted at rest) |
| POST | `/api/stores/:id/sync-events` | Pull Shopify Events API for actor attribution enrichment |

### Activities

| Method | Path | Description |
|---|---|---|
| GET | `/api/activities` | Paginated activity log (7 filter params) |
| GET | `/api/activities/summary` | Metric cards (total, by category, by actor type) |
| GET | `/api/activities/export` | Download full log as CSV |
| GET | `/api/activities/stream` | SSE stream — push new events in real-time |
| GET | `/api/activities/:id` | Full activity detail including before/after diff |

### Webhooks (Ingest)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/webhooks/shopify` | HMAC (X-Shopify-Hmac-Sha256) | Shopify store webhooks |
| POST | `/api/webhooks/ci-deploy` | X-Hub-Signature-256 or X-CI-Secret | GitHub Actions / CI deploy events |
| POST | `/api/webhooks/custom-app` | X-Custom-Ingest-Key | Custom app / Part 2 API instrumentation |

### Dead Letter Queue

| Method | Path | Description |
|---|---|---|
| GET | `/api/dlq` | List failed events |
| POST | `/api/dlq/:id/replay` | Retry a dead-lettered event |

### Demo

| Method | Path | Description |
|---|---|---|
| POST | `/api/demo/seed` | Seed 2 demo stores + 6 sample activities |

---

## Activity Filter Query Params

`GET /api/activities?limit=20&offset=0&storeId=&category=&resourceType=&actorType=&action=&search=&since=`

| Param | Description |
|---|---|
| `limit` | Max items (default 20, max 100) |
| `offset` | Pagination offset |
| `storeId` | Filter by store UUID |
| `category` | `product`, `collection`, `discount`, `theme_code`, `page`, `blog_article` |
| `resourceType` | `product`, `collection`, `theme`, `discount`, `article`, etc. |
| `actorType` | `admin_user`, `app`, `ci_pipeline`, `unknown` |
| `action` | `created`, `updated`, `deleted`, `published` |
| `search` | Full-text search on resource name and description |
| `since` | ISO timestamp — only return activities after this time |

---

## Three Ingest Sources

### 1. Shopify Webhooks (`/api/webhooks/shopify`)
- **Supported topics**: `products/*`, `collections/*`, `discounts/*`, `price_rules/*`, `themes/*`
- **HMAC verification**: Per-store secret (from `stores.webhook_secret_ciphertext`), fallback to global `SHOPIFY_WEBHOOK_SECRET`
- **Idempotency**: Deduped via `X-Shopify-Webhook-Id` header stored in `webhook_deliveries`
- **Actor attribution**: Always `unknown` — Shopify standard webhooks do not carry human actor identity
- **Snapshot diffing**: Automatic field-level before/after diff against stored snapshot

### 2. CI/CD Deploy Events (`/api/webhooks/ci-deploy`)
- **Auth**: GitHub-compatible `X-Hub-Signature-256` HMAC or simple `X-CI-Secret` token
- **Actor type**: Always `ci_pipeline` — actor name taken from `actor` field in payload
- **Required fields**: `pipeline`, `environment`, `commit_sha`, `repository`, `branch`, `actor`, `status`
- **Use case**: Track theme code deployments from GitHub Actions

### 3. Custom App Instrumentation (`/api/webhooks/custom-app`)
- **Auth**: `X-Custom-Ingest-Key` header
- **Actor type**: Caller-supplied (`admin_user`, `app`, etc.) — the only ingest source that provides real actor identity
- **Use case**: Part 2 Node API emitting operator activity logs (e.g. product price changed by specific admin)

---

## Actor Attribution Transparency

> **Why is actor often `unknown`?**
>
> Shopify's standard webhooks (`products/update`, etc.) do **not** carry the identity of the human who made the change. This is a Shopify platform constraint — the webhook payload contains resource data only.
>
> To get actor identity, two approaches are available:
> 1. **Shopify Events API** (`POST /api/stores/:id/sync-events`) — pulls the `events` endpoint which includes a `message` and `author` field for some event types
> 2. **Custom App Instrumentation** — your app catches the action before it's sent to Shopify and explicitly logs actor identity via `POST /api/webhooks/custom-app`
>
> We **never fabricate** actor identity. When it isn't supplied by the event source, we always label it `unknown / not supplied by event source`.

---

## Snapshot Diffing

For each `products/update` or similar webhook:
1. Load previous snapshot from `resource_snapshots` for this resource
2. Extract comparable fields from the new payload (`extractComparableSnapshot`)
3. Compute field-level diff (`computeSnapshotDiff`) → `changedFields`, `previousValues`, `updatedValues`
4. Save new snapshot
5. Store diff in `activities` row

Diff statuses:
- `available` — before/after values computed
- `created_snapshot` — first event for this resource (no "before")
- `deleted_snapshot` — resource deleted; before values available
- `unavailable` — no previous snapshot; first time seen after service start
- `no_tracked_field_changes` — webhook fired but no tracked fields changed

---

## Setup & Run

### Prerequisites
- Node.js ≥ 22.0.0 (uses built-in `node:sqlite`)

### Install
```powershell
npm --prefix part-3-audit-logs install
```

### Configure
```powershell
Copy-Item part-3-audit-logs\.env.example part-3-audit-logs\.env
# Edit part-3-audit-logs\.env — set SHOPIFY_WEBHOOK_SECRET, ENCRYPTION_KEY
```

### Run Tests
```powershell
npm --prefix part-3-audit-logs test
```

### Start Server
```powershell
npm --prefix part-3-audit-logs run dev
# Server: http://localhost:4100
# Dashboard: http://localhost:4100
```

### Seed Demo Data
```powershell
Invoke-RestMethod -Method Post "http://localhost:4100/api/demo/seed"
```

### Connect Your Real Store
```powershell
$body = @{
  store_name = "hx7zyp Dev Store"
  shop_domain = "hx7zyp-0k.myshopify.com"
  access_token = "shpat_your_token_here"
  webhook_secret = "your_webhook_secret"
} | ConvertTo-Json
Invoke-RestMethod -Method Post "http://localhost:4100/api/stores/connect" `
  -ContentType "application/json" -Body $body
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `4100` | Server port |
| `SQLITE_DB_PATH` | No | `./data/master-logs.db` | SQLite file path; use `:memory:` for tests |
| `ENCRYPTION_KEY` | Yes | dev fallback | AES-256-GCM key for token encryption at rest |
| `SHOPIFY_WEBHOOK_SECRET` | Yes | — | Global fallback webhook signing secret |
| `SHOPIFY_API_VERSION` | No | `2026-01` | Shopify GraphQL API version |
| `CI_WEBHOOK_SECRET` | No | — | CI/CD webhook shared secret |
| `CUSTOM_APP_INGEST_KEY` | No | — | Custom app ingest key |
| `ALLOWED_ORIGINS` | No | — | Comma-separated CORS origins |
| `QUEUE_MAX_RETRIES` | No | `3` | Retry budget per event before DLQ |

---

## Prototype Limitations

| Capability | Status | Notes |
|---|---|---|
| Multi-store webhook ingestion | ✅ | Per-store HMAC secret |
| Field-level snapshot diffs | ✅ | For products, collections, discounts, themes |
| Actor attribution from webhooks | ⚠️ | Always `unknown` — Shopify platform constraint |
| Actor attribution via Events API | ✅ | Sync via `/api/stores/:id/sync-events` |
| Actor attribution via custom ingest | ✅ | Full identity — caller-supplied |
| Real-time SSE | ✅ | EventSource at `/api/activities/stream` |
| CSV export | ✅ | Formula-safe sanitization |
| Token encryption at rest | ✅ | AES-256-GCM |
| Webhook idempotency | ✅ | Deduped via delivery ID |
| Dead letter queue + replay | ✅ | Exponential backoff, 3 retries |
| Shopify App OAuth install flow | ❌ | Out of scope — tokens provided manually |
| Order / customer event tracking | ❌ | Only product/collection/discount/theme topics |
| Multi-instance horizontal scale | ❌ | In-process SSE set; use Redis pub/sub for multi-pod |
