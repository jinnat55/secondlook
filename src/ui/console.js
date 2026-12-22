import './styles.css';
import QRCode from 'qrcode';
import exifr from 'exifr';
import { decode, squareCrop } from './images.js';
import { drawMatch } from './matchview.js';
import { compare, suggestSpecies, onModelProgress } from '../vision/client.js';
import { scanBytes, originCheck } from '../core/provenance.js';
import { readCredentials } from './credentials.js';
import { phash, hamming } from '../core/phash.js';
import { parseCoords, rangeLookup } from '../core/geo.js';
import { sceneCheck, reuseCheck, rangeCheck, priority, bestScene, shown, LIMITS } from '../core/checks.js';
import { frameDifference } from '../vision/scene.js';
import { depthCue } from '../core/depth.js';
import { spotBox } from '../core/spot.js';
import { hostLink } from '../net/link.js';
import { fromFileText, newToken } from '../net/payload.js';
import { SAFETY } from '../core/safety.js';
import { imageSize, MAX_PHOTO_PIXELS, MAX_LIVE_SIDE } from '../core/imagesize.js';

const $ = (id) => document.getElementById(id);
const STORE = 'secondlook.reports.v1';
const TITLES = { scene: 'Same place, now', reuse: 'Sent before?', origin: 'File origin', range: 'Species and place' };
const IDLE = {
  scene: 'Is the caller really at the spot? Needs a live photo from them.',
  reuse: 'Was this photo sent to the line before?',
  origin: 'What does the file say about where it came from?',
  range: 'Does this animal live near the reported place?',
};
const ICON = { pass: '✓', warn: '!', unknown: '?', busy: '…' };
let speciesList = [];
let speciesMeta = null;
let modelReady = false; // the picture model is in the browser cache or has already answered once
let tourRun = 0;
let report = null; // everything about the open report
let link = null;

const history = () => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; } };
const remember = (entry) => { try { localStorage.setItem(STORE, JSON.stringify([...history(), entry].slice(-40))); } catch { /* storage full or blocked */ } };

// The location is often typed after the photo arrives, so update the stored report too.
function storeCoords() {
  if (!report) return;
  try { localStorage.setItem(STORE, JSON.stringify(history().map((h) => (h.id === report.id ? { ...h, coords: parseCoords($('coords').value) } : h)))); } catch { /* storage blocked */ }
}

$('safety').textContent = `Tell the caller now: ${SAFETY}`;

function render() {
  const busy = (id) => ({ id, status: 'busy', headline: 'Checking…', notes: [] });
  const species = speciesList.find((s) => s.scientific === $('species').value) || null;
  const coords = parseCoords($('coords').value);
  const checks = report ? [
    sceneCheck(report.live, coords),
    report.reuse ? reuseCheck(report.hash, report.earlier, coords, report.sceneHits, report.requestedAt0) : busy('reuse'),
    report.origin ? originCheck({ ...report.origin, synthid: $('synthid').value }) : busy('origin'),
    report.rangeBusy ? busy('range') : rangeCheck({ species, suggestion: report.suggestion, coords, range: report.range }),
  ] : ['scene', 'reuse', 'origin', 'range'].map((id) => ({ id, status: 'unknown', headline: IDLE[id], notes: [] }));

  $('tiles').replaceChildren(...checks.map((c) => {
    const li = document.createElement('li');
    li.className = 'tile';
    li.dataset.status = c.status;
    li.dataset.id = c.id;
    const badge = Object.assign(document.createElement('span'), { className: 'badge', textContent: ICON[c.status] });
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', { pass: 'passed', warn: 'warning', unknown: 'unknown', busy: 'checking' }[c.status]);
    const body = document.createElement('div');
    body.append(Object.assign(document.createElement('h3'), { textContent: TITLES[c.id] }),
      Object.assign(document.createElement('p'), { textContent: c.headline, className: 'headline' }),
      ...c.notes.map((n) => Object.assign(document.createElement('p'), { textContent: n, className: 'note' })));
    li.append(badge, body);
    return li;
  }));

  if (!report) return;
  const p = priority({ checks, species, atRisk: $('risk').checked });
  $('priority').dataset.level = p.level;
  // Only write when it changes, so a screen reader is not told the same priority again and again.
  if ($('ev-h').textContent !== p.title) $('ev-h').textContent = p.title;
  if ($('priority-detail').textContent !== p.detail) $('priority-detail').textContent = p.detail;
  $('copy').disabled = false;
  report.summary = [`SecondLook report ${report.id}: ${p.title}. ${p.detail}`, ...checks.flatMap((c) => [`- ${TITLES[c.id]}: ${c.headline}`, ...c.notes.map((n) => `    ${n}`)]), `Caller safety: ${SAFETY}`].join('\n');
}

