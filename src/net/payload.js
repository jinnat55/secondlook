// What travels from the caller's phone, and the checks it must pass. Pure functions, no network.
export const MAX_FRAME_BYTES = 1_500_000;
export const MAX_FRAMES = 3;
export const newToken = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Everything from the other side is untrusted: check shape, sizes and the request token. */
export function validLivePayload(p, token) {
  if (!p || p.type !== 'live' || p.token !== token) return false;
  if (!Array.isArray(p.frames) || !p.frames.length || p.frames.length > MAX_FRAMES) return false;
  if (!p.frames.every((f) => (f instanceof ArrayBuffer || ArrayBuffer.isView(f)) && f.byteLength > 100 && f.byteLength <= MAX_FRAME_BYTES)) return false;
  if (!Number.isFinite(p.takenAt)) return false;
  if (p.round !== undefined && p.round !== 1 && p.round !== 2) return false; // 2 = the optional set taken after a step to the side
  if (p.gps !== null && !(Number.isFinite(p.gps?.lat) && Number.isFinite(p.gps?.lng) && Math.abs(p.gps.lat) <= 90 && Math.abs(p.gps.lng) <= 180)) return false;
  return true;
}

// Fallback when the two devices cannot reach each other: the caller sends a file by any messaging app.
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
export const toFileText = (p) => JSON.stringify({ ...p, frames: p.frames.map(b64) });
export function fromFileText(text, token) {
  if (text.length > MAX_FRAMES * MAX_FRAME_BYTES * 1.4 + 2000) return null;
  try {
    const p = JSON.parse(text);
    p.frames = p.frames.map(unb64);
    return validLivePayload(p, token) ? p : null;
  } catch { return null; }
}
