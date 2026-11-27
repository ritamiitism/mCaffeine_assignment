import { Router } from 'express';
import { connectStoreSchema, validateBody } from '../validation/schemas.js';

export function createStoreRoutes({ auditService }) {
  const router = Router();

  router.get('/', (req, res) => {
    const stores = auditService.listStores();
    res.status(200).json({
      success: true,
      data: stores,
      meta: { count: stores.length },
    });
  });

  router.post('/connect', (req, res, next) => {
    try {
      const payload = validateBody(connectStoreSchema, req.body);
      const store = auditService.connectStore({
        storeName: payload.store_name,
        shopDomain: payload.shop_domain,
        accessToken: payload.access_token,
        webhookSecret: payload.webhook_secret,
        apiVersion: payload.api_version,
      });
      res.status(201).json({
        success: true,
        data: store,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/sync-events', async (req, res, next) => {
    try {
      const result = await auditService.syncShopifyEventsForStore(req.params.id);
      res.status(200).json({
        success: true,
        data: result.items,
        meta: { syncedCount: result.syncedCount },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
