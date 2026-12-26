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

// 1. 几何：实心、无对角漏流、参考长度合理。
for (const shape of WT.SHAPES) {
  for (const angle of shape === 'airfoil' ? [-8, 0, 6, 16] : [0]) {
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
    assert.ok(cells > 200 && cells < 1400, `${shape} cells=${cells}`);
    assert.equal(diagonalLeaks, 0, `${shape} has diagonal-only wall links`);
    assert.ok(g.refLength > 0, 'refLength must be positive');
  }
}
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
}

// 4. 极端工况仍稳定。
{
  const extreme = averageForces('airfoil', 16, WT.WIND_MAX, 500, 100);
  checkStable(extreme.sim);
  assert.ok(Number.isFinite(extreme.cl) && Number.isFinite(extreme.cd), 'extreme forces not finite');
}

console.log('solver self-check: all passed');
