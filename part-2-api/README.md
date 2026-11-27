# Part 2 — Shopify Product Management Backend & Frontend Integration

A Node.js & Express backend integrating with the **Shopify Admin GraphQL API (`2026-01`)**, HMAC-verified webhooks with idempotency, and a storefront-safe sync bridge connecting directly to **Part 1 (`part-1-theme`)**.

---

## 1. Architecture & Folder Structure

```text
part-2-api/
├── src/
│   ├── clients/
│   │   └── shopifyGraphqlClient.js   # Fetch client with 429/5xx/THROTTLED retry & backoff
│   ├── config/
│   │   └── env.js                     # Environment variable validation (no hardcoded tokens)
│   ├── graphql/
│   │   ├── productQueries.js          # GET_PRODUCTS_QUERY, GET_PRODUCT_BY_ID_QUERY, GET_LOCATIONS_QUERY
│   │   ├── productMutations.js        # productCreate, productUpdate, productVariantsBulkCreate/Update
│   │   └── inventoryMutations.js      # inventoryItemUpdate, inventoryActivate, inventorySet/AdjustQuantities
│   ├── middleware/
│   │   ├── errorHandler.js            # Normalized HTTP error responses
│   │   ├── verifyAppProxy.js          # Shopify App Proxy query signature verification
│   │   └── verifyShopifyWebhook.js    # Raw-buffer SHA-256 HMAC verification via timingSafeEqual
│   ├── routes/
│   │   ├── productRoutes.js           # GET /api/products, POST /api/products, PUT /api/products/:id
│   │   ├── webhookRoutes.js           # POST /api/webhooks/products-update, GET /api/webhooks/events
│   │   └── storefrontRoutes.js        # GET /api/storefront/products (Part 1 ↔ Part 2 bridge)
│   ├── services/
│   │   ├── productService.js          # Product + Variant + Location/Inventory orchestration & TTL cache
│   │   └── webhookService.js          # Idempotent webhook processing & cache invalidation
│   ├── storage/
│   │   └── webhookStore.js            # Atomic JSON persistence for webhook deliveries & idempotency keys
│   ├── utils/
│   │   ├── errors.js                  # Typed HTTP errors (400, 401, 404, 422, 429, 502)
│   │   └── logger.js                  # Structured logger with automatic secret/token redaction
│   ├── validation/
│   │   └── schemas.js                 # Zod schemas for query, body, and webhook validation
│   ├── app.js                         # Express app factory (testable dependency injection)
│   └── server.js                      # HTTP server entrypoint
├── postman/
│   └── Shopify-Product-Management-API.postman_collection.json
├── tests/
│   └── api.test.js                    # Automated end-to-end tests using mocked Shopify GraphQL
├── .env.example
└── package.json
```

---

## 2. Shopify API Version & Required Scopes

- **Shopify Admin GraphQL API Version**: `2026-01`
- **Minimum Required Admin API Scopes**:
  - `read_products` — `GET /api/products`, `GET /api/storefront/products`, product lookups before updates
  - `write_products` — `productCreate`, `productUpdate`, `productVariantsBulkCreate`, `productVariantsBulkUpdate`
  - `read_inventory` — reading `inventoryItem` tracking state and `inventoryLevels`
  - `write_inventory` — `inventoryItemUpdate`, `inventoryActivate`, `inventorySetQuantities`, `inventoryAdjustQuantities`
  - `read_locations` — resolving active fulfillment `Location` GIDs (`GET_LOCATIONS_QUERY`)
- **Webhook Subscription Topic**: `products/update` pointing to `POST /api/webhooks/products-update`.

### API Version (`2026-01`) Decisions & Inventory Model
- **Product vs. Variant separation**: In Shopify's modern product model (`2024-04+` / `2026-01`), `productCreate(product: $product)` (`ProductCreateInput`) and `productUpdate(product: $product)` (`ProductUpdateInput`) manage product-level fields only; variant pricing, SKUs, and option matrices are handled separately via `productVariantsBulkCreate` (with `REMOVE_STANDALONE_VARIANT`) and `productVariantsBulkUpdate`.
- **Distinct Inventory & Location model**: Inventory is never mutated directly on a product or variant field. Instead, `productService` resolves the `InventoryItem` ID from the variant, ensures `tracked: true` via `inventoryItemUpdate`, activates the item at the target `Location` via `inventoryActivate` when needed, and writes absolute or relative stock using `inventorySetQuantities` / `inventoryAdjustQuantities` with the `@idempotent(key: ...)` directive and `changeFromQuantity: null` (or explicit compare-and-swap value when supplied).

