import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneCheck, reuseCheck, rangeCheck, priority, bestScene, LIMITS } from '../src/core/checks.js';
import { phash, hamming } from '../src/core/phash.js';
import { parseCoords, distanceKm, gbifUrl, rangeLookup } from '../src/core/geo.js';
import { imageSize } from '../src/core/imagesize.js';
import { scanBytes, originCheck } from '../src/core/provenance.js';
import { rankSpecies } from '../src/core/species.js';
import { validLivePayload, toFileText, fromFileText, newToken } from '../src/net/payload.js';

const now = Date.now();
const scene = (verdict, inliers = 100, ratio = 0.5) => ({ verdict, inliers, ratio, lines: [] });
const live = (over = {}) => ({ scenes: [scene('same')], frameDiffs: [3], copyDistances: [20], takenAt: now, requestedAt: now, gps: null, imported: false, ...over });

test('same place passes and states what it does not prove', () => {
  const c = sceneCheck(live(), null);
  assert.equal(c.status, 'pass');
  assert.ok(c.notes.some((n) => n.includes('does not show that the animal was there')));
});

test('a different place is a strong warning', () => {
  const c = sceneCheck(live({ scenes: [scene('different', 3)] }), null);
  assert.equal(c.status, 'warn');
  assert.equal(c.strong, true);
});

test('one matching frame out of three is enough', () => {
  assert.equal(sceneCheck(live({ scenes: [scene('different', 2), scene('same'), scene('unknown', 15)] }), null).status, 'pass');
});

test('a claimed huge location error cannot hide a far-away phone', () => {
  assert.match(sceneCheck(live({ gps: { lat: 1, lng: 1, accuracy: 1e9 } }), { lat: 0, lng: 0 }).headline, /km/);
});

test('too little texture is unknown, not a warning', () => {
  assert.equal(sceneCheck(live({ scenes: [scene('unknown', 0)] }), null).status, 'unknown');
});

test('copied photo, frozen camera, stale capture and far location all warn', () => {
  assert.match(sceneCheck(live({ copyDistances: [0], scenes: [scene('same', 500, 0.99)] }), null).headline, /copy/);
  assert.match(sceneCheck(live({ frameDiffs: [0, 0] }), null).headline, /identical/);
  assert.match(sceneCheck(live({ takenAt: now + (LIMITS.maxAgeMin + 5) * 60000 }), null).headline, /time/);
  assert.match(sceneCheck(live({ gps: { lat: 1, lng: 1 } }), { lat: 0, lng: 0 }).headline, /km/);
});

test('reuse: the same photo opened again during one call is not a strong warning', () => {
  const history = [{ id: 'R1', hash: 'ffffffffffffffff', receivedAt: now - 60000, coords: null }];
  assert.equal(reuseCheck('ffffffffffffffff', history, null).status, 'unknown');
});

test('reuse: same picture warns, an unrelated one does not', () => {
  const history = [{ id: 'R1', hash: 'ffffffffffffffff', receivedAt: now - 86400000, coords: null }];
  assert.equal(reuseCheck('ffffffffffffffff', history, null).status, 'warn');
  assert.equal(reuseCheck('0000000000000000', history, null).status, 'pass');
  assert.equal(reuseCheck('0000000000000000', [], null).status, 'unknown');
});

test('reuse: same background reported somewhere else warns', () => {
  const history = [{ id: 'R1', hash: 'ffffffffffffffff', receivedAt: now, coords: { lat: 10, lng: 10 } }];
  assert.equal(reuseCheck('0000000000000000', history, { lat: 11, lng: 10 }, ['R1']).status, 'warn');
});

test('missing occurrence records never make a strong warning', () => {
  const species = { scientific: 'Naja naja', common: 'Spectacled cobra', danger: 3 };
  const c = rangeCheck({ species, coords: { lat: 0, lng: 0 }, range: { radiusKm: 300, count: 0 } });
  assert.equal(c.status, 'warn');
  assert.equal(c.strong, false);
  assert.equal(rangeCheck({ species, coords: { lat: 0, lng: 0 }, range: { error: 'offline' } }).status, 'unknown');
});

