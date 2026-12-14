import fs from 'node:fs';
import * as ort from 'onnxruntime-web';
import { toTensor, rankSpecies } from '../src/core/species.js';
const dir = process.argv[2];
const labels = JSON.parse(fs.readFileSync(`${dir}/labels.json`));
const meta = JSON.parse(fs.readFileSync('public/models/species.json'));
const buf = fs.readFileSync('public/models/species-embeddings.bin');
const matrix = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
ort.env.wasm.numThreads = 2;
const session = await ort.InferenceSession.create(Buffer.concat(meta.parts.map((p) => fs.readFileSync(`public/models/${p}`))));
let top1 = 0, top3 = 0, n = 0, conf = 0, confRight = 0, neg = 0, negConf = 0, ms = 0, famTop1 = 0;
const sims = { animal: [], other: [] };
for (let i = 0; i < labels.length; i++) {
  const px = fs.readFileSync(`${dir}/${i}.rgba`);
  const t0 = performance.now();
  const r = await session.run({ pixels: new ort.Tensor('float32', toTensor(px), [1, 3, 224, 224]) });
  ms += performance.now() - t0;
  const res = rankSpecies(r.embedding.data, matrix, meta.species, meta.scale, 3, meta.thresholds);
  if (labels[i]) {
    n++; sims.animal.push(res.similarity);
    const hit = res.top[0].scientific === labels[i];
    top1 += hit; top3 += res.top.some((s) => s.scientific === labels[i]);
    famTop1 += res.top[0].family === meta.species.find((s) => s.scientific === labels[i]).family;
    if (res.confident) { conf++; confRight += hit; }
  } else { neg++; sims.other.push(res.similarity); negConf += res.confident; }
}
const q = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(p * (a.length - 1))].toFixed(3);
const out = {
  dataset: 'imageomics/rare-species (removed from BioCLIP-2 training data); non-animal: HPatches', candidates: meta.species.length, config: meta.thresholds, model: meta.model,
  animalPhotos: n, top1: +(top1 / n).toFixed(3), top3: +(top3 / n).toFixed(3), familyTop1: +(famTop1 / n).toFixed(3),
  confidentShare: +(conf / n).toFixed(3), accuracyWhenConfident: +(confRight / Math.max(conf, 1)).toFixed(3),
  nonAnimalPhotos: neg, nonAnimalCalledConfident: negConf, msPerImageWasm: Math.round(ms / labels.length),
};
console.log(out);
for (const k of ['animal', 'other']) console.log(k, 'similarity p1 p5 p50 p95 p99', [0.01, 0.05, 0.5, 0.95, 0.99].map((p) => q(sims[k], p)));
fs.mkdirSync('eval', { recursive: true });
fs.writeFileSync('eval/species.json', JSON.stringify(out, null, 2));
process.exit(0);
