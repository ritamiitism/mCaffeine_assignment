import crypto from 'node:crypto';
import { UnauthorizedError } from '../utils/errors.js';

/**
 * Verifies Shopify App Proxy HMAC-SHA256 query signature when `signature` is present.
 * Allows direct local/CORS development calls when no Shopify App Proxy signature is supplied.
 */
export function createVerifyAppProxy(config) {
  return function verifyAppProxy(req, res, next) {
    const signature = req.query?.signature;
    if (!signature) {
      return next();
    }

    if (!config.appSecret) {
      return next(new UnauthorizedError('App secret is not configured for App Proxy verification'));
    }

    const params = [];
    for (const [key, val] of Object.entries(req.query)) {
      if (key === 'signature') continue;
      const serialized = Array.isArray(val) ? val.join(',') : String(val ?? '');
      params.push(`${key}=${serialized}`);
    }
    params.sort();

    const message = params.join('');
    const computed = crypto
      .createHmac('sha256', config.appSecret)
      .update(message, 'utf8')
      .digest('hex');

    const providedBuf = Buffer.from(String(signature), 'utf8');
    const computedBuf = Buffer.from(computed, 'utf8');

    if (
      providedBuf.length !== computedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, computedBuf)
    ) {
      return next(new UnauthorizedError('Invalid Shopify App Proxy signature'));
    }

    return next();
  };
}
