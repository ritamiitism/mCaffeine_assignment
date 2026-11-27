import crypto from 'node:crypto';
import { computeDelayMs, formatIstTimestamp } from '../utils/time.js';

function safeJsonParse(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function hydrateActivityRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    store_id: row.store_id,
    store_name: row.store_name,
    shop_domain: row.shop_domain,
    source_event_id: row.source_event_id,
    category: row.category,
    resource_type: row.resource_type,
    resource_id: row.resource_id,
    resource_name: row.resource_name,
    action: row.action,
    description: row.description,
    actor_id: row.actor_id,
    actor_name: row.actor_name,
    actor_type: row.actor_type,
    actor_attribution_status: row.actor_attribution_status,
    source: row.source,
    changed_fields: safeJsonParse(row.changed_fields_json, []),
    previous_values: safeJsonParse(row.previous_values_json, null),
    updated_values: safeJsonParse(row.updated_values_json, null),
    diff_status: row.diff_status,
    event_timestamp_utc: row.event_timestamp_utc,
    event_timestamp_ist: formatIstTimestamp(row.event_timestamp_utc),
    received_at_utc: row.received_at_utc,
    received_at_ist: formatIstTimestamp(row.received_at_utc),
    ingestion_delay_ms: computeDelayMs(row.event_timestamp_utc, row.received_at_utc),
    metadata: safeJsonParse(row.metadata_json, null),
  };
}

