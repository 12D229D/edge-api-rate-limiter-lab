/**
 * Rate Limiting Algorithms Implementation for Edge Simulator
 * Algoritmos implementados con rigor matemático:
 * 1. Token Bucket (Ráfagas permitidas + refill rate continuo)
 * 2. Leaky Bucket (Cola FIFO con desagüe constante / Traffic Shaping)
 * 3. Fixed Window Counter (Ventana de tiempo rígida, vulnerable a Boundary Bursts)
 * 4. Sliding Window Log (Registro exacto por timestamp, alta memoria pero 100% preciso)
 * 5. Sliding Window Counter (Aproximación por interpolación ponderada: actual + peso*(anterior))
 */

export class TokenBucket {
  constructor(config = {}) {
    this.capacity = config.capacity ?? 50;       // Max tokens en el cubo
    this.refillRate = config.refillRate ?? 10;   // Tokens agregados por segundo
    this.tokens = this.capacity;
    this.lastRefill = performance.now();
    this.cost = config.cost ?? 1;
  }

  reset() {
    this.tokens = this.capacity;
    this.lastRefill = performance.now();
  }

  refill(now = performance.now()) {
    const elapsedSec = (now - this.lastRefill) / 1000;
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillRate);
      this.lastRefill = now;
    }
  }

  check(now = performance.now(), cost = this.cost) {
    this.refill(now);
    const allowed = this.tokens >= cost;
    if (allowed) {
      this.tokens -= cost;
    }
    const resetSec = Math.max(0, (cost - this.tokens) / this.refillRate);
    return {
      allowed,
      limit: this.capacity,
      remaining: Math.max(0, Math.floor(this.tokens)),
      resetMs: Math.ceil(resetSec * 1000),
      retryAfter: allowed ? 0 : Math.ceil(resetSec),
      fillRatio: Math.min(1, Math.max(0, this.tokens / this.capacity)),
      detail: `Tokens: ${this.tokens.toFixed(1)} / ${this.capacity} (+${this.refillRate}/s)`
    };
  }
}

export class LeakyBucket {
  constructor(config = {}) {
    this.capacity = config.capacity ?? 40;       // Tamaño máximo de la cola
    this.leakRate = config.leakRate ?? 8;         // Peticiones drenadas/procesadas por segundo
    this.queue = 0;                              // Agua actual en el cubo (solicitudes pendientes)
    this.lastLeak = performance.now();
  }

  reset() {
    this.queue = 0;
    this.lastLeak = performance.now();
  }

  leak(now = performance.now()) {
    const elapsedSec = (now - this.lastLeak) / 1000;
    if (elapsedSec > 0) {
      this.queue = Math.max(0, this.queue - elapsedSec * this.leakRate);
      this.lastLeak = now;
    }
  }

  check(now = performance.now()) {
    this.leak(now);
    const allowed = this.queue + 1 <= this.capacity;
    if (allowed) {
      this.queue += 1;
    }
    const emptyTimeSec = this.queue / this.leakRate;
    return {
      allowed,
      limit: this.capacity,
      remaining: Math.max(0, Math.floor(this.capacity - this.queue)),
      resetMs: Math.ceil(emptyTimeSec * 1000),
      retryAfter: allowed ? 0 : Math.ceil(1 / this.leakRate),
      fillRatio: Math.min(1, Math.max(0, this.queue / this.capacity)),
      detail: `Queue: ${this.queue.toFixed(1)} / ${this.capacity} (Drenaje: ${this.leakRate}/s)`
    };
  }
}

export class FixedWindowCounter {
  constructor(config = {}) {
    this.limit = config.limit ?? 60;
    this.windowMs = config.windowMs ?? 10000; // 10 segundos para demostración rápida en lab
    this.currentWindowStart = Math.floor(performance.now() / this.windowMs) * this.windowMs;
    this.count = 0;
  }

  reset() {
    this.count = 0;
    this.currentWindowStart = Math.floor(performance.now() / this.windowMs) * this.windowMs;
  }

