import './styles.css';
import { sendLive } from '../net/link.js';
import { toFileText, MAX_FRAMES } from '../net/payload.js';
import { SAFETY } from '../core/safety.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.hash.slice(1));
const token = params.get('t'), peerId = params.get('p');
const openedAt = Date.now();
let gps = null, payload = null;
$('safety').textContent = SAFETY;
const say = (text) => { $('status').textContent = text; };

if (!token) {
  $('start').disabled = true;
  say('This link is incomplete. Ask the volunteer to send it again.');
}

$('start').addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
    $('video').srcObject = stream;
    await $('video').play();
  } catch {
    say('The camera could not be opened. Allow camera access, or tell the volunteer on the phone.');
    return;
  }
  navigator.geolocation?.getCurrentPosition(
    (p) => { gps = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; },
    () => {}, { enableHighAccuracy: true, timeout: 10000 });
  $('start').hidden = true;
  $('video').hidden = $('shoot').hidden = false;
  say('');
});

async function frame() {
  const v = $('video'), s = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
  return blob.arrayBuffer();
}

async function run(round) {
  const button = round === 1 ? $('shoot') : $('shoot2');
  button.disabled = true; $('skip2').disabled = true;
  const frames = [];
  for (let i = 0; i < MAX_FRAMES; i++) {
    say(`Hold still… photo ${i + 1} of ${MAX_FRAMES}`);
    frames.push(await frame());
    await new Promise((r) => setTimeout(r, 600));
  }
  $('video').hidden = $('shoot').hidden = $('second').hidden = true;
  if (round === 2) $('video').srcObject.getTracks().forEach((t) => t.stop());
  payload = { type: 'live', token, takenAt: Date.now(), openedAt, gps, imported: false, frames, round };
  say('Sending…');
  try {
    if (!peerId) throw new Error('no direct link'); // never guess an address: send a file instead
    await sendLive(peerId, payload);
    if (round === 1) {
      say('Sent. Thank you. Stay back and wait for the team.');
      $('second').hidden = false; $('video').hidden = false; // the camera stays on for the optional second set
    } else say('Second set sent. Thank you. Stay back and wait for the team.');
  } catch {
    $('video').srcObject.getTracks().forEach((t) => t.stop());
    say('');
    $('fallback').hidden = false;
  }
}
$('shoot').addEventListener('click', () => run(1));
$('shoot2').addEventListener('click', () => run(2));
$('skip2').addEventListener('click', () => {
  $('video').srcObject.getTracks().forEach((t) => t.stop());
  $('video').hidden = $('second').hidden = true;
  say('Thank you. Stay back and wait for the team.');
});

$('share').addEventListener('click', async () => {
  const file = new File([toFileText({ ...payload, imported: true })], 'live-photo.secondlook', { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch { /* fall through to download */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
});
