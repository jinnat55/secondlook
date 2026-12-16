// The shipped depth rule on triples of LIVE photos. Flat triples are simulated: one frame seen by three hand-held cameras.
import fs from 'node:fs';
import path from 'node:path';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes } from '../src/vision/scene.js';
import { depthCue } from '../src/core/depth.js';

const [,, dir, count = '150'] = process.argv;
const cv = await loadOpenCV();
const read = (f) => {
  const b = fs.readFileSync(path.join(dir, f));
  const width = b.readUInt32LE(0), height = b.readUInt32LE(4);
  return { width, height, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4) };
};
let seed = 11;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const between = (a, b) => a + (b - a) * rnd();
const rad = (d) => (d * Math.PI) / 180;
const mul = (A, B) => A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
function view(img, maxDeg) {
  const { width: w, height: h } = img;
  const [yaw, pitch, roll] = [between(-maxDeg, maxDeg), between(-maxDeg * 0.7, maxDeg * 0.7), between(-4, 4)].map(rad);
  const Rx = [[1, 0, 0], [0, Math.cos(pitch), -Math.sin(pitch)], [0, Math.sin(pitch), Math.cos(pitch)]];
  const Ry = [[Math.cos(yaw), 0, Math.sin(yaw)], [0, 1, 0], [-Math.sin(yaw), 0, Math.cos(yaw)]];
  const Rz = [[Math.cos(roll), -Math.sin(roll), 0], [Math.sin(roll), Math.cos(roll), 0], [0, 0, 1]];
  const R = mul(Rz, mul(Ry, Rx)), f = 0.9 * w;
  const H = mul([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], mul(R, [[1 / f, 0, -w / 2 / f], [0, 1 / f, -h / 2 / f], [0, 0, 1]])).flat();
  const src = cv.matFromArray(h, w, cv.CV_8UC4, img.data), dst = new cv.Mat(), hm = cv.matFromArray(3, 3, cv.CV_64F, H);
  cv.warpPerspective(src, dst, hm, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  cv.GaussianBlur(dst, dst, new cv.Size(3, 3), 0.8);
  const out = new Uint8ClampedArray(dst.data);
  for (let i = 0; i < out.length; i += 4) { const n = (rnd() - 0.5) * 12; for (let c = 0; c < 3; c++) out[i + c] = out[i + c] * 0.92 + 8 + n; }
  src.delete(); dst.delete(); hm.delete();
  return { width: w, height: h, data: out };
}
const pairs = JSON.parse(fs.readFileSync(path.join(dir, 'pairs.json'))).filter((p) => p.kind === 'same' && p.group === 'near');
const out = { 'flat, hand-held up to 6 deg': { depth: 0, flat: 0, unclear: 0, n: 0 }, 'flat, turned up to 15 deg': { depth: 0, flat: 0, unclear: 0, n: 0 } };
const step = Math.max(1, Math.floor(pairs.length / Number(count)));
for (let i = 0; i < pairs.length; i += step) {
  const A = read(pairs[i].a);
  for (const [name, deg] of [['flat, hand-held up to 6 deg', 6], ['flat, turned up to 15 deg', 15]]) {
    const v = [view(A, deg), view(A, deg), view(A, deg)];
    const cue = depthCue([[0, 1], [0, 2], [1, 2]].map(([a, b]) => compareScenes(cv, v[a], v[b]))).cue;
    out[name][cue]++; out[name].n++;
  }
}
fs.writeFileSync('eval/depth-rule.json', JSON.stringify({ note: 'depthCue() on three simulated photos of one flat picture', out }, null, 1));
console.log(JSON.stringify(out, null, 1));
process.exit(0);
