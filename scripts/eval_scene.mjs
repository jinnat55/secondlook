// Evaluate the scene matcher on HPatches viewpoint/illumination sequences (same place) and cross-scene pairs.
import fs from 'node:fs';
import path from 'node:path';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes, SCENE } from '../src/vision/scene.js';

const [,, dir, out = 'eval/scene.json'] = process.argv;
const cv = await loadOpenCV();
const read = (f) => {
  const b = fs.readFileSync(f);
  const w = b.readUInt32LE(0), h = b.readUInt32LE(4);
  return { width: w, height: h, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, w * h * 4) };
};
const seqs = fs.readdirSync(dir).sort();
const rows = [];
seqs.forEach((s, k) => {
  const ref = read(path.join(dir, s, '1.rgba'));
  for (const i of [2, 3, 4]) {
    const r = compareScenes(cv, ref, read(path.join(dir, s, `${i}.rgba`)));
    rows.push({ kind: 'same', group: s[0] === 'v' ? 'viewpoint' : 'light', seq: s, verdict: r.verdict, inliers: r.inliers, ratio: r.ratio });
  }
  for (const j of [1, 7, 23]) {
    const other = seqs[(k + j) % seqs.length];
    const r = compareScenes(cv, ref, read(path.join(dir, other, '2.rgba')));
    rows.push({ kind: 'different', group: 'cross', seq: `${s}/${other}`, verdict: r.verdict, inliers: r.inliers, ratio: r.ratio });
  }
});
const table = {};
for (const r of rows) {
  const g = `${r.kind}:${r.group}`;
  table[g] ??= { n: 0, same: 0, unknown: 0, different: 0 };
  table[g].n++; table[g][r.verdict]++;
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ dataset: 'HPatches sequences (every sequence, images 1-4)', sequences: seqs.length, config: SCENE, table }, null, 2));
console.log(table);
for (const k of ['same', 'different']) {
  const v = rows.filter((r) => r.kind === k).map((r) => r.inliers).sort((a, b) => a - b);
  console.log(k, 'inliers p1/p5/p50/p95/p99/max', [0.01, 0.05, 0.5, 0.95, 0.99].map((q) => v[Math.floor(q * (v.length - 1))]), v.at(-1));
}
process.exit(0);
