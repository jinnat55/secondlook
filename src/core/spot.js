// Where is a spot of the report photo in the live photo? Uses the homography found by the scene check.
export function mapPoint(h, x, y) {
  const z = h[6] * x + h[7] * y + h[8];
  return z <= 1e-9 ? null : [(h[0] * x + h[1] * y + h[2]) / z, (h[3] * x + h[4] * y + h[5]) / z];
}

/** A square of `side` pixels around (x, y) in the report photo -> the matching square in a live photo of size w x ht. */
export function spotBox(h, x, y, side, w, ht) {
  if (!h) return null;
  const c = mapPoint(h, x, y), e = mapPoint(h, x + side / 2, y);
  if (!c || !e) return null;
  const scale = Math.hypot(e[0] - c[0], e[1] - c[1]) / (side / 2);
  if (!(scale > 0.2 && scale < 5)) return null;
  return { cx: c[0], cy: c[1], side: side * scale, inside: c[0] >= 0 && c[0] <= w && c[1] >= 0 && c[1] <= ht };
}
