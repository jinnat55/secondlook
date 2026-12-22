const pending = new Map();
let worker, seq = 0, onProgress = () => {};
function get() {
  if (worker) return worker;
  worker = new Worker(new URL('./vision.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.progress !== undefined) return onProgress(data.progress);
    const p = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) p?.reject(new Error(data.error)); else p?.resolve(data.result);
  };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'vision worker failed')); pending.clear(); worker = undefined; };
  return worker;
}
const call = (kind, args) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); get().postMessage({ id, kind, args }); });
const plain = (img) => ({ data: img.data, width: img.width, height: img.height });
export const compare = (a, b) => call('compare', { a: plain(a), b: plain(b), base: new URL('.', location.href).href });
export const suggestSpecies = (pixels) => call('species', { pixels, base: new URL('.', location.href).href });
export const onModelProgress = (fn) => { onProgress = fn; };
