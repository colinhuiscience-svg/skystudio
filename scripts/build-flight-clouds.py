"""Extract soft alpha cloud sheets from SKY's unchanged existing photograph.

No new imagery is generated. RGB pixels are retained; a deterministic blue-sky
matte and border feather make the selected photographic clouds compositable.
Run from the project root: python3 scripts/build-flight-clouds.py
"""
from pathlib import Path
import hashlib
import json
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "client/public/sky-clouds.webp"
OUT = ROOT / "client/public/flight/clouds"
OUT.mkdir(parents=True, exist_ok=True)
image = Image.open(SOURCE).convert("RGB")
regions = {
    "cloud-bank": (0, 0, 1920, 1080),
    "cloud-shelf": (0, 390, 1220, 1076),
    "cloud-wisp": (710, 310, 1910, 985),
}
receipts = []
for name, box in regions.items():
    crop = image.crop(box)
    crop.thumbnail((768, 432), Image.Resampling.LANCZOS)
    rgb = np.asarray(crop).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # Bright low-chroma clouds survive; saturated blue sky becomes transparent.
    whiteness = np.clip((np.minimum(r, g) - 96.0) / 105.0, 0.0, 1.0)
    chroma = np.clip(1.0 - np.maximum(0.0, b - r - 4.0) / 52.0, 0.0, 1.0)
    alpha = whiteness * chroma
    h, w = alpha.shape
    y, x = np.mgrid[0:h, 0:w]
    edge = np.minimum.reduce([x / max(1, w * 0.12), (w - 1 - x) / max(1, w * 0.12),
                              y / max(1, h * 0.16), (h - 1 - y) / max(1, h * 0.16)])
    feather = np.clip(edge, 0.0, 1.0)
    feather = feather * feather * (3.0 - 2.0 * feather)
    alpha = np.clip(alpha * feather, 0.0, 1.0)
    rgba = np.dstack([rgb.astype(np.uint8), np.rint(alpha * 255).astype(np.uint8)])
    output = OUT / f"{name}.webp"
    Image.fromarray(rgba, "RGBA").save(output, "WEBP", quality=88, method=6)
    receipts.append({"file": output.name, "dimensions": list(crop.size),
                     "bytes": output.stat().st_size, "source_crop": list(box)})
report = {"source": "../../sky-clouds.webp", "source_sha256": hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
          "method": "Unchanged photographic RGB, blue-sky alpha matte, soft crop-border feather",
          "generated_imagery": False, "sheets": receipts}
(OUT / "manifest.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report, indent=2))
