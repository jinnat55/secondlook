import sys, json, numpy as np, cv2, torch
sys.path.insert(0, '/home/claude/ml/xfeat/accelerated_features')
exec(open('eval.py').read().split("x = XFeat")[0])
x = XFeat(top_k=1500)
pairs = json.load(open(D + 'pairs.json'))
cos = [0.82, 0.88, 0.92]; rows = []
cache = {}
def feats(f):
    if f not in cache:
        im = read(f); cache[f] = (im, x.detectAndCompute(x.parse_input(im), top_k=1500)[0])
    return cache[f]
for p in pairs:
    (a, fa), (b, fb) = feats(p['a']), feats(p['b']); h, w = a.shape[:2]
    r = {'g': f"{p['kind']}:{p['group']}"}
    for c in cos:
        i0, i1 = x.match(fa['descriptors'], fb['descriptors'], min_cossim=c)
        s = fa['keypoints'][i0].cpu().numpy(); d = fb['keypoints'][i1].cpu().numpy()
        for name, meth, px in (('R4', cv2.RANSAC, 4), ('M4', cv2.USAC_MAGSAC, 4)):
            if len(s) < 8: r[f'{c}-{name}'] = (0, len(s), False); continue
            H, m = cv2.findHomography(np.float32(s), np.float32(d), meth, px)
            r[f'{c}-{name}'] = (0, len(s), False) if H is None else (int(m.sum()), len(s), bool(sane(H, w, h)))
    rows.append(r)
    if len(cache) > 40: cache.clear()
json.dump(rows, open('sweep.json', 'w'))