test('there is no way to reach an "ignore" priority', () => {
  const warn = { status: 'warn', strong: true };
  const levels = new Set();
  for (const checks of [[], [warn], [warn, warn, warn, warn]])
    for (const species of [null, { danger: 0 }, { danger: 3 }])
      for (const atRisk of [true, false]) levels.add(priority({ checks, species, atRisk }).level);
  assert.deepEqual([...levels].sort(), ['now', 'parallel', 'routine', 'verify']);
});

test('an unknown animal is treated as dangerous', () => {
  assert.equal(priority({ checks: [], species: null, atRisk: false }).level, 'now');
});

test('picture hash is stable for the same pixels and differs for others', () => {
  const make = (f) => {
    const width = 64, height = 64, data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([f(x, y), f(x, y), f(x, y), 255], (y * width + x) * 4);
    return { width, height, data };
  };
  const a = make((x, y) => (x * 3 + y) % 256), b = make((x, y) => (Math.sin(x / 5) * Math.cos(y / 9)) * 120 + 128);
  assert.equal(hamming(phash(a), phash(a)), 0);
  assert.ok(hamming(phash(a), phash(b)) > 10);
});

test('picture size is read from the header', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x4e, 0x20, 0x4e, 0x20, 3, 0, 0]);
  assert.deepEqual(imageSize(jpeg), { type: 'jpeg', height: 20000, width: 20000 });
  assert.equal(imageSize(new Uint8Array([1, 2, 3, 4])), null);
});

test('the card and the picture use the same best frame', () => {
  assert.equal(bestScene([scene('different', 90), scene('same', 30)]), 1);
});

test('coordinates are validated', () => {
  assert.deepEqual(parseCoords('17.385, 78.4867'), { lat: 17.385, lng: 78.4867 });
  for (const bad of ['', 'abc', '91, 0', '0, 181', '12']) assert.equal(parseCoords(bad), null);
  assert.ok(Math.abs(distanceKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }) - 111.2) < 1);
});

test('range lookup widens the radius and reports failures', async () => {
  const asked = [];
  const fake = async (url) => { asked.push(url); return { ok: true, json: async () => ({ count: asked.length === 1 ? 0 : 7 }) }; };
  assert.deepEqual(await rangeLookup('Naja naja', { lat: 1, lng: 2 }, fake), { radiusKm: 300, count: 7 });
  assert.equal(asked[0], gbifUrl('Naja naja', { lat: 1, lng: 2 }, 50));
  await assert.rejects(rangeLookup('Naja naja', { lat: 1, lng: 2 }, async () => ({ ok: false, status: 500 })));
});

test('an AI marker in the file is reported; a clean file proves nothing', () => {
  const enc = (s) => new TextEncoder().encode(s);
  assert.equal(originCheck({ scan: scanBytes(enc('..trainedAlgorithmicMedia..')), exif: null }).status, 'warn');
  assert.equal(originCheck({ scan: scanBytes(enc('nothing here')), exif: null }).status, 'unknown');
});

test('species ranking returns the closest label and knows when it is unsure', () => {
  const list = [{ common: 'A' }, { common: 'B' }];
  const matrix = new Float32Array([1, 0, 0, 1]);
  assert.equal(rankSpecies(new Float32Array([1, 0]), matrix, list, 100, 2, { minSimilarity: 0.7, minProbability: 0.35 }).top[0].common, 'A');
  assert.equal(rankSpecies(new Float32Array([0.5, 0.5]), matrix, list, 100, 2, { minSimilarity: 0.9, minProbability: 0.35 }).confident, false);
});

test('live photo data from the caller is checked before use', () => {
  const token = newToken();
  const good = { type: 'live', token, takenAt: now, gps: null, frames: [new Uint8Array(500).buffer] };
  assert.equal(validLivePayload(good, token), true);
  assert.equal(validLivePayload(good, 'another'), false);
  assert.equal(validLivePayload({ ...good, frames: [] }, token), false);
  assert.equal(validLivePayload({ ...good, frames: Array(4).fill(good.frames[0]) }, token), false);
  assert.equal(validLivePayload({ ...good, gps: { lat: 'x', lng: 0 } }, token), false);
  assert.equal(fromFileText(toFileText(good), token).frames[0].byteLength, 500);
  assert.equal(fromFileText('{broken', token), null);
});
