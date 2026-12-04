'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cropFilter } = require('../src/main/media');

test('no crop gives no filter', () => {
  assert.equal(cropFilter(null), null);
});

test('crop uses fractions of the full frame and even sizes', () => {
  const f = cropFilter({ x: 0.1, y: 0.2, w: 0.5, h: 0.4 });
  assert.equal(f, 'crop=trunc(iw*0.5000/2)*2:trunc(ih*0.4000/2)*2:trunc(iw*0.1000/2)*2:trunc(ih*0.2000/2)*2');
});

test('out-of-range values are clamped to the frame', () => {
  const f = cropFilter({ x: -1, y: 0.9, w: 2, h: 0.5 });
  assert.match(f, /^crop=trunc\(iw\*1\.0000\/2\)\*2:trunc\(ih\*0\.5000\/2\)\*2:trunc\(iw\*0\.0000\/2\)\*2:trunc\(ih\*0\.9000\/2\)\*2$/);
});

test('empty or non-numeric crops are rejected', () => {
  assert.throws(() => cropFilter({ x: 0, y: 0, w: 0, h: 0.5 }), /empty/);
  assert.throws(() => cropFilter({ x: 'a', y: 0, w: 0.5, h: 0.5 }), /Invalid/);
});
