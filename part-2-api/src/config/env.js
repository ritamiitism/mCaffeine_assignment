import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Loads and validates runtime configuration from environment variables.
 * Never logs or exposes raw secrets.
 */
export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };

  const shopDomain = (env.SHOPIFY_SHOP_DOMAIN || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

  const allowedOrigins = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const rawDefaultLocation = (env.SHOPIFY_DEFAULT_LOCATION_ID || '').trim();
  const defaultLocationId =
    rawDefaultLocation === 'gid://shopify/Location/1234567890' ||
    rawDefaultLocation.startsWith('replace_')
      ? ''
      : rawDefaultLocation;

  return {
    port: Number(env.PORT) || 4000,
    nodeEnv: env.NODE_ENV || 'development',
    logLevel: env.LOG_LEVEL || 'info',
    shopDomain,
    adminAccessToken: (env.SHOPIFY_ADMIN_ACCESS_TOKEN || '').trim(),
    apiVersion: (env.SHOPIFY_API_VERSION || '2026-01').trim(),
    webhookSecret: (env.SHOPIFY_WEBHOOK_SECRET || '').trim(),
    appSecret: (env.SHOPIFY_APP_SECRET || env.SHOPIFY_WEBHOOK_SECRET || '').trim(),
    defaultLocationId,
    allowedOrigins,
    webhookStorePath:
      env.WEBHOOK_STORE_PATH !== undefined
        ? env.WEBHOOK_STORE_PATH
        : path.resolve(__dirname, '../../data/webhook-events.json'),
    readCacheTtlMs: env.READ_CACHE_TTL_MS !== undefined ? Number(env.READ_CACHE_TTL_MS) : 15000,
    maxGraphqlRetries: env.MAX_GRAPHQL_RETRIES !== undefined ? Number(env.MAX_GRAPHQL_RETRIES) : 3,
  };
}

/**
 * Verifies required Shopify credentials are present before outbound API calls.
 */
export function assertShopifyConfig(config) {
  const missing = [];
  if (!config.shopDomain) missing.push('SHOPIFY_SHOP_DOMAIN');
  if (!config.adminAccessToken) missing.push('SHOPIFY_ADMIN_ACCESS_TOKEN');

  if (missing.length > 0) {
    const err = new Error(`Missing required Shopify environment variables: ${missing.join(', ')}`);
    err.statusCode = 500;
    err.code = 'MISSING_SHOPIFY_CONFIG';
    throw err;
  }
}
