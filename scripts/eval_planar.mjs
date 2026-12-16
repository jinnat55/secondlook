// Does a real 3D room look less "flat" than a photographed flat picture? Development experiment, not a shipped check.
// Real: two views of one room (7-Scenes). Flat: one frame warped by a random camera rotation (plus noise, blur, exposure change).
import fs from 'node:fs';
import path from 'node:path';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes } from '../src/vision/scene.js';

const [,, dir, per = '150'] = process.argv;
const cv = await loadOpenCV();
const read = (f) => {
  const b = fs.readFileSync(path.join(dir, f));
  const width = b.readUInt32LE(0), height = b.readUInt32LE(4);
  return { width, height, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4) };
};
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const between = (a, b) => a + (b - a) * rnd();
const rad = (d) => (d * Math.PI) / 180;
function flatCopy(img, maxDeg) {
  const { width: w, height: h } = img;
  const [yaw, pitch, roll] = [between(-maxDeg, maxDeg), between(-maxDeg * 0.7, maxDeg * 0.7), between(-5, 5)].map(rad);
  const Rx = [[1, 0, 0], [0, Math.cos(pitch), -Math.sin(pitch)], [0, Math.sin(pitch), Math.cos(pitch)]];
  const Ry = [[Math.cos(yaw), 0, Math.sin(yaw)], [0, 1, 0], [-Math.sin(yaw), 0, Math.cos(yaw)]];
  const Rz = [[Math.cos(roll), -Math.sin(roll), 0], [Math.sin(roll), Math.cos(roll), 0], [0, 0, 1]];
  const mul = (A, B) => A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
  const R = mul(Rz, mul(Ry, Rx)), f = 0.9 * w;
  const K = [[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], Ki = [[1 / f, 0, -w / 2 / f], [0, 1 / f, -h / 2 / f], [0, 0, 1]];
  const H = mul(K, mul(R, Ki)).flat();
  const src = cv.matFromArray(h, w, cv.CV_8UC4, img.data), dst = new cv.Mat(), hm = cv.matFromArray(3, 3, cv.CV_64F, H);
  cv.warpPerspective(src, dst, hm, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  cv.GaussianBlur(dst, dst, new cv.Size(3, 3), 0.8);
  const out = new Uint8ClampedArray(dst.data);
  for (let i = 0; i < out.length; i += 4) { const n = (rnd() - 0.5) * 12; for (let c = 0; c < 3; c++) out[i + c] = out[i + c] * 0.92 + 8 + n; }
  src.delete(); dst.delete(); hm.delete();
  return { width: w, height: h, data: out };
}
const shift = (r) => { // median distance the matched details moved, as a share of the image width
  const d = r.lines.map(([x1, y1, x2, y2]) => Math.hypot(x2 - x1, y2 - y1)).sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] / 640 : 0;
};
const quant = (a, q) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))] : null);
const stats = (a) => ({ n: a.length, p10: quant(a, 0.1), p25: quant(a, 0.25), median: quant(a, 0.5), p75: quant(a, 0.75), p90: quant(a, 0.9) });
const rows = { 'real near': [], 'real wide': [], 'flat 8deg': [], 'flat 20deg': [] }, move = { 'real near': [], 'real wide': [], 'flat 8deg': [], 'flat 20deg': [] };
const pairs = JSON.parse(fs.readFileSync(path.join(dir, 'pairs.json'))).filter((p) => p.kind === 'same');
for (const group of ['near', 'wide']) {
  for (const p of pairs.filter((x) => x.group === group).slice(0, Number(per))) {
    const r = compareScenes(cv, read(p.a), read(p.b));
    if (r.verdict === 'same') { rows[`real ${group}`].push(r.ratio); move[`real ${group}`].push(shift(r)); }
    const A = read(p.a);
    for (const [name, deg] of [['flat 8deg', 8], ['flat 20deg', 20]]) {
      if (group !== 'near') continue;
      const f = compareScenes(cv, A, flatCopy(A, deg));
      if (f.verdict === 'same') { rows[name].push(f.ratio); move[name].push(shift(f)); }
    }
  }
}
const table = Object.fromEntries(Object.keys(rows).map((k) => [k, { ratio: stats(rows[k]), shift: stats(move[k]) }]));
const at = {};
for (const t of [0.8, 0.85, 0.9, 0.93, 0.95]) at[t] = Object.fromEntries(Object.keys(rows).map((k) => [k, +(rows[k].filter((x) => x >= t).length / rows[k].length).toFixed(3)]));
fs.writeFileSync('eval/planar.json', JSON.stringify({ note: 'ratio = RANSAC homography inliers / ORB matches, only pairs the matcher calls "same". share_at_or_above_threshold = share of pairs flagged flat at that threshold', share_at_or_above_threshold: at, table, raw: rows }, null, 1));
console.log(JSON.stringify(at, null, 1));
console.log(JSON.stringify(table, null, 1));
process.exit(0);
