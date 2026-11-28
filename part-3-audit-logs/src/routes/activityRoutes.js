import { Router } from 'express';
import { activityFilterSchema, customAppEventSchema, validateBody } from '../validation/schemas.js';

export function createActivityRoutes({ auditService }) {
  const router = Router();

  router.post('/log', (req, res, next) => {
    try {
      const payload = validateBody(customAppEventSchema, req.body);
      const activity = auditService.ingestCustomAppEvent(payload);
      res.status(201).json({
        success: true,
        data: activity,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/summary', (req, res) => {
    const summary = auditService.getSummary(req.query.storeId || undefined);
    res.status(200).json({
      success: true,
      data: summary,
    });
  });

  router.get('/export', (req, res, next) => {
    try {
      const filters = validateBody(activityFilterSchema, req.query);
      const csv = auditService.exportActivitiesCsv(filters);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="shopify-master-logs.csv"');
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.get('/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ status: 'ok' })}\n\n`);

    const unsubscribe = auditService.subscribeStream((activity) => {
      res.write(`event: activity\ndata: ${JSON.stringify(activity)}\n\n`);
    });

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  router.get('/', (req, res, next) => {
    try {
      const filters = validateBody(activityFilterSchema, req.query);
      const result = auditService.listActivities(filters);
      res.status(200).json({
        success: true,
        data: result.items,
        pagination: {
          total: result.total,
          limit: result.limit,
          offset: result.offset,
          hasMore: result.offset + result.items.length < result.total,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res) => {
    const detail = auditService.getActivityDetail(req.params.id);
    if (!detail) {
      return res.status(404).json({
        success: false,
        error: { message: `Activity "${req.params.id}" not found` },
      });
    }
    return res.status(200).json({
      success: true,
      data: detail,
    });
  });

  return router;
}
