const SENSITIVE_KEY_PATTERN = /(token|secret|authorization|password|hmac|ciphertext|encryptionKey)/i;

function redact(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.startsWith('shpat_') ? '[REDACTED]' : value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => redact(v, depth + 1));
  }
  if (typeof value === 'object') {
    const copy = {};
    for (const [k, v] of Object.entries(value)) {
      copy[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return copy;
  }
  return value;
}

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger(level = 'info') {
  const min = LEVELS[level] ?? LEVELS.info;
  const write = (lvl, message, meta) => {
    if ((LEVELS[lvl] ?? 20) < min) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level: lvl,
      message,
      ...(meta !== undefined ? { meta: redact(meta) } : {}),
    };
    const out = JSON.stringify(entry);
    if (lvl === 'error') console.error(out);
    else if (lvl === 'warn') console.warn(out);
    else console.log(out);
  };

  return {
    debug: (m, meta) => write('debug', m, meta),
    info: (m, meta) => write('info', m, meta),
    warn: (m, meta) => write('warn', m, meta),
    error: (m, meta) => write('error', m, meta),
  };
}
