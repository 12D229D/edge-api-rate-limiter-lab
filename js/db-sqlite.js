/**
 * SQLite Local Storage & SQL Dump Manager
 * Emula la persistencia SQLite en el navegador (compatible con Cloudflare D1)
 * Permite guardar ejecuciones de simulación, comparar métricas y exportar scripts SQL completos
 */

export class SQLiteSimulatorDB {
  constructor() {
    this.storageKeyRuns = 'edge_rate_limiter_runs_v1';
    this.storageKeyPolicies = 'edge_rate_limiter_policies_v1';
    this.initDefaults();
  }

  initDefaults() {
    if (!localStorage.getItem(this.storageKeyPolicies)) {
      const defaultPolicies = [
        { id: 'pol_token_prod', name: 'API Public Tier - Token Bucket', algorithm: 'token_bucket', capacity: 100, refill_rate: 20.0, window_ms: 1000, burst_tolerance: 25, circuit_breaker_enabled: 1, failure_threshold: 0.4, cooldown_ms: 5000, created_at: new Date().toISOString() },
        { id: 'pol_leaky_smooth', name: 'Microservice Ingress - Leaky Bucket', algorithm: 'leaky_bucket', capacity: 60, refill_rate: 15.0, window_ms: 1000, burst_tolerance: 0, circuit_breaker_enabled: 1, failure_threshold: 0.5, cooldown_ms: 6000, created_at: new Date().toISOString() },
        { id: 'pol_sliding_counter', name: 'Cloudflare Edge Native - Sliding Counter', algorithm: 'sliding_window_counter', capacity: 150, refill_rate: 0, window_ms: 10000, burst_tolerance: 15, circuit_breaker_enabled: 1, failure_threshold: 0.35, cooldown_ms: 5000, created_at: new Date().toISOString() }
      ];
      localStorage.setItem(this.storageKeyPolicies, JSON.stringify(defaultPolicies));
    }

    if (!localStorage.getItem(this.storageKeyRuns)) {
      localStorage.setItem(this.storageKeyRuns, JSON.stringify([]));
    }
  }

  getPolicies() {
    try {
      return JSON.parse(localStorage.getItem(this.storageKeyPolicies) || '[]');
    } catch {
      return [];
    }
  }

  getRuns() {
    try {
      return JSON.parse(localStorage.getItem(this.storageKeyRuns) || '[]');
    } catch {
      return [];
    }
  }

  saveRun(runData) {
    const runs = this.getRuns();
    const newRun = {
      id: 'run_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6),
      policy_id: runData.policyId || 'custom',
      profile_name: runData.profileName || 'Traffic Run',
      algorithm: runData.algorithm,
      total_requests: runData.totalRequests || 0,
      accepted_200: runData.accepted200 || 0,
      limited_429: runData.limited429 || 0,
      circuit_503: runData.circuit503 || 0,
      peak_rps: runData.peakRps || 0,
      avg_latency_ms: runData.avgLatencyMs || 0,
      duration_seconds: runData.durationSeconds || 0,
      created_at: new Date().toISOString()
    };
    runs.unshift(newRun);
    // Limitar a los últimos 50 runs
    if (runs.length > 50) runs.pop();
    localStorage.setItem(this.storageKeyRuns, JSON.stringify(runs));
    return newRun;
  }

  clearRuns() {
    localStorage.setItem(this.storageKeyRuns, JSON.stringify([]));
  }

  generateSQLDump() {
    const policies = this.getPolicies();
    const runs = this.getRuns();

    let sql = `-- ==========================================================\n`;
    sql += `-- Edge API Rate-Limiter SQLite Export (Compatible con SQLite 3.45+ y Cloudflare D1)\n`;
    sql += `-- Generado: ${new Date().toISOString()}\n`;
    sql += `-- ==========================================================\n\n`;

    sql += `PRAGMA foreign_keys = ON;\n\n`;

    sql += `-- Tabla de Políticas de Tráfico\n`;
    for (const p of policies) {
      sql += `INSERT OR REPLACE INTO traffic_policies (id, name, algorithm, capacity, refill_rate, window_ms, burst_tolerance, circuit_breaker_enabled, failure_threshold, cooldown_ms, created_at)\n`;
      sql += `VALUES ('${p.id}', '${p.name.replace(/'/g, "''")}', '${p.algorithm}', ${p.capacity}, ${p.refill_rate}, ${p.window_ms}, ${p.burst_tolerance}, ${p.circuit_breaker_enabled}, ${p.failure_threshold}, ${p.cooldown_ms}, '${p.created_at}');\n`;
    }
    sql += `\n-- Tabla de Pruebas y Simulaciones (Simulation Runs)\n`;
    for (const r of runs) {
      sql += `INSERT INTO simulation_runs (id, policy_id, profile_name, total_requests, accepted_200, limited_429, circuit_503, peak_rps, avg_latency_ms, duration_seconds, created_at)\n`;
      sql += `VALUES ('${r.id}', '${r.policy_id}', '${r.profile_name}', ${r.total_requests}, ${r.accepted_200}, ${r.limited_429}, ${r.circuit_503}, ${r.peak_rps}, ${r.avg_latency_ms}, ${r.duration_seconds}, '${r.created_at}');\n`;
    }

    return sql;
  }
}
