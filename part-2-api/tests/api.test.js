import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createShopifyGraphqlClient } from '../src/clients/shopifyGraphqlClient.js';
import { createLogger } from '../src/utils/logger.js';

function createTestConfig(overrides = {}) {
  return loadConfig({
    SHOPIFY_SHOP_DOMAIN: 'test-store.myshopify.com',
    SHOPIFY_ADMIN_ACCESS_TOKEN: 'shpat_test_token_123',
    SHOPIFY_API_VERSION: '2026-01',
    SHOPIFY_WEBHOOK_SECRET: 'test_webhook_secret_key',
    SHOPIFY_APP_SECRET: 'test_app_proxy_secret',
    SHOPIFY_DEFAULT_LOCATION_ID: '',
    WEBHOOK_STORE_PATH: '',
    READ_CACHE_TTL_MS: '0',
    MAX_GRAPHQL_RETRIES: '2',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

/**
 * Dispatches an in-process HTTP request directly through Express without binding a TCP port.
 * Preserves raw stream bytes so express.raw() and HMAC verification behave identically to live HTTP.
 */
function invokeApp(app, { method = 'GET', url = '/', headers = {}, body = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      normalizedHeaders[k.toLowerCase()] = v;
    }

    const rawBuffer =
      body !== undefined && body !== null
        ? Buffer.isBuffer(body)
          ? body
          : Buffer.from(String(body), 'utf8')
        : null;

    if (rawBuffer && !normalizedHeaders['content-length']) {
      normalizedHeaders['content-length'] = String(rawBuffer.length);
    }

    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';

    const req = new http.IncomingMessage(socket);
    req.method = method.toUpperCase();
    req.url = url;
    req.headers = normalizedHeaders;

    if (rawBuffer) {
      req.push(rawBuffer);
    }
    req.push(null);

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'));
      }
      return origWrite(chunk, encoding, cb);
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'));
      }
      const text = Buffer.concat(chunks).toString('utf8');
      origEnd(chunk, encoding, cb);
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        text,
        json() {
          return JSON.parse(text);
        },
      });
      return res;
    };

    try {
      app(req, res, (err) => {
        if (err) reject(err);
      });
    } catch (err) {
      reject(err);
    }
  });
}

function makeWebhookHmac(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
}

function makeAppProxySignature(paramsObj, secret) {
  const sorted = Object.entries(paramsObj)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('');
  return crypto.createHmac('sha256', secret).update(sorted, 'utf8').digest('hex');
}

