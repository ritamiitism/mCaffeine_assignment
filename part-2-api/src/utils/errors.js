export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = undefined) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message, details = undefined) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(message, details = undefined) {
    super(message, 422, 'SHOPIFY_USER_ERROR', details);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Shopify API rate limit exceeded', retryAfterMs = undefined) {
    super(message, 429, 'RATE_LIMITED', { retryAfterMs });
  }
}

export class UpstreamShopifyError extends AppError {
  constructor(message = 'Shopify API request failed', details = undefined) {
    super(message, 502, 'UPSTREAM_SHOPIFY_ERROR', details);
  }
}
