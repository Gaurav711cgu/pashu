#!/usr/bin/env python3
"""
Lightweight local inference server for models/pashu_convnext_tiny.pt.
Exposes GET /health and POST /predict for ai/farmerPhoto.js.
"""

import base64
import io
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import timm
import torch
from PIL import Image
from torchvision import transforms as T

REPO_ROOT = Path(__file__).resolve().parent.parent
CKPT_PATH = Path(os.environ.get("CONVNEXT_CKPT", REPO_ROOT / "models" / "pashu_convnext_tiny.pt"))
HOST = os.environ.get("CLASSIFIER_HOST", "127.0.0.1")
PORT = int(os.environ.get("CLASSIFIER_PORT", "8081"))

if torch.cuda.is_available():
    DEVICE = torch.device("cuda")
elif torch.backends.mps.is_available():
    DEVICE = torch.device("mps")
else:
    DEVICE = torch.device("cpu")

TRANSFORM = T.Compose([
    T.Resize(256),
    T.CenterCrop(224),
    T.ToTensor(),
    T.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
])

ckpt = torch.load(CKPT_PATH, map_location=DEVICE)
CLASSES = list(ckpt["classes"])
MODEL = timm.create_model("convnext_tiny", pretrained=False, num_classes=len(CLASSES))
MODEL.load_state_dict(ckpt["state_dict"])
MODEL.to(DEVICE).eval()


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True, "model": "convnext_tiny", "device": str(DEVICE), "classes": CLASSES})
        else:
            self._send(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/predict":
            self._send(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 5 * 1024 * 1024:
                self._send(400, {"error": "Invalid payload size"})
                return
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            raw_b64 = data.get("image")
            if not isinstance(raw_b64, str) or not raw_b64:
                self._send(400, {"error": "image base64 required"})
                return
            img_bytes = base64.b64decode(raw_b64, validate=True)
            with Image.open(io.BytesIO(img_bytes)) as im:
                tensor = TRANSFORM(im.convert("RGB")).unsqueeze(0).to(DEVICE)
            with torch.no_grad():
                probs = torch.softmax(MODEL(tensor), dim=1)[0].cpu().tolist()
            best_idx = max(range(len(CLASSES)), key=lambda i: probs[i])
            conf = float(probs[best_idx])
            threshold = float(os.environ.get("CONFIDENCE_THRESHOLD", "0.65"))
            raw_obs = CLASSES[best_idx]
            obs = "unclear" if conf < threshold else raw_obs
            self._send(200, {
                "observation": obs,
                "rawObservation": raw_obs,
                "confidence": round(conf, 4),
                "threshold": threshold,
                "probabilities": {c: round(float(p), 4) for c, p in zip(CLASSES, probs)},
            })
        except Exception:
            self._send(400, {"error": "Unable to process image"})

    def log_message(self, fmt, *args):
        return


if __name__ == "__main__":
    print(f"Pashu Mitra ConvNeXt-Tiny server on http://{HOST}:{PORT} ({DEVICE})", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
