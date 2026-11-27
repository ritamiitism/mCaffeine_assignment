import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { loadConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { createDatabase } from './db/database.js';
import { createAuditRepository } from './storage/auditRepository.js';
import { createProcessingQueue } from './services/queueService.js';
import { createShopifyEventsClient } from './services/shopifyEventsClient.js';
import { createAuditService } from './services/auditService.js';
import { createStoreRoutes } from './routes/storeRoutes.js';
import { createWebhookRoutes } from './routes/webhookRoutes.js';
import { createActivityRoutes } from './routes/activityRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp(dependencies = {}) {
  const config = dependencies.config || loadConfig();
  const logger = dependencies.logger || createLogger(config.logLevel);
  const db = dependencies.db || createDatabase(config.sqliteDbPath);
  const repository = dependencies.repository || createAuditRepository(db);
  const eventsClient =
    dependencies.eventsClient ||
    createShopifyEventsClient({
      fetchImpl: dependencies.fetchImpl,
      apiVersion: config.shopifyApiVersion,
    });

  const queue =
    dependencies.queue ||
    createProcessingQueue({
      maxRetries: config.queueMaxRetries,
      logger,
      onDeadLetter: (meta) => repository.insertDeadLetter(meta),
    });

  const auditService =
    dependencies.auditService ||
    createAuditService({
      repository,
      queue,
      eventsClient,
      config,
      logger,
    });

  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || config.allowedOrigins.length === 0 || config.allowedOrigins.includes(origin)) {
          return cb(null, true);
        }
        return cb(new Error(`Origin ${origin} not allowed`));
      },
    })
  );

  app.get('/health', (req, res) => {
    res.status(200).json({
      success: true,
      service: 'shopify-centralized-master-logs',
      timezoneDisplay: 'Asia/Kolkata (IST)',
      apiVersion: config.shopifyApiVersion,
      timestamp: new Date().toISOString(),
    });
  });

  // Raw-body webhook endpoints mounted before express.json()
  app.use('/api/webhooks', createWebhookRoutes({ auditService, config }));

  app.use(express.json({ limit: '1mb' }));

  app.use('/api/stores', createStoreRoutes({ auditService }));
  app.use('/api/activities', createActivityRoutes({ auditService }));

  app.get('/api/dlq', (req, res) => {
    const items = auditService.listDeadLetters();
    res.status(200).json({ success: true, data: items, meta: { count: items.length } });
  });

  app.post('/api/dlq/:id/replay', async (req, res, next) => {
    try {
      const activity = await auditService.replayDeadLetter(req.params.id);
      res.status(200).json({ success: true, data: activity });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/demo/seed', async (req, res, next) => {
    try {
      const seeded = await auditService.seedDemoData();
      res.status(201).json({ success: true, data: seeded });
    } catch (err) {
      next(err);
    }
  });

  // Serve Master Logs Dashboard UI
  app.use(express.static(path.resolve(__dirname, '../public')));

  app.use((err, req, res, _next) => {
    const statusCode = err.statusCode || 500;
    if (statusCode >= 500) {
      logger?.error('Unhandled error', { path: req.originalUrl, error: err.message });
    }
    res.status(statusCode).json({
      success: false,
      error: {
        message: err.message || 'Internal server error',
        ...(err.details ? { details: err.details } : {}),
      },
    });
  });

  return { app, db, config, auditService, repository };
}
