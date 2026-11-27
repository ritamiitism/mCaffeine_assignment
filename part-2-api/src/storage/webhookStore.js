import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Lightweight atomic JSON store for webhook deliveries and idempotency keys.
 * Supports both persistent file storage and in-memory mode (filePath = null).
 */
export function createWebhookStore(filePath = './data/webhook-events.json') {
  let initialized = false;
  const processedIds = new Set();
  const events = [];

  async function ensureLoaded() {
    if (initialized) return;
    initialized = true;
    if (!filePath) return;

    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.events)) {
        for (const evt of parsed.events) {
          events.push(evt);
          if (evt.idempotencyKey) processedIds.add(evt.idempotencyKey);
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async function persist() {
    if (!filePath) return;
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify({ events }, null, 2), 'utf8');
    await fs.rename(tmpPath, filePath);
  }

  return {
    async hasProcessed(idempotencyKey) {
      await ensureLoaded();
      return processedIds.has(idempotencyKey);
    },

    async recordEvent(eventRecord) {
      await ensureLoaded();
      if (processedIds.has(eventRecord.idempotencyKey)) {
        return { duplicate: true, event: events.find((e) => e.idempotencyKey === eventRecord.idempotencyKey) };
      }

      processedIds.add(eventRecord.idempotencyKey);
      events.unshift(eventRecord);
      // Cap stored history at 500 recent deliveries in prototype store
      if (events.length > 500) {
        events.length = 500;
      }

      await persist();
      return { duplicate: false, event: eventRecord };
    },

    async listEvents({ limit = 50, productId } = {}) {
      await ensureLoaded();
      let filtered = events;
      if (productId) {
        const normalized = String(productId).replace(/^gid:\/\/shopify\/Product\//, '');
        filtered = events.filter(
          (e) =>
            String(e.productId) === String(productId) ||
            String(e.numericProductId) === normalized
        );
      }
      return filtered.slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
    },

    async getLatestByProductIdMap() {
      await ensureLoaded();
      const map = new Map();
      for (const evt of events) {
        if (evt.numericProductId && !map.has(evt.numericProductId)) {
          map.set(evt.numericProductId, evt);
        }
      }
      return map;
    },
  };
}
