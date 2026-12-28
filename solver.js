(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WindTunnel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // D2Q9 格子玻尔兹曼风洞：x 向右、y 向下，与画布坐标一致。
  const NX = 200;
  const NY = 100;
  const CELLS = NX * NY;
  const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1];
  const CY = [0, 0, 1, 0, -1, 1, 1, -1, -1];
  const OPP = [0, 3, 4, 1, 2, 7, 8, 5, 6];
  const W = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
  const TAU = 0.56;
  const OMEGA = 1 / TAU;
  const KEEP = 1 - OMEGA;
  const W0 = 4 / 9, W1 = 1 / 9, W5 = 1 / 36;
  const WALL = 1;
  const BODY = 2;
  const PIVOT_X = 62;
  const PIVOT_Y = 50;
  const WIND_MIN = 8;
  const WIND_MAX = 36;
  const ANGLE_SHAPES = ['airfoil', 'plate'];
  const SHAPES = ['airfoil', 'plate', 'ellipse', 'teardrop', 'cylinder', 'square', 'diamond', 'car'];
  const REF_LENGTH = { airfoil: 64, plate: 46, ellipse: 54, teardrop: 58, cylinder: 18, square: 22, diamond: 30, car: 26 };

  // shortcut: 零梯度出口 + 二维层流级网格，只做定性演示；工程定标需更细网格与湍流模型。
  function latticeSpeed(windMs) {
    return 0.045 + 0.002 * windMs;
  }

  function rotate(x, y, angleDeg) {
    const a = angleDeg * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a);
    return [x * c - y * s, x * s + y * c];
  }

  // 以 1/4 弦点为轴旋转；正攻角为抬头，尾缘向下、前缘向上。
  function airfoilPoints(angleDeg) {
    const chord = REF_LENGTH.airfoil, m = 0.02, p = 0.4, t = 0.12, n = 28;
    const upper = [], lower = [];
    for (let k = 0; k <= n; k++) {
      const x = 0.5 - 0.5 * Math.cos(Math.PI * k / n);
      const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
      const yc = x <= p
        ? (m / (p * p)) * (2 * p * x - x * x)
        : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x);
      const xl = (x - 0.25) * chord;
      const up = rotate(xl, -(yc + yt) * chord, angleDeg);
      const lo = rotate(xl, -(yc - yt) * chord, angleDeg);
      upper.push([PIVOT_X + up[0], PIVOT_Y + up[1]]);
      lower.push([PIVOT_X + lo[0], PIVOT_Y + lo[1]]);
    }
    return upper.concat(lower.reverse().slice(1, -1));
  }

  // 圆鼻、尖尾的对称水滴：上下各一条三次贝塞尔曲线，弦长 58 格。
  function teardropPoints() {
    const nose = -25, tail = 33, top = [], bottom = [];
    const n = 20;
    for (let k = 0; k <= n; k++) {
      const t = k / n, u = 1 - t;
      const b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
      const x = (b0 + b1) * nose + b2 * 12 + b3 * tail;
      const y = -(18 * b1 + 17 * b2);
      top.push([PIVOT_X + x, PIVOT_Y + y]);
      bottom.push([PIVOT_X + x, PIVOT_Y - y]);
    }
    return top.concat(bottom.reverse().slice(1, -1));
  }

  function geometryPrimitives(shape, angleDeg) {
    if (shape === 'airfoil') {
      return [{ type: 'poly', points: airfoilPoints(angleDeg), tone: 'body' }];
    }
    if (shape === 'plate') {
      const half = REF_LENGTH.plate / 2, thick = 2.5;
      const corners = [[-half, -thick], [half, -thick], [half, thick], [-half, thick]];
      const points = corners.map(function (p) {
        const r = rotate(p[0], p[1], angleDeg);
        return [PIVOT_X + r[0], PIVOT_Y + r[1]];
      });
      return [{ type: 'poly', points: points, tone: 'body' }];
    }
    if (shape === 'ellipse') {
      return [{ type: 'ellipse', cx: PIVOT_X, cy: PIVOT_Y, rx: REF_LENGTH.ellipse / 2, ry: 11, tone: 'body' }];
    }
    if (shape === 'teardrop') {
      return [{ type: 'poly', points: teardropPoints(), tone: 'body' }];
    }
    if (shape === 'cylinder') {
      return [{ type: 'circle', cx: PIVOT_X, cy: PIVOT_Y, r: REF_LENGTH.cylinder / 2, tone: 'body' }];
    }
    if (shape === 'square') {
      const h = REF_LENGTH.square / 2;
      return [{
        type: 'poly', tone: 'body',
        points: [[PIVOT_X - h, PIVOT_Y - h], [PIVOT_X + h, PIVOT_Y - h], [PIVOT_X + h, PIVOT_Y + h], [PIVOT_X - h, PIVOT_Y + h]],
      }];
    }
    if (shape === 'diamond') {
      return [{
        type: 'poly', tone: 'body',
        points: [[PIVOT_X - 24, PIVOT_Y], [PIVOT_X, PIVOT_Y - 15], [PIVOT_X + 24, PIVOT_Y], [PIVOT_X, PIVOT_Y + 15]],
      }];
    }
    const body = [[-29, 8.5], [-29.5, 4], [-27, 0], [-21, -1.5], [-14, -10], [-9, -12], [2, -12], [10, -7.5], [18, -3], [25, -2], [29.5, 2], [29.5, 7], [23, 9], [-23, 9]]
      .map(function (p) { return [PIVOT_X + p[0], PIVOT_Y + p[1]]; });
    return [
      { type: 'poly', points: body, tone: 'body' },
      { type: 'circle', cx: PIVOT_X - 17, cy: PIVOT_Y + 9.2, r: 5, tone: 'wheel' },
      { type: 'circle', cx: PIVOT_X + 17, cy: PIVOT_Y + 9.2, r: 5, tone: 'wheel' },
    ];
  }

  function insidePrimitive(px, py, prim) {
    if (prim.type === 'circle') {
      const dx = px - prim.cx, dy = py - prim.cy;
      return dx * dx + dy * dy <= prim.r * prim.r;
    }
    if (prim.type === 'ellipse') {
      const dx = (px - prim.cx) / prim.rx, dy = (py - prim.cy) / prim.ry;
      return dx * dx + dy * dy <= 1;
    }
    const pts = prim.points;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // 仅靠对角相接的固壁会被 D2Q9 对角链接漏流，补成 4 邻域连通。
  function bridgeDiagonals(mask) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let y = 1; y < NY - 2; y++) {
        for (let x = 1; x < NX - 2; x++) {
          const a = y * NX + x;
          const s00 = mask[a], s10 = mask[a + 1], s01 = mask[a + NX], s11 = mask[a + NX + 1];
          if (s00 && s11 && !s10 && !s01) { mask[a + 1] = 1; changed = true; }
          else if (s10 && s01 && !s00 && !s11) { mask[a] = 1; changed = true; }
        }
      }
    }
  }

  function maskFromPrimitives(primitives) {
    const mask = new Uint8Array(CELLS);
    for (let y = 1; y < NY - 1; y++) {
      for (let x = 1; x < NX - 1; x++) {
        const px = x + 0.5, py = y + 0.5;
        for (let k = 0; k < primitives.length; k++) {
          if (insidePrimitive(px, py, primitives[k])) { mask[y * NX + x] = 1; break; }
        }
      }
    }
    bridgeDiagonals(mask);
    return mask;
  }

  function createGeometry(shape, angleDeg) {
    if (SHAPES.indexOf(shape) === -1) throw new Error('unknown shape: ' + shape);
    const angle = ANGLE_SHAPES.indexOf(shape) !== -1 ? Number(angleDeg) || 0 : 0;
    const primitives = geometryPrimitives(shape, angle);
    return { shape: shape, angle: angle, primitives: primitives, mask: maskFromPrimitives(primitives), refLength: REF_LENGTH[shape] };
  }

  // 用户手绘的闭合多边形；points 用网格坐标，参考长度取水平与垂直跨度的较大者。
  function createCustomGeometry(points) {
    if (!points || points.length < 3) throw new Error('custom shape needs at least 3 points');
    const pts = [];
    for (let i = 0; i < points.length; i++) {
      const x = Number(points[i][0]), y = Number(points[i][1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('custom shape has invalid point');
      const last = pts[pts.length - 1];
      if (last && last[0] === x && last[1] === y) continue;
      pts.push([x, y]);
    }
    if (pts.length > 1) {
      const first = pts[0], last = pts[pts.length - 1];
      if (first[0] === last[0] && first[1] === last[1]) pts.pop();
    }
    if (pts.length < 3) throw new Error('custom shape needs at least 3 distinct points');
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      minX = Math.min(minX, pts[i][0]); maxX = Math.max(maxX, pts[i][0]);
      minY = Math.min(minY, pts[i][1]); maxY = Math.max(maxY, pts[i][1]);
    }
    const primitives = [{ type: 'poly', points: pts, tone: 'body' }];
    const mask = maskFromPrimitives(primitives);
    let cells = 0;
    for (let i = 0; i < CELLS; i++) if (mask[i]) cells++;
    if (cells === 0) throw new Error('custom shape covers no grid cells');
    return { shape: 'custom', angle: 0, primitives: primitives, mask: mask, refLength: Math.max(1, maxX - minX, maxY - minY) };
  }

  function setEquilibrium(f, b, rho, ux, uy) {
    const u2 = ux * ux + uy * uy;
    for (let i = 0; i < 9; i++) {
      const cu = CX[i] * ux + CY[i] * uy;
      f[b + i] = W[i] * rho * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * u2);
    }
  }

  function createSimulation() {
    const sim = {
      f: new Float32Array(CELLS * 9), fnew: new Float32Array(CELLS * 9),
      solid: new Uint8Array(CELLS), rho: new Float32Array(CELLS), ux: new Float32Array(CELLS), uy: new Float32Array(CELLS),
      geometry: null, shape: 'airfoil', angle: 0, refLength: 1, u0: latticeSpeed(24), fx: 0, fy: 0, steps: 0,
    };
    configure(sim, createGeometry('airfoil', 6), sim.u0);
    return sim;
  }

  function configure(sim, geometry, u0) {
    if (u0 !== undefined) sim.u0 = u0;
    const u = sim.u0, solid = sim.solid, mask = geometry.mask;
    solid.fill(0);
    for (let x = 0; x < NX; x++) { solid[x] = WALL; solid[(NY - 1) * NX + x] = WALL; }
    for (let c = 0; c < CELLS; c++) if (mask[c]) solid[c] = BODY;
    sim.geometry = geometry;
    sim.shape = geometry.shape;
    sim.angle = geometry.angle;
    sim.refLength = geometry.refLength;
    sim.fx = 0; sim.fy = 0; sim.steps = 0;

    sim.f.fill(0);
    sim.fnew.fill(0);
    sim.rho.fill(1);
    for (let c = 0; c < CELLS; c++) {
      setEquilibrium(sim.f, c * 9, 1, solid[c] ? 0 : u, 0);
      sim.ux[c] = solid[c] ? 0 : u;
      sim.uy[c] = 0;
    }
  }

  function step(sim) {
    const f = sim.f, g = sim.fnew, solid = sim.solid;
    const rhoA = sim.rho, uxA = sim.ux, uyA = sim.uy;
    const om = OMEGA, keep = KEEP, w0 = W0, w1 = W1, w5 = W5;
    const nx = NX, ny = NY;

    // 碰撞：展开的 BGK 平衡态，省去每格 9 次方向表查表。
    for (let y = 1; y < ny - 1; y++) {
      const row = y * nx;
      for (let x = 0; x < nx; x++) {
        const c = row + x;
        if (solid[c]) continue;
        const b = c * 9;
        const f0 = f[b], f1 = f[b + 1], f2 = f[b + 2], f3 = f[b + 3], f4 = f[b + 4];
        const f5 = f[b + 5], f6 = f[b + 6], f7 = f[b + 7], f8 = f[b + 8];
        const rho = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8;
        const inv = 1 / rho;
        const ux = (f1 - f3 + f5 - f6 - f7 + f8) * inv;
        const uy = (f2 - f4 + f5 + f6 - f7 - f8) * inv;
        rhoA[c] = rho; uxA[c] = ux; uyA[c] = uy;
        const ex = 3 * ux, ey = 3 * uy;
        const exx = 4.5 * ux * ux, eyy = 4.5 * uy * uy, exy = 9 * ux * uy;
        const one = 1 - 1.5 * (ux * ux + uy * uy);
        const c0 = om * w0 * rho, c1 = om * w1 * rho, c5 = om * w5 * rho;
        f[b] = f0 * keep + c0 * one;
        f[b + 1] = f1 * keep + c1 * (one + ex + exx);
        f[b + 2] = f2 * keep + c1 * (one + ey + eyy);
        f[b + 3] = f3 * keep + c1 * (one - ex + exx);
        f[b + 4] = f4 * keep + c1 * (one - ey + eyy);
        f[b + 5] = f5 * keep + c5 * (one + ex + ey + exx + eyy + exy);
        f[b + 6] = f6 * keep + c5 * (one - ex + ey + exx + eyy - exy);
        f[b + 7] = f7 * keep + c5 * (one - ex - ey + exx + eyy + exy);
        f[b + 8] = f8 * keep + c5 * (one + ex - ey + exx + eyy - exy);
      }
    }

    // 迁移：每个流体格的 9 个目标槽都会在本步写满，无需清空 g；半程反弹同时累计动量交换力。
    let mx = 0, my = 0;
    for (let y = 1; y < ny - 1; y++) {
      const row = y * nx;
      for (let x = 1; x < nx - 1; x++) {
        const c = row + x;
        if (solid[c]) continue;
        const b = c * 9;
        const f1 = f[b + 1], f2 = f[b + 2], f3 = f[b + 3], f4 = f[b + 4];
        const f5 = f[b + 5], f6 = f[b + 6], f7 = f[b + 7], f8 = f[b + 8];
        let t, s;
        g[b] = f[b];

        t = c + 1; s = solid[t];
        if (s === 0) g[t * 9 + 1] = f1; else { g[b + 3] = f1; if (s === BODY) mx += f1; }
        t = c - 1; s = solid[t];
        if (s === 0) g[t * 9 + 3] = f3; else { g[b + 1] = f3; if (s === BODY) mx -= f3; }
        t = c + nx; s = solid[t];
        if (s === 0) g[t * 9 + 2] = f2; else { g[b + 4] = f2; if (s === BODY) my += f2; }
        t = c - nx; s = solid[t];
        if (s === 0) g[t * 9 + 4] = f4; else { g[b + 2] = f4; if (s === BODY) my -= f4; }
        t = c + nx + 1; s = solid[t];
        if (s === 0) g[t * 9 + 5] = f5; else { g[b + 7] = f5; if (s === BODY) { mx += f5; my += f5; } }
        t = c + nx - 1; s = solid[t];
        if (s === 0) g[t * 9 + 6] = f6; else { g[b + 8] = f6; if (s === BODY) { mx -= f6; my += f6; } }
        t = c - nx - 1; s = solid[t];
        if (s === 0) g[t * 9 + 7] = f7; else { g[b + 5] = f7; if (s === BODY) { mx -= f7; my -= f7; } }
        t = c - nx + 1; s = solid[t];
        if (s === 0) g[t * 9 + 8] = f8; else { g[b + 6] = f8; if (s === BODY) { mx += f8; my -= f8; } }
      }

      // 左右边列随后会被入口/出口整体覆写，只需把域内方向的分布送出。
      for (let k = 0; k < 2; k++) {
        const x = k === 0 ? 0 : nx - 1;
        const c = row + x;
        if (solid[c]) continue;
        const b = c * 9;
        g[b] = f[b];
        for (let i = 1; i < 9; i++) {
          const tx = x + CX[i];
          if (tx < 0 || tx >= nx) continue;
          const t = (y + CY[i]) * nx + tx;
          const fi = f[b + i];
          if (solid[t] === 0) {
            g[t * 9 + i] = fi;
          } else {
            g[b + OPP[i]] = fi;
            if (solid[t] === BODY) { mx += CX[i] * fi; my += CY[i] * fi; }
          }
        }
      }
    }

    // 入口给定平衡态来流，出口零梯度外推。
    const u = sim.u0, u2 = u * u;
    const inBase = 1 - 1.5 * u2, inPlus = 1 + 3 * u + 3 * u2, inMinus = 1 - 3 * u + 3 * u2;
    const q0 = w0 * inBase, q1 = w1 * inBase, q2 = w1 * inPlus, q3 = w1 * inMinus;
    const q5p = w5 * inPlus, q5m = w5 * inMinus;
    for (let y = 1; y < ny - 1; y++) {
      const inB = y * nx * 9, outB = (y * nx + nx - 1) * 9, prevB = outB - 9;
      g[inB] = q0; g[inB + 1] = q2; g[inB + 2] = q1; g[inB + 3] = q3; g[inB + 4] = q1;
      g[inB + 5] = q5p; g[inB + 6] = q5m; g[inB + 7] = q5m; g[inB + 8] = q5p;
      g[outB] = g[prevB]; g[outB + 1] = g[prevB + 1]; g[outB + 2] = g[prevB + 2];
      g[outB + 3] = g[prevB + 3]; g[outB + 4] = g[prevB + 4]; g[outB + 5] = g[prevB + 5];
      g[outB + 6] = g[prevB + 6]; g[outB + 7] = g[prevB + 7]; g[outB + 8] = g[prevB + 8];
    }

    sim.f = g;
    sim.fnew = f;
    sim.fx = 2 * mx;
    sim.fy = 2 * my;
    sim.steps++;
  }

  function sampleVelocity(sim, gx, gy, out) {
    let fx = gx - 0.5, fy = gy - 0.5;
    if (fx < 0) fx = 0; else if (fx > NX - 1.001) fx = NX - 1.001;
    if (fy < 0) fy = 0; else if (fy > NY - 1.001) fy = NY - 1.001;
    const x0 = fx | 0, y0 = fy | 0;
    const tx = fx - x0, ty = fy - y0;
    const i = y0 * NX + x0;
    const ux = sim.ux, uy = sim.uy;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    out[0] = ux[i] * w00 + ux[i + 1] * w10 + ux[i + NX] * w01 + ux[i + NX + 1] * w11;
    out[1] = uy[i] * w00 + uy[i + 1] * w10 + uy[i + NX] * w01 + uy[i + NX + 1] * w11;
    return out;
  }

  return {
    NX: NX, NY: NY, PIVOT_X: PIVOT_X, PIVOT_Y: PIVOT_Y,
    WIND_MIN: WIND_MIN, WIND_MAX: WIND_MAX, SHAPES: SHAPES, ANGLE_SHAPES: ANGLE_SHAPES,
    latticeSpeed: latticeSpeed, createGeometry: createGeometry, createCustomGeometry: createCustomGeometry,
    createSimulation: createSimulation, configure: configure, step: step, sampleVelocity: sampleVelocity,
  };
});
