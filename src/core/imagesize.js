// Reads width and height from the file header, so a small file that unpacks to a huge picture is refused before decoding.
export function imageSize(b) {
  const u16 = (i) => (b[i] << 8) | b[i + 1];
  if (b[0] === 0x89 && b[1] === 0x50) return { type: 'png', width: u16(16) * 65536 + u16(18), height: u16(20) * 65536 + u16(22) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', height: u16(i + 5), width: u16(i + 7) };
    i += 2 + u16(i + 2);
  }
  return null;
}

export const MAX_PHOTO_PIXELS = 64e6; // larger than current phone photos
export const MAX_LIVE_SIDE = 2048; // the caller page sends at most 1280