async function lookupRange() {
  if (!report) return;
  const species = speciesList.find((s) => s.scientific === $('species').value);
  const coords = parseCoords($('coords').value);
  const key = species && coords ? `${species.scientific}|${coords.lat},${coords.lng}` : '';
  report.rangeKey = key;
  report.range = null;
  report.rangeBusy = Boolean(key);
  render();
  if (!key) return;
  const current = report;
  let range;
  try { range = await rangeLookup(species.scientific, coords); } catch (e) { range = { error: e.message }; }
  if (current !== report || current.rangeKey !== key) return; // the volunteer has moved on
  Object.assign(report, { range, rangeBusy: false });
  render();
}

async function openReport(file, preset = {}) {
  if (!file?.type.startsWith('image/')) return;
  const practice = Boolean(preset.practice);
  if (report) { $('coords').value = ''; $('species').value = ''; $('risk').checked = true; $('zoom-area').value = ''; }
  if (preset.coords) $('coords').value = preset.coords;
  if (preset.species) $('species').value = preset.species;
  link?.close(); link = null;
  const t0 = performance.now();
  const id = `R${Date.now().toString(36).slice(-5).toUpperCase()}`;
  let img;
  const size = imageSize(new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer()));
  if (size && size.width * size.height > MAX_PHOTO_PIXELS) { $('suggest').textContent = 'This picture is too large to open safely.'; return; }
  try { img = await decode(file); } catch { $('suggest').textContent = 'This file could not be opened as a photo. Try a JPEG or PNG.'; return; }
  const current = report = { id, practice, token: newToken(), requestedAt: Date.now(), requestedAt0: Date.now(), ...img, live: null, earlier: history(), sceneHits: [], suggestion: null };
  document.body.dataset.open = '1';
  $('preview').src = img.canvas.toDataURL('image/jpeg', 0.85);
  $('preview').hidden = false; $('drop-text').hidden = true;
  $('linkbox').hidden = true; $('stage').hidden = true; $('synthid').value = '';
  $('practice-live').hidden = !practice;
  $('make-link').disabled = false; $('import').disabled = false; $('import').value = '';
  $('timing').textContent = '';
  current.hash = phash(img.pixels);
  if (preset.animal) current.animalAt = { x: preset.animal[0] * img.canvas.width, y: preset.animal[1] * img.canvas.height, side: Math.round(Math.min(img.canvas.width, img.canvas.height) * 0.45) };
  $('spot').hidden = true;
  render();

  const originDone = (async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const scan = scanBytes(bytes);
    const exif = await exifr.parse(file, ['Make', 'Model']).catch(() => null);
    const credentials = scan.c2pa ? await readCredentials(file).catch(() => null) : null;
    current.origin = { scan, exif, credentials };
    render();
  })();

  const reuseDone = (async () => {
    for (const h of current.earlier.slice(-LIMITS.backgrounds)) {
      try {
        const old = await decode(await (await fetch(h.thumb)).blob());
        if (hamming(h.hash, current.hash) > 10 && (await compare(img.pixels, old.pixels)).verdict === 'same') current.sceneHits.push(h.id);
      } catch { /* an unreadable old thumbnail must not stop the check */ }
    }
    current.reuse = true;
    const thumb = (await decode(file, 480)).canvas.toDataURL('image/jpeg', 0.7);
    if (!practice) remember({ id, hash: current.hash, receivedAt: current.requestedAt, coords: parseCoords($('coords').value), thumb });
    render();
  })();

  lookupRange();
  Promise.all([originDone, reuseDone]).then(() => {
    if (current === report) $('timing').textContent = `File checks finished in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
  });

  if (preset.skipModel) $('suggest').textContent = 'The animal is already set for this walkthrough.';
  else runSuggestion(current, img.canvas);
}

// Phones on a slow or metered connection should not start a 310 MB download on their own.
const metered = () => { const c = navigator.connection; return Boolean(c && (c.saveData || c.type === 'cellular' || ['slow-2g', '2g', '3g'].includes(c.effectiveType))); };

async function modelCached() {
  try {
    if (!speciesMeta?.parts?.length || !('caches' in self)) return false;
    const cache = await caches.open('secondlook-model-v1');
    const last = speciesMeta.parts.at(-1);
    return Boolean(await cache.match(new URL(`models/${last}?bytes=${speciesMeta.bytes}`, new URL('.', location.href)).href));
  } catch { return false; }
}

function offerModel(current, canvas) {
  const box = $('suggest');
  const go = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: 'Load picture model (about 310 MB)' });
  go.addEventListener('click', () => { modelReady = true; if (current === report) runSuggestion(current, canvas); });
  box.replaceChildren('The picture model is large and this connection looks slow or metered, so it was not loaded. The four checks work without it. ', go);
}

function runSuggestion(current, canvas) {
  const turn = current.turn = (current.turn || 0) + 1; // only the latest request may answer
  if (!modelReady) {
    if (metered()) return offerModel(current, canvas);
    $('suggest').textContent = 'Picture model is loading (first time only)…';
  }
  suggestSpecies(squareCrop(canvas)).then((s) => {
    modelReady = true;
    if (current !== report || turn !== current.turn) return;
    current.suggestion = s;
    showSuggestion(s);
    render();
  }).catch(() => { if (current === report) $('suggest').textContent = 'The picture model did not load. Choose the animal yourself.'; });
}

// The model was tested on close-up photos. Clicking the animal in a wide shot gives it one.
function zoomOn(event) {
  if (!report) return;
  event.preventDefault(); // the image sits inside the file picker label
  const box = $('preview').getBoundingClientRect();
  const { canvas } = report;
  const scale = Math.min(box.width / canvas.width, box.height / canvas.height);
  const x = (event.clientX - box.left - (box.width - canvas.width * scale) / 2) / scale;
  const y = (event.clientY - box.top - (box.height - canvas.height * scale) / 2) / scale;
  lookAt(x, y);
}

function lookAt(x, y) {
  const { canvas } = report;
  const side = Math.round(Math.min(canvas.width, canvas.height) * 0.45);
  report.animalAt = { x: Math.max(0, Math.min(canvas.width, x)), y: Math.max(0, Math.min(canvas.height, y)), side };
  updateSpot();
  const crop = Object.assign(document.createElement('canvas'), { width: side, height: side });
  const clamp = (v, max) => Math.max(0, Math.min(max - side, v - side / 2));
  crop.getContext('2d').drawImage(canvas, clamp(x, canvas.width), clamp(y, canvas.height), side, side, 0, 0, side, side);
  $('suggest').textContent = 'Looking closer…';
  runSuggestion(report, crop);
}

function showSuggestion(s) {
  const box = $('suggest');
  box.replaceChildren(s.confident ? 'Picture model suggests: ' : 'Picture model is unsure. Closest: ');
  for (const sp of s.top) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: sp.common });
    b.addEventListener('click', () => { $('species').value = sp.scientific; lookupRange(); });
    box.append(b);
  }
}



// The optional second set, taken after a step to the side: do the two sets fit one flat surface? (see core/depth.js)
async function addDepthRound(p, current) {
  const second = [];
  for (const buf of p.frames) {
    const s = imageSize(new Uint8Array(buf));
    if (s?.type !== 'jpeg' || Math.max(s.width, s.height) > MAX_LIVE_SIDE) { $('link-status').textContent = 'The second set could not be read.'; return; }
    second.push(await decode(new Blob([buf], { type: 'image/jpeg' })));
  }
  const first = current.liveFrames, pairs = [];
  for (let i = 0; i < Math.min(first.length, second.length); i++) pairs.push(await compare(first[i].pixels, second[i].pixels));
  if (current !== report) return;
  const moved = first.some((f, i) => second[i] && frameDifference(f.pixels, second[i].pixels) >= LIMITS.identicalFrames);
  current.live.depth = moved ? depthCue(pairs) : { cue: 'unclear', ratio: null, pairs: 0 }; // two identical sets mean nobody stepped
  $('link-status').textContent = 'Second set received.';
  render();
}

// The volunteer marks the animal in the report photo; the scene match then finds the same spot in the live photo.
const SPOT = 240;
function crop(canvas, cx, cy, side) {
  const out = Object.assign(document.createElement('canvas'), { width: SPOT, height: SPOT });
  const half = side / 2;
  out.getContext('2d').drawImage(canvas, cx - half, cy - half, side, side, 0, 0, SPOT, SPOT);
  return out;
}
async function updateSpot() {
  const current = report, box = $('spot');
  const scene = current?.live?.scenes[current.liveBest];
  box.hidden = !(scene && scene.verdict === 'same');
  if (box.hidden) return;
  const pair = $('spot-pair'), note = $('spot-note');
  if (!current.animalAt) { pair.hidden = true; note.textContent = 'Click the animal in the report photo (left column) to see the same spot in the live photo.'; return; }
  const { x, y, side } = current.animalAt;
  const found = spotBox(scene.H, x, y, side, current.liveFrames[current.liveBest].canvas.width, current.liveFrames[current.liveBest].canvas.height);
  if (!found) { pair.hidden = true; note.textContent = 'The spot could not be found in the live photo.'; return; }
  if (!found.inside) { pair.hidden = true; note.textContent = 'That spot falls outside the live photo.'; return; }
  const liveCrop = crop(current.liveFrames[current.liveBest].canvas, found.cx, found.cy, found.side);
  pair.hidden = false;
  for (const [id, c] of [['spot-a', crop(current.canvas, x, y, side)], ['spot-b', liveCrop]]) $(id).getContext('2d').drawImage(c, 0, 0);
  note.textContent = 'Is the animal still there? The animal may simply have moved on.';
  current.live.animal = undefined;
  render();
  const reported = current.suggestion;
  if (!reported?.confident || !modelReady) return;
  let again;
  try { again = await suggestSpecies(squareCrop(liveCrop)); } catch { return; }
  if (current !== report || current.animalAt?.x !== x || current.animalAt?.y !== y) return;
  if (again.confident && again.top[0].scientific === reported.top[0].scientific) {
    current.live.animal = 'same-species';
    note.textContent = `The picture model suggests ${again.top[0].common} in both crops. Look at them to confirm.`;
    render();
  }
}

// `how` is decided here, never read from the caller's data.
async function takeLive(p, how = {}) {
  if (!report) return;
  const current = report;
  if (p.round === 2 && current.live && current.liveFrames) return addDepthRound(p, current);
  const frames = [];
  for (const buf of p.frames) {
    const s = imageSize(new Uint8Array(buf));
    if (s?.type !== 'jpeg' || Math.max(s.width, s.height) > MAX_LIVE_SIDE) { $('link-status').textContent = 'The live photo could not be read.'; return; }
  }
  for (const buf of p.frames) frames.push(await decode(new Blob([buf], { type: 'image/jpeg' })));
  const scenes = [];
  for (const f of frames) scenes.push(await compare(current.pixels, f.pixels));
  if (current !== report) return;
  const hashes = frames.map((f) => phash(f.pixels));
  current.live = {
    scenes, gps: p.gps, requestedAt: current.requestedAt, practice: Boolean(how.practice), imported: Boolean(how.imported),
    takenAt: how.imported ? p.takenAt : Date.now(), // a live link is timed by this computer, not the phone
    frameDiffs: frames.slice(1).map((f, i) => frameDifference(frames[i].pixels, f.pixels)),
    copyDistances: hashes.map((h) => hamming(h, current.hash)),
  };
  const best = bestScene(scenes);
  current.liveFrames = frames; current.liveBest = best;
  $('stage').hidden = false;
  const same = scenes[best].verdict === 'same';
  $('stage-note').textContent = same
    ? `${shown(scenes[best])} fixed details appear in both photos.`
    : scenes[best].verdict === 'different' ? 'The fixed details of the two photos do not line up.' : 'Too few shared details to say either way.';
  // Chance matches are not drawn: a line should always mean "this is the same thing".
  drawMatch($('matchview'), current.canvas, frames[best].canvas, same ? scenes[best] : { ...scenes[best], lines: [] });
  $('link-status').textContent = how.practice ? 'Practice photos loaded.' : 'Live photo received.';
  render();
  updateSpot();
  $('stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

$('make-link').addEventListener('click', async () => {
  const current = report;
  $('linkbox').hidden = false;
  $('link-status').textContent = 'Creating link…';
  $('make-link').disabled = true;
  link?.close();
  current.requestedAt = Date.now();
  let peerId = '';
  try {
    link = await hostLink(current.token, (p) => { if (current === report) takeLive(p); },
      (s) => { $('link-status').textContent = s === 'connected' ? 'Caller connected…' : 'Connection problem. The caller can send a file instead.'; });
    peerId = link.peerId;
    $('link-status').textContent = 'Send this link to the caller and keep this page open.';
  } catch {
    $('link-status').textContent = 'Direct connection is unavailable. The link still works: the caller will send a file back.';
  }
  const url = new URL(`capture.html${location.search}`, location.href);
  url.hash = new URLSearchParams(peerId ? { t: current.token, p: peerId } : { t: current.token }).toString();
  $('make-link').disabled = false;
  if (current !== report) { link?.close(); return; }
  $('link').value = url.href;
  QRCode.toCanvas($('qr'), url.href, { width: 180, margin: 1, color: { dark: '#0b1210', light: '#e8efe9' } });
});

$('import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !report) return;
  const p = file.size < 8_000_000 ? fromFileText(await file.text(), report.token) : null;
  if (p) takeLive(p, { imported: true });
  else $('link-status').textContent = 'That file does not belong to this report.';
  $('linkbox').hidden = false;
});

$('preview').addEventListener('click', zoomOn);
$('zoom-area').addEventListener('change', (e) => {
  if (!report) return;
  if (!e.target.value) { report.animalAt = null; updateSpot(); return runSuggestion(report, report.canvas); }
  const [fx, fy] = e.target.value.split(',').map(Number);
  lookAt(fx * report.canvas.width, fy * report.canvas.height);
});
$('photo').addEventListener('change', (e) => { stopTour(); openReport(e.target.files[0]); });
$('drop').addEventListener('dragover', (e) => e.preventDefault());
$('drop').addEventListener('drop', (e) => { e.preventDefault(); stopTour(); openReport(e.dataTransfer.files[0]); });
$('drop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('photo').click(); } });
$('coords').addEventListener('change', () => { storeCoords(); lookupRange(); });
$('species').addEventListener('change', lookupRange);
$('risk').addEventListener('change', render);
$('synthid').addEventListener('change', render);
$('here').addEventListener('click', () => navigator.geolocation.getCurrentPosition(
  (p) => { $('coords').value = `${p.coords.latitude.toFixed(4)}, ${p.coords.longitude.toFixed(4)}`; storeCoords(); lookupRange(); },
  () => { $('suggest').textContent = 'Location is not available. Type it in.'; }));
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(report.summary);
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy note for the team'; }, 1500);
});
$('copy-link').addEventListener('click', () => navigator.clipboard.writeText($('link').value));
$('reset').addEventListener('click', () => { localStorage.removeItem(STORE); location.reload(); });
const fetchBytes = async (path) => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Could not load ${path}`);
  return r.arrayBuffer();
};
$('practice').addEventListener('click', async () => {
  stopTour();
  const bytes = await fetchBytes('demo/report.jpg');
  openReport(new File([bytes], 'report.jpg', { type: 'image/jpeg' }), { practice: true, coords: '52.0907, 5.1214', species: 'Python regius', animal: [0.455, 0.78] });
});
for (const [button, set] of [['practice-same', 'same'], ['practice-other', 'other']]) {
  $(button).addEventListener('click', async () => {
    const frames = await Promise.all([1, 2, 3].map((n) => fetchBytes(`demo/${set}-${n}.jpg`)));
    takeLive({ frames, gps: null }, { practice: true });
  });
}


