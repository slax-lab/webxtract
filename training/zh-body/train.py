"""Train the Chinese body model on the labelled blocks.

Pages are grouped by site or WeChat account. Five group folds each produce a
model that never saw the held-out sites; eval.mjs runs those through the real
extractor. A final model trained on every page becomes zh.bin.

Usage: python3 training/zh-body/train.py   (needs numpy and scikit-learn)
Reads data/zh-body/{blocks.jsonl,rows.f32,labels/,corrections.json}.
Writes data/zh-body/models/{fold0..4.bin,zh.bin,folds.json,report.json}.
"""

import json
import math
import os
import struct
import sys
import zlib
from collections import Counter
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import GroupKFold

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data" / "zh-body"
OUT = Path(os.environ.get('ZH_MODEL_DIR', DATA / 'models'))
ROW = 2 + 467 + 31  # must match ZH_ROW in packages/dom-extractor/src/zh/zh.js
FOLDS = 5
PARAMS = dict(max_iter=70, max_leaf_nodes=15, min_samples_leaf=20, learning_rate=0.12,
              max_features=0.8, l2_regularization=0.6, early_stopping=False,
              random_state=42, max_bins=127)
# Larger forests for bigger datasets: ZH_TREES=200 ZH_LEAVES=31 python3 train.py
PARAMS.update(max_iter=int(os.environ.get("ZH_TREES", PARAMS["max_iter"])),
              max_leaf_nodes=int(os.environ.get("ZH_LEAVES", PARAMS["max_leaf_nodes"])))
if PARAMS["max_iter"] > 70:
    PARAMS["learning_rate"] = float(os.environ.get("ZH_RATE", 0.08))
NOISE_WEIGHT = float(os.environ.get("ZH_NOISE_WEIGHT", 1.0))


def inherit_labels(original, copy):
    if original['group'] != copy['group']:
        raise ValueError('An augmented copy must stay with its source')
    positions = {}
    for i,b in enumerate(original['blocks']):
        text = b['text']
        positions[text] = i if text not in positions else None
    for j,b in enumerate(copy['blocks']):
        i = positions.get(b['text'])
        if i is None or copy['w'][j] == 1.5:
            continue
        if original['w'][i] > 1:
            copy['y'][j] = original['y'][i]
            copy['w'][j] = original['w'][i]


def load():
    corrections = {}
    corrections_file = Path(os.environ.get('ZH_CORRECTIONS', DATA / 'corrections.json'))
    if corrections_file.exists():
        corrections = json.loads(corrections_file.read_text())
    overlay = json.loads(Path(os.environ['ZH_AI_EDITS']).read_text()) if os.environ.get('ZH_AI_EDITS') else {}
    rows = np.memmap(DATA / "rows.f32", mode="r", dtype="<f4").reshape(-1, ROW)
    pages = []
    for line in (DATA / "blocks.jsonl").read_text().split("\n"):
        if not line.strip():
            continue
        p = json.loads(line)
        label_root = DATA / 'labels' if p.get('source') == 'augment' else Path(os.environ.get('ZH_LABELS', DATA / 'labels'))
        cache = label_root / f"{p['id']}.json"
        if not p["zh"] or not cache.exists():
            continue
        lab = json.loads(cache.read_text())
        if (lab['id'] != p['id'] or len(lab['labels']) != p['n'] or len(lab['weights']) != p['n']
                or len(p['blocks']) != p['n'] or not 0 <= p['offset'] <= len(rows) - p['n']):
            raise ValueError(f"Misaligned training page: {p['id']}")
        y = np.array(lab["labels"], dtype=bool)
        w = np.array(lab["weights"], dtype=np.float64)
        for k, v in overlay.get(p['id'], {}).items():
            if type(v) is not int or v not in (0, 1) or not 0 <= int(k) < len(y):
                raise ValueError('Invalid AI edit')
            y[int(k)] = v
            w[int(k)] = 1.25
        for k, v in corrections.get(p["id"], {}).items():
            y[int(k)] = bool(v)
            w[int(k)] = 2.0
        p.update(y=y, w=w, x=rows[p["offset"]: p["offset"] + p["n"]])
        pages.append(p)
    if overlay:
        real = {p['id']:p for p in pages if p['source'] != 'augment'}
        with (DATA / 'pages.jsonl').open() as f:
            origins = {r['id']:r['origin'] for r in map(json.loads, f) if r['source']=='augment'}
        for p in pages:
            if p['source'] == 'augment':
                inherit_labels(real[origins[p['id']]], p)
    skip = set(filter(None, os.environ.get("ZH_EXCLUDE_GROUPS", "").split(",")))
    if skip:
        pages = [p for p in pages if p["group"] not in skip]
    if os.environ.get("ZH_EXCLUDE_SOURCE"):
        pages = [p for p in pages if p.get("source") != os.environ["ZH_EXCLUDE_SOURCE"]]
    return pages, corrections


