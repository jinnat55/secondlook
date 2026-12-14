// "Is this the same place?" ORB keypoints + ratio test + RANSAC homography.
// Pure function over an OpenCV.js instance so the browser and the evaluation script run identical code.
export const SCENE = { maxSide: 800, features: 1500, ratio: 0.78, ransacPx: 4, match: 25, weak: 8, minRatio: 0.25 };

/** img: {data: Uint8ClampedArray|Uint8Array (RGBA), width, height} */
export function compareScenes(cv, imgA, imgB, opt = SCENE) {
  const owned = [];
  const own = (m) => (owned.push(m), m);
  const gray = (img) => {
    const rgba = own(cv.matFromImageData ? cv.matFromImageData(img) : cv.matFromArray(img.height, img.width, cv.CV_8UC4, img.data));
    const g = own(new cv.Mat());
    cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY);
    return g;
  };
  const fail = (reason, extra = {}) => ({ verdict: 'unknown', reason, inliers: 0, matches: 0, ratio: 0, lines: [], H: null, ...extra });
  try {
    const a = gray(imgA), b = gray(imgB);
    const orb = own(new cv.ORB(opt.features));
    const mask = own(new cv.Mat());
    const kpA = own(new cv.KeyPointVector()), kpB = own(new cv.KeyPointVector());
    const dA = own(new cv.Mat()), dB = own(new cv.Mat());
    orb.detectAndCompute(a, mask, kpA, dA);
    orb.detectAndCompute(b, mask, kpB, dB);
    if (kpA.size() < 40 || kpB.size() < 40) return fail('too-few-details');
    const bf = own(new cv.BFMatcher(cv.NORM_HAMMING, false));
    const knn = own(new cv.DMatchVectorVector());
    bf.knnMatch(dA, dB, knn, 2);
    const src = [], dst = [];
    const used = new Set();
    for (let i = 0; i < knn.size(); i++) {
      const pair = knn.get(i);
      if (pair.size() > 1) {
        const m = pair.get(0), n = pair.get(1);
        if (m.distance < opt.ratio * n.distance && !used.has(m.trainIdx)) {
          used.add(m.trainIdx);
          const p = kpA.get(m.queryIdx).pt, q = kpB.get(m.trainIdx).pt;
          src.push(p.x, p.y); dst.push(q.x, q.y);
        }
      }
      pair.delete?.();
    }
    const matches = src.length / 2;
    if (matches < 8) return { ...fail('no-common-details', { matches }), verdict: 'different' };
    const sm = own(cv.matFromArray(matches, 1, cv.CV_32FC2, src));
    const dm = own(cv.matFromArray(matches, 1, cv.CV_32FC2, dst));
    const inMask = own(new cv.Mat());
    const H = own(cv.findHomography(sm, dm, cv.RANSAC, opt.ransacPx, inMask));
    if (H.empty()) return { ...fail('no-geometry', { matches }), verdict: 'different' };
    const h = Array.from(H.data64F);
    const lines = [];
    for (let i = 0; i < matches; i++) if (inMask.data[i]) lines.push([src[2 * i], src[2 * i + 1], dst[2 * i], dst[2 * i + 1]]);
    const inliers = lines.length, ratio = inliers / matches;
    const sane = plausibleWarp(h, imgA.width, imgA.height);
    let verdict = 'different';
    if (sane && inliers >= opt.match && ratio >= opt.minRatio) verdict = 'same';
    else if (inliers >= opt.weak) verdict = 'unknown'; // some shared details: never call that a different place
    return { verdict, reason: sane ? 'geometry' : 'implausible-geometry', inliers, matches, ratio, lines, H: h };
  } finally {
    for (const m of owned.reverse()) m.delete?.();
  }
}

/** A real change of viewpoint keeps the picture's corners convex, unflipped and at a believable size. */
export function plausibleWarp(h, w, ht) {
  const pts = [[0, 0], [w, 0], [w, ht], [0, ht]].map(([x, y]) => {
    const z = h[6] * x + h[7] * y + h[8];
    return z <= 1e-9 ? null : [(h[0] * x + h[1] * y + h[2]) / z, (h[3] * x + h[4] * y + h[5]) / z];
  });
  if (pts.includes(null)) return false;
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const [p, q, r] = [pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]];
    if ((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) <= 0) return false;
    area += p[0] * q[1] - q[0] * p[1];
  }
  const rel = Math.abs(area / 2) / (w * ht);
  return rel > 0.08 && rel < 12;
}

/** Mean absolute grey difference of two equally sized RGBA frames (0..255). Real handheld frames are never ~0. */
export function frameDifference(a, b) {
  if (a.width !== b.width || a.height !== b.height) return 255;
  let sum = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 16) {
    sum += Math.abs(a.data[i] + a.data[i + 1] + a.data[i + 2] - b.data[i] - b.data[i + 1] - b.data[i + 2]) / 3;
    n++;
  }
  return sum / n;
}
