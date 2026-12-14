// Scene matcher on real rooms (Microsoft 7-Scenes): two views of one room vs. views of different rooms.
import fs from 'node:fs';
import path from 'node:path';
import { loadOpenCV } from '@opencvjs/web';
import { compareScenes, SCENE } from '../src/vision/scene.js';

const [,, dir, out = 'eval/rooms.json'] = process.argv;
const cv = await loadOpenCV();
const read = (f) => {
  const b = fs.readFileSync(path.join(dir, f));
  const width = b.readUInt32LE(0), height = b.readUInt32LE(4);
  return { width, height, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4) };
};
const table = {};
for (const p of JSON.parse(fs.readFileSync(path.join(dir, 'pairs.json')))) {
  const r = compareScenes(cv, read(p.a), read(p.b));
  const g = `${p.kind}:${p.group}`;
  table[g] ??= { n: 0, same: 0, unknown: 0, different: 0 };
  table[g].n++; table[g][r.verdict]++;
}
fs.writeFileSync(out, JSON.stringify({ dataset: 'Microsoft 7-Scenes, every 10th frame; near = 5-30 cm and 5-20 deg apart, wide = 30-80 cm and 20-45 deg', config: SCENE, table }, null, 2));
console.log(table);
process.exit(0);