  check(now = performance.now()) {
    const windowStart = Math.floor(now / this.windowMs) * this.windowMs;
    if (windowStart > this.currentWindowStart) {
      this.currentWindowStart = windowStart;
      this.count = 0;
    }

    const allowed = this.count < this.limit;
    if (allowed) {
      this.count++;
    }

    const resetMs = (this.currentWindowStart + this.windowMs) - now;
    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, this.limit - this.count),
      resetMs: Math.max(0, Math.ceil(resetMs)),
      retryAfter: allowed ? 0 : Math.ceil(resetMs / 1000),
      fillRatio: Math.min(1, this.count / this.limit),
      windowProgress: ((now - this.currentWindowStart) / this.windowMs),
      detail: `Ventana actual: ${this.count} / ${this.limit} (Resetea en ${(resetMs/1000).toFixed(1)}s)`
    };
  }
}

export class SlidingWindowLog {
  constructor(config = {}) {
    this.limit = config.limit ?? 50;
    this.windowMs = config.windowMs ?? 10000;
    this.timestamps = [];
  }

  reset() {
    this.timestamps = [];
  }

  clean(now = performance.now()) {
    const threshold = now - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= threshold) {
      this.timestamps.shift();
    }
  }

  check(now = performance.now()) {
    this.clean(now);
    const allowed = this.timestamps.length < this.limit;
    if (allowed) {
      this.timestamps.push(now);
    }

    const oldest = this.timestamps[0] ?? now;
    const resetMs = this.timestamps.length > 0 ? Math.max(0, (oldest + this.windowMs) - now) : 0;

    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, this.limit - this.timestamps.length),
      resetMs: Math.ceil(resetMs),
      retryAfter: allowed ? 0 : Math.ceil(resetMs / 1000),
      fillRatio: Math.min(1, this.timestamps.length / this.limit),
      detail: `Log exacto: ${this.timestamps.length} reqs en ventana de ${(this.windowMs/1000).toFixed(0)}s`
    };
  }
}

export class SlidingWindowCounter {
  constructor(config = {}) {
    this.limit = config.limit ?? 60;
    this.windowMs = config.windowMs ?? 10000;
    this.currentWindowStart = Math.floor(performance.now() / this.windowMs) * this.windowMs;
    this.prevCount = 0;
    this.currCount = 0;
  }

  reset() {
    this.prevCount = 0;
    this.currCount = 0;
    this.currentWindowStart = Math.floor(performance.now() / this.windowMs) * this.windowMs;
  }

  check(now = performance.now()) {
    const windowStart = Math.floor(now / this.windowMs) * this.windowMs;
    const windowsPassed = Math.floor((windowStart - this.currentWindowStart) / this.windowMs);

    if (windowsPassed === 1) {
      this.prevCount = this.currCount;
      this.currCount = 0;
      this.currentWindowStart = windowStart;
    } else if (windowsPassed > 1) {
      this.prevCount = 0;
      this.currCount = 0;
      this.currentWindowStart = windowStart;
    }

    // Ponderación de la ventana anterior
    const progressInCurrent = (now - this.currentWindowStart) / this.windowMs;
    const weightPrev = Math.max(0, 1 - progressInCurrent);
    const estimatedCount = (this.prevCount * weightPrev) + this.currCount;

    const allowed = estimatedCount < this.limit;
    if (allowed) {
      this.currCount++;
    }

    const resetMs = (this.currentWindowStart + this.windowMs) - now;
    const effectiveTotal = Math.round(estimatedCount);

    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, Math.floor(this.limit - estimatedCount)),
      resetMs: Math.max(0, Math.ceil(resetMs)),
      retryAfter: allowed ? 0 : Math.ceil(resetMs / 1000),
      fillRatio: Math.min(1, estimatedCount / this.limit),
      windowProgress: progressInCurrent,
      prevCount: this.prevCount,
      currCount: this.currCount,
      detail: `Estimado: ${estimatedCount.toFixed(1)} / ${this.limit} (Prev: ${this.prevCount}×${weightPrev.toFixed(2)} + Act: ${this.currCount})`
    };
  }
}