def weights(p, site_count):
    chars = np.array([len(b["text"]) for b in p["blocks"]], dtype=np.float64)
    hidden = np.array([b["hidden"] or not b["text"].strip() for b in p["blocks"]])
    base = np.array([b["base"] for b in p["blocks"]])
    w = p["w"] * (np.clip(chars, 4, 300) / 40) ** 0.5
    # Emphasize blocks the original model gets wrong; they are what the new model must fix.
    w *= np.where((base >= 0.49) != p["y"], 1.3, 1.0)
    w *= np.where(hidden, 0.2, 1.0)
    # Promotions, credits, dates and the headline inside the article are the
    # remaining errors; weigh such blocks more when they are labelled non-body.
    x = p["x"]
    noisy = (x[:, 474:480].max(axis=1) > 0) | (x[:, 480] > 0) | (x[:, 482] > 0)
    w *= np.where(noisy & ~p["y"], NOISE_WEIGHT, 1.0)
    return w / math.sqrt(site_count[p["group"]])


def fit(pages, site_count):
    x = np.vstack([p["x"] for p in pages])
    y = np.concatenate([p["y"] for p in pages])
    w = np.concatenate([weights(p, site_count) for p in pages])
    keep = w > 0
    return HistGradientBoostingClassifier(**PARAMS).fit(x[keep], y[keep], sample_weight=w[keep] / w[keep].mean())


# Same layout as the original checkpoint: preorder trees, a 9-bit feature and
# the upper 22 bits of the float threshold per split, fixed-point leaves.
def pack(model, cut):
    width = model.n_features_in_
    if not 0 < width <= 512 or not 0 < cut < 1 or sum(len(tree[0].nodes) for tree in model._predictors) > 65536:
        raise ValueError('Model is outside the compact forest format')
    out = bytearray(struct.pack("<fH", float(cut), width))
    out += struct.pack("<fH", float(model._baseline_prediction[0, 0]), len(model._predictors))

    def visit(nodes, i):
        n = nodes[i]
        if n["is_leaf"]:
            q = max(-16384, min(16383, round(float(n["value"]) * 4096)))
            out.extend(struct.pack("<H", 49152 + q))
        else:
            f = int(n["feature_idx"])
            assert f < 512
            u = struct.unpack("<I", struct.pack("<f", n["num_threshold"]))[0] >> 10
            out.extend(struct.pack("<HH", f | ((u >> 16) << 9), u & 65535))
            visit(nodes, int(n["left"]))
            visit(nodes, int(n["right"]))

    for tree in model._predictors:
        visit(tree[0].nodes, 0)
    return bytes(out)


# Decode a packed model the way compact-core.js does, to check the quantization.
def packed_predict(data, x):
    ptr = 6
    bias, count = struct.unpack_from("<fH", data, ptr)
    ptr += 6
    feat, val, right = [], [], []

    def unpack():
        nonlocal ptr
        i = len(feat)
        (f,) = struct.unpack_from("<H", data, ptr)
        ptr += 2
        if f >= 32768:
            feat.append(-1)
            val.append((f - 49152) / 4096)
            right.append(0)
        else:
            (lo,) = struct.unpack_from("<H", data, ptr)
            ptr += 2
            bits = ((((f >> 9) << 16) | lo) << 10) & 0xFFFFFFFF
            feat.append(f & 511)
            val.append(struct.unpack("<f", struct.pack("<I", bits))[0])
            right.append(0)
            unpack()
            right[i] = unpack()
        return i

    roots = [unpack() for _ in range(count)]
    assert ptr == len(data)
    out = np.empty(len(x))
    for r, row in enumerate(x.tolist()):
        s = bias
        for t in roots:
            while feat[t] >= 0:
                t = t + 1 if row[feat[t]] <= val[t] else right[t]
            s += val[t]
        out[r] = 1 / (1 + math.exp(-s))
    return out


