import crypto from 'node:crypto';
import {
  GET_LOCATIONS_QUERY,
  GET_PRODUCT_BY_ID_QUERY,
  GET_PRODUCTS_QUERY,
} from '../graphql/productQueries.js';
import {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  VARIANTS_BULK_CREATE_MUTATION,
  VARIANTS_BULK_UPDATE_MUTATION,
} from '../graphql/productMutations.js';
import {
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION,
  INVENTORY_ITEM_UPDATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
} from '../graphql/inventoryMutations.js';
import { assertNoUserErrors } from '../clients/shopifyGraphqlClient.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';

function normalizeGid(value, resourceType) {
  const raw = String(value || '').trim();
  const expectedPrefix = `gid://shopify/${resourceType}/`;
  if (raw.startsWith(expectedPrefix)) return raw;
  if (/^\d+$/.test(raw)) return `${expectedPrefix}${raw}`;
  throw new ValidationError(`Invalid Shopify ${resourceType} ID: "${value}"`);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveDescriptionHtml(payload) {
  if (payload.descriptionHtml !== undefined) return payload.descriptionHtml;
  if (payload.description !== undefined) return `<p>${escapeHtml(payload.description)}</p>`;
  return undefined;
}

function mapProductNode(node) {
  if (!node) return null;
  const variants = (node.variants?.nodes || []).map((v) => ({
    id: v.id,
    title: v.title,
    sku: v.sku,
    price: v.price,
    compareAtPrice: v.compareAtPrice,
    inventoryQuantity: v.inventoryQuantity,
    inventoryItemId: v.inventoryItem?.id || null,
    tracked: v.inventoryItem?.tracked ?? null,
  }));

  return {
    id: node.id,
    numericId: node.id.replace(/^gid:\/\/shopify\/Product\//, ''),
    handle: node.handle,
    title: node.title,
    description: node.description,
    descriptionHtml: node.descriptionHtml,
    status: node.status,
    vendor: node.vendor,
    productType: node.productType,
    tags: node.tags || [],
    totalInventory: node.totalInventory,
    updatedAt: node.updatedAt,
    onlineStoreUrl: node.onlineStoreUrl || null,
    featuredImage: node.featuredMedia?.preview?.image || null,
    variants,
  };
}

export function createProductService({ graphqlClient, config, logger }) {
  const readCache = new Map();

  function invalidateCache() {
    readCache.clear();
  }

  async function resolveLocationId(explicitLocationId) {
    if (explicitLocationId) {
      return normalizeGid(explicitLocationId, 'Location');
    }
    if (config.defaultLocationId) {
      return normalizeGid(config.defaultLocationId, 'Location');
    }

    const { data } = await graphqlClient.request(GET_LOCATIONS_QUERY, { first: 10 });
    const locations = data?.locations?.nodes || [];
    const active = locations.find((loc) => loc.isActive && loc.fulfillsOnlineOrders) ||
      locations.find((loc) => loc.isActive) ||
      locations[0];

    if (!active) {
      throw new ValidationError(
        'No active Shopify location found. Provide locationId or set SHOPIFY_DEFAULT_LOCATION_ID.'
      );
    }
    return active.id;
  }

  async function ensureTrackedAndSetQuantity({
    inventoryItemId,
    tracked,
    existingLevels = [],
    locationId,
    quantity,
    delta,
    changeFromQuantity = null,
    reason = 'correction',
  }) {
    if (tracked !== true) {
      const { data: trackData } = await graphqlClient.request(INVENTORY_ITEM_UPDATE_MUTATION, {
        id: inventoryItemId,
        input: { tracked: true },
      });
      assertNoUserErrors(trackData?.inventoryItemUpdate, 'inventoryItemUpdate');
    }

    const isActivatedAtLocation = existingLevels.some(
      (lvl) => lvl.location?.id === locationId
    );

    if (!isActivatedAtLocation) {
      const { data: actData } = await graphqlClient.request(INVENTORY_ACTIVATE_MUTATION, {
        inventoryItemId,
        locationId,
      });
      assertNoUserErrors(actData?.inventoryActivate, 'inventoryActivate');
    }

    if (typeof delta === 'number') {
      const { data: adjData } = await graphqlClient.request(INVENTORY_ADJUST_QUANTITIES_MUTATION, {
        input: {
          name: 'available',
          reason,
          changes: [{ inventoryItemId, locationId, delta }],
        },
        idempotencyKey: crypto.randomUUID(),
      });
      assertNoUserErrors(adjData?.inventoryAdjustQuantities, 'inventoryAdjustQuantities');
      return adjData?.inventoryAdjustQuantities?.inventoryAdjustmentGroup || null;
    }

    if (typeof quantity === 'number') {
      const { data: setData } = await graphqlClient.request(INVENTORY_SET_QUANTITIES_MUTATION, {
        input: {
          name: 'available',
          reason,
          quantities: [
            {
              inventoryItemId,
              locationId,
              quantity,
              changeFromQuantity,
            },
          ],
        },
        idempotencyKey: crypto.randomUUID(),
      });
      assertNoUserErrors(setData?.inventorySetQuantities, 'inventorySetQuantities');
      return setData?.inventorySetQuantities?.inventoryAdjustmentGroup || null;
    }

    return null;
  }

  async function listProducts({ limit = 10, cursor, status, search } = {}) {
    const cacheKey = JSON.stringify({ limit, cursor: cursor || null, status: status || null, search: search || null });
    const cached = readCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return { ...cached.value, cacheHit: true };
    }

    const queryParts = [];
    if (status) queryParts.push(`status:${status.toLowerCase()}`);
    if (search) queryParts.push(search);
    const searchQuery = queryParts.length > 0 ? queryParts.join(' ') : null;

    const { data, extensions } = await graphqlClient.request(GET_PRODUCTS_QUERY, {
      first: limit,
      after: cursor || null,
      query: searchQuery,
    });

    const connection = data?.products;
    const result = {
      items: (connection?.edges || []).map((edge) => ({
        cursor: edge.cursor,
        ...mapProductNode(edge.node),
      })),
      pageInfo: connection?.pageInfo || {
        hasNextPage: false,
        hasPreviousPage: false,
        startCursor: null,
        endCursor: null,
      },
      rateLimit: extensions?.cost?.throttleStatus || null,
      cacheHit: false,
    };

    if (config.readCacheTtlMs > 0) {
      readCache.set(cacheKey, {
        value: result,
        expiresAt: Date.now() + config.readCacheTtlMs,
      });
    }

    return result;
  }

  async function getProductsByHandles(handles = []) {
    if (!handles.length) {
      return listProducts({ limit: 12, status: 'ACTIVE' });
    }

    const handleQuery = handles.map((h) => `handle:${h}`).join(' OR ');
    return listProducts({ limit: Math.min(24, handles.length), search: handleQuery });
  }

  async function createProduct(payload) {
    const productInput = {
      title: payload.title,
      status: payload.status,
      ...(resolveDescriptionHtml(payload) !== undefined
        ? { descriptionHtml: resolveDescriptionHtml(payload) }
        : {}),
      ...(payload.vendor !== undefined ? { vendor: payload.vendor } : {}),
      ...(payload.productType !== undefined ? { productType: payload.productType } : {}),
      ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
      ...(payload.productOptions
        ? {
            productOptions: payload.productOptions.map((opt) => ({
              name: opt.name,
              values: opt.values.map((v) => ({ name: v })),
            })),
          }
        : {}),
    };

    const { data: createData } = await graphqlClient.request(PRODUCT_CREATE_MUTATION, {
      product: productInput,
    });
    assertNoUserErrors(createData?.productCreate, 'productCreate');

    const createdProduct = createData?.productCreate?.product;
    if (!createdProduct) {
      throw new NotFoundError('Shopify did not return the created product');
    }

    const productId = createdProduct.id;
    const defaultVariant = createdProduct.variants?.nodes?.[0];
    let configuredVariants = createdProduct.variants?.nodes || [];

    // Configure multi-variant matrix or default variant pricing/SKU
    if (Array.isArray(payload.variants) && payload.variants.length > 0) {
      const bulkInput = payload.variants.map((v) => ({
        ...(v.price !== undefined ? { price: v.price } : {}),
        ...(v.compareAtPrice !== undefined ? { compareAtPrice: v.compareAtPrice } : {}),
        ...(v.sku !== undefined ? { inventoryItem: { sku: v.sku, tracked: true } } : {}),
        ...(v.optionValues ? { optionValues: v.optionValues } : {}),
      }));

      const { data: variantsData } = await graphqlClient.request(VARIANTS_BULK_CREATE_MUTATION, {
        productId,
        variants: bulkInput,
        strategy: 'REMOVE_STANDALONE_VARIANT',
      });
      assertNoUserErrors(variantsData?.productVariantsBulkCreate, 'productVariantsBulkCreate');
      configuredVariants = variantsData?.productVariantsBulkCreate?.productVariants || configuredVariants;
    } else if (
      defaultVariant &&
      (payload.price !== undefined ||
        payload.compareAtPrice !== undefined ||
        payload.sku !== undefined)
    ) {
      const { data: updateVarData } = await graphqlClient.request(VARIANTS_BULK_UPDATE_MUTATION, {
        productId,
        variants: [
          {
            id: defaultVariant.id,
            ...(payload.price !== undefined ? { price: payload.price } : {}),
            ...(payload.compareAtPrice !== undefined
              ? { compareAtPrice: payload.compareAtPrice }
              : {}),
            ...(payload.sku !== undefined ? { inventoryItem: { sku: payload.sku, tracked: true } } : {}),
          },
        ],
      });
      assertNoUserErrors(updateVarData?.productVariantsBulkUpdate, 'productVariantsBulkUpdate');
      configuredVariants =
        updateVarData?.productVariantsBulkUpdate?.productVariants || configuredVariants;
    }

    // Configure inventory at resolved location when requested
    const needsInventorySetup =
      typeof payload.inventoryQuantity === 'number' ||
      (Array.isArray(payload.variants) &&
        payload.variants.some((v) => typeof v.inventoryQuantity === 'number'));

    let inventoryLocationId = null;
    if (needsInventorySetup) {
      inventoryLocationId = await resolveLocationId(payload.locationId);

      for (let idx = 0; idx < configuredVariants.length; idx += 1) {
        const variant = configuredVariants[idx];
        const targetQty =
          Array.isArray(payload.variants) && typeof payload.variants[idx]?.inventoryQuantity === 'number'
            ? payload.variants[idx].inventoryQuantity
            : idx === 0 && typeof payload.inventoryQuantity === 'number'
              ? payload.inventoryQuantity
              : undefined;

        if (typeof targetQty === 'number' && variant.inventoryItem?.id) {
          await ensureTrackedAndSetQuantity({
            inventoryItemId: variant.inventoryItem.id,
            tracked: variant.inventoryItem.tracked,
            existingLevels: variant.inventoryItem.inventoryLevels?.nodes || [],
            locationId: inventoryLocationId,
            quantity: targetQty,
            reason: 'correction',
          });
        }
      }
    }

    const { data: refreshed } = await graphqlClient.request(GET_PRODUCT_BY_ID_QUERY, {
      id: productId,
    });

    invalidateCache();
    logger?.info('Created Shopify product', { productId, inventoryLocationId });

    return {
      product: mapProductNode(refreshed?.product || createdProduct),
      locationId: inventoryLocationId,
    };
  }

  async function updateProduct(idParam, payload) {
    const productId = normalizeGid(idParam, 'Product');

    const { data: existingData } = await graphqlClient.request(GET_PRODUCT_BY_ID_QUERY, {
      id: productId,
    });
    const existingProduct = existingData?.product;
    if (!existingProduct) {
      throw new NotFoundError(`Product "${productId}" was not found`);
    }

    // 1. Update product-level fields when provided
    const descriptionHtml = resolveDescriptionHtml(payload);
    const hasProductFields =
      payload.title !== undefined ||
      descriptionHtml !== undefined ||
      payload.vendor !== undefined ||
      payload.productType !== undefined ||
      payload.tags !== undefined ||
      payload.status !== undefined;

    if (hasProductFields) {
      const { data: updData } = await graphqlClient.request(PRODUCT_UPDATE_MUTATION, {
        product: {
          id: productId,
          ...(payload.title !== undefined ? { title: payload.title } : {}),
          ...(descriptionHtml !== undefined ? { descriptionHtml } : {}),
          ...(payload.vendor !== undefined ? { vendor: payload.vendor } : {}),
          ...(payload.productType !== undefined ? { productType: payload.productType } : {}),
          ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
          ...(payload.status !== undefined ? { status: payload.status } : {}),
        },
      });
      assertNoUserErrors(updData?.productUpdate, 'productUpdate');
    }

    // 2. Update variant pricing/SKU via productVariantsBulkUpdate
    const existingVariants = existingProduct.variants?.nodes || [];
    const targetVariant = payload.variantId
      ? existingVariants.find(
          (v) => v.id === normalizeGid(payload.variantId, 'ProductVariant')
        )
      : existingVariants[0];

    if (Array.isArray(payload.variants) && payload.variants.length > 0) {
      const variantsInput = payload.variants.map((v) => {
        if (!v.id) {
          throw new ValidationError('Each item in variants array must include variant id on update');
        }
        return {
          id: normalizeGid(v.id, 'ProductVariant'),
          ...(v.price !== undefined ? { price: v.price } : {}),
          ...(v.compareAtPrice !== undefined ? { compareAtPrice: v.compareAtPrice } : {}),
          ...(v.sku !== undefined ? { inventoryItem: { sku: v.sku } } : {}),
        };
      });
      const { data: varData } = await graphqlClient.request(VARIANTS_BULK_UPDATE_MUTATION, {
        productId,
        variants: variantsInput,
      });
      assertNoUserErrors(varData?.productVariantsBulkUpdate, 'productVariantsBulkUpdate');
    } else if (
      payload.price !== undefined ||
      payload.compareAtPrice !== undefined ||
      payload.sku !== undefined
    ) {
      if (!targetVariant) {
        throw new NotFoundError('No matching product variant found to update pricing');
      }
      const { data: varData } = await graphqlClient.request(VARIANTS_BULK_UPDATE_MUTATION, {
        productId,
        variants: [
          {
            id: targetVariant.id,
            ...(payload.price !== undefined ? { price: payload.price } : {}),
            ...(payload.compareAtPrice !== undefined
              ? { compareAtPrice: payload.compareAtPrice }
              : {}),
            ...(payload.sku !== undefined ? { inventoryItem: { sku: payload.sku } } : {}),
          },
        ],
      });
      assertNoUserErrors(varData?.productVariantsBulkUpdate, 'productVariantsBulkUpdate');
    }

    // 3. Update inventory via InventoryItem + Location + inventorySetQuantities/Adjust
    let inventoryResult = null;
    let resolvedLocationId = null;

    const hasInventoryChange =
      typeof payload.inventoryQuantity === 'number' ||
      typeof payload.inventoryDelta === 'number';

    if (hasInventoryChange) {
      const inventoryItemId = payload.inventoryItemId
        ? normalizeGid(payload.inventoryItemId, 'InventoryItem')
        : targetVariant?.inventoryItem?.id;

      if (!inventoryItemId) {
        throw new NotFoundError('No inventoryItemId found for target variant');
      }

      resolvedLocationId = await resolveLocationId(payload.locationId);
      const matchedVariant =
        existingVariants.find((v) => v.inventoryItem?.id === inventoryItemId) || targetVariant;

      inventoryResult = await ensureTrackedAndSetQuantity({
        inventoryItemId,
        tracked: matchedVariant?.inventoryItem?.tracked,
        existingLevels: matchedVariant?.inventoryItem?.inventoryLevels?.nodes || [],
        locationId: resolvedLocationId,
        quantity: payload.inventoryQuantity,
        delta: payload.inventoryDelta,
        changeFromQuantity: payload.changeFromQuantity ?? null,
        reason: payload.reason,
      });
    }

    const { data: refreshed } = await graphqlClient.request(GET_PRODUCT_BY_ID_QUERY, {
      id: productId,
    });

    invalidateCache();
    logger?.info('Updated Shopify product', { productId, resolvedLocationId });

    return {
      product: mapProductNode(refreshed?.product),
      inventoryAdjustment: inventoryResult,
      locationId: resolvedLocationId,
    };
  }

  return {
    listProducts,
    getProductsByHandles,
    createProduct,
    updateProduct,
    invalidateCache,
  };
}
