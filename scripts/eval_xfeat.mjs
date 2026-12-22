// XFeat scene matcher on real rooms (Microsoft 7-Scenes), same pairs and same table as eval_rooms.mjs.
import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-web/wasm';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes, plausibleWarp } from '../src/vision/scene.js';
import { extract, verdictFrom, XF } from '../src/vision/xfeat.js';

const [,, dir, out = 'eval/xfeat.json', limit = '100000'] = process.argv;
const cv = await loadOpenCV();
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(fs.readFileSync('public/models/xfeat.onnx'));
const run = async (pix, h, w) => {
  const r = await session.run({ image: new ort.Tensor('float32', pix, [1, 3, h, w]) });
  return { desc: r.desc.data, heat: r.heat.data, rel: r.rel.data };
};
const read = (f) => {
  const b = fs.readFileSync(path.join(dir, f));
  const width = b.readUInt32LE(0), height = b.readUInt32LE(4);
  return { width, height, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4) };
};
const cache = new Map();
const feat = async (f) => { if (!cache.has(f)) { if (cache.size > 60) cache.clear(); cache.set(f, await extract(run, read(f))); } return cache.get(f); };
const table = {}; let tOrb = 0, tXf = 0;
for (const p of JSON.parse(fs.readFileSync(path.join(dir, 'pairs.json'))).slice(0, Number(limit))) {
  const a = read(p.a), b = read(p.b), g = `${p.kind}:${p.group}`;
  let t = performance.now(); const o = compareScenes(cv, a, b); tOrb += performance.now() - t;
  t = performance.now(); const x = verdictFrom(cv, await feat(p.a), await feat(p.b), a, plausibleWarp); tXf += performance.now() - t;
  table[g] ??= { n: 0, orb: { same: 0, unknown: 0, different: 0 }, xfeat: { same: 0, unknown: 0, different: 0 } };
  table[g].n++; table[g].orb[o.verdict]++; table[g].xfeat[x.verdict]++;
}
fs.writeFileSync(out, JSON.stringify({ dataset: 'Microsoft 7-Scenes, every 10th frame; near = 5-30 cm and 5-20 deg apart, wide = 30-80 cm and 20-45 deg', xfeat: XF, ms_total: { orb: Math.round(tOrb), xfeat_including_features: Math.round(tXf) }, table }, null, 2));
console.log(JSON.stringify(table), Math.round(tOrb), Math.round(tXf));
process.exit(0);
