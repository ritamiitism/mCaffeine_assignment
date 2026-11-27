import { z } from 'zod';

export const connectStoreSchema = z.object({
  store_name: z.string().trim().min(1).max(120).optional(),
  shop_domain: z.string().trim().min(3, 'shop_domain is required').max(255),
  access_token: z.string().trim().min(1).optional(),
  webhook_secret: z.string().trim().min(1).optional(),
  api_version: z.string().trim().default('2026-01'),
});

export const ciDeploySchema = z.object({
  shop_domain: z.string().trim().min(3),
  store_name: z.string().trim().optional(),
  provider: z.string().trim().default('GitHub Actions'),
  repository: z.string().trim().optional(),
  branch: z.string().trim().min(1),
  commit_sha: z.string().trim().min(6),
  previous_commit_sha: z.string().trim().optional(),
  author_name: z.string().trim().min(1),
  author_email: z.string().trim().optional(),
  author_username: z.string().trim().optional(),
  theme_id: z.union([z.string(), z.number()]).optional(),
  theme_name: z.string().trim().optional(),
  commit_message: z.string().trim().optional(),
  files_changed: z.array(z.string()).optional(),
  deployed_at: z.string().trim().optional(),
  delivery_id: z.string().trim().optional(),
  action: z.string().trim().optional(),
  deployment_url: z.string().trim().optional(),
});

export const customAppEventSchema = z.object({
  shop_domain: z.string().trim().min(3),
  event_id: z.string().trim().optional(),
  category: z.string().trim().min(1),
  resource_type: z.string().trim().min(1),
  resource_id: z.union([z.string(), z.number()]).optional(),
  resource_name: z.string().trim().optional(),
  action: z.string().trim().min(1),
  description: z.string().trim().min(1),
  actor_id: z.string().trim().optional(),
  actor_name: z.string().trim().min(1),
  actor_type: z.enum(['staff', 'collaborator', 'app', 'api', 'ci_pipeline']).default('app'),
  source: z.string().trim().optional(),
  changed_fields: z.array(z.string()).optional(),
  previous_values: z.record(z.any()).nullable().optional(),
  updated_values: z.record(z.any()).nullable().optional(),
  event_timestamp_utc: z.string().trim().optional(),
});

export const activityFilterSchema = z.object({
  storeId: z.string().trim().optional(),
  category: z.string().trim().optional(),
  action: z.string().trim().optional(),
  actorType: z.string().trim().optional(),
  fromUtc: z.string().trim().optional(),
  toUtc: z.string().trim().optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export function validateBody(schema, input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const err = new Error('Validation failed');
    err.statusCode = 400;
    err.details = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    throw err;
  }
  return parsed.data;
}
