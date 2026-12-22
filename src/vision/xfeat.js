// "Is this the same place?" with XFeat (Potje et al., CVPR 2024, Apache-2.0): learned keypoints and 64-d descriptors.
// The network runs as ONNX (public/models/xfeat.onnx). This file is the rest of XFeat's pipeline, ported from the
// reference PyTorch code, and the verdict rule. `run` is injected, so the browser worker and the evaluation script share it.
export const XF = { side: 640, topK: 1500, detect: 0.05, cosine: 0.88, ransacPx: 4, match: 12, weak: 8, minRatio: 0.25 };

function resize(img, w, h) { // RGBA -> planar float RGB, bilinear (align_corners=false), like torch
  const { data, width: W, height: H } = img, out = new Float32Array(3 * w * h), sx = W / w, sy = H / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5), y0 = Math.min(H - 1, Math.floor(fy)), y1 = Math.min(H - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5), x0 = Math.min(W - 1, Math.floor(fx)), x1 = Math.min(W - 1, x0 + 1), wx = fx - x0;
      for (let c = 0; c < 3; c++) {
        const v = (data[(y0 * W + x0) * 4 + c] * (1 - wx) + data[(y0 * W + x1) * 4 + c] * wx) * (1 - wy)
          + (data[(y1 * W + x0) * 4 + c] * (1 - wx) + data[(y1 * W + x1) * 4 + c] * wx) * wy;
        out[c * w * h + y * w + x] = v;
      }
    }
  }
  return out;
}

function localMax5(a, w, h) { // 5x5 running maximum (MaxPool2d k=5, s=1, pad=2)
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = -Infinity;
    for (let k = Math.max(0, x - 2); k <= Math.min(w - 1, x + 2); k++) m = Math.max(m, a[y * w + k]);
    tmp[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = -Infinity;
    for (let k = Math.max(0, y - 2); k <= Math.min(h - 1, y + 2); k++) m = Math.max(m, tmp[k * w + x]);
    out[y * w + x] = m;
  }
  return out;
}

const cubic = (t) => { // torch's bicubic weights, A = -0.75; returns the weights of taps -1, 0, 1, 2
  const A = -0.75, f = (x) => ((A + 2) * x - (A + 3)) * x * x + 1, g = (x) => ((A * x - 5 * A) * x + 8 * A) * x - 4 * A;
  return [g(t + 1), f(t), f(1 - t), g(2 - t)];
};

/** Keypoints (x,y in the caller's pixel grid) and unit descriptors. run(Float32Array, h, w) -> { desc, heat, rel } */
export async function extract(run, img, opt = XF) {
  const s = Math.min(1, opt.side / Math.max(img.width, img.height));
  const w = Math.max(32, Math.floor((img.width * s) / 32) * 32), h = Math.max(32, Math.floor((img.height * s) / 32) * 32);
  const { desc, heat, rel } = await run(resize(img, w, h), h, w);
  const w8 = w / 8, h8 = h / 8, mx = localMax5(heat, w, h);
  const cand = [];
  const at = (x, y) => (x < 0 || y < 0 || x >= w8 || y >= h8 ? 0 : rel[y * w8 + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = heat[y * w + x];
    if (v <= opt.detect || v !== mx[y * w + x]) continue;
    const u = (x / (w - 1)) * w8 - 0.5, vv = (y / (h - 1)) * h8 - 0.5, u0 = Math.floor(u), v0 = Math.floor(vv), fu = u - u0, fv = vv - v0;
    const r = at(u0, v0) * (1 - fu) * (1 - fv) + at(u0 + 1, v0) * fu * (1 - fv) + at(u0, v0 + 1) * (1 - fu) * fv + at(u0 + 1, v0 + 1) * fu * fv;
    if (v * r > 0) cand.push([v * r, x, y]);
  }
  cand.sort((p, q) => q[0] - p[0]);
  const n = Math.min(opt.topK, cand.length), kp = new Float32Array(2 * n), d = new Float32Array(64 * n);
  for (let i = 0; i < n; i++) {
    const [, x, y] = cand[i];
    kp[2 * i] = x * (img.width / w); kp[2 * i + 1] = y * (img.height / h);
    const u = (x / (w - 1)) * w8 - 0.5, vv = (y / (h - 1)) * h8 - 0.5, u0 = Math.floor(u), v0 = Math.floor(vv);
    const wu = cubic(u - u0), wv = cubic(vv - v0);
    let norm = 0;
    for (let c = 0; c < 64; c++) {
      let acc = 0;
      for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) {
        const xx = u0 - 1 + k, yy = v0 - 1 + j;
        if (xx >= 0 && yy >= 0 && xx < w8 && yy < h8) acc += wv[j] * wu[k] * desc[c * w8 * h8 + yy * w8 + xx];
      }
      d[64 * i + c] = acc; norm += acc * acc;
    }
    norm = Math.sqrt(norm) || 1;
    for (let c = 0; c < 64; c++) d[64 * i + c] /= norm;
  }
  return { kp, desc: d, n };
}