---

## 3. Setup & Execution

1. **Install dependencies**:
   ```bash
   cd part-2-api
   npm install
   ```
2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Populate `SHOPIFY_SHOP_DOMAIN`, `SHOPIFY_ADMIN_ACCESS_TOKEN`, `SHOPIFY_WEBHOOK_SECRET`, and optionally `SHOPIFY_DEFAULT_LOCATION_ID`.
3. **Run the server**:
   ```bash
   npm run dev   # or npm start
   ```
4. **Run automated tests**:
   ```bash
   npm test
   ```

---

## 4. API Endpoints

| Method & Path | Purpose | Key Parameters / Behavior |
|---|---|---|
| `GET /health` | Service readiness | Returns API version and config flags (never exposes tokens). |
| `GET /api/products` | List products via GraphQL | Query params: `limit` (1–50), `cursor` (after cursor), `status` (`ACTIVE`/`DRAFT`/`ARCHIVED`/`UNLISTED`), `search`. |
| `POST /api/products` | Create product, variants & inventory | Validates payload (`zod`), calls `productCreate` → `productVariantsBulkCreate`/`Update` → location inventory activation/set. |
| `PUT /api/products/:id` | Update product, variant pricing & inventory | Accepts numeric ID or GID. Updates product fields, variant price/compareAtPrice/SKU, and location inventory (`inventoryQuantity` or `inventoryDelta`). |
| `POST /api/webhooks/products-update` | Receive `products/update` webhook | Parses exact raw bytes (`express.raw`), verifies `X-Shopify-Hmac-Sha256` with `timingSafeEqual`, deduplicates by `X-Shopify-Webhook-Id`, invalidates cache, persists event. |
| `GET /api/webhooks/events` | Inspect recorded webhook deliveries | Optional `?limit=20&productId=...` filter. |
| `GET /api/storefront/products` | **Part 1 ↔ Part 2 Frontend Bridge** | Returns sanitized public product fields (`handle`, `price`, `compareAtPrice`, `availableForSale`, `totalInventory`) over CORS or Shopify App Proxy (`verifyAppProxy`). |

---

## 5. Connecting Part 1 Frontend & Part 2 Backend

Storefront browser JavaScript must **never** hold Shopify Admin API tokens. Instead, Part 1 and Part 2 connect through a secure two-path flow:

1. **Catalog & Webhook Loop**:
   - Part 2 creates/updates products, prices, and location inventory in Shopify via Admin GraphQL (`POST /api/products`, `PUT /api/products/:id`).
   - Shopify renders updated Liquid data in Part 1's `multipurpose-listing` section and sends signed `products/update` webhooks to `POST /api/webhooks/products-update`, which invalidates Part 2's read cache and logs the update.
2. **Optional Storefront Live Sync (Progressive Enhancement)**:
   - In Part 1's Theme Editor (**Multipurpose listing → Backend integration**), enable **Sync live price & stock from Part 2 Backend API** and set **Backend API or App Proxy URL** to:
     - Production: `/apps/product-manager/products` (via Shopify App Proxy, verified by `verifyAppProxy` HMAC check)
     - Local development: `http://localhost:4000/api/storefront/products` (allowed via `ALLOWED_ORIGINS` CORS config)
   - `<multipurpose-listing>` in [section-multipurpose-listing.js](file:///c:/Web%20Developnet/Mcaffeine_assignment/part-1-theme/assets/section-multipurpose-listing.js) fetches live prices, compare-at prices, and stock availability by product `handles` and updates the cards without page reload—failing silently if the backend is offline so SSR Liquid content always works.

---

## 6. Testing with Postman

Import [Shopify-Product-Management-API.postman_collection.json](file:///c:/Web%20Developnet/Mcaffeine_assignment/part-2-api/postman/Shopify-Product-Management-API.postman_collection.json) into Postman. The `POST Webhook products/update` request includes a **Pre-request Script** that automatically computes `X-Shopify-Hmac-Sha256` using your `webhookSecret` collection variable.