export function createAuditRepository(db) {
  const stmts = {
    getStoreByDomain: db.prepare('SELECT * FROM stores WHERE shop_domain = ?'),
    getStoreById: db.prepare('SELECT * FROM stores WHERE id = ?'),
    listStores: db.prepare(`
      SELECT id, store_name, shop_domain, installation_status, api_version,
             connected_at_utc, last_synced_at_utc,
             CASE WHEN token_ciphertext IS NOT NULL THEN 1 ELSE 0 END AS has_token,
             CASE WHEN webhook_secret_ciphertext IS NOT NULL THEN 1 ELSE 0 END AS has_webhook_secret
      FROM stores
      ORDER BY connected_at_utc DESC
    `),
    insertStore: db.prepare(`
      INSERT INTO stores (
        id, store_name, shop_domain, installation_status,
        token_ciphertext, webhook_secret_ciphertext, api_version, connected_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateStore: db.prepare(`
      UPDATE stores
      SET store_name = ?,
          installation_status = ?,
          token_ciphertext = COALESCE(?, token_ciphertext),
          webhook_secret_ciphertext = COALESCE(?, webhook_secret_ciphertext),
          api_version = ?
      WHERE id = ?
    `),
    updateStoreSyncedAt: db.prepare('UPDATE stores SET last_synced_at_utc = ? WHERE id = ?'),

    findDelivery: db.prepare(
      'SELECT * FROM webhook_deliveries WHERE store_id IS ? AND delivery_id = ?'
    ),
    insertDelivery: db.prepare(`
      INSERT INTO webhook_deliveries (
        id, store_id, topic_or_source, delivery_id, received_at_utc,
        processing_status, retry_count, error_summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateDeliveryStatus: db.prepare(`
      UPDATE webhook_deliveries
      SET processing_status = ?, retry_count = ?, error_summary = ?
      WHERE id = ?
    `),

    getSnapshot: db.prepare(
      'SELECT snapshot_json FROM resource_snapshots WHERE store_id = ? AND resource_type = ? AND resource_id = ?'
    ),
    upsertSnapshot: db.prepare(`
      INSERT INTO resource_snapshots (store_id, resource_type, resource_id, snapshot_json, updated_at_utc)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(store_id, resource_type, resource_id) DO UPDATE SET
        snapshot_json = excluded.snapshot_json,
        updated_at_utc = excluded.updated_at_utc
    `),
    deleteSnapshot: db.prepare(
      'DELETE FROM resource_snapshots WHERE store_id = ? AND resource_type = ? AND resource_id = ?'
    ),

    insertActivity: db.prepare(`
      INSERT INTO activities (
        id, store_id, source_event_id, category, resource_type, resource_id, resource_name,
        action, description, actor_id, actor_name, actor_type, actor_attribution_status,
        source, changed_fields_json, previous_values_json, updated_values_json,
        diff_status, event_timestamp_utc, received_at_utc, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    findActivityBySourceEvent: db.prepare(
      'SELECT id FROM activities WHERE store_id = ? AND source_event_id = ?'
    ),
    getActivityById: db.prepare(`
      SELECT a.*, s.store_name, s.shop_domain
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      WHERE a.id = ?
    `),

    insertDeadLetter: db.prepare(`
      INSERT INTO dead_letter_events (
        id, store_id, source, topic, delivery_id, raw_payload_json,
        error_message, attempts, failed_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    listDeadLetters: db.prepare(
      'SELECT * FROM dead_letter_events ORDER BY failed_at_utc DESC LIMIT 100'
    ),
    getDeadLetterById: db.prepare('SELECT * FROM dead_letter_events WHERE id = ?'),
    markDeadLetterReplayed: db.prepare(
      'UPDATE dead_letter_events SET replayed_at_utc = ? WHERE id = ?'
    ),
  };

  function sanitizeStore(row) {
    if (!row) return null;
    return {
      id: row.id,
      store_name: row.store_name,
      shop_domain: row.shop_domain,
      installation_status: row.installation_status,
      api_version: row.api_version,
      connected_at_utc: row.connected_at_utc,
      connected_at_ist: formatIstTimestamp(row.connected_at_utc),
      last_synced_at_utc: row.last_synced_at_utc || null,
      last_synced_at_ist: row.last_synced_at_utc
        ? formatIstTimestamp(row.last_synced_at_utc)
        : null,
      has_token: Boolean(row.has_token ?? row.token_ciphertext),
      has_webhook_secret: Boolean(row.has_webhook_secret ?? row.webhook_secret_ciphertext),
    };
  }

  return {
    upsertStore({
      storeName,
      shopDomain,
      tokenCiphertext,
      webhookSecretCiphertext,
      apiVersion = '2026-01',
      installationStatus = 'connected',
    }) {
      const existing = stmts.getStoreByDomain.get(shopDomain);
      if (existing) {
        stmts.updateStore.run(
          storeName,
          installationStatus,
          tokenCiphertext,
          webhookSecretCiphertext,
          apiVersion,
          existing.id
        );
        return sanitizeStore(stmts.getStoreById.get(existing.id));
      }

      const id = `store_${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      stmts.insertStore.run(
        id,
        storeName,
        shopDomain,
        installationStatus,
        tokenCiphertext,
        webhookSecretCiphertext,
        apiVersion,
        now
      );
      return sanitizeStore(stmts.getStoreById.get(id));
    },

    listStores() {
      return stmts.listStores.all().map(sanitizeStore);
    },

    getStoreByIdRaw(id) {
      return stmts.getStoreById.get(id) || null;
    },

    getStoreByDomainRaw(domain) {
      return stmts.getStoreByDomain.get(domain) || null;
    },

    markStoreSynced(storeId) {
      stmts.updateStoreSyncedAt.run(new Date().toISOString(), storeId);
    },

    findDelivery(storeId, deliveryId) {
      return stmts.findDelivery.get(storeId || null, deliveryId) || null;
    },

    createDelivery({ storeId, topicOrSource, deliveryId, processingStatus = 'queued' }) {
      const id = `dlv_${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      stmts.insertDelivery.run(
        id,
        storeId || null,
        topicOrSource,
        deliveryId,
        now,
        processingStatus,
        0,
        null
      );
      return id;
    },

    updateDeliveryStatus(id, { processingStatus, retryCount = 0, errorSummary = null }) {
      stmts.updateDeliveryStatus.run(processingStatus, retryCount, errorSummary, id);
    },

    getSnapshot(storeId, resourceType, resourceId) {
      const row = stmts.getSnapshot.get(storeId, resourceType, String(resourceId));
      return row ? safeJsonParse(row.snapshot_json, null) : null;
    },

    saveSnapshot(storeId, resourceType, resourceId, snapshotObj) {
      stmts.upsertSnapshot.run(
        storeId,
        resourceType,
        String(resourceId),
        JSON.stringify(snapshotObj),
        new Date().toISOString()
      );
    },

    deleteSnapshot(storeId, resourceType, resourceId) {
      stmts.deleteSnapshot.run(storeId, resourceType, String(resourceId));
    },

    hasSourceEvent(storeId, sourceEventId) {
      if (!sourceEventId) return false;
      return Boolean(stmts.findActivityBySourceEvent.get(storeId, sourceEventId));
    },

    insertActivity(activity) {
      const id = activity.id || `act_${crypto.randomUUID().slice(0, 12)}`;
      stmts.insertActivity.run(
        id,
        activity.storeId,
        activity.sourceEventId || null,
        activity.category,
        activity.resourceType,
        activity.resourceId ? String(activity.resourceId) : null,
        activity.resourceName || null,
        activity.action,
        activity.description,
        activity.actorId || null,
        activity.actorName,
        activity.actorType,
        activity.actorAttributionStatus,
        activity.source,
        JSON.stringify(activity.changedFields || []),
        activity.previousValues ? JSON.stringify(activity.previousValues) : null,
        activity.updatedValues ? JSON.stringify(activity.updatedValues) : null,
        activity.diffStatus || 'unavailable',
        activity.eventTimestampUtc,
        activity.receivedAtUtc,
        activity.metadata ? JSON.stringify(activity.metadata) : null
      );
      return hydrateActivityRow(stmts.getActivityById.get(id));
    },

    getActivityById(id) {
      return hydrateActivityRow(stmts.getActivityById.get(id));
    },

    queryActivities({
      storeId,
      category,
      action,
      actorType,
      fromUtc,
      toUtc,
      search,
      limit = 25,
      offset = 0,
    } = {}) {
      const where = [];
      const params = [];

      if (storeId) {
        where.push('a.store_id = ?');
        params.push(storeId);
      }
      if (category) {
        where.push('a.category = ?');
        params.push(category);
      }
      if (action) {
        where.push('a.action = ?');
        params.push(action);
      }
      if (actorType) {
        where.push('a.actor_type = ?');
        params.push(actorType);
      }
      if (fromUtc) {
        where.push('a.event_timestamp_utc >= ?');
        params.push(fromUtc);
      }
      if (toUtc) {
        where.push('a.event_timestamp_utc <= ?');
        params.push(toUtc);
      }
      if (search) {
        where.push(
          '(LOWER(COALESCE(a.resource_name, \'\')) LIKE ? OR LOWER(COALESCE(a.resource_id, \'\')) LIKE ? OR LOWER(a.description) LIKE ?)'
        );
        const pattern = `%${String(search).toLowerCase()}%`;
        params.push(pattern, pattern, pattern);
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const countRow = db
        .prepare(`SELECT COUNT(*) AS total FROM activities a ${whereSql}`)
        .get(...params);

      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 25));
      const safeOffset = Math.max(0, Number(offset) || 0);

      const rows = db
        .prepare(
          `SELECT a.*, s.store_name, s.shop_domain
           FROM activities a
           JOIN stores s ON s.id = a.store_id
           ${whereSql}
           ORDER BY a.event_timestamp_utc DESC, a.received_at_utc DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, safeLimit, safeOffset);

      return {
        items: rows.map(hydrateActivityRow),
        total: countRow.total,
        limit: safeLimit,
        offset: safeOffset,
      };
    },

    getSummaryMetrics(storeId) {
      const where = storeId ? 'WHERE store_id = ?' : '';
      const params = storeId ? [storeId] : [];

      const totals = db
        .prepare(
          `SELECT
             COUNT(*) AS total_activities,
             SUM(CASE WHEN actor_type = 'unknown' THEN 1 ELSE 0 END) AS unknown_actor_count,
             SUM(CASE WHEN diff_status IN ('available', 'created_snapshot', 'deleted_snapshot') THEN 1 ELSE 0 END) AS diff_available_count
           FROM activities ${where}`
        )
        .get(...params);

      const byCategory = db
        .prepare(
          `SELECT category, COUNT(*) AS count
           FROM activities ${where}
           GROUP BY category
           ORDER BY count DESC`
        )
        .all(...params);

      const storesCount = db.prepare('SELECT COUNT(*) AS count FROM stores').get().count;
      const dlqCount = db
        .prepare('SELECT COUNT(*) AS count FROM dead_letter_events WHERE replayed_at_utc IS NULL')
        .get().count;

      return {
        total_activities: totals.total_activities || 0,
        unknown_actor_count: totals.unknown_actor_count || 0,
        diff_available_count: totals.diff_available_count || 0,
        connected_stores: storesCount || 0,
        open_dead_letters: dlqCount || 0,
        by_category: byCategory,
      };
    },

    insertDeadLetter({ storeId, source, topic, deliveryId, rawPayload, errorMessage, attempts }) {
      const id = `dlq_${crypto.randomUUID().slice(0, 10)}`;
      stmts.insertDeadLetter.run(
        id,
        storeId || null,
        source,
        topic,
        deliveryId || null,
        JSON.stringify(rawPayload),
        errorMessage,
        attempts || 1,
        new Date().toISOString()
      );
      return id;
    },

    listDeadLetters() {
      return stmts.listDeadLetters.all().map((row) => ({
        ...row,
        failed_at_ist: formatIstTimestamp(row.failed_at_utc),
        replayed_at_ist: row.replayed_at_utc ? formatIstTimestamp(row.replayed_at_utc) : null,
        raw_payload: safeJsonParse(row.raw_payload_json, {}),
      }));
    },

    getDeadLetterById(id) {
      const row = stmts.getDeadLetterById.get(id);
      if (!row) return null;
      return {
        ...row,
        raw_payload: safeJsonParse(row.raw_payload_json, {}),
      };
    },

    markDeadLetterReplayed(id) {
      stmts.markDeadLetterReplayed.run(new Date().toISOString(), id);
    },
  };
}
