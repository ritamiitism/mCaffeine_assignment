import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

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
    sqliteDbPath:
      env.SQLITE_DB_PATH !== undefined
        ? env.SQLITE_DB_PATH
        : path.resolve(__dirname, '../../data/master-logs.db'),
    encryptionKey: (env.ENCRYPTION_KEY || 'dev_only_master_logs_encryption_key_change_me').trim(),
    shopifyWebhookSecret: (env.SHOPIFY_WEBHOOK_SECRET || '').trim(),
    shopifyApiVersion: (env.SHOPIFY_API_VERSION || '2026-01').trim(),
    ciWebhookSecret: (env.CI_WEBHOOK_SECRET || '').trim(),
    customAppIngestKey: (env.CUSTOM_APP_INGEST_KEY || '').trim(),
    allowedOrigins,
    queueMaxRetries: env.QUEUE_MAX_RETRIES !== undefined ? Number(env.QUEUE_MAX_RETRIES) : 3,
  };
}
