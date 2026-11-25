import {
  TokenBucket,
  LeakyBucket,
  FixedWindowCounter,
  SlidingWindowLog,
  SlidingWindowCounter
} from './ratelimit-algorithms.js';
import { CircuitBreaker, CircuitState, BackoffSimulator } from './circuit-breaker-sim.js';
import { TrafficCanvas } from './traffic-canvas.js';
import { SQLiteSimulatorDB } from './db-sqlite.js';
import { EdgeCodeGenerator } from './edge-code-generator.js';

// Estado global de la aplicación
const state = {
  algorithmType: 'token_bucket',
  algorithmInstance: null,
  circuitBreaker: new CircuitBreaker({ failureThreshold: 0.4, cooldownMs: 5000 }),
  trafficProfile: 'constant', // constant, burst, botnet, edge_spike
  targetRps: 20,
  upstreamFailureRate: 0.05, // 5% de fallos aleatorios en upstream
  isRunning: false,
  
  // Contadores de sesión
  totalRequests: 0,
  accepted200: 0,
  limited429: 0,
  circuit503: 0,
  peakRps: 0,
  
  // Multi-clientes
  clients: [
    { ip: '198.51.100.14', tier: 'Free', apiKey: 'cf_live_free_7a9' },
    { ip: '203.0.113.88', tier: 'Pro', apiKey: 'cf_live_pro_88b' },
    { ip: '192.0.2.105', tier: 'Enterprise', apiKey: 'cf_live_ent_001' }
  ],
  selectedClientIdx: 0,
  
  // Tiempos
  lastTick: performance.now(),
  lastSecCount: 0,
  secTimer: performance.now(),
  startTime: performance.now()
};

// Instanciación de componentes
const db = new SQLiteSimulatorDB();
let canvasEngine = null;

// Inicialización de Algoritmo
function initAlgorithm(type) {
  state.algorithmType = type;
  const cap = parseInt(document.getElementById('input-capacity').value, 10) || 50;
  const rate = parseFloat(document.getElementById('input-refill').value) || 15;
  const win = parseInt(document.getElementById('input-window').value, 10) * 1000 || 10000;

  switch (type) {
    case 'token_bucket':
      state.algorithmInstance = new TokenBucket({ capacity: cap, refillRate: rate });
      break;
    case 'leaky_bucket':
      state.algorithmInstance = new LeakyBucket({ capacity: cap, leakRate: rate });
      break;
    case 'fixed_window':
      state.algorithmInstance = new FixedWindowCounter({ limit: cap, windowMs: win });
      break;
    case 'sliding_window_log':
      state.algorithmInstance = new SlidingWindowLog({ limit: cap, windowMs: win });
      break;
    case 'sliding_window_counter':
      state.algorithmInstance = new SlidingWindowCounter({ limit: cap, windowMs: win });
      break;
  }
}

// Bucle de Simulación a 60 FPS
let animFrameId = null;
let reqAccumulator = 0;

function simulationLoop(now) {
  if (!state.isRunning) {
    animFrameId = requestAnimationFrame(simulationLoop);
    renderOnlyVisuals(now);
    return;
  }

  const dtSec = (now - state.lastTick) / 1000;
  state.lastTick = now;

  // Determinar RPS dinámico según el perfil
  let currentTargetRps = state.targetRps;
  if (state.trafficProfile === 'burst') {
    // Ráfaga periódica cada 4 segundos
    const cycle = (now / 1000) % 4;
    currentTargetRps = cycle < 0.6 ? state.targetRps * 3.5 : state.targetRps * 0.4;
  } else if (state.trafficProfile === 'botnet') {
    // Tráfico caótico e invasivo
    currentTargetRps = state.targetRps * (1.5 + Math.random() * 2.2);
  } else if (state.trafficProfile === 'edge_spike') {
    // Pico en el segundo 59 (para poner a prueba Fixed Window Boundary Burst)
    const subSec = (now / 1000) % 10;
    currentTargetRps = subSec > 8.5 ? state.targetRps * 4 : state.targetRps;
  }

  // Generar peticiones acumuladas
  reqAccumulator += currentTargetRps * dtSec;
  const reqsToExecute = Math.floor(reqAccumulator);
  reqAccumulator -= reqsToExecute;

  let currentBatch200 = 0;
  let currentBatch429 = 0;
  let currentBatch503 = 0;

  for (let i = 0; i < reqsToExecute; i++) {
    const res = processSingleRequest(now);
    if (res.status === 200) currentBatch200++;
    else if (res.status === 429) currentBatch429++;
    else if (res.status === 503) currentBatch503++;
  }

  // Monitoreo de RPS por segundo
  state.lastSecCount += reqsToExecute;
  if (now - state.secTimer >= 1000) {
    const rps = state.lastSecCount;
    if (rps > state.peakRps) state.peakRps = rps;
    document.getElementById('metric-rps').textContent = `${rps} req/s`;
    document.getElementById('metric-peak').textContent = `${state.peakRps} req/s`;
    canvasEngine.addSample(currentBatch200, currentBatch429, currentBatch503);
    state.lastSecCount = 0;
    state.secTimer = now;
  }

  // Actualizar métricas UI
  updateTelemetryUI();

  // Renderizar gráficos Canvas
  renderOnlyVisuals(now);

  animFrameId = requestAnimationFrame(simulationLoop);
}

