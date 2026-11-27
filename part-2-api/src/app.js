import express from 'express';
import cors from 'cors';
import { loadConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { createShopifyGraphqlClient } from './clients/shopifyGraphqlClient.js';
import { createWebhookStore } from './storage/webhookStore.js';
import { createProductService } from './services/productService.js';
import { createWebhookService } from './services/webhookService.js';
import { createVerifyShopifyWebhook } from './middleware/verifyShopifyWebhook.js';
import { createVerifyAppProxy } from './middleware/verifyAppProxy.js';
import { createErrorHandler } from './middleware/errorHandler.js';
import { createProductRoutes } from './routes/productRoutes.js';
import { createWebhookRoutes } from './routes/webhookRoutes.js';
import { createStorefrontRoutes } from './routes/storefrontRoutes.js';
import { NotFoundError } from './utils/errors.js';

export function createApp(dependencies = {}) {
  const config = dependencies.config || loadConfig();
  const logger = dependencies.logger || createLogger(config.logLevel);
  const graphqlClient =
    dependencies.graphqlClient ||
    createShopifyGraphqlClient({
      config,
      logger,
      fetchImpl: dependencies.fetchImpl,
      sleepImpl: dependencies.sleepImpl,
    });
  const webhookStore =
    dependencies.webhookStore || createWebhookStore(config.webhookStorePath);
  const productService =
    dependencies.productService ||
    createProductService({ graphqlClient, config, logger });
  const webhookService =
    dependencies.webhookService ||
    createWebhookService({ webhookStore, productService, logger });

  const verifyShopifyWebhook = createVerifyShopifyWebhook(config);
  const verifyAppProxy = createVerifyAppProxy(config);

  const app = express();
  app.disable('x-powered-by');

  const corsOptions = {
    origin(origin, callback) {
      if (!origin || config.allowedOrigins.length === 0) {
        return callback(null, true);
      }
      if (config.allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
  };

  app.use(cors(corsOptions));

  // Health check (never exposes credentials)
  app.get('/health', (req, res) => {
    res.status(200).json({
      success: true,
      service: 'shopify-product-management-api',
      apiVersion: config.apiVersion,
      shopConfigured: Boolean(config.shopDomain && config.adminAccessToken),
      webhookSecretConfigured: Boolean(config.webhookSecret),
      timestamp: new Date().toISOString(),
    });
  });

  // Webhooks must be mounted BEFORE express.json() so raw Buffer bytes remain untouched for HMAC verification
  app.use('/api/webhooks', createWebhookRoutes({ webhookService, verifyShopifyWebhook }));

  app.use(express.json({ limit: '1mb' }));

  app.use('/api/products', createProductRoutes({ productService }));
  app.use(
    '/api/storefront',
    createStorefrontRoutes({ productService, webhookStore, verifyAppProxy })
  );

  app.use((req, res, next) => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
  });

  app.use(createErrorHandler(logger));

  return { app, config, logger, productService, webhookService, webhookStore };
}
