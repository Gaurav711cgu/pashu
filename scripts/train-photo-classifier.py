#!/usr/bin/env python3
"""
Train a lightweight ConvNeXt-Tiny classifier on farmGroup-split livestock photos
defined in data/photo-study/labels.json, keeping the held-out test split untouched
until final evaluation.
"""

import json
import os
import random
import time
from collections import Counter
from pathlib import Path

import timm
import torch
import torch.nn as nn
from PIL import Image, ImageEnhance, ImageFilter
from torch.utils.data import DataLoader, Dataset
from torchvision import transforms as T

CLASSES = ["no_clear_finding", "visible_swelling", "visible_wound", "unclear"]
CLASS_TO_IDX = {c: i for i, c in enumerate(CLASSES)}


def degrade_to_unclear(img, seed_idx=0):
    rng = random.Random(seed_idx)
    blurred = img.filter(ImageFilter.GaussianBlur(radius=rng.uniform(9.0, 14.0)))
    bright = ImageEnhance.Brightness(blurred).enhance(rng.choice([0.22, 0.28, 2.6]))
    return ImageEnhance.Contrast(bright).enhance(0.45)


class ManifestDataset(Dataset):
    def __init__(self, rows, root_dir, transform):
        self.rows = rows
        self.root_dir = Path(root_dir)
        self.transform = transform

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, idx):
        row = self.rows[idx]
        img = Image.open(self.root_dir / row["image"]).convert("RGB")
        if row.get("degradeUnclear"):
            img = degrade_to_unclear(img, idx)
        return self.transform(img), CLASS_TO_IDX[row["expected"]]


def split_train_val_by_farm_group(train_rows, val_ratio=0.15, seed=42):
    groups = sorted({r["farmGroup"] for r in train_rows})
    rng = random.Random(seed)
    rng.shuffle(groups)
    n_val = max(1, int(len(groups) * val_ratio))
    val_groups = set(groups[:n_val])
    tr = [r for r in train_rows if r["farmGroup"] not in val_groups]
    va = [r for r in train_rows if r["farmGroup"] in val_groups]
    return tr, va


def evaluate_loader(model, loader, device):
    model.eval()
    correct = 0
    total = 0
    per_class = {c: {"total": 0, "correct": 0, "predicted": Counter()} for c in CLASSES}
    with torch.no_grad():
        for x, y in loader:
            x, y = x.to(device), y.to(device)
            preds = model(x).argmax(dim=1)
            for yt, yp in zip(y.cpu().tolist(), preds.cpu().tolist()):
                exp = CLASSES[yt]
                pred = CLASSES[yp]
                per_class[exp]["total"] += 1
                per_class[exp]["predicted"][pred] += 1
                total += 1
                if yt == yp:
                    correct += 1
                    per_class[exp]["correct"] += 1
    acc = correct / total if total else 0.0
    return {
        "total": total,
        "correct": correct,
        "accuracy": acc,
        "perLabel": {
            c: {
                "total": v["total"],
                "correct": v["correct"],
                "predicted": dict(v["predicted"]),
            }
            for c, v in per_class.items()
        },
    }


