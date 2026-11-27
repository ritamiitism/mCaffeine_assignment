/**
 * Extracts normalized, auditable resource fields from Shopify payloads for snapshot diffing.
 * Never invents missing fields or guesses unavailable before/after values.
 */
export function extractComparableSnapshot(resourceType, payload) {
  if (!payload || typeof payload !== 'object') return null;

  switch (resourceType) {
    case 'product': {
      const variants = Array.isArray(payload.variants) ? payload.variants : [];
      const firstVariant = variants[0] || null;
      const totalInventory = variants.reduce(
        (sum, v) => sum + (typeof v.inventory_quantity === 'number' ? v.inventory_quantity : 0),
        0
      );
      return {
        title: payload.title ?? null,
        status: payload.status ? String(payload.status).toUpperCase() : null,
        vendor: payload.vendor ?? null,
        product_type: payload.product_type ?? null,
        handle: payload.handle ?? null,
        tags: payload.tags ?? null,
        variant_count: variants.length,
        primary_price: firstVariant?.price ?? null,
        primary_compare_at_price: firstVariant?.compare_at_price ?? null,
        total_inventory: variants.length > 0 ? totalInventory : null,
      };
    }

    case 'collection':
      return {
        title: payload.title ?? null,
        handle: payload.handle ?? null,
        sort_order: payload.sort_order ?? null,
        published_scope: payload.published_scope ?? null,
        rules_count: Array.isArray(payload.rules) ? payload.rules.length : undefined,
      };

    case 'discount':
      return {
        title: payload.title ?? payload.code ?? null,
        status: payload.status ?? null,
        value: payload.value ?? null,
        value_type: payload.value_type ?? null,
        starts_at: payload.starts_at ?? null,
        ends_at: payload.ends_at ?? null,
      };

    case 'theme':
      return {
        name: payload.name ?? null,
        role: payload.role ?? null,
        processing: payload.processing ?? null,
      };

    default:
      return null;
  }
}

/**
 * Computes field-level before/after diff against the previous stored snapshot.
 */
export function computeSnapshotDiff({ action, resourceType, payload, previousSnapshot }) {
  const currentSnapshot = extractComparableSnapshot(resourceType, payload);

  if (action === 'created' && currentSnapshot) {
    const changedFields = Object.keys(currentSnapshot).filter(
      (k) => currentSnapshot[k] !== undefined && currentSnapshot[k] !== null
    );
    return {
      diffStatus: 'created_snapshot',
      changedFields,
      previousValues: null,
      updatedValues: currentSnapshot,
      nextSnapshotToSave: currentSnapshot,
    };
  }

  if (action === 'deleted') {
    return {
      diffStatus: previousSnapshot ? 'deleted_snapshot' : 'unavailable',
      changedFields: previousSnapshot ? Object.keys(previousSnapshot) : [],
      previousValues: previousSnapshot || null,
      updatedValues: null,
      nextSnapshotToSave: null,
    };
  }

  if (!previousSnapshot || !currentSnapshot) {
    return {
      diffStatus: 'unavailable',
      changedFields: [],
      previousValues: null,
      updatedValues: null,
      nextSnapshotToSave: currentSnapshot,
    };
  }

  const changedFields = [];
  const previousValues = {};
  const updatedValues = {};

  const keys = new Set([...Object.keys(previousSnapshot), ...Object.keys(currentSnapshot)]);
  for (const key of keys) {
    const prev = previousSnapshot[key];
    const next = currentSnapshot[key];
    if (prev === undefined && next === undefined) continue;
    if (JSON.stringify(prev) !== JSON.stringify(next)) {
      changedFields.push(key);
      previousValues[key] = prev ?? null;
      updatedValues[key] = next ?? null;
    }
  }

  if (changedFields.length === 0) {
    return {
      diffStatus: 'no_tracked_field_changes',
      changedFields: [],
      previousValues: null,
      updatedValues: null,
      nextSnapshotToSave: currentSnapshot,
    };
  }

  return {
    diffStatus: 'available',
    changedFields,
    previousValues,
    updatedValues,
    nextSnapshotToSave: currentSnapshot,
  };
}
