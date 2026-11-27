import { z } from 'zod';
import { ValidationError } from '../utils/errors.js';

const productStatusEnum = z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED', 'UNLISTED']);

const moneyValue = z.union([z.number().nonnegative(), z.string().trim().min(1)]).transform((val) => {
  const num = Number(val);
  if (Number.isNaN(num) || num < 0) {
    throw new Error('Must be a non-negative monetary value');
  }
  return num.toFixed(2);
});

const optionalMoneyOrNull = z.union([moneyValue, z.null()]).optional();

const tagsField = z
  .union([
    z.array(z.string().trim().min(1)),
    z.string().transform((s) =>
      s
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    ),
  ])
  .optional();

export const listProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  cursor: z.string().trim().min(1).optional(),
  status: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(productStatusEnum)
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

const variantInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  price: moneyValue.optional(),
  compareAtPrice: optionalMoneyOrNull,
  sku: z.string().trim().max(100).optional(),
  inventoryQuantity: z.coerce.number().int().min(0).optional(),
  optionValues: z
    .array(
      z.object({
        optionName: z.string().trim().min(1),
        name: z.string().trim().min(1),
      })
    )
    .optional(),
});

export const createProductSchema = z.object({
  title: z.string().trim().min(1, 'Product title is required').max(255),
  description: z.string().optional(),
  descriptionHtml: z.string().optional(),
  vendor: z.string().trim().max(255).optional(),
  productType: z.string().trim().max(255).optional(),
  tags: tagsField,
  status: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(productStatusEnum)
    .default('DRAFT'),
  price: moneyValue.optional(),
  compareAtPrice: optionalMoneyOrNull,
  sku: z.string().trim().max(100).optional(),
  inventoryQuantity: z.coerce.number().int().min(0).optional(),
  locationId: z.string().trim().min(1).optional(),
  productOptions: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        values: z.array(z.string().trim().min(1)).min(1),
      })
    )
    .optional(),
  variants: z.array(variantInputSchema).min(1).optional(),
});

export const updateProductSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().optional(),
    descriptionHtml: z.string().optional(),
    vendor: z.string().trim().max(255).optional(),
    productType: z.string().trim().max(255).optional(),
    tags: tagsField,
    status: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(productStatusEnum)
      .optional(),
    variantId: z.string().trim().min(1).optional(),
    price: moneyValue.optional(),
    compareAtPrice: optionalMoneyOrNull,
    sku: z.string().trim().max(100).optional(),
    variants: z.array(variantInputSchema).min(1).optional(),
    inventoryQuantity: z.coerce.number().int().min(0).optional(),
    inventoryDelta: z.coerce.number().int().optional(),
    inventoryItemId: z.string().trim().min(1).optional(),
    locationId: z.string().trim().min(1).optional(),
    changeFromQuantity: z.coerce.number().int().nullable().optional(),
    reason: z
      .enum([
        'correction',
        'cycle_count_available',
        'damaged',
        'other',
        'promotion',
        'received',
        'reservation_created',
        'reservation_deleted',
        'restock',
        'shrinkage',
      ])
      .default('correction'),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.descriptionHtml !== undefined ||
      data.vendor !== undefined ||
      data.productType !== undefined ||
      data.tags !== undefined ||
      data.status !== undefined ||
      data.price !== undefined ||
      data.compareAtPrice !== undefined ||
      data.sku !== undefined ||
      data.variants !== undefined ||
      data.inventoryQuantity !== undefined ||
      data.inventoryDelta !== undefined,
    { message: 'At least one updatable product, variant, or inventory field must be provided' }
  );

export const storefrontQuerySchema = z.object({
  handles: z
    .string()
    .trim()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((h) => h.trim())
            .filter(Boolean)
            .slice(0, 24)
        : []
    ),
  limit: z.coerce.number().int().min(1).max(24).default(12),
});

export const productUpdateWebhookSchema = z.object({
  id: z.union([z.number(), z.string().min(1)]),
  admin_graphql_api_id: z.string().optional(),
  title: z.string().optional(),
  handle: z.string().optional(),
  status: z.string().optional(),
  vendor: z.string().optional(),
  product_type: z.string().optional(),
  updated_at: z.string().optional(),
  variants: z.array(z.record(z.any())).optional(),
});

export function validateWithSchema(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new ValidationError('Request validation failed', issues);
  }
  return result.data;
}
