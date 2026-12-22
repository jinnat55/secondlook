import sys, torch, torch.nn as nn, torch.nn.functional as F, numpy as np
sys.path.insert(0, '/home/claude/ml/xfeat/accelerated_features')
from modules.xfeat import XFeat
xf = XFeat(top_k=1500)
class Net(nn.Module):
    def __init__(s, xf): super().__init__(); s.xf = xf
    def forward(s, x):  # x: (1,3,H,W) float 0..255, H and W divisible by 32
        M1, K1, H1 = s.xf.net(x)
        M1 = F.normalize(M1, dim=1)
        return M1, s.xf.get_kpts_heatmap(K1), H1
import types
ref_in = torch.rand(1, 3, 480, 640) * 255
with torch.no_grad(): ref = Net(xf).eval()(ref_in)
xf.net._unfold2d = lambda x, ws=2: F.pixel_unshuffle(x, ws)
net = Net(xf).eval()
with torch.no_grad(): new = net(ref_in)
print('pixel_unshuffle vs unfold max diff', [float((a-b).abs().max()) for a, b in zip(ref, new)])
x = torch.rand(1, 3, 480, 640) * 255
torch.onnx.export(net, x, 'xfeat.onnx', opset_version=17, dynamo=False, input_names=['image'],
    output_names=['desc', 'heat', 'rel'], dynamic_axes={'image': {2: 'h', 3: 'w'}, 'desc': {2: 'h8', 3: 'w8'}, 'heat': {2: 'h', 3: 'w'}, 'rel': {2: 'h8', 3: 'w8'}})
import onnxruntime as ort
s = ort.InferenceSession('xfeat.onnx')
for hw in ((480, 640), (640, 480), (352, 800)):
    xx = np.random.rand(1, 3, *hw).astype(np.float32) * 255
    o = s.run(None, {'image': xx})
    with torch.no_grad(): t = net(torch.from_numpy(xx))
    print(hw, [tuple(a.shape) for a in o], [float(np.abs(a - b.numpy()).max()) for a, b in zip(o, t)])
