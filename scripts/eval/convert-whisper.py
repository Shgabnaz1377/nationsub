"""Convert a fine-tuned Whisper (Hugging Face transformers checkpoint) to ONNX in the layout transformers.js loads:
<out>/{config.json, generation_config.json, preprocessor_config.json, tokenizer.json, tokenizer_config.json, ...}
<out>/onnx/{encoder_model.onnx, decoder_model_merged.onnx} (fp32) and *_quantized.onnx (dynamic int8 = "q8").

Used by .github/workflows/persian-asr-lab.yml to compare a Persian fine-tune with the model the app ships. The
production layout (fp16 encoder + q4 decoder for WebGPU) is only worth making if the fine-tune wins.

    python scripts/eval/convert-whisper.py <hub id> <out dir> [<base id for generation_config fallback>]
"""
import json
import os
import shutil
import subprocess
import sys

from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoProcessor, GenerationConfig

model_id, out = sys.argv[1], sys.argv[2]
base = sys.argv[3] if len(sys.argv) > 3 else "openai/whisper-large-v3-turbo"
raw = out + "-raw"
subprocess.run(["optimum-cli", "export", "onnx", "--model", model_id, "--task", "automatic-speech-recognition-with-past", raw], check=True)
os.makedirs(os.path.join(out, "onnx"), exist_ok=True)
for f in os.listdir(raw):
    p = os.path.join(raw, f)
    if f.endswith(".json") or f.endswith(".txt"):
        shutil.copy(p, out)
# the processor writes tokenizer.json (the fast tokenizer), which transformers.js needs
AutoProcessor.from_pretrained(model_id).save_pretrained(out)
# a fine-tune may ship a generation_config without the language table; the base model's is the same tokenizer
gen = GenerationConfig.from_pretrained(model_id)
if not getattr(gen, "lang_to_id", None):
    print("generation_config has no lang_to_id: using the one of", base)
    gen = GenerationConfig.from_pretrained(base)
gen.save_pretrained(out)

for name in ["encoder_model", "decoder_model_merged"]:
    src = os.path.join(raw, name + ".onnx")
    if not os.path.exists(src):
        raise SystemExit(f"{src} missing: files are {sorted(os.listdir(raw))}")
    # keep external weights next to the model (the encoder of a large model is > 2 GB)
    for f in os.listdir(raw):
        if f.startswith(name + ".onnx"):
            shutil.copy(os.path.join(raw, f), os.path.join(out, "onnx", f))
    quantize_dynamic(src, os.path.join(out, "onnx", name + "_quantized.onnx"), weight_type=QuantType.QUInt8, per_channel=False, reduce_range=False, use_external_data_format=False)
print(json.dumps(sorted(os.listdir(os.path.join(out, "onnx")))))
