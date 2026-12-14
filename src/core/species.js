// Zero-shot species suggestion from a BioCLIP image embedding. A suggestion for a human, never a verdict.
export const CLIP_MEAN = [0.48145466, 0.4578275, 0.40821073];
export const CLIP_STD = [0.26862954, 0.26130258, 0.27577711];
export const SPECIES = { minSimilarity: 0.3, minProbability: 0.35 };

/** RGBA 224x224 pixels -> normalised CHW float tensor data. */
export function toTensor(rgba, size = 224) {
  const n = size * size, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[4 * i + c] / 255 - CLIP_MEAN[c]) / CLIP_STD[c];
  return out;
}

export function rankSpecies(embedding, matrix, list, scale, top = 3, opt = SPECIES) {
  const d = embedding.length;
  const sims = list.map((_, i) => {
    let s = 0;
    for (let k = 0; k < d; k++) s += embedding[k] * matrix[i * d + k];
    return s;
  });
  const max = Math.max(...sims);
  const exp = sims.map((s) => Math.exp(scale * (s - max)));
  const z = exp.reduce((a, b) => a + b, 0);
  const ranked = list
    .map((sp, i) => ({ ...sp, similarity: sims[i], probability: exp[i] / z }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, top);
  const confident = max >= opt.minSimilarity && ranked[0].probability >= opt.minProbability;
  return { top: ranked, confident, similarity: max };
}
