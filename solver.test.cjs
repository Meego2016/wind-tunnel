'use strict';
const assert = require('assert/strict');
const WT = require('./solver.js');

function averageForces(shape, angle, windMs, steps, tail) {
  const sim = WT.createSimulation();
  WT.configure(sim, WT.createGeometry(shape, angle), WT.latticeSpeed(windMs));
  const q = 0.5 * sim.u0 * sim.u0 * sim.refLength;
  let fx = 0, fy = 0;
  for (let s = 1; s <= steps; s++) {
    WT.step(sim);
    if (s > steps - tail) { fx += sim.fx; fy += sim.fy; }
  }
  return { sim: sim, cd: fx / tail / q, cl: -fy / tail / q };
}

function checkStable(sim) {
  let rMin = Infinity, rMax = -Infinity, uMax = 0;
  for (let c = 0; c < WT.NX * WT.NY; c++) {
    const r = sim.rho[c], u = Math.hypot(sim.ux[c], sim.uy[c]);
    assert.ok(Number.isFinite(r) && Number.isFinite(u), 'non-finite value at cell ' + c);
    rMin = Math.min(rMin, r); rMax = Math.max(rMax, r); uMax = Math.max(uMax, u);
  }
  assert.ok(rMin > 0.8 && rMax < 1.2, `density out of range: ${rMin}..${rMax}`);
  assert.ok(uMax < 0.35, 'velocity blew up: ' + uMax);
}

// 1. 几何：实心、无对角漏流、参考长度合理；带攻角模型在极端角度下也保持连通。
for (const shape of WT.SHAPES) {
  const angles = WT.ANGLE_SHAPES.indexOf(shape) !== -1 ? [-8, 0, 8, 16] : [0];
  for (const angle of angles) {
    const g = WT.createGeometry(shape, angle);
    let cells = 0, diagonalLeaks = 0;
    for (let y = 1; y < WT.NY - 1; y++) {
      for (let x = 1; x < WT.NX - 1; x++) {
        const i = y * WT.NX + x;
        if (g.mask[i]) cells++;
        const a = g.mask[i], b = g.mask[i + 1], c = g.mask[i + WT.NX], d = g.mask[i + WT.NX + 1];
        if ((a && d && !b && !c) || (b && c && !a && !d)) diagonalLeaks++;
      }
    }
    assert.ok(cells > 150 && cells < 1400, `${shape} cells=${cells}`);
    assert.equal(diagonalLeaks, 0, `${shape} has diagonal-only wall links`);
    assert.ok(g.refLength > 0, 'refLength must be positive');
  }
}
for (const shape of WT.ANGLE_SHAPES) assert.ok(WT.SHAPES.includes(shape), `angle shape missing: ${shape}`);
assert.ok(WT.latticeSpeed(WT.WIND_MIN) < WT.latticeSpeed(WT.WIND_MAX), 'wind mapping must increase');

// 2. 采样：静止来流中应还原均匀速度。
{
  const sim = WT.createSimulation();
  WT.configure(sim, WT.createGeometry('cylinder', 0), WT.latticeSpeed(24));
  const out = [0, 0];
  WT.sampleVelocity(sim, 10.5, 30.5, out);
  assert.ok(Math.abs(out[0] - sim.u0) < 1e-6 && Math.abs(out[1]) < 1e-6, 'velocity sampling is off');
}

// 3. 物理方向与量级：圆柱阻力为正，正攻角产生正升力、负攻角产生负升力。
{
  const cylinder = averageForces('cylinder', 0, 24, 800, 150);
  checkStable(cylinder.sim);
  assert.ok(cylinder.cd > 1.2 && cylinder.cd < 2.8, 'cylinder Cd out of range: ' + cylinder.cd);
  assert.ok(Math.abs(cylinder.cl) < 0.05, 'symmetric cylinder should not lift: ' + cylinder.cl);

  const up = averageForces('airfoil', 8, 24, 800, 150);
  checkStable(up.sim);
  assert.ok(up.cl > 0.3, 'positive angle of attack should lift up: ' + up.cl);
  assert.ok(up.cd > 0.1 && up.cd < 1.2, 'airfoil Cd out of range: ' + up.cd);

  const down = averageForces('airfoil', -8, 24, 800, 150);
  checkStable(down.sim);
  assert.ok(down.cl < -0.2, 'negative angle of attack should push down: ' + down.cl);

  // 平板：正负攻角对称地产生升力，零升力附近阻力为正。
  const plateUp = averageForces('plate', 8, 24, 800, 150);
  checkStable(plateUp.sim);
  assert.ok(plateUp.cl > 0.25, 'plate at +8 deg should lift up: ' + plateUp.cl);
  assert.ok(plateUp.cd > 0.2 && plateUp.cd < 1.5, 'plate Cd out of range: ' + plateUp.cd);

  const plateDown = averageForces('plate', -8, 24, 800, 150);
  checkStable(plateDown.sim);
  assert.ok(plateDown.cl < -0.25, 'plate at -8 deg should push down: ' + plateDown.cl);

  // 对称钝体/流线体：无升力，阻力为正且量级合理。
  const symmetric = [
    ['ellipse', 0.15, 1.8],
    ['teardrop', 0.15, 1.8],
    ['diamond', 1.0, 3.0],
  ];
  for (const [shape, cdMin, cdMax] of symmetric) {
    const r = averageForces(shape, 0, 24, 600, 120);
    checkStable(r.sim);
    assert.ok(Math.abs(r.cl) < 0.05, `${shape} should not lift: ${r.cl}`);
    assert.ok(r.cd > cdMin && r.cd < cdMax, `${shape} Cd out of range: ${r.cd}`);
  }
}

