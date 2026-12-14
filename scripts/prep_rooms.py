"""Pick 7-Scenes frame pairs by camera pose and write them as raw RGBA. Args: out_dir room=dir [room=dir ...]"""
import sys, struct, json, random
from pathlib import Path
import cv2, numpy as np
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
rooms = {}
for spec in sys.argv[2:]:
    name, root = spec.split("=")
    frames = []
    for png in sorted(Path(root).glob("seq-*/frame-*.color.png")):
        if int(png.name[6:12]) % 10: continue
        pose = np.loadtxt(str(png).replace("color.png", "pose.txt"))
        if np.isfinite(pose).all(): frames.append((png, pose))
    rooms[name] = frames
def motion(a, b):
    r = a[:3, :3].T @ b[:3, :3]
    return float(np.linalg.norm(a[:3, 3] - b[:3, 3])), float(np.degrees(np.arccos(np.clip((np.trace(r) - 1) / 2, -1, 1))))
rng = random.Random(0)
GROUPS = {"near": (0.05, 0.3, 5, 20), "wide": (0.3, 0.8, 20, 45)}  # metres, metres, degrees, degrees
pairs, used = [], set()
def keep(png):
    key = f"{len(used)}" if png not in dict(used) else dict(used)[png]
    return key
ids = {}
def rid(png):
    if png not in ids:
        ids[png] = f"{len(ids)}.rgba"
        im = cv2.cvtColor(cv2.imread(str(png)), cv2.COLOR_BGR2RGBA)
        (out / ids[png]).write_bytes(struct.pack("<II", im.shape[1], im.shape[0]) + im.tobytes())
    return ids[png]
for name, frames in rooms.items():
    for group, (t0, t1, r0, r1) in GROUPS.items():
        found = tries = 0
        while found < 100 and tries < 60000:
            tries += 1
            (pa, a), (pb, b) = rng.sample(frames, 2)
            t, r = motion(a, b)
            if t0 <= t < t1 and r0 <= r < r1:
                pairs.append({"kind": "same", "group": group, "room": name, "a": rid(pa), "b": rid(pb)}); found += 1
    others = [f for n, fs in rooms.items() if n != name for f in fs]
    for _ in range(100):
        pairs.append({"kind": "different", "group": "room", "room": name, "a": rid(rng.choice(frames)[0]), "b": rid(rng.choice(others)[0])})
(out / "pairs.json").write_text(json.dumps(pairs))
print({n: len(f) for n, f in rooms.items()}, len(pairs), "pairs")
