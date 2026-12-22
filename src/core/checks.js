// Turns raw measurements into the four lines of the evidence card, then into a dispatch priority.
import { distanceKm } from './geo.js';
import { hamming, REUSE } from './phash.js';

/** Details that line up, from the matcher that gave the verdict (XFeat when it ran, else ORB). */
export const shown = (s) => s.xf?.inliers ?? s.inliers;
export const LIMITS = { maxAgeMin: 30, maxDistanceKm: 2, identicalFrames: 0.15, copyDistance: 3, copyInliers: 0.9, followUpMin: 30, backgrounds: 12 };

/** The frame that both the card and the picture below it talk about. */
export function bestScene(scenes) {
  const rank = (s) => ['different', 'unknown', 'same'].indexOf(s.verdict);
  return scenes.reduce((b, s, i) => (rank(s) > rank(scenes[b]) || (rank(s) === rank(scenes[b]) && shown(s) > shown(scenes[b])) ? i : b), 0);
}

/** live = null | { scenes: [compareScenes result], frameDiffs: [number], copyDistances: [number], takenAt, receivedAt, requestedAt, gps, imported } */
export function sceneCheck(live, claimed) {
  const c = { id: 'scene', status: 'unknown', headline: 'No live photo yet', notes: ['Send the caller the live-photo link. Never ask them to approach the animal.'] };
  if (!live) return c;
  const best = live.scenes[bestScene(live.scenes)];
  const problems = [], notes = [];
  if (live.copyDistances.some((d, i) => d <= LIMITS.copyDistance && live.scenes[i].ratio >= LIMITS.copyInliers)) problems.push('The "live" photo is practically a copy of the report photo');
  if (live.frameDiffs.length && live.frameDiffs.every((d) => d < LIMITS.identicalFrames)) problems.push('The camera frames are identical, which a hand-held camera does not produce');
  const age = (live.takenAt - live.requestedAt) / 60000;
  if (age < -5 || age > LIMITS.maxAgeMin) problems.push('The capture time does not fit this request');
  if (claimed && live.gps) {
    const km = distanceKm(claimed, live.gps);
    const margin = Math.min(Math.max(Number(live.gps.accuracy) || 0, 0), 500) / 1000; // a caller cannot widen this without limit
    if (km > LIMITS.maxDistanceKm + margin) problems.push(`Live photo taken about ${km.toFixed(1)} km from the reported place`);
    else notes.push('Phone location agrees with the reported place (phone location can be spoofed)');
  } else if (!live.gps) notes.push('The caller did not share a location');
  if (live.practice) notes.push('Practice photos, not a real call');
  if (live.imported) notes.push('Received as a file, so the capture could not be observed live. Its time comes from the caller\'s phone');
  if (best.verdict !== 'different') {
    const d = live.depth, fit = d?.ratio == null ? '' : ` (fit ${Math.round(d.ratio * 100)}%)`;
    if (!d) notes.push('Depth was not tested. If it is safe, ask the caller to step to the left and send a second set');
    else if (d.cue === 'depth') notes.push(`Depth: after a step to the side the photos no longer fit one flat surface${fit}. That points to a real place with things at different distances`);
    else if (d.cue === 'flat') notes.push(`Flat: after a step to the side the photos still line up like one flat picture${fit}. A photo of a screen does this, and so does a caller who did not move`);
    else notes.push('Depth: the second set did not settle it (the photos are too different, or too alike)');
  }
  if (live.animal === 'same-species') notes.push('The picture model sees the same species at the same spot in the live photo. Look at the two crops to confirm');
  notes.push('A matching place does not show that the animal was there');
  if (best.verdict === 'different') {
    problems.unshift('The live photo does not line up with the report photo');
    notes.unshift('Ask for a retake from the same spot and angle. A big change of viewpoint can cause this too');
  }
  if (problems.length) return { ...c, status: 'warn', strong: best.verdict === 'different' || problems.some((p) => p.includes('copy') || p.includes('identical')), headline: problems[0], notes: [...problems.slice(1), ...notes] };
  if (best.verdict === 'same') return { ...c, status: 'pass', headline: `Same place: ${shown(best)} fixed details line up`, notes: [...notes, ...(live.depth?.cue === 'depth' ? [] : ['A photo of a screen showing the same picture would match too'])] };
  return { ...c, headline: 'Too little to compare the two photos', notes: ['Ask for a wider shot with fixed objects such as a door frame or tiles', ...notes] };
}

