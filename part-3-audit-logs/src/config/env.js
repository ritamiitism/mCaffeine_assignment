import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const packageRoot = path.resolve(__dirname, '../..');

function resolveDbPath(rawPath) {
  if (rawPath === undefined) {
    return path.resolve(packageRoot, 'data/master-logs.db');
  }
  const trimmed = String(rawPath).trim();
  if (!trimmed || trimmed === ':memory:') return trimmed || ':memory:';
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(packageRoot, trimmed);
}

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };

  const allowedOrigins = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    port: Number(env.PORT) || 4100,
    nodeEnv: env.NODE_ENV || 'development',
    logLevel: env.LOG_LEVEL || 'info',
    sqliteDbPath: resolveDbPath(env.SQLITE_DB_PATH),
    encryptionKey: (env.ENCRYPTION_KEY || 'dev_only_master_logs_encryption_key_change_me').trim(),
    shopifyWebhookSecret: (env.SHOPIFY_WEBHOOK_SECRET || '').trim(),
    shopifyApiVersion: (env.SHOPIFY_API_VERSION || '2026-01').trim(),
    ciWebhookSecret: (env.CI_WEBHOOK_SECRET || '').trim(),
    customAppIngestKey: (env.CUSTOM_APP_INGEST_KEY || '').trim(),
    allowedOrigins,
    queueMaxRetries: env.QUEUE_MAX_RETRIES !== undefined ? Number(env.QUEUE_MAX_RETRIES) : 3,
  };
}
