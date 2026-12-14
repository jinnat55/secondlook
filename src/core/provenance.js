// What the file says about its own origin. Absence of a mark proves nothing and is reported as "unknown".
const MARKS = [
  { re: /compositeWithTrainedAlgorithmicMedia/, label: 'The file declares it was edited with generative AI (IPTC digital source type)' },
  { re: /trainedAlgorithmicMedia/, label: 'The file declares it was made by generative AI (IPTC digital source type)' },
  { re: /\bMade with Google AI\b/i, label: 'The file carries a "Made with Google AI" credit' },
  { re: /parameters\0[\s\S]{0,4000}?Steps: \d+, Sampler/, label: 'The file carries Stable Diffusion generation settings' },
  { re: /(?:CreatorTool|Software)[^<\0]{0,40}(Midjourney|DALL.?E|Firefly|Stable Diffusion|ComfyUI|Flux)/i, label: 'The file names an image generator as its software' },
];

export function scanBytes(bytes) {
  let text = '';
  const step = 0x8000;
  const limit = Math.min(bytes.length, 8 * 1024 * 1024);
  for (let i = 0; i < limit; i += step) text += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(limit, i + step)));
  const found = MARKS.filter((m) => m.re.test(text)).map((m) => m.label);
  const c2pa = /jumb[\s\S]{0,200}c2pa|c2pa\.(claim|assertions)/.test(text);
  return { aiMarks: [...new Set(found)].slice(0, 2), c2pa };
}

/** Combine byte scan, EXIF camera fields and (optional) validated Content Credentials into one check. */
export function originCheck({ scan, exif, credentials, synthid }) {
  const notes = [];
  if (synthid === 'found') notes.push('SynthID watermark found (checked by the volunteer)');
  if (credentials?.aiSource) notes.push('Content Credentials record generative AI in this picture');
  notes.push(...(scan?.aiMarks || []));
  if (notes.length) return { id: 'origin', status: 'warn', strong: true, headline: 'The file points to AI', notes };
  const info = [];
  if (credentials) info.push(`Content Credentials present, signed by ${credentials.signer || 'an unnamed signer'}${credentials.valid ? '' : ' (signature not verified)'}`);
  else if (scan?.c2pa) info.push('A Content Credentials block is present but could not be read');
  if (exif?.Make || exif?.Model) info.push(`Camera fields say ${[exif.Make, exif.Model].filter(Boolean).join(' ').slice(0, 60)} (easy to fake)`);
  if (synthid === 'not-found') info.push('No SynthID watermark (other generators do not add one)');
  if (!info.length) info.push('No origin information. Messaging apps usually strip it');
  const pass = Boolean(credentials?.valid && credentials.cameraSource);
  return { id: 'origin', status: pass ? 'pass' : 'unknown', headline: pass ? 'Signed camera capture' : 'Origin cannot be told from the file', notes: info };
}
