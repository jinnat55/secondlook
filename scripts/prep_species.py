"""Crop test photos the way the app does (short side 224, centre crop). Animals: Rare Species (held out of TreeOfLife). Non-animals: HPatches scenes."""
import io, sys, json, csv
from pathlib import Path
import pyarrow.parquet as pq
from PIL import Image
sys.path.insert(0, str(Path(__file__).parent)); from species import species
rare, hp, out = map(Path, sys.argv[1:4]); out.mkdir(parents=True, exist_ok=True)
names = {s["scientific"] for s in species()}
def crop(im):
    im = im.convert("RGB"); w, h = im.size; s = 224 / min(w, h)
    im = im.resize((max(224, round(w * s)), max(224, round(h * s))), Image.BICUBIC); w, h = im.size
    return im.crop(((w - 224) // 2, (h - 224) // 2, (w - 224) // 2 + 224, (h - 224) // 2 + 224)).convert("RGBA").tobytes()
items = []
for f in sorted(rare.glob("*.parquet")):
    pf = pq.ParquetFile(f)
    for batch in pf.iter_batches(batch_size=64):
        d = batch.to_pydict()
        for i in range(len(d["genus"])):
            n = f'{d["genus"][i]} {d["species"][i]}'
            if n not in names: continue
            img = d["file_name"][i]
            (out / f"{len(items)}.rgba").write_bytes(crop(Image.open(io.BytesIO(img["bytes"]))))
            items.append(n)
animals = len(items)
for seq in sorted(p for p in hp.iterdir() if p.is_dir()):
    (out / f"{len(items)}.rgba").write_bytes(crop(Image.open(seq / "1.ppm"))); items.append(None)
(out / "labels.json").write_text(json.dumps(items))
print("animals", animals, "species", len(set(items[:animals])), "non-animal", len(items) - animals)