def page_f1(p, prob, cut):
    chars = np.array([len(b["text"]) for b in p["blocks"]], dtype=np.float64)
    sure = p["w"] > 0
    pred = (prob >= cut) & sure
    gold = p["y"] & sure
    tp = chars[pred & gold].sum()
    precision = tp / chars[pred].sum() if pred.any() else float(not gold.any())
    recall = tp / chars[gold].sum() if gold.any() else 1.0
    return 2 * precision * recall / (precision + recall) if precision + recall else 0.0


def main():
    pages, corrections = load()
    if len(pages) < 50:
        sys.exit(f"only {len(pages)} labelled pages; label more first")
    OUT.mkdir(parents=True, exist_ok=True)
    site_count = Counter(p["group"] for p in pages)
    # Optionally split individual threads of the same forum across folds so a
    # forum with many samples also measures new threads on a known site.
    per_thread = set(filter(None, os.environ.get("ZH_PER_THREAD_GROUPS", "").split(",")))
    groups = [p["id"] if p["group"] in per_thread else p["group"] for p in pages]
    folds = {}
    oof = [None] * len(pages)
    if os.environ.get("ZH_HASH_FOLDS"):
        # Stable folds that do not move when a group is added or removed, so two
        # runs over different page sets compare the same held-out sites.
        fold_of = [zlib.crc32(g.encode()) % FOLDS for g in groups]
        splits = [([i for i, f in enumerate(fold_of) if f != k], [i for i, f in enumerate(fold_of) if f == k])
                  for k in range(FOLDS)]
    else:
        splits = list(GroupKFold(FOLDS).split(pages, groups=groups))
    for k, (tr, te) in enumerate(splits):
        model = fit([pages[i] for i in tr], site_count)
        for i in te:
            if pages[i].get("source") == "augment":
                continue
            folds[pages[i]["id"]] = k
            oof[i] = model.predict_proba(pages[i]["x"])[:, 1]
        (OUT / f"fold{k}.bin").write_bytes(pack(model, 0.5))
        print(f"fold {k}: trained on {len(tr)} pages, held out {len(te)}", flush=True)

    # Pick the cut on held-out predictions only, then store it in every model.
    grid = [round(c, 2) for c in np.arange(0.3, 0.71, 0.05)]
    held = [i for i, p in enumerate(pages) if oof[i] is not None]
    scores = {c: float(np.mean([page_f1(pages[i], oof[i], c) for i in held])) for c in grid}
    baseline = float(np.mean([page_f1(pages[i], np.array([b["base"] for b in pages[i]["blocks"]]), 0.49) for i in held]))
    cut = float(os.environ.get('ZH_FIXED_CUT', max(scores, key=scores.get)))
    for k in range(FOLDS):
        data = bytearray((OUT / f"fold{k}.bin").read_bytes())
        struct.pack_into("<f", data, 0, cut)
        (OUT / f"fold{k}.bin").write_bytes(bytes(data))

    final = fit(pages, site_count)
    blob = pack(final, cut)
    (OUT / "zh.bin").write_bytes(blob)
    sample = np.vstack([p["x"] for p in pages[:40]])
    exact = final.predict_proba(sample)[:, 1]
    packed = packed_predict(blob, sample)
    flips = int(np.sum((exact >= cut) != (packed >= cut)))

    blocks = sum(len(p["y"]) for p in pages)
    report = {
        "pages": len(pages), "groups": len(site_count), "blocks": blocks,
        "positive": int(sum(p["y"].sum() for p in pages)),
        "uncertain": int(sum((p["w"] == 0).sum() for p in pages)),
        "corrections": sum(len(v) for v in corrections.values()),
        "cut": cut, "oof_block_f1_by_cut": scores, "baseline_block_f1": baseline,
        "zh_bin_bytes": len(blob), "trees": len(final._predictors),
        "quantization": {"rows": len(sample), "max_abs_diff": float(np.max(np.abs(exact - packed))),
                         "decision_flips": flips},
    }
    (OUT / "folds.json").write_text(json.dumps(folds))
    (OUT / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False))
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
