// 64-bit DCT perceptual hash: survives re-compression and resizing, used to spot a picture that was sent before.
export const REUSE = { maxDistance: 10 };

export function phash(img) {
  const N = 32, g = new Float64Array(N * N), count = new Float64Array(N * N);
  for (let y = 0; y < img.height; y++) {
    const ty = Math.min(N - 1, (y * N / img.height) | 0);
    for (let x = 0; x < img.width; x++) {
      const i = 4 * (y * img.width + x), t = ty * N + Math.min(N - 1, (x * N / img.width) | 0);
      g[t] += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
      count[t]++;
    }
  }
  for (let i = 0; i < g.length; i++) g[i] /= count[i] || 1;
  const cos = Array.from({ length: 8 }, (_, u) => Array.from({ length: N }, (_, x) => Math.cos((Math.PI * u * (2 * x + 1)) / (2 * N))));
  const coef = [];
  for (let v = 0; v < 8; v++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s += g[y * N + x] * cos[u][x] * cos[v][y];
      coef.push(s);
    }
  const median = coef.slice(1).sort((a, b) => a - b)[31];
  let hex = '';
  for (let i = 0; i < 64; i += 4) hex += [0, 1, 2, 3].reduce((n, k) => (n << 1) | (coef[i + k] > median ? 1 : 0), 0).toString(16);
  return hex;
}

export function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}
