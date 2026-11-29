import crypto from 'node:crypto';

export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Computes a deterministic SHA-256 cache key for a namespace and payload.
 * @param {string} namespace
 * @param {unknown} payload
 * @returns {string}
 */
export function hashCacheKey(namespace, payload) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return `${namespace}:${crypto.createHash('sha256').update(serialized).digest('hex')}`;
}

/**
 * Simple in-memory TTL cache for AI responses.
 */
export class TTLCache {
  /**
   * @param {object} [options]
   * @param {number} [options.ttlMs]
   * @param {() => number} [options.now]
   */
  constructor({ ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    this.store.set(key, {
      value,
      expiresAt: this.now() + ttlMs,
    });
    return value;
  }

  has(key) {
    return this.get(key) !== undefined;
  }

  size() {
    // Evict expired keys lazily on size check
    const current = this.now();
    for (const [k, entry] of this.store.entries()) {
      if (current >= entry.expiresAt) {
        this.store.delete(k);
      }
    }
    return this.store.size;
  }

  clear() {
    this.store.clear();
  }
}
