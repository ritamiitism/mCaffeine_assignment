import { Router } from 'express';
import {
  createProductSchema,
  listProductsQuerySchema,
  updateProductSchema,
  validateWithSchema,
} from '../validation/schemas.js';

export function createProductRoutes({ productService }) {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const query = validateWithSchema(listProductsQuerySchema, req.query);
      const result = await productService.listProducts(query);
      res.status(200).json({
        success: true,
        data: result.items,
        pagination: result.pageInfo,
        meta: {
          count: result.items.length,
          cacheHit: result.cacheHit,
          rateLimit: result.rateLimit,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const payload = validateWithSchema(createProductSchema, req.body);
      const result = await productService.createProduct(payload);
      res.status(201).json({
        success: true,
        data: result.product,
        meta: {
          locationId: result.locationId,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.put('/:id', async (req, res, next) => {
    try {
      const payload = validateWithSchema(updateProductSchema, req.body);
      const result = await productService.updateProduct(req.params.id, payload);
      res.status(200).json({
        success: true,
        data: result.product,
        meta: {
          locationId: result.locationId,
          inventoryAdjustment: result.inventoryAdjustment,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
