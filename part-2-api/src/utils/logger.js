const SENSITIVE_KEY_PATTERN = /(token|secret|authorization|password|hmac|cookie|api[-_]?key)/i;

/**
 * Recursively redacts secrets, tokens, and HMAC signatures before logging.
 */
export function redactSensitive(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.startsWith('shpat_') || value.startsWith('Bearer ') ? '[REDACTED]' : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitive(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

const LEVEL_PRIORITY = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger(level = 'info') {
  const minPriority = LEVEL_PRIORITY[level] ?? LEVEL_PRIORITY.info;

  const log = (logLevel, message, meta = undefined) => {
    if ((LEVEL_PRIORITY[logLevel] ?? 20) < minPriority) return;

    const entry = {
      timestamp: new Date().toISOString(),
      level: logLevel,
      message,
      ...(meta !== undefined ? { meta: redactSensitive(meta) } : {}),
    };

    const line = JSON.stringify(entry);
    if (logLevel === 'error') {
      console.error(line);
    } else if (logLevel === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (msg, meta) => log('debug', msg, meta),
    info: (msg, meta) => log('info', msg, meta),
    warn: (msg, meta) => log('warn', msg, meta),
    error: (msg, meta) => log('error', msg, meta),
  };
}
