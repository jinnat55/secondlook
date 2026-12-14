"""Convert HPatches sequence images to raw RGBA (width, height, pixels) at the app's working size."""
import sys, struct, cv2
from pathlib import Path
src, out = Path(sys.argv[1]), Path(sys.argv[2])
for seq in sorted(p for p in src.iterdir() if p.is_dir()):
    (out / seq.name).mkdir(parents=True, exist_ok=True)
    for i in (1, 2, 3, 4):
        im = cv2.imread(str(seq / f"{i}.ppm"))
        s = min(1.0, 800 / max(im.shape[:2]))
        if s < 1: im = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        rgba = cv2.cvtColor(im, cv2.COLOR_BGR2RGBA)
        (out / seq.name / f"{i}.rgba").write_bytes(struct.pack("<II", rgba.shape[1], rgba.shape[0]) + rgba.tobytes())
