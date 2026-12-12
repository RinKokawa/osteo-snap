'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = global;
for (const name of ['model', 'registry', 'upper', 'full', 'skulls', 'creatures']) {
  require('../src/model/' + name + '.js');
}
require('../src/snap-fit.js');

function canPlace(fit, part, touch) {
  // A bounding-box centre can be empty (e.g. a jaw). Test actual pickup points.
  const points = part.positions;
  const stride = 3 * Math.max(1, Math.floor(points.length / (3 * 100)));
  for (let i = 0; i < points.length; i += stride) {
    const grip = points.subarray(i, i + 3);
    const [x, y] = fit.project(...grip);
    if (fit.pick(x, y) === part.id && fit.sample(part.id, x, y, {grip, touch}).ready) return true;
  }
  return false;
}

for (const name of ['goblin', 'troll']) {
  test(name + ' can be completed from visible surfaces on desktop and mobile', () => {
    const {parts, bounds} = window.OSTEO_MODELS[name];
    const fit = new window.OsteoFit(parts);
    assert.equal(fit.parts.size, parts.length);
    const [low, high] = bounds;
    const [cx, cy, cz] = low.map((n, i) => (n + high[i]) / 2);
    for (const [width, height, touch] of [[900, 640, false], [320, 360, true]]) {
      const scale = .85 * Math.min(height / (high[1] - low[1]), width / Math.hypot(high[0] - low[0], high[2] - low[2]));
      let remaining = parts.filter(p => !p.fixed);
      assert.ok(remaining.length);
      for (const side of [1, -1]) {
        fit.setView((x, y, z) => [
          width / 2 + side * (x - cx) * scale,
          height / 2 - (y - cy) * scale,
          side * (z - cz)
        ], {width, height});
        remaining = remaining.filter(p => !canPlace(fit, p, touch));
      }
      assert.deepEqual(remaining.map(p => p.id), []);
    }
  });
}
