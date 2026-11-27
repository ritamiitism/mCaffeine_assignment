import crypto from 'node:crypto';
import { UnauthorizedError, ValidationError } from '../utils/errors.js';

/**
 * Verifies Shopify Webhook HMAC-SHA256 against the exact raw request Buffer.
 * Must be paired with express.raw({ type: 'application/json' }) on the webhook route.
 */
export function createVerifyShopifyWebhook(config) {
  return function verifyShopifyWebhook(req, res, next) {
    if (!config.webhookSecret) {
      return next(new UnauthorizedError('Webhook signing secret is not configured'));
    }

    const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
    if (!hmacHeader) {
      return next(new UnauthorizedError('Missing X-Shopify-Hmac-Sha256 header'));
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : null;

    if (!rawBody) {
      return next(new ValidationError('Raw request body buffer is required for HMAC verification'));
    }

    const computedDigest = crypto
      .createHmac('sha256', config.webhookSecret)
      .update(rawBody)
      .digest('base64');

    const providedBuf = Buffer.from(hmacHeader, 'utf8');
    const computedBuf = Buffer.from(computedDigest, 'utf8');

    if (
      providedBuf.length !== computedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, computedBuf)
    ) {
      return next(new UnauthorizedError('Invalid Shopify webhook HMAC signature'));
    }

    try {
      req.rawBody = rawBody;
      req.body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return next(new ValidationError('Invalid JSON in webhook payload'));
    }

    return next();
  };
}