function processSingleRequest(now) {
  state.totalRequests++;

  // 1. Evaluar Circuit Breaker
  const circuitCheck = state.circuitBreaker.canExecute(now);
  if (!circuitCheck.allowed) {
    state.circuit503++;
    canvasEngine.emitParticle(503);
    updateHttpInspector(503, {
      limit: 0,
      remaining: 0,
      resetMs: state.circuitBreaker.cooldownRemainingMs || 5000,
      retryAfter: Math.ceil((state.circuitBreaker.cooldownRemainingMs || 5000) / 1000)
    }, circuitCheck.reason);
    return { status: 503 };
  }

  // 2. Evaluar Algoritmo de Rate Limiting
  const result = state.algorithmInstance.check(now);

  if (!result.allowed) {
    state.limited429++;
    canvasEngine.emitParticle(429);
    updateHttpInspector(429, result, 'Rate limit exceeded: quota exhausted.');
    return { status: 429 };
  }

  // 3. Simular llamada a Upstream Service con probabilidad de fallo
  const isUpstreamFail = Math.random() < state.upstreamFailureRate;
  if (isUpstreamFail) {
    state.circuitBreaker.recordFailure(now);
  } else {
    state.circuitBreaker.recordSuccess(now);
  }

  state.accepted200++;
  canvasEngine.emitParticle(200);
  updateHttpInspector(200, result, 'Request routed successfully to edge worker.');
  return { status: 200 };
}

function renderOnlyVisuals(now) {
  const algoState = state.algorithmInstance.check(now, 0); // Check sin costo para inspección visual
  const circuitMetrics = state.circuitBreaker.getMetrics();
  canvasEngine.renderTrafficChart(state.lastSecCount, state.peakRps);
  canvasEngine.renderAlgorithmVisual(state.algorithmType, algoState, circuitMetrics);
}

function updateTelemetryUI() {
  document.getElementById('metric-total').textContent = state.totalRequests;
  document.getElementById('metric-accepted').textContent = state.accepted200;
  document.getElementById('metric-limited').textContent = state.limited429;
  
  const acceptRate = state.totalRequests > 0 
    ? ((state.accepted200 / state.totalRequests) * 100).toFixed(1) 
    : '100.0';
  document.getElementById('metric-pass-rate').textContent = `${acceptRate}%`;

  // Circuit Breaker Estado Badge
  const cbStateEl = document.getElementById('cb-status-badge');
  const cbMetrics = state.circuitBreaker.getMetrics();
  cbStateEl.textContent = cbMetrics.state;
  cbStateEl.className = 'status-badge ' + (
    cbMetrics.state === 'CLOSED' ? 'status-200' : (cbMetrics.state === 'OPEN' ? 'status-503' : 'status-429')
  );
}

