import { createApp } from './app.js';
import { createLogger } from './utils/logger.js';
import { loadConfig } from './config/env.js';

const config = loadConfig();
const logger = createLogger(config.logLevel);
const { app, auditService } = createApp({ config, logger });

async function pollLiveStores() {
  const stores = auditService.listStores().filter((s) => s.has_token);
  for (const store of stores) {
    try {
      const result = await auditService.syncShopifyEventsForStore(store.id);
      if (result.syncedCount > 0) {
        logger.info('Auto-synced Shopify Events API', {
          shopDomain: store.shop_domain,
          syncedCount: result.syncedCount,
        });
      }
    } catch (err) {
      logger.warn('Auto-sync failed for store', {
        shopDomain: store.shop_domain,
        error: err.message,
      });
    }
  }
}

app.listen(config.port, () => {
  logger.info('Centralized Master Logs server running', {
    port: config.port,
    dashboardUrl: `http://localhost:${config.port}`,
  });

  // Initial sync shortly after boot, then poll every 30s for live Shopify Admin changes
  setTimeout(pollLiveStores, 2000).unref();
  setInterval(pollLiveStores, 30000).unref();
});