def main():
    repo_root = Path(__file__).resolve().parent.parent
    data_dir = repo_root / "data" / "photo-study"
    manifest_path = data_dir / "labels.json"
    sample_path = data_dir / "labels-sample.json"
    out_dir = repo_root / "models"
    out_dir.mkdir(parents=True, exist_ok=True)
    ckpt_path = out_dir / "pashu_convnext_tiny.pt"

    rows = [r for r in json.loads(manifest_path.read_text()) if r["expected"] in CLASS_TO_IDX]
    valid_rows = []
    for r in rows:
        try:
            with Image.open(data_dir / r["image"]) as im:
                im.convert("RGB").load()
            valid_rows.append(r)
        except Exception:
            pass
    if len(valid_rows) < len(rows):
        print(f"Skipped {len(rows) - len(valid_rows)} truncated/corrupt images", flush=True)
    rows = valid_rows
    train_all = [r for r in rows if r["split"] == "train"]
    test_rows = [r for r in rows if r["split"] == "test"]
    train_rows, val_rows = split_train_val_by_farm_group(train_all)

    def with_unclear_subset(split_rows, stride=4):
        out = list(split_rows)
        for idx, r in enumerate(split_rows):
            if idx % stride == 0:
                out.append({**r, "expected": "unclear", "degradeUnclear": True})
        return out

    train_rows = with_unclear_subset(train_rows, stride=4)
    val_rows = with_unclear_subset(val_rows, stride=4)
    test_rows = with_unclear_subset(test_rows, stride=4)

    norm = T.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
    tr_tf = T.Compose([
        T.RandomResizedCrop(224, scale=(0.7, 1.0)),
        T.RandomHorizontalFlip(),
        T.ColorJitter(0.25, 0.25, 0.25),
        T.ToTensor(),
        norm,
    ])
    ev_tf = T.Compose([
        T.Resize(256),
        T.CenterCrop(224),
        T.ToTensor(),
        norm,
    ])

    tr_ds = ManifestDataset(train_rows, data_dir, tr_tf)
    va_ds = ManifestDataset(val_rows, data_dir, ev_tf)
    te_ds = ManifestDataset(test_rows, data_dir, ev_tf)

    batch_size = int(os.environ.get("BATCH_SIZE", "16"))
    tr_loader = DataLoader(tr_ds, batch_size=batch_size, shuffle=True, num_workers=0)
    va_loader = DataLoader(va_ds, batch_size=batch_size, shuffle=False, num_workers=0)
    te_loader = DataLoader(te_ds, batch_size=batch_size, shuffle=False, num_workers=0)

    if torch.cuda.is_available():
        device = torch.device("cuda")
    elif torch.backends.mps.is_available():
        device = torch.device("mps")
    else:
        device = torch.device("cpu")
    print(f"Training convnext_tiny on {device} (train={len(tr_ds)}, val={len(va_ds)}, test={len(te_ds)})")

    model = timm.create_model("convnext_tiny", pretrained=True, num_classes=len(CLASSES)).to(device)
    counts = Counter(CLASS_TO_IDX[r["expected"]] for r in train_rows)
    weights = torch.tensor([len(train_rows) / max(1, counts[i]) for i in range(len(CLASSES))], dtype=torch.float32, device=device)
    weights = weights / weights.mean()
    loss_fn = nn.CrossEntropyLoss(weight=weights)
    opt = torch.optim.AdamW(model.parameters(), lr=1e-4, weight_decay=0.05)

    best_score = -1.0
    epochs = int(os.environ.get("EPOCHS", "4"))
    for ep in range(1, epochs + 1):
        t0 = time.time()
        model.train()
        running_loss = 0.0
        for x, y in tr_loader:
            x, y = x.to(device), y.to(device)
            opt.zero_grad()
            loss = loss_fn(model(x), y)
            loss.backward()
            opt.step()
            running_loss += loss.item() * len(y)
        val_metrics = evaluate_loader(model, va_loader, device)
        sw = val_metrics["perLabel"]["visible_swelling"]
        wd = val_metrics["perLabel"]["visible_wound"]
        sw_rec = sw["correct"] / max(1, sw["total"])
        wd_rec = wd["correct"] / max(1, wd["total"])
        score = (val_metrics["accuracy"] + sw_rec + wd_rec) / 3.0
        dt = time.time() - t0
        eta = dt * (epochs - ep)
        print(f"Epoch {ep}/{epochs} ({dt:.1f}s, ETA {eta:.0f}s) | loss={running_loss/len(tr_ds):.4f} | val_acc={val_metrics['accuracy']:.3f} | swelling_rec={sw_rec:.3f} | wound_rec={wd_rec:.3f}", flush=True)
        if score > best_score:
            best_score = score
            torch.save({"state_dict": model.state_dict(), "classes": CLASSES}, ckpt_path)

    # Load best checkpoint and evaluate held-out test split once
    ckpt = torch.load(ckpt_path, map_location=device)
    model.load_state_dict(ckpt["state_dict"])
    test_metrics = evaluate_loader(model, te_loader, device)

    sample_metrics = None
    if sample_path.exists():
        sample_rows = [r for r in json.loads(sample_path.read_text()) if r["expected"] in CLASS_TO_IDX]
        sm_ds = ManifestDataset(sample_rows, data_dir, ev_tf)
        sm_loader = DataLoader(sm_ds, batch_size=32, shuffle=False, num_workers=0)
        sample_metrics = evaluate_loader(model, sm_loader, device)

    report = {
        "model": "convnext_tiny",
        "device": str(device),
        "checkpoint": str(ckpt_path.relative_to(repo_root)),
        "heldOutTest": test_metrics,
        "sample30Test": sample_metrics,
    }
    (out_dir / "convnext_eval.json").write_text(json.dumps(report, indent=2))
    print("\n=== HELD-OUT TEST EVALUATION ===")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
