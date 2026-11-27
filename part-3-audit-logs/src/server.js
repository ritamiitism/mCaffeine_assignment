import { createApp } from './app.js';
import { createLogger } from './utils/logger.js';
import { loadConfig } from './config/env.js';

const config = loadConfig();
const logger = createLogger(config.logLevel);
const { app } = createApp({ config, logger });

app.listen(config.port, () => {
  logger.info('Centralized Master Logs server running', {
    port: config.port,
    dashboardUrl: `http://localhost:${config.port}`,
  });
});
