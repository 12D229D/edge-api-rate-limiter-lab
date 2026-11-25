-- Esquema SQLite para Edge API Rate-Limiter & Traffic Shaping Simulator
-- Compatible con SQLite 3.45+ y Cloudflare D1

CREATE TABLE IF NOT EXISTS traffic_policies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    algorithm TEXT NOT NULL CHECK(algorithm IN ('token_bucket', 'leaky_bucket', 'fixed_window', 'sliding_window_log', 'sliding_window_counter')),
    capacity INTEGER NOT NULL DEFAULT 100,
    refill_rate REAL NOT NULL DEFAULT 10.0,
    window_ms INTEGER NOT NULL DEFAULT 60000,
    burst_tolerance INTEGER NOT NULL DEFAULT 20,
    circuit_breaker_enabled INTEGER NOT NULL DEFAULT 1,
    failure_threshold REAL NOT NULL DEFAULT 0.5,
    cooldown_ms INTEGER NOT NULL DEFAULT 5000,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS simulation_runs (
    id TEXT PRIMARY KEY,
    policy_id TEXT,
    profile_name TEXT NOT NULL,
    total_requests INTEGER NOT NULL DEFAULT 0,
    accepted_200 INTEGER NOT NULL DEFAULT 0,
    limited_429 INTEGER NOT NULL DEFAULT 0,
    circuit_503 INTEGER NOT NULL DEFAULT 0,
    peak_rps REAL NOT NULL DEFAULT 0.0,
    avg_latency_ms REAL NOT NULL DEFAULT 0.0,
    duration_seconds REAL NOT NULL DEFAULT 0.0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(policy_id) REFERENCES traffic_policies(id)
);

CREATE TABLE IF NOT EXISTS latency_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    timestamp_offset_ms INTEGER NOT NULL,
    rps REAL NOT NULL,
    status_code INTEGER NOT NULL,
    remaining_tokens REAL NOT NULL,
    circuit_state TEXT NOT NULL,
    FOREIGN KEY(run_id) REFERENCES simulation_runs(id)
);

-- Índices para consultas eficientes de telemetría y reportes
CREATE INDEX IF NOT EXISTS idx_sim_policy ON simulation_runs(policy_id);
CREATE INDEX IF NOT EXISTS idx_metrics_run ON latency_metrics(run_id);

-- Inserción de políticas de muestra preconfiguradas
INSERT OR IGNORE INTO traffic_policies (id, name, algorithm, capacity, refill_rate, window_ms, burst_tolerance, circuit_breaker_enabled, failure_threshold, cooldown_ms) VALUES
('pol_token_prod', 'API Public Tier - Token Bucket', 'token_bucket', 100, 20.0, 1000, 25, 1, 0.4, 5000),
('pol_leaky_smooth', 'Microservice Ingress - Leaky Bucket', 'leaky_bucket', 60, 15.0, 1000, 0, 1, 0.5, 6000),
('pol_fixed_legacy', 'Legacy Gateway - Fixed Window', 'fixed_window', 120, 0, 60000, 0, 0, 0.5, 5000),
('pol_sliding_log', 'High Precision Audit - Sliding Log', 'sliding_window_log', 80, 0, 60000, 0, 1, 0.3, 4000),
('pol_sliding_counter', 'Cloudflare Edge Native - Sliding Counter', 'sliding_window_counter', 150, 0, 60000, 15, 1, 0.35, 5000);