// A 30-second walkthrough for someone who has no second device and no caller to play.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function stopTour() {
  tourRun++;
  $('tour-bar').hidden = true; $('tour-start').hidden = false;
}
async function playTour() {
  const mine = ++tourRun;
  const alive = () => mine === tourRun;
  const say = (t) => { if (alive()) $('tour-caption').textContent = t; };
  $('tour-bar').hidden = false; $('tour-start').hidden = true;
  say('A caller sends this photo of a snake in a doorway. It looks real. Is it?');
  const bytes = await fetchBytes('demo/report.jpg');
  if (!alive()) return;
  await openReport(new File([bytes], 'report.jpg', { type: 'image/jpeg' }), { practice: true, coords: '52.0907, 5.1214', species: 'Python regius', skipModel: true, animal: [0.455, 0.78] });
  await wait(4500); if (!alive()) return;
  say('Dispatch goes out as usual. Meanwhile the caller is asked to photograph the spot from where they are safe.');
  await wait(3500); if (!alive()) return;
  const frames = async (set) => Promise.all([1, 2, 3].map((n) => fetchBytes(`demo/${set}-${n}.jpg`)));
  await takeLive({ frames: await frames('other'), gps: null }, { practice: true });
  say('This caller is somewhere else. The doorway does not line up, so the card adds: respond, and verify on the way.');
  await wait(7000); if (!alive()) return;
  await takeLive({ frames: await frames('same'), gps: null }, { practice: true });
  say('Another caller really is at the door. The lines join details that appear in both photos. The card says to respond.');
  await wait(7000); if (!alive()) return;
  say('Nothing here delayed a rescue. Now try your own photo, or press "Caller is really there" above.');
  $('tour-bar').hidden = true; $('tour-start').hidden = false; $('tour-start').textContent = '▶ Watch it again';
}
$('tour-start').addEventListener('click', playTour);
$('hero-tour').addEventListener('click', playTour);
$('hero-practice').addEventListener('click', () => $('practice').click());
$('tour-stop').addEventListener('click', stopTour);

onModelProgress((p) => { $('suggest').textContent = `Picture model is loading… ${Math.round(p * 100)}%`; });

// Gentle 3D tilt on the evidence card.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const card = $('card');
  card.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 4}deg`);
    card.style.setProperty('--rx', `${(0.5 - (e.clientY - r.top) / r.height) * 3}deg`);
  });
  card.addEventListener('pointerleave', () => { card.style.setProperty('--rx', '0deg'); card.style.setProperty('--ry', '0deg'); });
}

fetch('models/species.json').then((r) => r.json()).then((meta) => {
  speciesMeta = meta;
  modelCached().then((hit) => { if (hit) modelReady = true; });
  speciesList = [...meta.species].sort((a, b) => a.common.localeCompare(b.common));
  $('species').append(...speciesList.map((s) => new Option(`${s.common} (${s.scientific})`, s.scientific)));
});
render();
