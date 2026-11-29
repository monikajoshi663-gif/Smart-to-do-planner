const RATE_WINDOW_MS = 60 * 1000;

/**
 * Per-IP rate limiter (requests/minute) and global daily Gemini call budget guard.
 */
export class AILimiter {
  /**
   * @param {object} [options]
   * @param {number} [options.rateLimitPerMin]
   * @param {number} [options.maxDailyCalls]
   * @param {() => number} [options.now]
   */
  constructor({
    rateLimitPerMin = Number(process.env.AI_RATE_LIMIT_PER_MIN) || 10,
    maxDailyCalls = Number(process.env.MAX_DAILY_AI_CALLS) || 200,
    now = () => Date.now(),
  } = {}) {
    this.rateLimitPerMin = rateLimitPerMin > 0 ? rateLimitPerMin : 10;
    this.maxDailyCalls = maxDailyCalls >= 0 ? maxDailyCalls : 200;
    this.now = now;
    this.ipBuckets = new Map();
    this.dailyCount = 0;
    this.dailyDate = this.#currentDayKey();
  }

  #currentDayKey() {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  #rolloverIfNeeded() {
    const today = this.#currentDayKey();
    if (today !== this.dailyDate) {
      this.dailyDate = today;
      this.dailyCount = 0;
    }
  }

  /**
   * Checks and records a per-IP AI request in the 60s sliding window.
   * @param {string} ip
   * @returns {{ allowed: boolean, remaining: number, retryAfterSec: number }}
   */
  checkRateLimit(ip = 'unknown') {
    const current = this.now();
    const cutoff = current - RATE_WINDOW_MS;
    const timestamps = (this.ipBuckets.get(ip) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.rateLimitPerMin) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - current) / 1000));
      this.ipBuckets.set(ip, timestamps);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    timestamps.push(current);
    this.ipBuckets.set(ip, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, this.rateLimitPerMin - timestamps.length),
      retryAfterSec: 0,
    };
  }

  /**
   * Returns true if the global daily Gemini budget has capacity left.
   */
  hasDailyBudget() {
    this.#rolloverIfNeeded();
    return this.dailyCount < this.maxDailyCalls;
  }

  /**
   * Consumes one call from the daily Gemini budget.
   */
  consumeDailyBudget() {
    this.#rolloverIfNeeded();
    if (this.dailyCount >= this.maxDailyCalls) {
      return false;
    }
    this.dailyCount += 1;
    return true;
  }

  getStatus() {
    this.#rolloverIfNeeded();
    return {
      date: this.dailyDate,
      used: this.dailyCount,
      limit: this.maxDailyCalls,
      remaining: Math.max(0, this.maxDailyCalls - this.dailyCount),
      rateLimitPerMin: this.rateLimitPerMin,
    };
  }
}
