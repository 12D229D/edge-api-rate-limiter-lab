/**
 * Canvas Rendering Engine for Edge Rate Limiter & Traffic Flow
 * Renderiza:
 * 1. Gráfico en tiempo real de tráfico RPS (Aceptadas 200, Limitadas 429, Circuit 503)
 * 2. Visualizador físico del Algoritmo (Cubetas de tokens animadas, Cola Leaky, Ventana temporal con cursor)
 * 3. FSM de Circuit Breaker interactiva con nodos luminosos
 */

export class TrafficCanvas {
  constructor(canvasTraffic, canvasAlgorithm) {
    this.canvasTraffic = canvasTraffic;
    this.ctxTraffic = canvasTraffic.getContext('2d');
    this.canvasAlgorithm = canvasAlgorithm;
    this.ctxAlgo = canvasAlgorithm.getContext('2d');

    this.historyLength = 120; // 120 puntos temporales (ej. últimos 30 segundos)
    this.history = [];
    for (let i = 0; i < this.historyLength; i++) {
      this.history.push({ accepted: 0, limited: 0, circuit: 0, timestamp: 0 });
    }

    this.particles = []; // Partículas para representar peticiones en tránsito
    this.maxParticles = 60;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    [this.canvasTraffic, this.canvasAlgorithm].forEach(canvas => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      const ctx = canvas.getContext('2d');
      ctx.resetTransform();
      ctx.scale(dpr, dpr);
    });
  }

  addSample(accepted, limited, circuit) {
    this.history.shift();
    this.history.push({
      accepted,
      limited,
      circuit,
      timestamp: performance.now()
    });
  }

  emitParticle(type) {
    if (this.particles.length > this.maxParticles) {
      this.particles.shift();
    }
    // type: '200' (cyan), '429' (amber), '503' (rose)
    const color = type === 200 
      ? 'hsl(190, 100%, 50%)' 
      : (type === 429 ? 'hsl(40, 100%, 50%)' : 'hsl(350, 90%, 60%)');

    this.particles.push({
      x: 30,
      y: 20 + Math.random() * 40,
      vx: 3 + Math.random() * 2,
      vy: (Math.random() - 0.5) * 1.5,
      radius: 3.5,
      alpha: 1,
      color,
      type
    });
  }

  renderTrafficChart(currentRps = 0, peakRps = 0) {
    const ctx = this.ctxTraffic;
    const rect = this.canvasTraffic.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;

    ctx.clearRect(0, 0, w, h);

    // Fondo y Grid suave
    ctx.strokeStyle = 'hsl(220, 20%, 16%)';
    ctx.lineWidth = 1;
    const gridLines = 4;
    for (let i = 0; i <= gridLines; i++) {
      const y = (h / gridLines) * i;
      ctx.beginPath();
      ctx.moveTo(40, y);
      ctx.lineTo(w - 10, y);
      ctx.stroke();
    }

    // Calcular escala máxima
    let maxVal = Math.max(10, peakRps * 1.1);
    for (const d of this.history) {
      const sum = d.accepted + d.limited + d.circuit;
      if (sum > maxVal) maxVal = sum;
    }

    // Eje Y etiquetas
    ctx.fillStyle = 'hsl(215, 15%, 55%)';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(maxVal)}`, 35, 12);
    ctx.fillText(`${Math.round(maxVal / 2)}`, 35, h / 2 + 3);
    ctx.fillText('0', 35, h - 5);

    const stepX = (w - 55) / (this.historyLength - 1);
    const chartX = 45;

    // Dibujar áreas de tráfico apiladas o líneas
    const drawSeries = (key, color, strokeColor) => {
      ctx.beginPath();
      ctx.moveTo(chartX, h - 5);
      for (let i = 0; i < this.history.length; i++) {
        const x = chartX + i * stepX;
        const val = this.history[i][key];
        const y = (h - 5) - (val / maxVal) * (h - 20);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(chartX + (this.history.length - 1) * stepX, h - 5);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      // Stroke superior
      ctx.beginPath();
      for (let i = 0; i < this.history.length; i++) {
        const x = chartX + i * stepX;
        const val = this.history[i][key];
        const y = (h - 5) - (val / maxVal) * (h - 20);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    // Capas de menor prioridad a mayor
    drawSeries('circuit', 'hsla(350, 90%, 55%, 0.25)', 'hsl(350, 90%, 60%)');
    drawSeries('limited', 'hsla(40, 100%, 50%, 0.25)', 'hsl(40, 100%, 50%)');
    drawSeries('accepted', 'hsla(190, 100%, 50%, 0.25)', 'hsl(190, 100%, 50%)');

    // Leyenda de badges en canvas
    ctx.textAlign = 'left';
    ctx.fillStyle = 'hsl(190, 100%, 50%)';
    ctx.fillRect(w - 240, 10, 8, 8);
    ctx.fillStyle = 'hsl(215, 20%, 85%)';
    ctx.fillText('200 OK (Allowed)', w - 226, 17);

    ctx.fillStyle = 'hsl(40, 100%, 50%)';
    ctx.fillRect(w - 140, 10, 8, 8);
    ctx.fillStyle = 'hsl(215, 20%, 85%)';
    ctx.fillText('429 RateLimit', w - 126, 17);

    ctx.fillStyle = 'hsl(350, 90%, 60%)';
    ctx.fillRect(w - 60, 10, 8, 8);
    ctx.fillStyle = 'hsl(215, 20%, 85%)';
    ctx.fillText('503 Open', w - 46, 17);
  }

  renderAlgorithmVisual(algoType, algoState, circuitState) {
    const ctx = this.ctxAlgo;
    const rect = this.canvasAlgorithm.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;

    ctx.clearRect(0, 0, w, h);

    // Fondo estético
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, 'hsl(222, 28%, 10%)');
    bgGrad.addColorStop(1, 'hsl(222, 28%, 7%)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Renderizado según el algoritmo
    switch (algoType) {
      case 'token_bucket':
        this.renderTokenBucket(ctx, w, h, algoState);
        break;
      case 'leaky_bucket':
        this.renderLeakyBucket(ctx, w, h, algoState);
        break;
      case 'fixed_window':
        this.renderFixedWindow(ctx, w, h, algoState);
        break;
      case 'sliding_window_log':
        this.renderSlidingLog(ctx, w, h, algoState);
        break;
      case 'sliding_window_counter':
        this.renderSlidingCounter(ctx, w, h, algoState);
        break;
    }

    // Dibujar partículas activas viajando
    this.renderParticles(ctx, w, h);

    // Circuit Breaker Indicator en esquina derecha
    this.renderCircuitBreakerBadge(ctx, w, h, circuitState);
  }

  renderTokenBucket(ctx, w, h, state) {
    const bucketW = 120;
    const bucketH = 130;
    const bx = (w / 2) - (bucketW / 2) - 40;
    const by = 35;

    // Cubo con contorno cian
    ctx.strokeStyle = 'hsl(190, 80%, 45%)';
    ctx.lineWidth = 3;
    ctx.strokeRect(bx, by, bucketW, bucketH);

    // Nivel de Tokens
    const ratio = Math.max(0, Math.min(1, state.fillRatio ?? 1));
    const tokenHeight = bucketH * ratio;

    const fillGrad = ctx.createLinearGradient(0, by + bucketH, 0, by + bucketH - tokenHeight);
    fillGrad.addColorStop(0, 'hsla(190, 100%, 40%, 0.7)');
    fillGrad.addColorStop(1, 'hsla(180, 100%, 60%, 0.9)');
    ctx.fillStyle = fillGrad;
    ctx.fillRect(bx + 3, by + bucketH - tokenHeight, bucketW - 6, tokenHeight);

    // Líneas simulando tokens individuales
    ctx.fillStyle = 'hsl(190, 100%, 90%)';
    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`Tokens: ${state.remaining} / ${state.limit}`, bx + bucketW / 2, by + bucketH + 20);

    // Flecha de recarga constante (Refill)
    ctx.fillStyle = 'hsl(150, 90%, 55%)';
    ctx.fillText('📥 Refill Constante', bx + bucketW / 2, by - 12);
  }

  renderLeakyBucket(ctx, w, h, state) {
    const bucketW = 110;
    const bucketH = 130;
    const bx = (w / 2) - (bucketW / 2) - 40;
    const by = 35;

    // Vaso cónico o cubo con agujero
    ctx.strokeStyle = 'hsl(210, 80%, 50%)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx, by + bucketH);
    ctx.lineTo(bx + bucketW * 0.4, by + bucketH); // orificio
    ctx.moveTo(bx + bucketW * 0.6, by + bucketH);
    ctx.lineTo(bx + bucketW, by + bucketH);
    ctx.lineTo(bx + bucketW, by);
    ctx.stroke();

    // Nivel de agua en cola
    const ratio = Math.max(0, Math.min(1, state.fillRatio ?? 0));
    const waterHeight = (bucketH - 5) * ratio;

    const fillGrad = ctx.createLinearGradient(0, by + bucketH, 0, by + bucketH - waterHeight);
    fillGrad.addColorStop(0, 'hsla(210, 90%, 50%, 0.7)');
    fillGrad.addColorStop(1, 'hsla(200, 100%, 65%, 0.85)');
    ctx.fillStyle = fillGrad;
    ctx.fillRect(bx + 4, by + bucketH - waterHeight - 2, bucketW - 8, waterHeight);

    // Gota saliendo (Leak)
    ctx.fillStyle = 'hsl(190, 100%, 50%)';
    ctx.beginPath();
    ctx.arc(bx + bucketW * 0.5, by + bucketH + 10, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`Cola: ${state.limit - state.remaining} / ${state.limit}`, bx + bucketW / 2, by + bucketH + 28);
    ctx.fillStyle = 'hsl(210, 80%, 70%)';
    ctx.fillText('💧 Drenaje Constante (FIFO)', bx + bucketW / 2, by - 12);
  }

  renderFixedWindow(ctx, w, h, state) {
    const barW = w * 0.55;
    const barH = 34;
    const bx = 40;
    const by = 70;

    // Marco de la ventana
    ctx.strokeStyle = 'hsl(220, 25%, 30%)';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, barW, barH);

    // Progreso del contador
    const ratio = Math.max(0, Math.min(1, state.fillRatio ?? 0));
    ctx.fillStyle = ratio > 0.85 ? 'hsl(40, 100%, 50%)' : 'hsl(190, 100%, 50%)';
    ctx.fillRect(bx + 2, by + 2, (barW - 4) * ratio, barH - 4);

    // Progreso temporal de reseteo de ventana
    const timeProgress = state.windowProgress ?? 0;
    ctx.fillStyle = 'hsl(330, 80%, 60%)';
    ctx.fillRect(bx, by + barH + 12, barW * timeProgress, 6);

    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'hsl(215, 20%, 80%)';
    ctx.textAlign = 'left';
    ctx.fillText(`Peticiones: ${state.limit - state.remaining} / ${state.limit}`, bx, by - 12);
    ctx.fillText(`Tiempo de Ventana: ${Math.round(timeProgress * 100)}% (Reset ${(state.resetMs/1000).toFixed(1)}s)`, bx, by + barH + 34);

    // Alerta de Boundary Burst
    if (timeProgress > 0.85 && ratio > 0.6) {
      ctx.fillStyle = 'hsl(40, 100%, 55%)';
      ctx.fillText('⚠️ Riesgo de Boundary Burst (Borde de minuto)', bx, by + barH + 52);
    }
  }

  renderSlidingLog(ctx, w, h, state) {
    const areaW = w * 0.55;
    const areaH = 80;
    const ax = 40;
    const ay = 45;

    ctx.strokeStyle = 'hsl(220, 25%, 25%)';
    ctx.strokeRect(ax, ay, areaW, areaH);

    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'hsl(190, 100%, 50%)';
    ctx.textAlign = 'left';
    ctx.fillText('Historial de Timestamps en Ventana Deslizante:', ax, ay - 12);

    // Simular puntos en línea de tiempo
    const count = state.limit - state.remaining;
    const pts = Math.min(count, 40);
    for (let i = 0; i < pts; i++) {
      const px = ax + 10 + (i * ((areaW - 20) / Math.max(1, pts)));
      const py = ay + 20 + (i % 3) * 18;
      ctx.fillStyle = 'hsl(190, 100%, 65%)';
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'hsl(215, 20%, 80%)';
    ctx.fillText(`Tokens consumidos: ${count} / ${state.limit} (Precisión Exacta O(N))`, ax, ay + areaH + 22);
  }

  renderSlidingCounter(ctx, w, h, state) {
    const barW = w * 0.55;
    const bx = 40;
    const by = 60;

    // Dos barras: Ventana Previa (Ponderada) y Ventana Actual
    const weightPrev = Math.max(0, 1 - (state.windowProgress ?? 0));
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'hsl(215, 20%, 75%)';
    ctx.textAlign = 'left';
    ctx.fillText(`Ventana Anterior (Peso ${(weightPrev*100).toFixed(0)}%): ${state.prevCount ?? 0}`, bx, by - 8);

    ctx.fillStyle = 'hsla(215, 50%, 40%, 0.5)';
    ctx.fillRect(bx, by, barW * weightPrev, 16);

    ctx.fillStyle = 'hsl(190, 100%, 50%)';
    ctx.fillText(`Ventana Actual (Nueva): ${state.currCount ?? 0}`, bx, by + 34);
    ctx.fillStyle = 'hsl(190, 100%, 50%)';
    ctx.fillRect(bx, by + 42, barW * Math.min(1, (state.currCount ?? 0) / state.limit), 16);

    ctx.fillStyle = 'hsl(150, 90%, 55%)';
    ctx.fillText(`Estimación Combinada: ${state.limit - state.remaining} / ${state.limit}`, bx, by + 80);
  }

  renderParticles(ctx, w, h) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.alpha -= 0.015;

      if (p.alpha <= 0 || p.x > w - 100) {
        this.particles.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  renderCircuitBreakerBadge(ctx, w, h, circuit) {
    const badgeW = 130;
    const badgeH = 140;
    const bx = w - badgeW - 15;
    const by = 25;

    ctx.fillStyle = 'hsl(222, 25%, 12%)';
    ctx.strokeStyle = 'hsl(220, 20%, 25%)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, badgeW, badgeH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 10px "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'hsl(215, 20%, 75%)';
    ctx.fillText('CIRCUIT BREAKER', bx + badgeW / 2, by + 18);

    // Luces de Estados: CLOSED (Verde), HALF_OPEN (Ámbar), OPEN (Rojo)
    const states = [
      { id: 'CLOSED', color: 'hsl(150, 90%, 45%)', glow: 'hsla(150, 90%, 45%, 0.6)' },
      { id: 'HALF_OPEN', color: 'hsl(40, 100%, 50%)', glow: 'hsla(40, 100%, 50%, 0.6)' },
      { id: 'OPEN', color: 'hsl(350, 90%, 60%)', glow: 'hsla(350, 90%, 60%, 0.6)' }
    ];

    states.forEach((s, idx) => {
      const sy = by + 40 + idx * 30;
      const isActive = circuit.state === s.id;

      ctx.fillStyle = isActive ? s.color : 'hsl(220, 15%, 20%)';
      ctx.beginPath();
      ctx.arc(bx + 24, sy, 7, 0, Math.PI * 2);
      ctx.fill();

      if (isActive) {
        ctx.strokeStyle = s.glow;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.textAlign = 'left';
      ctx.font = isActive ? 'bold 11px "JetBrains Mono", monospace' : '10px "Inter", sans-serif';
      ctx.fillStyle = isActive ? 'hsl(215, 20%, 95%)' : 'hsl(215, 15%, 45%)';
      ctx.fillText(s.id, bx + 38, sy + 4);
    });

    // Ratio de fallo
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = 'hsl(215, 15%, 60%)';
    ctx.textAlign = 'center';
    ctx.fillText(`Fail Rate: ${circuit.failureRatePercent ?? 0}%`, bx + badgeW / 2, by + badgeH - 10);
  }
}