/** Mutual nearest neighbours with a minimum cosine similarity. Returns [[ia, ib], ...] */
export function mutualMatches(A, B, minCos = XF.cosine) {
  const best12 = new Int32Array(A.n).fill(-1), best21 = new Int32Array(B.n).fill(-1), s12 = new Float32Array(A.n).fill(-2), s21 = new Float32Array(B.n).fill(-2);
  for (let i = 0; i < A.n; i++) for (let j = 0; j < B.n; j++) {
    let dot = 0;
    for (let c = 0; c < 64; c++) dot += A.desc[64 * i + c] * B.desc[64 * j + c];
    if (dot > s12[i]) { s12[i] = dot; best12[i] = j; }
    if (dot > s21[j]) { s21[j] = dot; best21[j] = i; }
  }
  const out = [];
  for (let i = 0; i < A.n; i++) if (best12[i] >= 0 && best21[best12[i]] === i && s12[i] > minCos) out.push([i, best12[i]]);
  return out;
}

/** Same result shape as compareScenes (scene.js). `plausible(h, w, ht)` is plausibleWarp. */
export function verdictFrom(cv, A, B, size, plausible, opt = XF) {
  const fail = (reason, extra = {}) => ({ verdict: 'unknown', reason, inliers: 0, matches: 0, ratio: 0, lines: [], H: null, ...extra });
  if (A.n < 40 || B.n < 40) return fail('too-few-details');
  const m = mutualMatches(A, B, opt.cosine), matches = m.length;
  if (matches < opt.weak) return { ...fail('no-common-details', { matches }), verdict: 'different' };
  const src = [], dst = [];
  for (const [i, j] of m) { src.push(A.kp[2 * i], A.kp[2 * i + 1]); dst.push(B.kp[2 * j], B.kp[2 * j + 1]); }
  const owned = [], own = (x) => (owned.push(x), x);
  try {
    const sm = own(cv.matFromArray(matches, 1, cv.CV_32FC2, src)), dm = own(cv.matFromArray(matches, 1, cv.CV_32FC2, dst));
    const inMask = own(new cv.Mat());
    const H = own(cv.findHomography(sm, dm, cv.USAC_MAGSAC, opt.ransacPx, inMask));
    if (H.empty()) return { ...fail('no-geometry', { matches }), verdict: 'different' };
    const h = Array.from(H.data64F), lines = [];
    for (let i = 0; i < matches; i++) if (inMask.data[i]) lines.push([src[2 * i], src[2 * i + 1], dst[2 * i], dst[2 * i + 1]]);
    const inliers = lines.length, ratio = inliers / matches, sane = plausible(h, size.width, size.height);
    let verdict = 'different';
    if (sane && inliers >= opt.match && ratio >= opt.minRatio) verdict = 'same';
    else if (inliers >= opt.weak) verdict = 'unknown';
    return { verdict, reason: sane ? 'geometry' : 'implausible-geometry', inliers, matches, ratio, lines, H: h };
  } finally { for (const x of owned.reverse()) x.delete?.(); }
}
