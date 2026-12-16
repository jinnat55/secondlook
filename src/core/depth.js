// Does the caller's place show depth? Photos of a flat picture (a screen, a print) line up as ONE surface, however they are held.
// A room with objects at different distances does not, once the camera has moved. A hint for the volunteer, never a verdict.
// "Depth" needs the middle pair to be clearly not flat; "flat" needs every pair to be flat.
export const DEPTH = { minInliers: 25, depthBelow: 0.8, flatAtOrAbove: 0.9 };

/** pairs = compareScenes results for pairs of LIVE photos. Photos that do not share a place give no opinion. */
export function depthCue(pairs, opt = DEPTH) {
  const usable = pairs.filter((p) => p.verdict === 'same' && p.inliers >= opt.minInliers && p.matches > 0);
  if (!usable.length) return { cue: 'unclear', ratio: null, pairs: 0 };
  const ratios = usable.map((p) => p.inliers / p.matches);
  const low = Math.min(...ratios), high = Math.max(...ratios);
  const middle = [...ratios].sort((a, b) => a - b)[Math.floor(ratios.length / 2)]; // one odd pair must not give reassurance
  if (middle < opt.depthBelow) return { cue: 'depth', ratio: middle, pairs: usable.length };
  if (low >= opt.flatAtOrAbove) return { cue: 'flat', ratio: high, pairs: usable.length };
  return { cue: 'unclear', ratio: low, pairs: usable.length };
}
