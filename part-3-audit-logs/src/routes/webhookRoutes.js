import crypto from 'node:crypto';
import express, { Router } from 'express';
import { verifyGitHubSignature, verifyShopifyWebhookHmac } from '../utils/crypto.js';
import { ciDeploySchema, customAppEventSchema, validateBody } from '../validation/schemas.js';

export function createWebhookRoutes({ auditService, config }) {
  const router = Router();

  router.post(
    '/shopify',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req, res, next) => {
      try {
        const shopDomain = req.get('X-Shopify-Shop-Domain');
        const topic = req.get('X-Shopify-Topic');
        const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
        const rawBody = Buffer.isBuffer(req.body) ? req.body : null;

        if (!shopDomain || !topic) {
          return res.status(400).json({
            success: false,
            error: { message: 'Missing X-Shopify-Shop-Domain or X-Shopify-Topic header' },
          });
        }

        if (!rawBody) {
          return res.status(400).json({
            success: false,
            error: { message: 'Raw JSON body buffer required for HMAC verification' },
          });
        }

        const secret = auditService.getStoreWebhookSecret(shopDomain);
        if (!secret || !verifyShopifyWebhookHmac(rawBody, hmacHeader, secret)) {
          return res.status(401).json({
            success: false,
            error: { message: 'Invalid or missing Shopify webhook HMAC signature' },
          });
        }

        let payload;
        try {
          payload = JSON.parse(rawBody.toString('utf8'));
        } catch {
          return res.status(400).json({
            success: false,
            error: { message: 'Malformed JSON payload' },
          });
        }

        const deliveryId =
          req.get('X-Shopify-Webhook-Id') ||
          req.get('X-Shopify-Event-Id') ||
          crypto.createHash('sha256').update(rawBody).digest('hex');

        const result = await auditService.ingestShopifyWebhook({
          shopDomain,
          topic,
          deliveryId,
          payload,
        });

        const statusCode = result.deadLettered ? 202 : 200;
        return res.status(statusCode).json({
          success: true,
          ...result,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  router.post(
    '/ci-deploy',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req, res, next) => {
      try {
        const rawBody = Buffer.isBuffer(req.body) ? req.body : null;
        if (!rawBody) {
          return res.status(400).json({
            success: false,
            error: { message: 'JSON body is required' },
          });
        }

        if (config.ciWebhookSecret) {
          const sigHeader = req.get('X-Hub-Signature-256');
          const tokenHeader = req.get('X-CI-Secret');
          const sigValid = sigHeader
            ? verifyGitHubSignature(rawBody, sigHeader, config.ciWebhookSecret)
            : false;
          const tokenValid = tokenHeader === config.ciWebhookSecret;

          if (!sigValid && !tokenValid) {
            return res.status(401).json({
              success: false,
              error: { message: 'Invalid CI/CD webhook signature or secret' },
            });
          }
        }

        const parsed = JSON.parse(rawBody.toString('utf8'));
        const payload = validateBody(ciDeploySchema, parsed);
        const activity = auditService.ingestCiDeployEvent(payload);

        return res.status(201).json({
          success: true,
          data: activity,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  router.post('/custom-app', express.json({ limit: '512kb' }), (req, res, next) => {
    try {
      if (config.customAppIngestKey) {
        const provided = req.get('X-Custom-Ingest-Key');
        if (provided !== config.customAppIngestKey) {
          return res.status(401).json({
            success: false,
            error: { message: 'Invalid X-Custom-Ingest-Key' },
          });
        }
      }

      const payload = validateBody(customAppEventSchema, req.body);
      const activity = auditService.ingestCustomAppEvent(payload);

      return res.status(201).json({
        success: true,
        data: activity,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
