import {
  RateLimitError,
  UnauthorizedError,
  UnprocessableEntityError,
  UpstreamShopifyError,
} from '../utils/errors.js';
import { assertShopifyConfig } from '../config/env.js';

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Computes retry delay from Retry-After header, Shopify GraphQL throttleStatus,
 * or exponential backoff with small jitter.
 */
function computeBackoffMs(attempt, retryAfterHeader, throttleStatus) {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (!Number.isNaN(seconds) && seconds > 0) {
      return Math.ceil(seconds * 1000);
    }
  }

  if (throttleStatus && typeof throttleStatus.currentlyAvailable === 'number') {
    const restoreRate = throttleStatus.restoreRate || 50;
    const deficit = Math.max(50, (throttleStatus.maximumAvailable || 1000) * 0.1);
    return Math.ceil((deficit / restoreRate) * 1000);
  }

  const base = 300 * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 100);
  return base + jitter;
}

/**
 * Creates a resilient Shopify Admin GraphQL client with rate-limit/retry handling.
 */
export function createShopifyGraphqlClient({
  config,
  logger,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
}) {
  const maxRetries = Math.max(0, config.maxGraphqlRetries ?? 3);

  async function request(query, variables = {}, { timeoutMs = 15000 } = {}) {
    assertShopifyConfig(config);

    const endpoint = `https://${config.shopDomain}/admin/api/${config.apiVersion}/graphql.json`;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Shopify-Access-Token': config.adminAccessToken,
          },
          body: JSON.stringify({ query, variables }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (response.status === 401 || response.status === 403) {
          throw new UnauthorizedError(
            `Shopify Admin API authentication failed (HTTP ${response.status})`
          );
        }

        if (response.status === 429 || response.status >= 500) {
          const retryAfter = response.headers?.get?.('retry-after');
          const waitMs = computeBackoffMs(attempt, retryAfter, null);

          if (attempt < maxRetries) {
            logger?.warn('Transient Shopify HTTP error; retrying', {
              status: response.status,
              attempt: attempt + 1,
              waitMs,
            });
            await sleepImpl(waitMs);
            continue;
          }

          if (response.status === 429) {
            throw new RateLimitError('Shopify Admin API rate limit exceeded', waitMs);
          }
          throw new UpstreamShopifyError(
            `Shopify Admin API returned HTTP ${response.status} after ${maxRetries + 1} attempts`
          );
        }

        let json;
        try {
          json = await response.json();
        } catch (parseErr) {
          throw new UpstreamShopifyError('Invalid JSON response from Shopify Admin API', {
            status: response.status,
            cause: parseErr.message,
          });
        }

        if (!response.ok) {
          throw new UpstreamShopifyError(`Shopify Admin API HTTP ${response.status}`, json);
        }

        if (Array.isArray(json.errors) && json.errors.length > 0) {
          const isThrottled = json.errors.some(
            (err) => err?.extensions?.code === 'THROTTLED'
          );

          if (isThrottled && attempt < maxRetries) {
            const throttleStatus = json.extensions?.cost?.throttleStatus;
            const waitMs = computeBackoffMs(attempt, null, throttleStatus);
            logger?.warn('Shopify GraphQL query throttled; backing off', {
              attempt: attempt + 1,
              waitMs,
              throttleStatus,
            });
            await sleepImpl(waitMs);
            continue;
          }

          if (isThrottled) {
            throw new RateLimitError('Shopify GraphQL API throttled after retries');
          }

          throw new UpstreamShopifyError('Shopify GraphQL execution returned errors', json.errors);
        }

        return {
          data: json.data,
          extensions: json.extensions,
        };
      } catch (err) {
        clearTimeout(timeoutId);

        if (
          err instanceof UnauthorizedError ||
          err instanceof RateLimitError ||
          err instanceof UpstreamShopifyError
        ) {
          throw err;
        }

        if (attempt < maxRetries) {
          const waitMs = computeBackoffMs(attempt, null, null);
          logger?.warn('Network failure calling Shopify Admin API; retrying', {
            attempt: attempt + 1,
            waitMs,
            error: err.message,
          });
          await sleepImpl(waitMs);
          continue;
        }

        throw new UpstreamShopifyError('Network error communicating with Shopify Admin API', {
          cause: err.message,
        });
      }
    }

    throw new UpstreamShopifyError('Exhausted Shopify GraphQL retry attempts');
  }

  return { request };
}

/**
 * Throws 422 UnprocessableEntityError when Shopify mutation userErrors is non-empty.
 */
export function assertNoUserErrors(mutationResult, operationName) {
  const userErrors = mutationResult?.userErrors;
  if (Array.isArray(userErrors) && userErrors.length > 0) {
    throw new UnprocessableEntityError(
      `${operationName} rejected by Shopify: ${userErrors.map((e) => e.message).join('; ')}`,
      userErrors
    );
  }
}