describe('Shopify Product Management API (Part 2 + Part 1 Bridge)', () => {
  let app;
  let graphqlCalls;
  let mockResponder;

  beforeEach(() => {
    graphqlCalls = [];
    mockResponder = () => ({ data: {} });

    const fetchImpl = async (url, init) => {
      const parsedBody = JSON.parse(init.body);
      graphqlCalls.push({ url, headers: init.headers, ...parsedBody });
      const result = await mockResponder(parsedBody, graphqlCalls.length);
      return {
        ok: result.status ? result.status >= 200 && result.status < 300 : true,
        status: result.status || 200,
        headers: new Map(Object.entries(result.headers || {})),
        async json() {
          return result.body ?? result;
        },
      };
    };

    const config = createTestConfig();
    ({ app } = createApp({
      config,
      fetchImpl,
      sleepImpl: async () => {},
    }));
  });

  it('returns readiness metadata on GET /health without exposing secrets', async () => {
    const res = await invokeApp(app, { method: 'GET', url: '/health' });
    assert.equal(res.status, 200);
    const json = res.json();
    assert.equal(json.success, true);
    assert.equal(json.apiVersion, '2026-01');
    assert.equal(json.shopConfigured, true);
    assert.equal(JSON.stringify(json).includes('shpat_'), false);
  });

  it('fetches paginated and status-filtered products via GET /api/products', async () => {
    mockResponder = () => ({
      data: {
        products: {
          pageInfo: {
            hasNextPage: true,
            hasPreviousPage: false,
            startCursor: 'cur_1',
            endCursor: 'cur_2',
          },
          edges: [
            {
              cursor: 'cur_1',
              node: {
                id: 'gid://shopify/Product/101',
                handle: 'coffee-face-wash',
                title: 'Coffee Face Wash',
                description: 'Energizing cleanser',
                descriptionHtml: '<p>Energizing cleanser</p>',
                status: 'ACTIVE',
                vendor: 'mCaffeine',
                productType: 'Skincare',
                tags: ['coffee'],
                totalInventory: 25,
                updatedAt: '2026-11-27T12:00:00Z',
                onlineStoreUrl: 'https://test-store.myshopify.com/products/coffee-face-wash',
                featuredMedia: null,
                variants: {
                  nodes: [
                    {
                      id: 'gid://shopify/ProductVariant/201',
                      title: '100ml',
                      sku: 'CFW-100',
                      price: '349.00',
                      compareAtPrice: '399.00',
                      inventoryQuantity: 25,
                      inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
      extensions: { cost: { throttleStatus: { currentlyAvailable: 1900 } } },
    });

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/products?limit=5&status=active&cursor=prev_cur',
    });
    assert.equal(res.status, 200);
    const json = res.json();

    assert.equal(json.success, true);
    assert.equal(json.data.length, 1);
    assert.equal(json.data[0].title, 'Coffee Face Wash');
    assert.equal(json.data[0].variants[0].price, '349.00');
    assert.equal(json.pagination.hasNextPage, true);
    assert.equal(json.pagination.endCursor, 'cur_2');

    assert.equal(graphqlCalls[0].variables.first, 5);
    assert.equal(graphqlCalls[0].variables.after, 'prev_cur');
    assert.equal(graphqlCalls[0].variables.query, 'status:active');
  });

  it('validates POST /api/products and orchestrates productCreate + variant + inventory', async () => {
    const badRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/products',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: '199.00' }),
    });
    assert.equal(badRes.status, 400);

    mockResponder = ({ query }) => {
      if (query.includes('mutation ProductCreate')) {
        return {
          data: {
            productCreate: {
              product: {
                id: 'gid://shopify/Product/555',
                handle: 'espresso-body-wash',
                title: 'Espresso Body Wash',
                description: 'Fresh wash',
                descriptionHtml: '<p>Fresh wash</p>',
                status: 'ACTIVE',
                vendor: 'mCaffeine',
                productType: 'Body Care',
                tags: ['coffee'],
                totalInventory: 0,
                updatedAt: '2026-11-27T12:05:00Z',
                variants: {
                  nodes: [
                    {
                      id: 'gid://shopify/ProductVariant/666',
                      title: 'Default Title',
                      sku: null,
                      price: '0.00',
                      compareAtPrice: null,
                      inventoryQuantity: 0,
                      inventoryItem: { id: 'gid://shopify/InventoryItem/777', tracked: false },
                    },
                  ],
                },
              },
              userErrors: [],
            },
          },
        };
      }
      if (query.includes('mutation ProductVariantsBulkUpdate')) {
        return {
          data: {
            productVariantsBulkUpdate: {
              product: { id: 'gid://shopify/Product/555' },
              productVariants: [
                {
                  id: 'gid://shopify/ProductVariant/666',
                  title: 'Default Title',
                  sku: 'EBW-200',
                  price: '299.00',
                  compareAtPrice: '349.00',
                  inventoryQuantity: 0,
                  inventoryItem: { id: 'gid://shopify/InventoryItem/777', tracked: true },
                },
              ],
              userErrors: [],
            },
          },
        };
      }
      if (query.includes('query GetLocations')) {
        return {
          data: {
            locations: {
              nodes: [
                {
                  id: 'gid://shopify/Location/999',
                  name: 'Main Warehouse',
                  isActive: true,
                  fulfillsOnlineOrders: true,
                },
              ],
            },
          },
        };
      }
      if (query.includes('mutation InventoryActivate')) {
        return {
          data: {
            inventoryActivate: {
              inventoryLevel: {
                id: 'gid://shopify/InventoryLevel/888',
                location: { id: 'gid://shopify/Location/999', name: 'Main Warehouse' },
                quantities: [{ name: 'available', quantity: 0 }],
              },
              userErrors: [],
            },
          },
        };
      }
      if (query.includes('mutation InventorySetQuantities')) {
        return {
          data: {
            inventorySetQuantities: {
              inventoryAdjustmentGroup: {
                reason: 'correction',
                changes: [{ name: 'available', delta: 40, quantityAfterChange: 40 }],
              },
              userErrors: [],
            },
          },
        };
      }
      if (query.includes('query GetProductById')) {
        return {
          data: {
            product: {
              id: 'gid://shopify/Product/555',
              handle: 'espresso-body-wash',
              title: 'Espresso Body Wash',
              description: 'Fresh wash',
              descriptionHtml: '<p>Fresh wash</p>',
              status: 'ACTIVE',
              vendor: 'mCaffeine',
              productType: 'Body Care',
              tags: ['coffee'],
              totalInventory: 40,
              updatedAt: '2026-11-27T12:05:01Z',
              variants: {
                nodes: [
                  {
                    id: 'gid://shopify/ProductVariant/666',
                    title: 'Default Title',
                    sku: 'EBW-200',
                    price: '299.00',
                    compareAtPrice: '349.00',
                    inventoryQuantity: 40,
                    inventoryItem: { id: 'gid://shopify/InventoryItem/777', tracked: true },
                  },
                ],
              },
            },
          },
        };
      }
      return { data: {} };
    };

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/products',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Espresso Body Wash',
        description: 'Fresh wash',
        vendor: 'mCaffeine',
        productType: 'Body Care',
        tags: ['coffee'],
        status: 'ACTIVE',
        price: '299.00',
        compareAtPrice: '349.00',
        sku: 'EBW-200',
        inventoryQuantity: 40,
      }),
    });

    assert.equal(res.status, 201);
    const json = res.json();
    assert.equal(json.data.id, 'gid://shopify/Product/555');
    assert.equal(json.data.totalInventory, 40);
    assert.equal(json.meta.locationId, 'gid://shopify/Location/999');
  });

  it('updates product fields, variant pricing, and location inventory via PUT /api/products/:id', async () => {
    mockResponder = ({ query }) => {
      if (query.includes('query GetProductById')) {
        return {
          data: {
            product: {
              id: 'gid://shopify/Product/555',
              handle: 'espresso-body-wash',
              title: 'Espresso Body Wash Updated',
              status: 'ACTIVE',
              tags: ['coffee'],
              totalInventory: 75,
              updatedAt: '2026-11-27T12:10:00Z',
              variants: {
                nodes: [
                  {
                    id: 'gid://shopify/ProductVariant/666',
                    title: 'Default Title',
                    sku: 'EBW-200',
                    price: '279.00',
                    compareAtPrice: '349.00',
                    inventoryQuantity: 75,
                    inventoryItem: {
                      id: 'gid://shopify/InventoryItem/777',
                      tracked: true,
                      inventoryLevels: {
                        nodes: [
                          {
                            id: 'gid://shopify/InventoryLevel/888',
                            location: { id: 'gid://shopify/Location/999', name: 'Main Warehouse' },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          },
        };
      }
      if (query.includes('mutation ProductUpdate')) {
        return {
          data: { productUpdate: { product: { id: 'gid://shopify/Product/555' }, userErrors: [] } },
        };
      }
      if (query.includes('mutation ProductVariantsBulkUpdate')) {
        return {
          data: { productVariantsBulkUpdate: { productVariants: [], userErrors: [] } },
        };
      }
      if (query.includes('mutation InventorySetQuantities')) {
        return {
          data: {
            inventorySetQuantities: {
              inventoryAdjustmentGroup: {
                reason: 'correction',
                changes: [{ name: 'available', delta: 35, quantityAfterChange: 75 }],
              },
              userErrors: [],
            },
          },
        };
      }
      return { data: {} };
    };

    const res = await invokeApp(app, {
      method: 'PUT',
      url: '/api/products/555',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Espresso Body Wash Updated',
        price: 279,
        inventoryQuantity: 75,
        locationId: 'gid://shopify/Location/999',
      }),
    });

    assert.equal(res.status, 200);
    const json = res.json();
    assert.equal(json.data.title, 'Espresso Body Wash Updated');
    assert.equal(json.meta.inventoryAdjustment.changes[0].quantityAfterChange, 75);

    const setCall = graphqlCalls.find((c) => c.query.includes('InventorySetQuantities'));
    assert.ok(setCall);
    assert.equal(setCall.variables.input.quantities[0].locationId, 'gid://shopify/Location/999');
    assert.equal(setCall.variables.input.quantities[0].quantity, 75);
    assert.ok(setCall.variables.idempotencyKey);
  });

  it('verifies webhook HMAC on raw body and enforces idempotency on duplicate deliveries', async () => {
    const rawPayload = JSON.stringify({
      id: 555,
      admin_graphql_api_id: 'gid://shopify/Product/555',
      title: 'Espresso Body Wash',
      handle: 'espresso-body-wash',
      status: 'active',
      updated_at: '2026-11-27T12:15:00Z',
      variants: [{ id: 666, price: '279.00' }],
    });

    // 1. Invalid HMAC -> 401
    const badRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/webhooks/products-update',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': 'invalid_signature',
        'X-Shopify-Webhook-Id': 'wh-1',
      },
      body: rawPayload,
    });
    assert.equal(badRes.status, 401);

    // 2. Valid HMAC -> 200, duplicate: false
    const validHmac = makeWebhookHmac(rawPayload, 'test_webhook_secret_key');
    const okRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/webhooks/products-update',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Shop-Domain': 'test-store.myshopify.com',
        'X-Shopify-Webhook-Id': 'wh-1',
        'X-Shopify-Hmac-Sha256': validHmac,
      },
      body: rawPayload,
    });
    assert.equal(okRes.status, 200);
    const okJson = okRes.json();
    assert.equal(okJson.duplicate, false);

    // 3. Duplicate delivery -> 200, duplicate: true
    const dupRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/webhooks/products-update',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Shop-Domain': 'test-store.myshopify.com',
        'X-Shopify-Webhook-Id': 'wh-1',
        'X-Shopify-Hmac-Sha256': validHmac,
      },
      body: rawPayload,
    });
    assert.equal(dupRes.status, 200);
    const dupJson = dupRes.json();
    assert.equal(dupJson.duplicate, true);

    const eventsRes = await invokeApp(app, { method: 'GET', url: '/api/webhooks/events' });
    const eventsJson = eventsRes.json();
    assert.equal(eventsJson.data.length, 1);
  });

  it('serves sanitized storefront sync data and validates App Proxy signatures', async () => {
    mockResponder = () => ({
      data: {
        products: {
          pageInfo: { hasNextPage: false, hasPreviousPage: false },
          edges: [
            {
              cursor: 'c1',
              node: {
                id: 'gid://shopify/Product/555',
                handle: 'espresso-body-wash',
                title: 'Espresso Body Wash',
                status: 'ACTIVE',
                totalInventory: 12,
                updatedAt: '2026-11-27T12:20:00Z',
                variants: {
                  nodes: [
                    {
                      id: 'gid://shopify/ProductVariant/666',
                      price: '279.00',
                      compareAtPrice: '349.00',
                      inventoryQuantity: 12,
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/storefront/products?handles=espresso-body-wash',
    });
    assert.equal(res.status, 200);
    const json = res.json();
    assert.equal(json.data[0].handle, 'espresso-body-wash');
    assert.equal(json.data[0].availableForSale, true);
    assert.equal(json.data[0].totalInventory, 12);

    const badProxy = await invokeApp(app, {
      method: 'GET',
      url: '/api/storefront/products?handles=espresso-body-wash&shop=test-store.myshopify.com&signature=badhex',
    });
    assert.equal(badProxy.status, 401);

    const sig = makeAppProxySignature(
      { handles: 'espresso-body-wash', shop: 'test-store.myshopify.com' },
      'test_app_proxy_secret'
    );
    const okProxy = await invokeApp(app, {
      method: 'GET',
      url: `/api/storefront/products?handles=espresso-body-wash&shop=test-store.myshopify.com&signature=${sig}`,
    });
    assert.equal(okProxy.status, 200);
  });

  it('retries Shopify GraphQL client on HTTP 429 and THROTTLED errors', async () => {
    let attempts = 0;
    const client = createShopifyGraphqlClient({
      config: createTestConfig({ MAX_GRAPHQL_RETRIES: '2' }),
      logger: createLogger('silent'),
      sleepImpl: async () => {},
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) {
          return {
            ok: false,
            status: 429,
            headers: new Map([['retry-after', '0.01']]),
            async json() {
              return {};
            },
          };
        }
        if (attempts === 2) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            async json() {
              return {
                errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
                extensions: {
                  cost: {
                    throttleStatus: {
                      currentlyAvailable: 10,
                      maximumAvailable: 1000,
                      restoreRate: 50,
                    },
                  },
                },
              };
            },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          async json() {
            return { data: { shop: { name: 'Test Store' } } };
          },
        };
      },
    });

    const res = await client.request('query { shop { name } }');
    assert.equal(attempts, 3);
    assert.equal(res.data.shop.name, 'Test Store');
  });
});
