import crypto from 'node:crypto';
import { productUpdateWebhookSchema, validateWithSchema } from '../validation/schemas.js';

export function createWebhookService({ webhookStore, productService, logger }) {
  return {
    async handleProductUpdate({ headers, rawBody, body }) {
      const payload = validateWithSchema(productUpdateWebhookSchema, body);

      const shopDomain = headers['x-shopify-shop-domain'] || 'unknown-shop';
      const topic = headers['x-shopify-topic'] || 'products/update';
      const webhookId = headers['x-shopify-webhook-id'] || headers['x-shopify-event-id'];

      // Fallback deterministic digest if Shopify delivery header is absent in manual tests
      const idempotencyKey =
        webhookId ||
        crypto
          .createHash('sha256')
          .update(rawBody || JSON.stringify(payload))
          .digest('hex');

      const numericProductId = String(payload.id);
      const productId =
        payload.admin_graphql_api_id || `gid://shopify/Product/${numericProductId}`;

      const record = {
        idempotencyKey,
        webhookId: webhookId || null,
        topic,
        shopDomain,
        productId,
        numericProductId,
        handle: payload.handle || null,
        title: payload.title || null,
        status: payload.status ? String(payload.status).toUpperCase() : null,
        vendor: payload.vendor || null,
        variantCount: Array.isArray(payload.variants) ? payload.variants.length : 0,
        productUpdatedAt: payload.updated_at || null,
        receivedAt: new Date().toISOString(),
      };

      const { duplicate, event } = await webhookStore.recordEvent(record);

      if (duplicate) {
        logger?.info('Duplicate webhook ignored (idempotent)', {
          idempotencyKey,
          topic,
          productId,
        });
        return { duplicate: true, event };
      }

      // Invalidate read cache so subsequent GET /api/products & storefront sync return fresh data
      productService?.invalidateCache?.();

      logger?.info('Recorded products/update webhook event', {
        idempotencyKey,
        topic,
        shopDomain,
        productId,
      });

      return { duplicate: false, event };
    },

    async listWebhookEvents(query) {
      return webhookStore.listEvents(query);
    },
  };
}
