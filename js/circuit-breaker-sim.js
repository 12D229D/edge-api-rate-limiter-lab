/**
 * Circuit Breaker State Machine & Backoff Jitter Simulator
 * Estados: CLOSED (Operación normal), OPEN (Fallo sostenido, rechaza con 503), HALF_OPEN (Prueba de sondeo)
 * Resiliencia: Exponential Backoff con Full Jitter, Equal Jitter y Decorrelated Jitter
 */

export const CircuitState = {
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN'
};

export class CircuitBreaker {
  constructor(config = {}) {
    this.failureThreshold = config.failureThreshold ?? 0.5; // Tasa de fallo para abrir (50%)
    this.volumeThreshold = config.volumeThreshold ?? 10;   // Mínimo de peticiones antes de evaluar
    this.cooldownMs = config.cooldownMs ?? 5000;           // Tiempo que permanece OPEN antes de pasar a HALF_OPEN
    this.halfOpenSuccessThreshold = config.halfOpenSuccessThreshold ?? 3; // Éxitos seguidos para cerrar

    this.state = CircuitState.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.consecutiveSuccesses = 0;
    this.lastStateChange = performance.now();
    this.openUntil = 0;
    this.lastError = null;
  }

  reset() {
    this.state = CircuitState.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.consecutiveSuccesses = 0;
    this.lastStateChange = performance.now();
    this.openUntil = 0;
  }

  canExecute(now = performance.now()) {
    if (this.state === CircuitState.OPEN) {
      if (now >= this.openUntil) {
        this.transitionTo(CircuitState.HALF_OPEN, now);
        return { allowed: true, state: this.state, reason: 'Probe request (Half-Open)' };
      }
      const remainingSec = ((this.openUntil - now) / 1000).toFixed(1);
      return { allowed: false, state: this.state, reason: `Circuit is OPEN. Cooldown active (${remainingSec}s restantes)` };
    }
    return { allowed: true, state: this.state, reason: 'Normal flow' };
  }

  recordSuccess(now = performance.now()) {
    this.successCount++;
    if (this.state === CircuitState.HALF_OPEN) {
      this.consecutiveSuccesses++;
      if (this.consecutiveSuccesses >= this.halfOpenSuccessThreshold) {
        this.transitionTo(CircuitState.CLOSED, now);
      }
    }
  }

  recordFailure(now = performance.now()) {
    this.failureCount++;
    this.consecutiveSuccesses = 0;

    if (this.state === CircuitState.HALF_OPEN) {
      // Un fallo en HALF-OPEN vuelve a abrir inmediatamente
      this.transitionTo(CircuitState.OPEN, now);
      return;
    }

    const total = this.successCount + this.failureCount;
    if (total >= this.volumeThreshold) {
      const rate = this.failureCount / total;
      if (rate >= this.failureThreshold) {
        this.transitionTo(CircuitState.OPEN, now);
      }
    }
  }

  transitionTo(newState, now = performance.now()) {
    const prevState = this.state;
    this.state = newState;
    this.lastStateChange = now;

    if (newState === CircuitState.OPEN) {
      this.openUntil = now + this.cooldownMs;
    } else if (newState === CircuitState.CLOSED) {
      // Limpiar contadores para la siguiente ventana
      this.failureCount = 0;
      this.successCount = 0;
      this.consecutiveSuccesses = 0;
    } else if (newState === CircuitState.HALF_OPEN) {
      this.consecutiveSuccesses = 0;
    }

    return { from: prevState, to: newState, at: now };
  }

  getMetrics() {
    const total = this.successCount + this.failureCount;
    const failRate = total > 0 ? (this.failureCount / total) * 100 : 0;
    return {
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      total,
      failureRatePercent: failRate.toFixed(1),
      cooldownRemainingMs: Math.max(0, this.openUntil - performance.now())
    };
  }
}

/**
 * Calculador de Estrategias de Reintento (Backoff + Jitter)
 * Previene el temido efecto "Thundering Herd" en microservicios
 */
export class BackoffSimulator {
  static calculate(type, attempt, baseMs = 200, capMs = 10000) {
    const temp = Math.min(capMs, baseMs * Math.pow(2, attempt));
    switch (type) {
      case 'none': // Sin backoff
        return baseMs;
      case 'exponential': // Exponencial puro (sin jitter)
        return temp;
      case 'full_jitter': // Full Jitter: Uniform(0, temp)
        return Math.floor(Math.random() * temp);
      case 'equal_jitter': { // Equal Jitter: (temp / 2) + Uniform(0, temp / 2)
        const half = temp / 2;
        return Math.floor(half + Math.random() * half);
      }
      case 'decorrelated_jitter': { // Decorrelated Jitter: Uniform(base, prev * 3)
        const prev = baseMs * Math.pow(1.5, Math.max(0, attempt - 1));
        return Math.floor(Math.min(capMs, baseMs + Math.random() * (prev * 3 - baseMs)));
      }
      default:
        return temp;
    }
  }
}
