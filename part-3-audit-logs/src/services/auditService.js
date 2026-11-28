import crypto from 'node:crypto';
import { computeSnapshotDiff } from './diffService.js';
import { decryptSecret, encryptSecret } from '../utils/crypto.js';

const TOPIC_MAP = {
  'products/create': { category: 'product', resourceType: 'product', action: 'created' },
  'products/update': { category: 'product', resourceType: 'product', action: 'updated' },
  'products/delete': { category: 'product', resourceType: 'product', action: 'deleted' },
  'collections/create': { category: 'collection', resourceType: 'collection', action: 'created' },
  'collections/update': { category: 'collection', resourceType: 'collection', action: 'updated' },
  'collections/delete': { category: 'collection', resourceType: 'collection', action: 'deleted' },
  'discounts/create': { category: 'discount', resourceType: 'discount', action: 'created' },
  'discounts/update': { category: 'discount', resourceType: 'discount', action: 'updated' },
  'discounts/delete': { category: 'discount', resourceType: 'discount', action: 'deleted' },
  'price_rules/create': { category: 'discount', resourceType: 'discount', action: 'created' },
  'price_rules/update': { category: 'discount', resourceType: 'discount', action: 'updated' },
  'price_rules/delete': { category: 'discount', resourceType: 'discount', action: 'deleted' },
  'themes/create': { category: 'theme_code', resourceType: 'theme', action: 'created' },
  'themes/update': { category: 'theme_code', resourceType: 'theme', action: 'updated' },
  'themes/publish': { category: 'theme_code', resourceType: 'theme', action: 'published' },
  'themes/delete': { category: 'theme_code', resourceType: 'theme', action: 'deleted' },
  'articles/create': { category: 'blog_article', resourceType: 'article', action: 'created' },
  'articles/update': { category: 'blog_article', resourceType: 'article', action: 'updated' },
  'articles/delete': { category: 'blog_article', resourceType: 'article', action: 'deleted' },
  'blogs/create': { category: 'blog_article', resourceType: 'blog', action: 'created' },
  'blogs/update': { category: 'blog_article', resourceType: 'blog', action: 'updated' },
  'blogs/delete': { category: 'blog_article', resourceType: 'blog', action: 'deleted' },
};

const SUBJECT_CATEGORY_MAP = {
  PRODUCT: { category: 'product', resourceType: 'product' },
  COLLECTION: { category: 'collection', resourceType: 'collection' },
  ONLINE_STORE_THEME: { category: 'theme_code', resourceType: 'theme' },
  ONLINE_STORE_PAGE: { category: 'page', resourceType: 'page' },
  ONLINE_STORE_ARTICLE: { category: 'blog_article', resourceType: 'article' },
  ONLINE_STORE_BLOG: { category: 'blog_article', resourceType: 'blog' },
  PRICE_RULE: { category: 'discount', resourceType: 'discount' },
};

function sanitizeCsvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function createAuditService({
  repository,
  queue,
  eventsClient,
  config,
  logger,
}) {
  const sseListeners = new Set();

  function broadcastActivity(activity) {
    for (const listener of sseListeners) {
      try {
        listener(activity);
      } catch {
        sseListeners.delete(listener);
      }
    }
  }

  function subscribeStream(listener) {
    sseListeners.add(listener);
    return () => sseListeners.delete(listener);
  }

  function normalizeShopDomain(domain) {
    return String(domain || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '');
  }

  function connectStore({ storeName, shopDomain, accessToken, webhookSecret, apiVersion }) {
    const normalizedDomain = normalizeShopDomain(shopDomain);
    if (!normalizedDomain) {
      const err = new Error('shop_domain is required');
      err.statusCode = 400;
      throw err;
    }

    const tokenCiphertext = accessToken
      ? encryptSecret(accessToken, config.encryptionKey)
      : null;
    const webhookSecretCiphertext = webhookSecret
      ? encryptSecret(webhookSecret, config.encryptionKey)
      : null;

    return repository.upsertStore({
      storeName: storeName || normalizedDomain,
      shopDomain: normalizedDomain,
      tokenCiphertext,
      webhookSecretCiphertext,
      apiVersion: apiVersion || config.shopifyApiVersion,
    });
  }

  function getStoreWebhookSecret(shopDomain) {
    const store = repository.getStoreByDomainRaw(normalizeShopDomain(shopDomain));
    if (store?.webhook_secret_ciphertext) {
      return decryptSecret(store.webhook_secret_ciphertext, config.encryptionKey);
    }
    return config.shopifyWebhookSecret || null;
  }

  async function processNormalizedWebhook({ store, topic, deliveryId, payload, receivedAtUtc }) {
    const mapping = TOPIC_MAP[topic];
    if (!mapping) {
      throw new Error(`Unsupported Shopify webhook topic: "${topic}"`);
    }

    const resourceId = String(
      payload.id || payload.admin_graphql_api_id || crypto.randomUUID()
    );
    const resourceName = payload.title || payload.name || payload.code || `#${resourceId}`;
    const eventTimestampUtc = payload.updated_at || payload.created_at || receivedAtUtc;

    const previousSnapshot = repository.getSnapshot(store.id, mapping.resourceType, resourceId);
    const diff = computeSnapshotDiff({
      action: mapping.action,
      resourceType: mapping.resourceType,
      payload,
      previousSnapshot,
    });

    if (mapping.action === 'deleted') {
      repository.deleteSnapshot(store.id, mapping.resourceType, resourceId);
    } else if (diff.nextSnapshotToSave) {
      repository.saveSnapshot(store.id, mapping.resourceType, resourceId, diff.nextSnapshotToSave);
    }

    const diffHint =
      diff.diffStatus === 'available' && diff.changedFields.length > 0
        ? ` (changed: ${diff.changedFields.join(', ')})`
        : '';

    const activity = repository.insertActivity({
      storeId: store.id,
      sourceEventId: deliveryId,
      category: mapping.category,
      resourceType: mapping.resourceType,
      resourceId,
      resourceName,
      action: mapping.action,
      description: `${mapping.resourceType} "${resourceName}" ${mapping.action}${diffHint}`,
      // Ordinary Shopify webhooks do NOT carry human user identity; never fabricate or assume store owner
      actorId: null,
      actorName: 'Unknown / not supplied by event source',
      actorType: 'unknown',
      actorAttributionStatus: 'unavailable',
      source: `Shopify Webhook (${topic})`,
      changedFields: diff.changedFields,
      previousValues: diff.previousValues,
      updatedValues: diff.updatedValues,
      diffStatus: diff.diffStatus,
      eventTimestampUtc,
      receivedAtUtc,
      metadata: {
        topic,
        deliveryId,
        note:
          diff.diffStatus === 'unavailable'
            ? 'Before/after diff unavailable (no prior snapshot recorded or deleted without snapshot).'
            : mapping.category === 'theme_code'
              ? 'Shopify theme webhooks report theme metadata only, not individual Liquid file line diffs.'
              : undefined,
      },
    });

    broadcastActivity(activity);
    return activity;
  }

  async function ingestShopifyWebhook({ shopDomain, topic, deliveryId, payload }) {
    const normalizedDomain = normalizeShopDomain(shopDomain);
    const store =
      repository.getStoreByDomainRaw(normalizedDomain) ||
      (() => {
        // Auto-register store shell if verified by global webhook secret
        const created = connectStore({
          storeName: normalizedDomain,
          shopDomain: normalizedDomain,
        });
        return repository.getStoreByIdRaw(created.id);
      })();

    const existing = repository.findDelivery(store.id, deliveryId);
    if (existing && existing.processing_status === 'processed') {
      logger?.info('Duplicate Shopify webhook skipped', { shopDomain: normalizedDomain, deliveryId });
      return { duplicate: true, deliveryId, storeId: store.id };
    }

    const receivedAtUtc = new Date().toISOString();
    const deliveryRowId =
      existing?.id ||
      repository.createDelivery({
        storeId: store.id,
        topicOrSource: topic,
        deliveryId,
        processingStatus: 'processing',
      });

    const queueResult = await queue.enqueue(
      { storeId: store.id, source: 'shopify_webhook', topic, deliveryId, rawPayload: payload },
      async () =>
        processNormalizedWebhook({
          store,
          topic,
          deliveryId,
          payload,
          receivedAtUtc,
        })
    );

    if (!queueResult.ok) {
      repository.updateDeliveryStatus(deliveryRowId, {
        processingStatus: 'dead_lettered',
        retryCount: queueResult.attempts,
        errorSummary: queueResult.error?.message || 'Processing failed',
      });
      return {
        duplicate: false,
        deadLettered: true,
        error: queueResult.error?.message,
      };
    }

    repository.updateDeliveryStatus(deliveryRowId, {
      processingStatus: 'processed',
      retryCount: queueResult.attempts - 1,
    });

    return {
      duplicate: false,
      activity: queueResult.result,
    };
  }

  function ingestCiDeployEvent(payload) {
    const normalizedDomain = normalizeShopDomain(payload.shop_domain);
    let store = repository.getStoreByDomainRaw(normalizedDomain);
    if (!store) {
      const created = connectStore({
        storeName: payload.store_name || normalizedDomain,
        shopDomain: normalizedDomain,
      });
      store = repository.getStoreByIdRaw(created.id);
    }

    const receivedAtUtc = new Date().toISOString();
    const eventTimestampUtc = payload.deployed_at || receivedAtUtc;
    const filesChanged = Array.isArray(payload.files_changed) ? payload.files_changed : [];

    const activity = repository.insertActivity({
      storeId: store.id,
      sourceEventId: payload.delivery_id || payload.commit_sha,
      category: 'theme_code',
      resourceType: 'theme_code',
      resourceId: payload.theme_id ? String(payload.theme_id) : payload.commit_sha.slice(0, 12),
      resourceName: `${payload.branch} @ ${payload.commit_sha.slice(0, 7)}`,
      action: payload.action || 'deployed',
      description: `CI/CD deployed branch "${payload.branch}" (${payload.commit_sha.slice(0, 7)}) to theme ${payload.theme_name || payload.theme_id || 'target'}: ${payload.commit_message || ''}`.trim(),
      actorId: payload.author_email || payload.author_username || null,
      actorName: payload.author_name,
      actorType: 'ci_pipeline',
      actorAttributionStatus: 'verified',
      source: `Git/CI Pipeline (${payload.provider || 'GitHub Actions'})`,
      changedFields: ['commit_sha', 'branch', 'target_theme_id', 'files_changed'],
      previousValues: payload.previous_commit_sha
        ? { commit_sha: payload.previous_commit_sha, branch: payload.branch }
        : null,
      updatedValues: {
        commit_sha: payload.commit_sha,
        branch: payload.branch,
        target_theme_id: payload.theme_id || null,
        files_changed: filesChanged,
      },
      diffStatus: payload.previous_commit_sha ? 'available' : 'created_snapshot',
      eventTimestampUtc,
      receivedAtUtc,
      metadata: {
        provider: payload.provider || 'GitHub Actions',
        repository: payload.repository || null,
        deployment_url: payload.deployment_url || null,
        commit_message: payload.commit_message || null,
      },
    });

    broadcastActivity(activity);
    return activity;
  }

  function ingestCustomAppEvent(payload) {
    const normalizedDomain = normalizeShopDomain(payload.shop_domain);
    let store = repository.getStoreByDomainRaw(normalizedDomain);
    if (!store) {
      const created = connectStore({ storeName: normalizedDomain, shopDomain: normalizedDomain });
      store = repository.getStoreByIdRaw(created.id);
    }

    const receivedAtUtc = new Date().toISOString();
    const activity = repository.insertActivity({
      storeId: store.id,
      sourceEventId: payload.event_id || crypto.randomUUID(),
      category: payload.category,
      resourceType: payload.resource_type,
      resourceId: payload.resource_id,
      resourceName: payload.resource_name,
      action: payload.action,
      description: payload.description,
      actorId: payload.actor_id || null,
      actorName: payload.actor_name,
      actorType: payload.actor_type || 'app',
      actorAttributionStatus: 'verified',
      source: payload.source || 'Custom App Instrumentation',
      changedFields: payload.changed_fields || [],
      previousValues: payload.previous_values || null,
      updatedValues: payload.updated_values || null,
      diffStatus: payload.previous_values || payload.updated_values ? 'available' : 'unavailable',
      eventTimestampUtc: payload.event_timestamp_utc || receivedAtUtc,
      receivedAtUtc,
      metadata: payload.metadata || null,
    });

    broadcastActivity(activity);
    return activity;
  }

  async function syncShopifyEventsForStore(storeId) {
    const store = repository.getStoreByIdRaw(storeId);
    if (!store) {
      const err = new Error(`Store "${storeId}" not found`);
      err.statusCode = 404;
      throw err;
    }
    if (!store.token_ciphertext) {
      const err = new Error('Store does not have an Admin API access token configured');
      err.statusCode = 400;
      throw err;
    }

    const accessToken = decryptSecret(store.token_ciphertext, config.encryptionKey);
    const events = await eventsClient.fetchRecentEvents({
      shopDomain: store.shop_domain,
      accessToken,
      first: 20,
    });

    const imported = [];
    for (const evt of events) {
      if (repository.hasSourceEvent(store.id, evt.id)) continue;

      const mapping = SUBJECT_CATEGORY_MAP[evt.subjectType] || {
        category: 'store_settings',
        resourceType: String(evt.subjectType || 'event').toLowerCase(),
      };

      let actorType = 'unknown';
      let actorName = 'Unknown / not supplied by event source';
      let actorAttributionStatus = 'unavailable';

      if (evt.attributeToUser && evt.author) {
        actorType = 'staff';
        actorName = evt.author;
        actorAttributionStatus = 'verified';
      } else if (evt.attributeToApp && evt.appTitle) {
        actorType = 'app';
        actorName = evt.appTitle;
        actorAttributionStatus = 'verified';
      }

      const receivedAtUtc = new Date().toISOString();
      const resourceName =
        evt.subject?.title || evt.subject?.name || evt.subjectId || evt.id;

      const activity = repository.insertActivity({
        storeId: store.id,
        sourceEventId: evt.id,
        category: mapping.category,
        resourceType: mapping.resourceType,
        resourceId: evt.subjectId || evt.id,
        resourceName,
        action: evt.action || 'updated',
        description: String(evt.message || '').replace(/<[^>]+>/g, ''),
        actorId: null,
        actorName,
        actorType,
        actorAttributionStatus,
        source: 'Shopify Events API (GraphQL)',
        changedFields: [],
        previousValues: null,
        updatedValues: null,
        diffStatus: 'unavailable',
        eventTimestampUtc: evt.createdAt,
        receivedAtUtc,
        metadata: {
          shopifyEventId: evt.id,
          subjectType: evt.subjectType,
          note: 'Shopify Events API supplies actor attribution and summary message; field-level diffs require resource snapshots.',
        },
      });

      imported.push(activity);
      broadcastActivity(activity);
    }

    repository.markStoreSynced(store.id);
    return { syncedCount: imported.length, items: imported };
  }

  async function replayDeadLetter(dlqId) {
    const dlq = repository.getDeadLetterById(dlqId);
    if (!dlq) {
      const err = new Error(`Dead-letter event "${dlqId}" not found`);
      err.statusCode = 404;
      throw err;
    }

    const store = repository.getStoreByIdRaw(dlq.store_id);
    if (!store) {
      const err = new Error('Associated store no longer exists');
      err.statusCode = 404;
      throw err;
    }

    const activity = await processNormalizedWebhook({
      store,
      topic: dlq.topic,
      deliveryId: `${dlq.delivery_id || dlq.id}-replay-${Date.now()}`,
      payload: dlq.raw_payload,
      receivedAtUtc: new Date().toISOString(),
    });

    repository.markDeadLetterReplayed(dlq.id);
    return activity;
  }

  function exportActivitiesCsv(filters) {
    const { items } = repository.queryActivities({ ...filters, limit: 200, offset: 0 });
    const header = [
      'Activity ID',
      'Store Name',
      'Shop Domain',
      'Category',
      'Action',
      'Resource Type',
      'Resource ID',
      'Resource Name',
      'Description',
      'Actor Name',
      'Actor Type',
      'Attribution Status',
      'Source',
      'Changed Fields',
      'Diff Status',
      'Event Time (IST)',
      'Received Time (IST)',
      'Event Time (UTC)',
    ];

    const lines = [header.map(sanitizeCsvCell).join(',')];
    for (const item of items) {
      lines.push(
        [
          item.id,
          item.store_name,
          item.shop_domain,
          item.category,
          item.action,
          item.resource_type,
          item.resource_id,
          item.resource_name,
          item.description,
          item.actor_name,
          item.actor_type,
          item.actor_attribution_status,
          item.source,
          (item.changed_fields || []).join('; '),
          item.diff_status,
          item.event_timestamp_ist,
          item.received_at_ist,
          item.event_timestamp_utc,
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    return lines.join('\r\n');
  }

  async function seedDemoData() {
    const storeA = connectStore({
      storeName: 'mCaffeine India Store (Demo)',
      shopDomain: 'mcaffeine-india-demo.myshopify.com',
      webhookSecret: config.shopifyWebhookSecret || 'demo_secret',
    });
    const storeB = connectStore({
      storeName: 'mCaffeine Global Store (Demo)',
      shopDomain: 'mcaffeine-global-demo.myshopify.com',
      webhookSecret: config.shopifyWebhookSecret || 'demo_secret',
    });

    await ingestShopifyWebhook({
      shopDomain: storeA.shop_domain,
      topic: 'products/create',
      deliveryId: `demo-prod-create-${Date.now()}`,
      payload: {
        id: 88001,
        title: 'Coffee Under Eye Cream',
        handle: 'coffee-under-eye-cream',
        status: 'active',
        vendor: 'mCaffeine',
        product_type: 'Eye Care',
        created_at: new Date(Date.now() - 180000).toISOString(),
        variants: [{ id: 99001, price: '599.00', compare_at_price: '699.00', inventory_quantity: 45 }],
      },
    });

    await ingestShopifyWebhook({
      shopDomain: storeA.shop_domain,
      topic: 'products/update',
      deliveryId: `demo-prod-update-${Date.now()}`,
      payload: {
        id: 88001,
        title: 'Coffee Under Eye Cream (30ml)',
        handle: 'coffee-under-eye-cream',
        status: 'active',
        vendor: 'mCaffeine',
        product_type: 'Eye Care',
        updated_at: new Date(Date.now() - 90000).toISOString(),
        variants: [{ id: 99001, price: '549.00', compare_at_price: '699.00', inventory_quantity: 38 }],
      },
    });

    await ingestShopifyWebhook({
      shopDomain: storeB.shop_domain,
      topic: 'collections/create',
      deliveryId: `demo-col-create-${Date.now()}`,
      payload: {
        id: 77001,
        title: 'Morning Coffee Rituals',
        handle: 'morning-coffee-rituals',
        sort_order: 'best-selling',
        published_scope: 'web',
        updated_at: new Date(Date.now() - 60000).toISOString(),
      },
    });

    await ingestShopifyWebhook({
      shopDomain: storeB.shop_domain,
      topic: 'discounts/create',
      deliveryId: `demo-disc-create-${Date.now()}`,
      payload: {
        id: 66001,
        title: 'COFFEE20',
        status: 'ACTIVE',
        value: '-20.0',
        value_type: 'percentage',
        created_at: new Date(Date.now() - 45000).toISOString(),
      },
    });

    await ingestShopifyWebhook({
      shopDomain: storeA.shop_domain,
      topic: 'blogs/create',
      deliveryId: `demo-blog-create-${Date.now()}`,
      payload: {
        id: 55001,
        title: 'mCaffeine Journal',
        handle: 'mcaffeine-journal',
        created_at: new Date(Date.now() - 30000).toISOString(),
        updated_at: new Date(Date.now() - 30000).toISOString(),
      },
    });

    await ingestShopifyWebhook({
      shopDomain: storeA.shop_domain,
      topic: 'articles/create',
      deliveryId: `demo-article-create-${Date.now()}`,
      payload: {
        id: 44001,
        title: 'The Benefits of Coffee for Skin',
        handle: 'benefits-of-coffee-for-skin',
        blog_id: 55001,
        author: 'Ritam Karmakar',
        tags: 'skincare, coffee, benefits',
        published_at: new Date(Date.now() - 25000).toISOString(),
        created_at: new Date(Date.now() - 25000).toISOString(),
        updated_at: new Date(Date.now() - 25000).toISOString(),
        body_html: '<p>Coffee is rich in antioxidants...</p>',
      },
    });

    await ingestShopifyWebhook({
      shopDomain: storeB.shop_domain,
      topic: 'articles/update',
      deliveryId: `demo-article-update-${Date.now()}`,
      payload: {
        id: 44002,
        title: 'Winter Skincare Routine with mCaffeine',
        handle: 'winter-skincare-routine',
        blog_id: 55002,
        author: 'Product Team',
        tags: 'winter, skincare, routine',
        published_at: new Date(Date.now() - 20000).toISOString(),
        created_at: new Date(Date.now() - 22000).toISOString(),
        updated_at: new Date(Date.now() - 20000).toISOString(),
        body_html: '<p>Keep your skin glowing this winter...</p>',
      },
    });

    ingestCiDeployEvent({
      shop_domain: storeA.shop_domain,
      store_name: storeA.store_name,
      provider: 'GitHub Actions',
      repository: 'mcaffeine/shopify-theme',
      branch: 'main',
      commit_sha: 'a4f9c2d81e0b774123456789abcdef0123456789',
      previous_commit_sha: '91b03e109876543210fedcba9876543210abcdef',
      author_name: 'Ritam Karmakar',
      author_email: 'ritam@example.com',
      theme_id: '196124836021',
      theme_name: 'Production Dawn Theme',
      commit_message: 'feat(listing): deploy multipurpose-listing section',
      files_changed: [
        'sections/multipurpose-listing.liquid',
        'assets/section-multipurpose-listing.css',
      ],
    });

    ingestCustomAppEvent({
      shop_domain: storeA.shop_domain,
      category: 'product',
      resource_type: 'product',
      resource_id: '88001',
      resource_name: 'Coffee Under Eye Cream (30ml)',
      action: 'updated',
      description: 'Part 2 Product API updated inventory via location gid://shopify/Location/1',
      actor_name: 'Product Manager API Operator',
      actor_type: 'app',
      source: 'Custom App Instrumentation (Part 2 API)',
      changed_fields: ['inventory_quantity'],
      previous_values: { inventory_quantity: 45 },
      updated_values: { inventory_quantity: 38 },
    });

    return { stores: [storeA, storeB] };
  }

  return {
    connectStore,
    listStores: () => repository.listStores(),
    getStoreWebhookSecret,
    ingestShopifyWebhook,
    ingestCiDeployEvent,
    ingestCustomAppEvent,
    syncShopifyEventsForStore,
    replayDeadLetter,
    listDeadLetters: () => repository.listDeadLetters(),
    listActivities: (filters) => repository.queryActivities(filters),
    getActivityDetail: (id) => repository.getActivityById(id),
    getSummary: (storeId) => repository.getSummaryMetrics(storeId),
    exportActivitiesCsv,
    subscribeStream,
    seedDemoData,
  };
}
