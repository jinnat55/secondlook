// Heavy work off the main thread: scene matching (OpenCV.js) and species suggestion (BioCLIP in ONNX Runtime).
import * as ort from 'onnxruntime-web/wasm';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes } from './scene.js';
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

const handlers = {
  async compare({ a, b }) { return compareScenes(await loadOpenCV(), a, b); },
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
