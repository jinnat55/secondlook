// Heavy work off the main thread: scene matching (OpenCV.js) and species suggestion (BioCLIP in ONNX Runtime).
import * as ort from 'onnxruntime-web/wasm';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes, plausibleWarp } from './scene.js';
import { extract, verdictFrom } from './xfeat.js';
import { toTensor, rankSpecies } from '../core/species.js';

// The picture model is large, so keep it in Cache Storage after the first download.
async function cachedFetch(url) {
  try {
    const cache = await caches.open('secondlook-model-v1');
    const hit = await cache.match(url);
    if (hit) return hit;
    const res = await fetch(url);
    if (res.ok) await cache.put(url, res.clone()).catch(() => {}); // a full disk must not stop the model
    return res;
  } catch {
    return fetch(url);
  }
}

let model;
async function loadModel(base) {
  model ??= (async () => {
    const meta = await (await fetch(new URL('models/species.json', base))).json();
    const matrix = new Float32Array(await (await fetch(new URL('models/species-embeddings.bin', base))).arrayBuffer());
    const parts = [];
    let got = 0;
    for (const file of meta.parts) {
      const res = await cachedFetch(new URL(`models/${file}?bytes=${meta.bytes}`, base).href);
      if (!res.ok) throw new Error(`model file ${file}: ${res.status}`);
      parts.push(new Uint8Array(await res.arrayBuffer()));
      got += parts.at(-1).length;
      postMessage({ progress: got / meta.bytes });
    }
    const bytes = new Uint8Array(got);
    parts.reduce((at, p) => (bytes.set(p, at), at + p.length), 0);
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(bytes);
    return { meta, matrix, session };
  })();
  try { return await model; } catch (e) { model = undefined; throw e; }
}

// XFeat (2.6 MB) decides "same place"; ORB stays as the fallback and still feeds the copy and depth checks.
let xfeat;
async function loadXFeat(base) {
  xfeat ??= (async () => {
    const res = await cachedFetch(new URL('models/xfeat.onnx', base).href);
    if (!res.ok) throw new Error(`xfeat model: ${res.status}`);
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()));
    return async (pix, h, w) => {
      const r = await session.run({ image: new ort.Tensor('float32', pix, [1, 3, h, w]) });
      return { desc: r.desc.data, heat: r.heat.data, rel: r.rel.data };
    };
  })();
  try { return await xfeat; } catch (e) { xfeat = undefined; throw e; }
}
const features = new Map();
async function featuresOf(run, img) {
  let sum = 0;
  for (let i = 0; i < img.data.length; i += 997) sum = (sum * 31 + img.data[i]) | 0;
  const key = `${img.width}x${img.height}:${sum}`;
  if (!features.has(key)) {
    if (features.size >= 16) features.delete(features.keys().next().value);
    features.set(key, await extract(run, img));
  }
  return features.get(key);
}

const handlers = {
  async compare({ a, b, base }) {
    const cv = await loadOpenCV();
    const orb = compareScenes(cv, a, b);
    try {
      const run = await loadXFeat(base);
      const x = verdictFrom(cv, await featuresOf(run, a), await featuresOf(run, b), a, plausibleWarp);
      return { ...orb, verdict: x.verdict, reason: x.reason, lines: x.lines, H: x.H, matcher: 'XFeat', xf: { inliers: x.inliers, matches: x.matches, ratio: x.ratio } };
    } catch (e) {
      return { ...orb, matcher: 'ORB' };
    }
  },
  async species({ pixels, base }) {
    const { meta, matrix, session } = await loadModel(base);
    const t0 = performance.now();
    const out = await session.run({ pixels: new ort.Tensor('float32', toTensor(pixels), [1, 3, 224, 224]) });
    return { ...rankSpecies(out.embedding.data, matrix, meta.species, meta.scale, 3, meta.thresholds), ms: Math.round(performance.now() - t0), model: meta.model };
  },
};

onmessage = async ({ data: { id, kind, args } }) => {
  try { postMessage({ id, result: await handlers[kind](args) }); }
  catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
