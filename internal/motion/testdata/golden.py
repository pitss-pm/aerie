"""Runs the detector checks.

In the container image, from /opt/aerie:
  python3 golden.py > golden.json             the made up scene of the test
  python3 golden.py W H FILE.yuv > out.json   yuv420p video, all defaults
"""
import json, sys, types
sys.path.insert(0, "/opt/aerie")
import numpy as np
from nvr.config import MotionConfig
from nvr.motion import improved_motion as im
from nvr.util.config import get_relative_coordinates
from nvr.util.image import create_mask


class NoUpdates:
    def __init__(self, *a): pass
    def check_for_update(self): return None, None


im.ConfigSubscriber = NoUpdates
off = types.SimpleNamespace(value=False)
ptz = types.SimpleNamespace(autotracker_enabled=off)


def run(frames, w, h, mask=""):
    cfg = MotionConfig()
    if mask:
        mask = get_relative_coordinates(mask, (h, w))
        cfg.mask = create_mask((h, w), mask)
    else:
        cfg.mask = np.full((h, w), 255, np.uint8)
    d = im.ImprovedMotionDetector((h, w), cfg, 2, ptz_metrics=ptz)
    out = []
    for f in frames:
        boxes = sorted([int(v) for v in b] for b in d.detect(f))
        out.append({"boxes": boxes, "calibrating": bool(d.is_calibrating())})
    masked = sorted(int(y) * d.motion_frame_size[1] + int(x) for y, x in zip(*d.mask))
    return {"frames": out, "masked": masked}


def scene(w=320, h=180, n=140):
    s = 1
    for t in range(n):
        f = np.zeros((h, w), np.uint8)
        for y in range(h):
            for x in range(w):
                s = (s * 1103515245 + 12345) & 0x7FFFFFFF
                v = 40 + x * 100 // w + y * 40 // h + (s >> 16) % 5
                if 30 <= t < 80 and 20 + 4 * (t - 30) <= x < 50 + 4 * (t - 30) and 60 <= y < 100:
                    v += 90  # something walks by
                if 50 <= t < 70 and 200 <= x < 270 and 110 <= y < 170:
                    hole = 212 <= x < 258 and 122 <= y < 158
                    inside = 228 <= x < 242 and 134 <= y < 146
                    if not hole or inside:
                        v += 80  # a ring with something in it
                if t >= 90 and (x - 250) ** 2 + (y - 50) ** 2 < 900:
                    v -= 35 if t % 2 else -60  # a blinking disc, partly masked
                if t >= 110:
                    v += 70  # the lights go on
                f[y, x] = max(0, min(255, v))
        yield f


if len(sys.argv) > 1:
    w, h = int(sys.argv[1]), int(sys.argv[2])
    raw = np.fromfile(sys.argv[3], np.uint8)
    size = w * h * 3 // 2
    frames = [raw[i * size:i * size + w * h].reshape(h, w) for i in range(len(raw) // size)]
    print(json.dumps(run(frames, w, h)))
else:
    print(json.dumps({"plain": run(scene(), 320, 180),
                      "masked": run(scene(), 320, 180, ["0.7,0.1,0.95,0.12,0.8,0.5", "0,0.83,0.19,0.94,0.09,0.99,0,0.99"])}))