// 4. 极端工况仍稳定。
{
  const extreme = averageForces('airfoil', 16, WT.WIND_MAX, 500, 100);
  checkStable(extreme.sim);
  assert.ok(Number.isFinite(extreme.cl) && Number.isFinite(extreme.cd), 'extreme forces not finite');

  const plateExtreme = averageForces('plate', 16, WT.WIND_MAX, 500, 100);
  checkStable(plateExtreme.sim);
  assert.ok(Math.abs(plateExtreme.cl) < 4 && plateExtreme.cd > 0, 'plate extreme forces invalid');
}

// 5. 自定义多边形：参考长度取水平跨度，几何连通且解算稳定。
{
  const pts = [[45, 35], [95, 35], [95, 65], [70, 58], [45, 65]];
  const g = WT.createCustomGeometry(pts);
  assert.equal(g.shape, 'custom');
  assert.equal(g.refLength, 50);
  let cells = 0, diagonalLeaks = 0;
  for (let y = 1; y < WT.NY - 1; y++) {
    for (let x = 1; x < WT.NX - 1; x++) {
      const i = y * WT.NX + x;
      if (g.mask[i]) cells++;
      const a = g.mask[i], b = g.mask[i + 1], c = g.mask[i + WT.NX], d = g.mask[i + WT.NX + 1];
      if ((a && d && !b && !c) || (b && c && !a && !d)) diagonalLeaks++;
    }
  }
  assert.ok(cells > 150, 'custom shape has too few cells: ' + cells);
  assert.equal(diagonalLeaks, 0, 'custom shape has diagonal-only wall links');
  const sim = WT.createSimulation();
  WT.configure(sim, g, WT.latticeSpeed(36));
  for (let s = 0; s < 300; s++) WT.step(sim);
  checkStable(sim);
  assert.throws(function () { WT.createCustomGeometry([[1, 1], [2, 2]]); });

  // 双击产生的重复顶点去重，共线/无实体格的退化多边形被拒绝。
  const dup = WT.createCustomGeometry([[45, 35], [45, 35], [95, 35], [95, 65], [70, 58], [45, 65], [45, 35]]);
  assert.equal(dup.primitives[0].points.length, 5, 'duplicate custom points should be removed');
  assert.equal(dup.refLength, 50, 'custom refLength should use the larger span');
  assert.throws(function () { WT.createCustomGeometry([[20, 20], [60, 20], [100, 20]]); });
  assert.throws(function () { WT.createCustomGeometry([[20, 20], [20, 20], [20, 20]]); });
  assert.throws(function () { WT.createCustomGeometry([[20, 20], [NaN, 30], [40, 40]]); });
}

// 6. 风速设置映射到不同的来流速度，低/高风速下流场速度明显不同。
{
  const low = WT.createSimulation();
  WT.configure(low, WT.createGeometry('cylinder', 0), WT.latticeSpeed(WT.WIND_MIN));
  const high = WT.createSimulation();
  WT.configure(high, WT.createGeometry('cylinder', 0), WT.latticeSpeed(WT.WIND_MAX));
  const outLow = [0, 0], outHigh = [0, 0];
  WT.sampleVelocity(low, 10.5, 30.5, outLow);
  WT.sampleVelocity(high, 10.5, 30.5, outHigh);
  assert.ok(outHigh[0] > outLow[0] * 1.5, 'wind speed should change flow velocity');
  assert.ok(outLow[0] > 0 && outHigh[0] < 0.2, 'lattice freestream out of range');
}

console.log('solver self-check: all passed');
