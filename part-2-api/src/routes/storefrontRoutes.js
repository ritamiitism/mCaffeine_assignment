import { Router } from 'express';
import { storefrontQuerySchema, validateWithSchema } from '../validation/schemas.js';

/**
 * Storefront-safe read endpoint connecting Part 1 theme frontend to Part 2 backend.
 * Works both directly over CORS (local dev) and through Shopify App Proxy (/apps/...).
 * Never returns Admin tokens, internal costs, or raw webhook secrets.
 */
export function createStorefrontRoutes({ productService, webhookStore, verifyAppProxy }) {
  const router = Router();

  router.get('/products', verifyAppProxy, async (req, res, next) => {
    try {
      const { handles, limit } = validateWithSchema(storefrontQuerySchema, req.query);
      const result = handles.length
        ? await productService.getProductsByHandles(handles)
        : await productService.listProducts({ limit, status: 'ACTIVE' });

      const webhookMap = await webhookStore.getLatestByProductIdMap();

      const sanitized = result.items.map((product) => {
        const primaryVariant = product.variants[0] || {};
        const lastWebhook = webhookMap.get(product.numericId);
        const totalInventory =
          typeof product.totalInventory === 'number'
            ? product.totalInventory
            : primaryVariant.inventoryQuantity ?? null;

        return {
          id: product.numericId,
          gid: product.id,
          handle: product.handle,
          title: product.title,
          status: product.status,
          price: primaryVariant.price || null,
          compareAtPrice: primaryVariant.compareAtPrice || null,
          availableForSale:
            product.status === 'ACTIVE' &&
            (totalInventory === null || totalInventory > 0),
          totalInventory,
          updatedAt: product.updatedAt,
          lastWebhookUpdatedAt: lastWebhook?.receivedAt || null,
        };
      });

      res.set('Cache-Control', 'public, max-age=15');
      res.status(200).json({
        success: true,
        data: sanitized,
        meta: {
          count: sanitized.length,
          syncedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
