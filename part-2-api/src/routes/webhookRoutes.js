import express, { Router } from 'express';

export function createWebhookRoutes({ webhookService, verifyShopifyWebhook }) {
  const router = Router();

  // Mount raw body parser before HMAC verification so signature checks use exact bytes
  router.post(
    '/products-update',
    express.raw({ type: 'application/json', limit: '2mb' }),
    verifyShopifyWebhook,
    async (req, res, next) => {
      try {
        const result = await webhookService.handleProductUpdate({
          headers: req.headers,
          rawBody: req.rawBody,
          body: req.body,
        });

        res.status(200).json({
          success: true,
          duplicate: result.duplicate,
          event: result.event,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/events', async (req, res, next) => {
    try {
      const events = await webhookService.listWebhookEvents({
        limit: req.query.limit,
        productId: req.query.productId,
      });
      res.status(200).json({
        success: true,
        data: events,
        meta: { count: events.length },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
