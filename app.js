(function () {
  'use strict';

  const WT = window.WindTunnel;
  if (!WT) return;

  const $ = function (id) { return document.getElementById(id); };
  const SHAPE_LABEL = { airfoil: 'NACA 2412 翼型', plate: '矩形平板', ellipse: '椭圆', teardrop: '水滴', cylinder: '圆柱', square: '方形', diamond: '菱形', car: '汽车', custom: '自定义模型' };
  const DRAW_MIN_POINTS = 3;
  const DRAW_MIN_DIST = 1.2;
  const DRAW_MARGIN = 8;
  const FLOW_MAX_MS = 60;
  const MIN_SUBSTEPS = 3;
  const MAX_SUBSTEPS = 5;
  const MAX_TICKS = 2;
  const TICK_MS = 1000 / 60;
  const WARMUP_STEPS = 120;
  const SMOKE_COUNT = 1500;
  const SMOKE_LINES = 15;
  const TRAIL_FADE = 0.028;
  const FORCE_ALPHA = 0.015;

  const state = { shape: 'airfoil', angle: 6, wind: 24, running: true };
  const sim = WT.createSimulation();
  let geometry = WT.createGeometry(state.shape, state.angle);
  let emaCl = 0, emaCd = 0;
  let fxSum = 0, fySum = 0;
  let acc = 0, last = performance.now(), uiLast = 0;
  let substeps = MAX_SUBSTEPS, slowTicks = 0;
  let W = 0, H = 0, DPR = 1;
  let needsRender = true;
  let drawing = false, customPoints = [], customGeometry = null, resumeAfterDraw = false;

  const canvas = $('tunnel');
  const ctx = canvas.getContext('2d', { alpha: false });
  const particleCanvas = document.createElement('canvas');
  const pctx = particleCanvas.getContext('2d');
  const vel = [0, 0];

  // 流速色带：深海军蓝（滞止）→ 青绿（来流）→ 浅暖色（加速区）。
  const PALETTE = [
    [0.0, [6, 16, 29]],
    [0.24, [10, 38, 62]],
    [0.48, [13, 72, 99]],
    [0.68, [24, 118, 131]],
    [0.86, [97, 183, 153]],
    [1.0, [235, 226, 167]],
  ];
  const LUT = new Uint8Array(256 * 3);
  (function buildLut() {
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let k = 0;
      while (k < PALETTE.length - 2 && t > PALETTE[k + 1][0]) k++;
      const a = PALETTE[k], b = PALETTE[k + 1];
      const f = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
      for (let c = 0; c < 3; c++) LUT[i * 3 + c] = Math.round(a[1][c] + (b[1][c] - a[1][c]) * f);
    }
  })();

  const fieldCanvas = document.createElement('canvas');
  fieldCanvas.width = WT.NX;
  fieldCanvas.height = WT.NY;
  const fctx = fieldCanvas.getContext('2d');
  const fieldImage = fctx.createImageData(WT.NX, WT.NY);
  const fieldPixels = fieldImage.data;

  const particles = [];
  for (let i = 0; i < SMOKE_COUNT; i++) particles.push({ x: 1, y: 2, age: 0 });

  // 风速越高，视觉节奏越快：烟流推进、拖尾消散与状态灯脉冲共用同一倍率。
  function windScale() {
    return 0.6 + (state.wind - WT.WIND_MIN) / (WT.WIND_MAX - WT.WIND_MIN);
  }

  function updateWindEffects() {
    document.documentElement.style.setProperty('--pulse', (2.4 / windScale()).toFixed(2) + 's');
  }

  function currentGeometry() {
    if (state.shape === 'custom') return customGeometry || geometry;
    return WT.createGeometry(state.shape, state.angle);
  }

  function formatAngle(deg) {
    return (deg > 0 ? '+' : '') + deg + '°';
  }

  function hasAngle(shape) {
    return WT.ANGLE_SHAPES.indexOf(shape) !== -1;
  }

  function updateStaticUI() {
    const adjustable = hasAngle(state.shape);
    $('metaObject').textContent = SHAPE_LABEL[state.shape];
    $('metaAngle').textContent = adjustable ? formatAngle(state.angle) : '—';
    $('metaSpeed').textContent = state.wind + ' m/s';
    $('flowChip').textContent = '来流 ' + state.wind + ' m/s';
    $('speedOut').textContent = state.wind + ' m/s';
    $('aoaOut').textContent = adjustable ? formatAngle(state.angle) : '—';
    $('aoaNote').hidden = adjustable;
    $('aoa').disabled = !adjustable;
    $('aoaRow').classList.toggle('is-disabled', !adjustable);
    document.querySelectorAll('.model-btn').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(btn.dataset.shape === state.shape));
    });
    [ $('speed'), $('aoa') ].forEach(function (input) {
      const pct = ((Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min))) * 100;
      input.style.setProperty('--pct', pct + '%');
    });
    updateWindEffects();
  }

  function updateReadouts() {
    const cl = Math.abs(emaCl) < 0.005 ? 0 : emaCl;
    $('clValue').textContent = (cl > 0 ? '+' : '') + cl.toFixed(2);
    $('clValue').classList.toggle('is-negative', cl < 0);
    const marker = $('clMarker');
    marker.style.left = (50 + Math.max(-1, Math.min(1, cl / 2)) * 50) + '%';
    marker.classList.toggle('is-positive', cl > 0);
    marker.classList.toggle('is-negative', cl < 0);
    const cd = Math.max(0, emaCd);
    $('cdValue').textContent = cd.toFixed(2);
    $('cdBar').style.transform = 'scaleX(' + Math.min(1, cd / 3) + ')';
  }

  function setRunning(run) {
    state.running = run;
    $('toggleBtn').classList.toggle('is-paused', !run);
    $('toggleText').textContent = run ? '暂停模拟' : '继续模拟';
    $('runState').textContent = run ? '实时解算' : '已暂停';
    $('chipLive').classList.toggle('is-paused', !run);
    acc = 0;
    last = performance.now();
    slowTicks = 0;
  }

  function clearSmoke() {
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.globalCompositeOperation = 'source-over';
    pctx.globalAlpha = 1;
    pctx.clearRect(0, 0, particleCanvas.width, particleCanvas.height);
  }

  // 烟流从上游 15 个喷口成线注入，比全屏随机点更容易看清绕流与尾迹。
  function respawn(p, scatter) {
    const margin = 5;
    const line = Math.floor(Math.random() * SMOKE_LINES);
    const y = margin + ((WT.NY - margin * 2) * (line + 0.5)) / SMOKE_LINES + (Math.random() - 0.5) * 0.8;
    const x = scatter ? 0.8 + Math.random() * (WT.NX - 4.2) : 0.8 + Math.random() * 0.6;
    const ix = x | 0, iy = y | 0;
    if (iy >= 0 && iy < WT.NY && ix >= 0 && ix < WT.NX && sim.solid[iy * WT.NX + ix] === 0) {
      p.x = x; p.y = y; p.age = 0;
      return;
    }
    p.x = 0.8; p.y = margin + ((WT.NY - margin * 2) * (line + 0.5)) / SMOKE_LINES; p.age = 0;
  }

  function seedParticles(scatter) {
    for (let i = 0; i < particles.length; i++) respawn(particles[i], scatter);
  }

  function resetSim() {
    sim.u0 = WT.latticeSpeed(state.wind);
    WT.configure(sim, geometry, sim.u0);
    let fx = 0, fy = 0;
    const avg = 20;
    for (let i = 0; i < WARMUP_STEPS; i++) {
      WT.step(sim);
      if (i >= WARMUP_STEPS - avg) { fx += sim.fx; fy += sim.fy; }
    }
    const q = 0.5 * sim.u0 * sim.u0 * sim.refLength;
    emaCl = -(fy / avg) / q;
    emaCd = (fx / avg) / q;
    fxSum = 0; fySum = 0;
    acc = 0;
    substeps = MAX_SUBSTEPS;
    slowTicks = 0;
    last = performance.now();
    clearSmoke();
    seedParticles(true);
    needsRender = true;
    updateReadouts();
  }

  function updateForces(n) {
    const q = 0.5 * sim.u0 * sim.u0 * sim.refLength;
    const cd = (fxSum / n) / q;
    const cl = -(fySum / n) / q;
    fxSum = 0; fySum = 0;
    emaCd += (cd - emaCd) * FORCE_ALPHA;
    emaCl += (cl - emaCl) * FORCE_ALPHA;
  }

  function updateSmoke(n) {
    const pw = particleCanvas.width, ph = particleCanvas.height;
    if (!pw || !ph) return;
    const pc = pctx;
    pc.setTransform(1, 0, 0, 1, 0, 0);
    pc.globalAlpha = 1;
    pc.globalCompositeOperation = 'destination-out';
    pc.fillStyle = 'rgba(0,0,0,' + (TRAIL_FADE * windScale()) + ')';
    pc.fillRect(0, 0, pw, ph);

    pc.globalCompositeOperation = 'lighter';
    pc.setTransform(pw / WT.NX, 0, 0, ph / WT.NY, 0, 0);
    pc.lineCap = 'round';
    pc.lineJoin = 'round';
    pc.strokeStyle = '#e4f8ff';
    pc.lineWidth = Math.max(0.24, (1.1 * WT.NX) / W);

    const solid = sim.solid, u0 = sim.u0;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      WT.sampleVelocity(sim, p.x, p.y, vel);
      const nx = p.x + vel[0] * n;
      const ny = p.y + vel[1] * n;
      const ix = nx | 0, iy = ny | 0;
      p.age++;
      if (nx > WT.NX - 2.6 || nx < 0.2 || ny < 1.15 || ny > WT.NY - 1.15 ||
          ix < 0 || ix >= WT.NX || iy < 0 || iy >= WT.NY ||
          solid[iy * WT.NX + ix] !== 0 || p.age > 1500) {
        respawn(p, false);
        continue;
      }
      const dx = nx - p.x, dy = ny - p.y;
      if (dx * dx + dy * dy > 0.00004) {
        const speed = Math.sqrt(vel[0] * vel[0] + vel[1] * vel[1]);
        pc.globalAlpha = 0.07 + 0.11 * Math.min(1.15, speed / u0);
        pc.beginPath();
        pc.moveTo(p.x, p.y);
        pc.lineTo(nx, ny);
        pc.stroke();
      }
      p.x = nx; p.y = ny;
    }
    pc.globalAlpha = 1;
  }

  function tracePrimitive(prim, sx, sy) {
    if (prim.type === 'ellipse') {
      ctx.moveTo((prim.cx + prim.rx) * sx, prim.cy * sy);
      ctx.ellipse(prim.cx * sx, prim.cy * sy, prim.rx * sx, prim.ry * sy, 0, 0, Math.PI * 2);
      ctx.closePath();
      return;
    }
    if (prim.type === 'circle') {
      ctx.moveTo((prim.cx + prim.r) * sx, prim.cy * sy);
      ctx.arc(prim.cx * sx, prim.cy * sy, prim.r * sx, 0, Math.PI * 2);
      ctx.closePath();
      return;
    }
    const pts = prim.points;
    ctx.moveTo(pts[0][0] * sx, pts[0][1] * sy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * sx, pts[i][1] * sy);
    ctx.closePath();
  }

  function carPath(points, sx, sy) {
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const x = (WT.PIVOT_X + points[i][0]) * sx;
      const y = (WT.PIVOT_Y + points[i][1]) * sy;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawCarDetails(sx, sy, k) {
    const windows = [
      [[-15.5, -3.8], [-11.6, -9.0], [-9.0, -10.3], [-4.2, -10.3], [-3.6, -3.8]],
      [[-2.4, -3.8], [-1.8, -10.3], [1.6, -10.3], [7.6, -6.4], [11.4, -3.8]],
    ];
    const glass = ctx.createLinearGradient(0, (WT.PIVOT_Y - 11) * sy, 0, (WT.PIVOT_Y - 2) * sy);
    glass.addColorStop(0, 'rgba(32, 62, 86, 0.95)');
    glass.addColorStop(1, 'rgba(8, 20, 33, 0.95)');
    for (let i = 0; i < windows.length; i++) {
      carPath(windows[i], sx, sy);
      ctx.fillStyle = glass;
      ctx.fill();
      ctx.strokeStyle = 'rgba(210, 230, 246, 0.36)';
      ctx.lineWidth = Math.max(0.8, 0.9 * k);
      ctx.stroke();
    }
    // 尾灯
    ctx.save();
    ctx.shadowColor = 'rgba(255, 92, 72, 0.8)';
    ctx.shadowBlur = 7 * k + 2;
    carPath([[-28.1, 1.4], [-26.2, 0.8], [-26.1, 2.4], [-28.0, 3.0]], sx, sy);
    ctx.fillStyle = '#ff6a5c';
    ctx.fill();
    // 前灯
    ctx.shadowColor = 'rgba(255, 205, 110, 0.9)';
    carPath([[25.6, 0.0], [29.0, 1.6], [29.0, 3.3], [25.8, 1.6]], sx, sy);
    ctx.fillStyle = '#ffdc90';
    ctx.fill();
    ctx.restore();
  }

  function drawWalls() {
    const wallH = Math.max(9, H * 0.024);
    const cap = Math.min(26, W * 0.04);
    let g = ctx.createLinearGradient(0, 0, 0, wallH);
    g.addColorStop(0, 'rgba(28, 42, 59, 0.98)');
    g.addColorStop(0.55, 'rgba(16, 26, 39, 0.98)');
    g.addColorStop(1, 'rgba(8, 14, 22, 0.98)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, wallH);

    g = ctx.createLinearGradient(0, H - wallH, 0, H);
    g.addColorStop(0, 'rgba(8, 14, 22, 0.98)');
    g.addColorStop(0.45, 'rgba(16, 26, 39, 0.98)');
    g.addColorStop(1, 'rgba(26, 40, 56, 0.98)');
    ctx.fillStyle = g;
    ctx.fillRect(0, H - wallH, W, wallH);

    ctx.fillStyle = 'rgba(170, 215, 240, 0.22)';
    ctx.fillRect(0, wallH - 1, W, 1);
    ctx.fillStyle = 'rgba(170, 215, 240, 0.16)';
    ctx.fillRect(0, H - wallH, W, 1);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    for (let i = 1; i < 20; i++) {
      const x = Math.round((W * i) / 20);
      ctx.fillRect(x, wallH - 4, 1, 3);
      ctx.fillRect(x, H - wallH + 1, 1, 3);
    }

    ctx.fillStyle = 'rgba(255, 180, 84, 0.55)';
    ctx.fillRect(0, wallH - 2, cap, 2);
    ctx.fillRect(W - cap, wallH - 2, cap, 2);
    ctx.fillRect(0, H - wallH, cap, 2);
    ctx.fillRect(W - cap, H - wallH, cap, 2);
  }

  function drawObject() {
    const sx = W / WT.NX, sy = H / WT.NY, k = W / 1000;
    const prims = geometry.primitives;
    const bodies = [], wheels = [];
    for (let i = 0; i < prims.length; i++) (prims[i].tone === 'wheel' ? wheels : bodies).push(prims[i]);

    ctx.save();
    ctx.lineJoin = 'round';

    // 投影
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 18 * k + 8;
    ctx.shadowOffsetY = 5 * k + 2;
    ctx.fillStyle = 'rgba(4, 9, 15, 0.9)';
    ctx.beginPath();
    for (let i = 0; i < prims.length; i++) tracePrimitive(prims[i], sx, sy);
    ctx.fill();
    ctx.restore();

    // 金属质感主体
    ctx.beginPath();
    for (let i = 0; i < bodies.length; i++) tracePrimitive(bodies[i], sx, sy);
    const grad = ctx.createLinearGradient(0, (WT.PIVOT_Y - 16) * sy, 0, (WT.PIVOT_Y + 16) * sy);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.42, '#dbe6ee');
    grad.addColorStop(0.8, '#9db1c2');
    grad.addColorStop(1, '#7d92a5');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.lineWidth = Math.max(1, 1.2 * k);
    ctx.stroke();

    if (state.shape === 'car') drawCarDetails(sx, sy, k);

    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      const cx = w.cx * sx, cy = w.cy * sy, r = w.r * sx;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#0f1923';
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2.2 * k);
      ctx.strokeStyle = '#aebfcc';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = '#d3dde5';
      ctx.fill();
      ctx.lineWidth = Math.max(1, 1.2 * k);
      ctx.strokeStyle = 'rgba(15, 25, 35, 0.75)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = '#263545';
      ctx.fill();
    }
    ctx.restore();
  }

  function drawDraft() {
    const sx = W / WT.NX, sy = H / WT.NY, k = Math.max(3, 4 * W / 1000);
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 208, 138, 0.95)';
    ctx.fillStyle = '#ffd08a';
    ctx.lineWidth = Math.max(1.5, 2 * W / 1000);
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    for (let i = 0; i < customPoints.length; i++) {
      const p = customPoints[i];
      if (i === 0) ctx.moveTo(p[0] * sx, p[1] * sy); else ctx.lineTo(p[0] * sx, p[1] * sy);
    }
    if (customPoints.length > 2) ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < customPoints.length; i++) {
      const p = customPoints[i];
      ctx.beginPath();
      ctx.arc(p[0] * sx, p[1] * sy, k, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function render() {
    if (!W || !H) return;
    const cells = WT.NX * WT.NY;
    const ux = sim.ux, uy = sim.uy, u0 = sim.u0;
    // 色带使用固定的 0–60 m/s 物理流速刻度，风速设置变化时整个流场明暗随之变化。
    const inv = state.wind / (FLOW_MAX_MS * u0);
    for (let c = 0; c < cells; c++) {
      const o = c * 4;
      let t = Math.sqrt(ux[c] * ux[c] + uy[c] * uy[c]) * inv;
      if (t > 1) t = 1;
      const k = (t * 255) | 0;
      fieldPixels[o] = LUT[k * 3];
      fieldPixels[o + 1] = LUT[k * 3 + 1];
      fieldPixels[o + 2] = LUT[k * 3 + 2];
      fieldPixels[o + 3] = 255;
    }
    fctx.putImageData(fieldImage, 0, 0);

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fieldCanvas, 0, 0, W, H);

    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.95;
    ctx.drawImage(particleCanvas, 0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    drawWalls();
    drawObject();
    if (drawing) drawDraft();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.round(rect.width), h = Math.round(rect.height);
    if (w < 2 || h < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === W && h === H && canvas.width === Math.round(w * dpr)) return;
    W = w; H = h; DPR = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    particleCanvas.width = canvas.width;
    particleCanvas.height = canvas.height;
    clearSmoke();
    seedParticles(true);
    needsRender = true;
    render();
  }

  function frame(now) {
    if (state.running) {
      let dt = now - last;
      if (dt > 100) dt = 100;
      if (dt < 0) dt = 0;
      acc += dt;
      let ticks = 0;
      while (acc >= TICK_MS && ticks < MAX_TICKS) {
        const t0 = performance.now();
        const n = substeps;
        for (let s = 0; s < n; s++) {
          WT.step(sim);
          fxSum += sim.fx;
          fySum += sim.fy;
        }
        updateForces(n);
        updateSmoke(n * windScale());
        // 单帧计算超预算时逐级减少子步，优先保住帧率；重置流场后恢复满档。
        if (performance.now() - t0 > 12) {
          if (++slowTicks >= 6 && substeps > MIN_SUBSTEPS) { substeps--; slowTicks = 0; }
        } else {
          slowTicks = 0;
        }
        acc -= TICK_MS;
        ticks++;
      }
      if (ticks === MAX_TICKS) acc = 0;
      if (ticks > 0 || needsRender) {
        render();
        needsRender = false;
      }
    } else if (needsRender) {
      render();
      needsRender = false;
    }
    if (now - uiLast > 90) {
      updateReadouts();
      uiLast = now;
    }
    last = now;
    requestAnimationFrame(frame);
  }

  function updateDrawControls() {
    $('drawUndo').disabled = customPoints.length === 0;
    $('drawDone').disabled = customPoints.length < DRAW_MIN_POINTS;
  }

  function startDrawing() {
    resumeAfterDraw = state.running;
    setRunning(false);
    drawing = true;
    customPoints = [];
    $('drawHintText').textContent = '点击画布添加顶点（至少 3 点）';
    $('drawHint').hidden = false;
    updateDrawControls();
    canvas.classList.add('is-drawing');
    needsRender = true;
  }

  function stopDrawing(apply) {
    if (!drawing) return;
    if (apply && customPoints.length < DRAW_MIN_POINTS) {
      $('drawHintText').textContent = '至少需要 3 个顶点，继续点击画布';
      return;
    }
    if (apply) {
      try {
        customGeometry = WT.createCustomGeometry(customPoints);
      } catch (err) {
        $('drawHintText').textContent = '模型无效：请绘制至少 3 个不共线的顶点';
        return;
      }
      geometry = customGeometry;
    }
    drawing = false;
    $('drawHint').hidden = true;
    canvas.classList.remove('is-drawing');
    if (apply) resetSim();
    if (resumeAfterDraw) setRunning(true);
    needsRender = true;
  }

  function selectShape(shape) {
    if (drawing) stopDrawing(false);
    if (shape === 'custom') {
      state.shape = 'custom';
      updateStaticUI();
      startDrawing();
      return;
    }
    if (state.shape === shape) return;
    state.shape = shape;
    geometry = WT.createGeometry(shape, state.angle);
    updateStaticUI();
    resetSim();
  }

  function bindEvents() {
    document.querySelectorAll('.model-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { selectShape(btn.dataset.shape); });
    });
    $('speed').addEventListener('input', function (e) {
      state.wind = Number(e.target.value);
      sim.u0 = WT.latticeSpeed(state.wind);
      updateStaticUI();
    });
    $('speed').addEventListener('change', function () {
      if (!drawing) resetSim();
    });
    $('aoa').addEventListener('input', function (e) {
      state.angle = Number(e.target.value);
      updateStaticUI();
    });
    $('aoa').addEventListener('change', function (e) {
      state.angle = Number(e.target.value);
      if (!hasAngle(state.shape)) return;
      geometry = currentGeometry();
      resetSim();
    });
    $('toggleBtn').addEventListener('click', function () { setRunning(!state.running); });
    $('resetBtn').addEventListener('click', function () {
      geometry = currentGeometry();
      resetSim();
    });
    $('drawUndo').addEventListener('click', function () {
      if (!drawing || !customPoints.length) return;
      customPoints.pop();
      updateDrawControls();
      needsRender = true;
    });
    $('drawDone').addEventListener('click', function () { stopDrawing(true); });
    canvas.addEventListener('pointerdown', function (e) {
      if (!drawing) return;
      const rect = canvas.getBoundingClientRect();
      const p = [
        Math.max(DRAW_MARGIN, Math.min(WT.NX - DRAW_MARGIN, (e.clientX - rect.left) / rect.width * WT.NX)),
        Math.max(DRAW_MARGIN, Math.min(WT.NY - DRAW_MARGIN, (e.clientY - rect.top) / rect.height * WT.NY)),
      ];
      const last = customPoints[customPoints.length - 1];
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < DRAW_MIN_DIST) return;
      customPoints.push(p);
      updateDrawControls();
      needsRender = true;
    });
    canvas.addEventListener('dblclick', function () { stopDrawing(true); });
    document.addEventListener('keydown', function (e) {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const t = e.target;
      if (t && t.closest && t.closest('button, input, textarea, select, a, [contenteditable]')) return;
      e.preventDefault();
      setRunning(!state.running);
    });
    window.addEventListener('resize', resize);
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  }

  // 仅 HTTPS 网页（GitHub Pages / 本地调试）注册离线缓存；Electron file:// 与 Capacitor 原生壳跳过。
  function registerServiceWorker() {
    const nativeShell = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (nativeShell || !('serviceWorker' in navigator) || !(location.protocol === 'https:' || local)) return;
    const start = function () { navigator.serviceWorker.register('./sw.js').catch(function () {}); };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start);
  }

  bindEvents();
  updateStaticUI();
  resetSim();
  resize();
  registerServiceWorker();
  last = performance.now();
  requestAnimationFrame(frame);
})();
