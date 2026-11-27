import { AppError } from '../utils/errors.js';

export function createErrorHandler(logger) {
  return function errorHandler(err, req, res, _next) {
    const statusCode = err instanceof AppError ? err.statusCode : err.statusCode || 500;
    const code = err instanceof AppError ? err.code : err.code || 'INTERNAL_ERROR';

    if (statusCode >= 500) {
      logger?.error('Unhandled server error', {
        path: req.originalUrl,
        method: req.method,
        code,
        error: err.message,
      });
    } else {
      logger?.warn('Request error', {
        path: req.originalUrl,
        method: req.method,
        statusCode,
        code,
        error: err.message,
      });
    }

    res.status(statusCode).json({
      success: false,
      error: {
        code,
        message: err.message || 'An unexpected error occurred',
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
  };
}
