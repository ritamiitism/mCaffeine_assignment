import { createApp } from './app.js';

const { app, config, logger } = createApp();

app.listen(config.port, () => {
  logger.info('Shopify Product Management API listening', {
    port: config.port,
    apiVersion: config.apiVersion,
    shopDomain: config.shopDomain || '(not configured)',
  });
});