/** history = [{ id, hash, at, coords, receivedAt }] ; sceneHits = ids whose background matched */
export function reuseCheck(hash, history, coords, sceneHits = [], now = Date.now()) {
  const c = { id: 'reuse', status: 'pass', headline: 'Not seen in earlier reports', notes: [`Compared with ${history.length} earlier report(s) stored on this computer (backgrounds: the last ${Math.min(history.length, LIMITS.backgrounds)})`] };
  const day = (h) => new Date(h.receivedAt).toISOString().slice(0, 10);
  const same = history.find((h) => hamming(h.hash, hash) <= REUSE.maxDistance);
  if (same && now - same.receivedAt < LIMITS.followUpMin * 60000)
    return { ...c, status: 'unknown', headline: `Same picture as report ${same.id}, opened a short while ago`, matchId: same.id, notes: ['Probably the same call. Check whether it is already being handled'] };
  if (same) return { ...c, status: 'warn', strong: true, headline: `Same picture as report ${same.id} from ${day(same)}`, matchId: same.id, notes: ['Ring back and ask. A caller following up can send the same picture again'] };
  const moved = history.find((h) => sceneHits.includes(h.id) && coords && h.coords && distanceKm(coords, h.coords) > 1);
  if (moved) return { ...c, status: 'warn', strong: true, headline: `Same background as report ${moved.id}, which gave a place ${distanceKm(coords, moved.coords).toFixed(0)} km away`, matchId: moved.id };
  if (!history.length) return { ...c, status: 'unknown', headline: 'No earlier reports to compare with' };
  return c;
}

/** species = chosen by the volunteer (or null); suggestion = rankSpecies result; range = rangeLookup result or {error} */
export function rangeCheck({ species, suggestion, coords, range }) {
  const c = { id: 'range', status: 'unknown', headline: 'Species or place not set', notes: [] };
  if (suggestion?.confident && species && suggestion.top[0].scientific !== species.scientific)
    c.notes.push(`Picture model leans to ${suggestion.top[0].common}. It is often wrong, so judge by eye`);
  if (!species) return { ...c, headline: 'No species chosen yet' };
  if (!coords) return { ...c, headline: 'Add the reported location to check records' };
  if (!range || range.error) return { ...c, headline: 'Occurrence records could not be reached', notes: [...c.notes, range?.error || 'No reply'] };
  if (range.count > 0) return { ...c, status: range.radiusKm <= 50 ? 'pass' : 'unknown', headline: `${range.count} GBIF record(s) of ${species.common} within ${range.radiusKm} km`, notes: c.notes };
  return { ...c, status: 'warn', strong: false, headline: `No GBIF records of ${species.common} within ${range.radiusKm} km`, notes: [...c.notes, 'Records are patchy, and escaped or released animals do turn up'] };
}

/** Priority can ask for verification but has no "ignore" level. */
export function priority({ checks, species, atRisk }) {
  const danger = species ? species.danger : 3; // unknown animal: assume the worst
  const strong = checks.filter((c) => c.status === 'warn' && c.strong);
  const serious = atRisk || danger >= 2;
  if (serious && !strong.length) return { level: 'now', title: 'Respond now', detail: 'Dispatch as usual. Checks never delay a rescue.' };
  if (serious) return { level: 'parallel', title: 'Respond, and verify on the way', detail: 'Something does not add up. Ring the caller back while the team gets ready.' };
  if (!strong.length) return { level: 'routine', title: 'Routine response', detail: 'Handle in the normal queue.' };
  return { level: 'verify', title: 'Verify by phone first', detail: 'Ring the caller before sending anyone. Do not close the report unheard.' };
}