function updateHttpInspector(status, details, reason) {
  const statusEl = document.getElementById('http-code-badge');
  statusEl.textContent = status === 200 ? '200 OK' : (status === 429 ? '429 Too Many Requests' : '503 Service Unavailable');
  statusEl.className = 'status-badge ' + (status === 200 ? 'status-200' : (status === 429 ? 'status-429' : 'status-503'));

  document.getElementById('http-detail-reason').textContent = reason;
  document.getElementById('header-rl-limit').textContent = details.limit ?? 100;
  document.getElementById('header-rl-remaining').textContent = details.remaining ?? 0;
  document.getElementById('header-rl-reset').textContent = `${((details.resetMs ?? 1000) / 1000).toFixed(2)}s`;
  document.getElementById('header-retry-after').textContent = `${details.retryAfter ?? 0}s`;
}

// Configuración de Eventos UI
function setupEventListeners() {
  const selectAlgo = document.getElementById('select-algo');
  const selectProfile = document.getElementById('select-profile');
  const rangeRps = document.getElementById('range-rps');
  const valRps = document.getElementById('val-rps');
  const btnToggleSim = document.getElementById('btn-toggle-sim');
  const btnSingleReq = document.getElementById('btn-single-req');
  const btnReset = document.getElementById('btn-reset');
  const btnSaveSql = document.getElementById('btn-save-sql');
  const btnExportSql = document.getElementById('btn-export-sql');
  const btnGenerateCode = document.getElementById('btn-generate-code');
  const btnTriggerFault = document.getElementById('btn-trigger-fault');

  selectAlgo.addEventListener('change', (e) => {
    initAlgorithm(e.target.value);
    document.getElementById('algo-desc').textContent = getAlgoDescription(e.target.value);
  });

  selectProfile.addEventListener('change', (e) => {
    state.trafficProfile = e.target.value;
  });

  rangeRps.addEventListener('input', (e) => {
    state.targetRps = parseInt(e.target.value, 10);
    valRps.textContent = `${state.targetRps} req/s`;
  });

  document.getElementById('input-capacity').addEventListener('change', () => initAlgorithm(state.algorithmType));
  document.getElementById('input-refill').addEventListener('change', () => initAlgorithm(state.algorithmType));
  document.getElementById('input-window').addEventListener('change', () => initAlgorithm(state.algorithmType));

  btnToggleSim.addEventListener('click', () => {
    state.isRunning = !state.isRunning;
    if (state.isRunning) {
      btnToggleSim.textContent = '⏸ Pausar Simulación';
      btnToggleSim.classList.replace('btn-primary', 'btn-secondary');
      state.lastTick = performance.now();
    } else {
      btnToggleSim.textContent = '▶ Iniciar Tráfico Continuo';
      btnToggleSim.classList.replace('btn-secondary', 'btn-primary');
    }
  });

  btnSingleReq.addEventListener('click', () => {
    processSingleRequest(performance.now());
    updateTelemetryUI();
  });

  btnTriggerFault.addEventListener('click', () => {
    // Inyecta 15 fallos consecutivos de upstream para disparar el Circuit Breaker inmediatamente
    for (let i = 0; i < 15; i++) {
      state.circuitBreaker.recordFailure(performance.now());
    }
    updateTelemetryUI();
  });

  btnReset.addEventListener('click', () => {
    state.totalRequests = 0;
    state.accepted200 = 0;
    state.limited429 = 0;
    state.circuit503 = 0;
    state.peakRps = 0;
    initAlgorithm(state.algorithmType);
    state.circuitBreaker.reset();
    updateTelemetryUI();
  });

  btnSaveSql.addEventListener('click', () => {
    const elapsedSec = ((performance.now() - state.startTime) / 1000).toFixed(1);
    const run = db.saveRun({
      policyId: `pol_${state.algorithmType}`,
      profileName: `Perfil: ${state.trafficProfile} (${state.targetRps} RPS)`,
      algorithm: state.algorithmType,
      totalRequests: state.totalRequests,
      accepted200: state.accepted200,
      limited429: state.limited429,
      circuit503: state.circuit503,
      peakRps: state.peakRps,
      durationSeconds: elapsedSec
    });
    renderSqlTable();
    alert(`Ejecución guardada en SQLite local: ${run.id}`);
  });

  btnExportSql.addEventListener('click', () => {
    const sql = db.generateSQLDump();
    const blob = new Blob([sql], { type: 'text/sql' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `edge_api_rate_limiter_${Date.now()}.sql`;
    a.click();
    URL.revokeObjectURL(url);
  });

  btnGenerateCode.addEventListener('click', () => {
    const code = EdgeCodeGenerator.generateCloudflareWorker(state.algorithmType, {
      capacity: parseInt(document.getElementById('input-capacity').value, 10),
      refillRate: parseFloat(document.getElementById('input-refill').value),
      windowMs: parseInt(document.getElementById('input-window').value, 10) * 1000
    });
    document.getElementById('code-output').textContent = code;
  });

  // Selector de Clientes
  const selectClient = document.getElementById('select-client');
  selectClient.addEventListener('change', (e) => {
    state.selectedClientIdx = parseInt(e.target.value, 10);
    const c = state.clients[state.selectedClientIdx];
    document.getElementById('client-ip-display').textContent = c.ip;
    document.getElementById('client-apikey-display').textContent = c.apiKey;
    document.getElementById('client-tier-display').textContent = c.tier;
  });

  // Reintento con Jitter interactivo
  document.getElementById('btn-test-jitter').addEventListener('click', () => {
    const strategy = document.getElementById('select-jitter-strat').value;
    const base = parseInt(document.getElementById('input-jitter-base').value, 10) || 200;
    const list = document.getElementById('jitter-results-list');
    list.innerHTML = '';
    
    for (let attempt = 0; attempt < 5; attempt++) {
      const wait = BackoffSimulator.calculate(strategy, attempt, base);
      const li = document.createElement('li');
      li.textContent = `Intento #${attempt + 1}: Espera de ${wait} ms (Backoff ${strategy})`;
      list.appendChild(li);
    }
  });

  window.addEventListener('resize', () => {
    canvasEngine.resize();
  });
}

function renderSqlTable() {
  const runs = db.getRuns();
  const tbody = document.getElementById('sql-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';
  
  runs.slice(0, 10).forEach(r => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${r.id.substring(0, 10)}...</td>
      <td><strong>${r.algorithm}</strong></td>
      <td>${r.total_requests}</td>
      <td style="color: var(--accent-emerald)">${r.accepted_200}</td>
      <td style="color: var(--accent-amber)">${r.limited_429}</td>
      <td style="color: var(--accent-rose)">${r.circuit_503}</td>
      <td>${r.peak_rps}</td>
    `;
    tbody.appendChild(tr);
  });
}

function getAlgoDescription(type) {
  switch (type) {
    case 'token_bucket':
      return 'Cubeta de tokens recargada a ritmo constante. Permite ráfagas cortas mientras haya tokens disponibles (Estándar en AWS, Cloudflare, Stripe).';
    case 'leaky_bucket':
      return 'Cola FIFO de capacidad fija con drenaje a tasa constante. Aplica Traffic Shaping eliminando picos y suavizando el flujo.';
    case 'fixed_window':
      return 'Contador en una ventana de tiempo estricta. Rápido y ligero en memoria, pero vulnerable a 2x ráfagas en el borde del minuto (Boundary Burst).';
    case 'sliding_window_log':
      return 'Guarda cada timestamp de petición. 100% exacto pero consume más memoria en el Edge.';
    case 'sliding_window_counter':
      return 'Híbrido de alta eficiencia: combina la ventana previa y la actual mediante interpolación ponderada. El estándar de oro en Gateways Cloudflare/Zuplo.';
  }
}

// Inicialización
window.addEventListener('DOMContentLoaded', () => {
  const canvasTraffic = document.getElementById('canvas-traffic');
  const canvasAlgorithm = document.getElementById('canvas-algorithm');
  
  canvasEngine = new TrafficCanvas(canvasTraffic, canvasAlgorithm);
  canvasEngine.resize();

  initAlgorithm('token_bucket');
  setupEventListeners();
  renderSqlTable();

  // Generar código de inicio
  const initialCode = EdgeCodeGenerator.generateCloudflareWorker('token_bucket', {
    capacity: 50,
    refillRate: 15,
    windowMs: 10000
  });
  document.getElementById('code-output').textContent = initialCode;

  // Iniciar loop visual
  animFrameId = requestAnimationFrame(simulationLoop);
});
