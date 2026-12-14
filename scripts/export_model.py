"""Export the BioCLIP-2 (MIT) image tower to int8 ONNX, split into small files, and precompute species text embeddings."""
import sys, json, numpy as np, torch, open_clip
from pathlib import Path
from onnxruntime.quantization import quantize_dynamic, QuantType
import onnxruntime as ort
sys.path.insert(0, str(Path(__file__).parent))
from species import species

SRC = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[1] / "public" / "models"
CHUNK = 45 * 1024 * 1024  # stays under the 100 MB per-file limit of GitHub

model = open_clip.create_model("ViT-L-14", pretrained=str(SRC / "open_clip_model.safetensors"))
model.eval()
tok = open_clip.get_tokenizer("ViT-L-14")
sp = species()
embs = []
with torch.no_grad():
    for s in sp:
        g, e = s["scientific"].split(" ", 1)
        tax = f'Animalia Chordata {s["cls"]} {s["order"]} {s["family"]} {g} {e}'
        prompts = [f'a photo of {tax} with common name {s["common"]}.', f'a photo of {s["scientific"]}.', f'a photo of {s["common"]}.']
        t = torch.nn.functional.normalize(model.encode_text(tok(prompts)), dim=-1).mean(0)
        embs.append(torch.nn.functional.normalize(t, dim=0).numpy())
E = np.stack(embs).astype("float32")

class Vision(torch.nn.Module):
    def __init__(self, m):
        super().__init__(); self.m = m
    def forward(self, x):
        return torch.nn.functional.normalize(self.m.encode_image(x), dim=-1)

torch.backends.mha.set_fastpath_enabled(False)
work = SRC / "onnx"; work.mkdir(exist_ok=True)
fp, q = work / "vision_fp32.onnx", work / "vision_int8.onnx"
torch.onnx.export(Vision(model).eval(), torch.randn(1, 3, 224, 224), str(fp), input_names=["pixels"], output_names=["embedding"], opset_version=17, dynamo=False)
quantize_dynamic(str(fp), str(q), weight_type=QuantType.QUInt8, op_types_to_quantize=["MatMul", "Gemm"])

OUT.mkdir(parents=True, exist_ok=True)
for old in OUT.glob("*"):
    old.unlink()
data = q.read_bytes()
parts = [f"bioclip2-vision.{i}.bin" for i in range((len(data) + CHUNK - 1) // CHUNK)]
for i, name in enumerate(parts):
    (OUT / name).write_bytes(data[i * CHUNK:(i + 1) * CHUNK])
(OUT / "species.json").write_text(json.dumps(dict(
    model="imageomics/bioclip-2 (MIT), int8", parts=parts, bytes=len(data), dim=int(E.shape[1]),
    scale=float(model.logit_scale.exp().item()), thresholds=dict(minSimilarity=0.70, minProbability=0.35),
    species=[dict(common=s["common"], scientific=s["scientific"], family=s["family"], cls=s["cls"], danger=s["danger"]) for s in sp])))
E.tofile(OUT / "species-embeddings.bin")
x = np.random.randn(1, 3, 224, 224).astype("float32")
run = lambda p: ort.InferenceSession(str(p), providers=["CPUExecutionProvider"]).run(None, {"pixels": x})[0]
print("fp32 vs int8 cosine", float((run(fp) * run(q)).sum()))
print("species", len(sp), "model MB", len(data) / 1e6, "parts", len(parts))
