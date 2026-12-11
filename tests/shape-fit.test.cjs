'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../src/snap-fit.js');

// Coordinates are world coordinates. Each rectangle contributes two actual faces.
function part(id, rectangles, anchor, z = 0) {
  const vertices = [];
  const indices = [];
  for (const [left, top, right, bottom] of rectangles) {
    const i = vertices.length / 3;
    vertices.push(left, top, z, right, top, z, right, bottom, z, left, bottom, z);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  return {
    id, anchor, fixed: false,
    bounds: [
      [Math.min(...rectangles.map(r => r[0])), Math.min(...rectangles.map(r => r[1])), z],
      [Math.max(...rectangles.map(r => r[2])), Math.max(...rectangles.map(r => r[3])), z]
    ],
    positions: Float32Array.from(vertices), indices: Uint32Array.from(indices)
  };
}

const shaft = part('femurL', [[92, 34, 108, 222]], [100, 40, 0]);
const opposite = part('femurR', [[172, 34, 188, 222]], [180, 40, 0]);
const view = { left: 0, top: 0, width: 600, height: 600 };
function matcher(...parts) {
  const fit = new globalThis.OsteoFit(parts);
  fit.setView((x, y, z) => [x, y, z], view);
  return fit;
}

test('shaft and distal tip both fit well away from the proximal anchor', () => {
  const fit = matcher(shaft, opposite);
  for (const y of [118, 219]) {
    const hit = fit.sample(shaft.id, 104, y);
    assert.equal(hit.ready, true);
    assert.ok(hit.strength > 0.9);
    assert.ok(Math.abs(hit.contact[0] - 104) < 0.001 && Math.abs(hit.contact[1] - y) < 0.001);
  }
  assert.equal(fit.pick(180, 126), opposite.id);
  assert.equal(fit.sample(shaft.id, 180, 126, {wasReady: true}).ready, false);
});

test('an empty opening between visible surfaces does not accept the piece', () => {
  const ring = part('ribsL', [
    [40, 40, 180, 52], [40, 168, 180, 180],
    [40, 52, 52, 168], [168, 52, 180, 168]
  ], [48, 46, 0]);
  const fit = matcher(ring);
  assert.equal(fit.pick(110, 110), null);
  for (const touch of [false, true]) {
    assert.equal(fit.sample(ring.id, 110, 110, {touch, wasReady: true}).ready, false);
    assert.equal(fit.sample(ring.id, 172, 110, {touch}).ready, true);
  }
});

test('attraction grows along a perpendicular approach before release becomes possible', () => {
  const fit = matcher(shaft);
  const samples = Array.from({length: 41}, (_, i) => fit.sample(shaft.id, 148 - i, 136));
  assert.equal(samples[0].strength, 0);
  assert.ok(samples.some(s => !s.ready && s.strength > 0 && s.strength < 1));
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].strength >= samples[i - 1].strength - 1e-7);
  }
  assert.ok(samples.at(-1).ready && samples.at(-1).strength > 0.9);
  assert.equal(fit.sample(shaft.id, 148, 136, {wasReady: true}).ready, false);
});

test('an off-centre grip fits at its own world position after the view changes', () => {
  const fit = matcher(shaft);
  const grip = [104, 190, 0];
  const rotated = (x, y, z) => [310 - y, 36 + x, z];
  fit.setView(rotated, view);
  const [x, y] = rotated(...grip);
  assert.equal(fit.sample(shaft.id, x, y, {grip}).ready, true);
  assert.equal(fit.sample(shaft.id, x, y, {grip: [104, 49, 0]}).ready, false);
  assert.equal(fit.pick(104, 190), null);
});

test('a nearer overlapping distractor owns the visible surface', () => {
  const front = part('patellaL', [[98, 133, 115, 150]], [106, 146, 1], 1);
  const fit = matcher(shaft, front);
  assert.equal(fit.pick(101, 137), front.id);
  assert.equal(fit.sample(shaft.id, 101, 137).ready, false);
  assert.equal(fit.sample(front.id, 101, 137).ready, true);
});

test('holding the distal end over the proximal landmark cannot seat a long bone', () => {
  const fit = matcher(shaft);
  const grip = [102, 215, 0];
  const hit = fit.sample(shaft.id, shaft.anchor[0], shaft.anchor[1], {grip, wasReady: true});
  assert.equal(hit.ready, false);
  assert.equal(fit.sample(shaft.id, grip[0], grip[1], {grip}).ready, true);
});
