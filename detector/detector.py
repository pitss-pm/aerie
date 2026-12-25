#!/usr/bin/env python3
"""Aerie's object detector: a small HTTP server around OpenVINO or ONNX Runtime.

It runs inside the Frigate image, which carries OpenVINO, an SSD model and the
label map. OpenVINO uses Intel graphics or the CPU. With MODEL set to a YOLOX
.onnx file (see fetch-onnx.sh), ONNX Runtime looks for objects instead, on an
NVIDIA or AMD card when the image has a build for it. Faces and
re-identification always stay with OpenVINO: their models exist for nothing
else, and saved faces only compare with those of the same model.

POST /detect takes a 300x300 BGR picture as raw bytes and answers
{"objects": [[label, score, x1, y1, x2, y2], ...]} with coordinates from 0 to 1.

With a re-identification model (see fetch-reid.sh), POST /embed takes a 128x256
(width x height) BGR picture of a person and answers {"embedding": [...]}.

With the face models (see fetch-faces.sh), POST /faces?w=W&h=H takes a BGR
picture of any size and answers {"faces": [{"score", "box", "embedding"}, ...]}
with the box from 0 to 1.
"""
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import numpy as np
import openvino as ov

MODEL = os.environ.get("MODEL", "/openvino-model/ssdlite_mobilenet_v2.xml")
LABELS = os.environ.get("LABELS", "/openvino-model/coco_91cl_bkgr.txt")
DEVICE = os.environ.get("DEVICE", "AUTO")
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "5090"))
REID_MODEL = os.environ.get("REID_MODEL", os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                                      "models", "person-reidentification-retail-0288.xml"))
SIZE = 300
PERSON = (256, 128)  # height, width
MODELS = os.environ.get("MODELS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"))
FACE_MODELS = ("face-detection-retail-0004", "landmarks-regression-retail-0009",
               "face-reidentification-retail-0095")
MAX_SIDE = 4096  # of a picture to search for faces
# Where the eyes, the nose tip and the mouth corners sit in the pictures the
# re-identification model was trained on.
ALIGNED = np.array([(0.31556875, 0.4615741), (0.68262291, 0.4615741), (0.50026249, 0.6405741),
                    (0.34947187, 0.8246919), (0.65343645, 0.8246919)]) * 128

# What a YOLOX model can see, in its order.
COCO = """person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,
parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,
frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,tennis racket,bottle,
wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,
couch,potted plant,bed,dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,
refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush""".replace("\n", "").split(",")
# ONNX Runtime's names for graphics cards, and what to call them.
CARDS = {"CUDAExecutionProvider": "NVIDIA (CUDA)", "MIGraphXExecutionProvider": "AMD (MIGraphX)"}


def boxes_of(raw, side):
    """Turns what a YOLOX model answers into score, class and box (0 to 1)."""
    strides = [np.full(((side // s) ** 2, 1), s) for s in (8, 16, 32)]
    cells = [np.stack(np.meshgrid(np.arange(side // s), np.arange(side // s)), -1).reshape(-1, 2) for s in (8, 16, 32)]
    strides, cells = np.concatenate(strides), np.concatenate(cells)
    scores = raw[:, 4:5] * raw[:, 5:]
    classes = scores.argmax(1)
    scores = scores[np.arange(len(scores)), classes]
    keep = scores >= 0.3
    centre = (raw[:, :2] + cells)[keep] * strides[keep] / side
    half = np.exp(raw[:, 2:4][keep]) * strides[keep] / side / 2
    scores, classes = scores[keep], classes[keep]
    boxes = np.concatenate([centre - half, centre + half], 1).clip(0, 1)
    area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
    out = []
    left = np.argsort(-scores)
    while len(left):  # of boxes that overlap, keep the best of each class
        best, rest = left[0], left[1:]
        out.append((float(scores[best]), int(classes[best]), [float(v) for v in boxes[best]]))
        size = np.minimum(boxes[best, 2:], boxes[rest, 2:]) - np.maximum(boxes[best, :2], boxes[rest, :2])
        shared = size.clip(0).prod(1)
        same = shared > 0.45 * (area[best] + area[rest] - shared)
        left = rest[~(same & (classes[rest] == classes[best]))]
    return out


class Onnx:
    """A YOLOX model in ONNX Runtime, on a graphics card if one works."""

    def __init__(self, path, want):
        import onnxruntime
        self.runtime, self.path, self.reason = onnxruntime, path, ""
        cards = [c for c in CARDS if c in onnxruntime.get_available_providers()] if want != "CPU" else []
        if want == "GPU" and not cards:
            self.reason = "this ONNX Runtime has no NVIDIA or AMD support"
        for card in cards:
            try:
                self.open(card)
                return
            except Exception as e:  # a missing driver shows up in many ways
                self.fell_back(CARDS[card], e)
        self.open("CPUExecutionProvider")

    def fell_back(self, card, error):
        self.reason = f"{card}: {' '.join(str(error).split())[:300]}"
        print(f"detector: the graphics card cannot be used, so objects are found on the CPU: {self.reason}",
              file=sys.stderr, flush=True)

    def open(self, provider):
        session = self.runtime.InferenceSession(self.path, providers=[provider])
        # ONNX Runtime carries on without a card it cannot open, so ask it.
        if session.get_providers()[0] != provider:
            raise RuntimeError("ONNX Runtime could not open it; its messages above say why")
        shape = session.get_inputs()[0].shape
        self.session, self.name, self.side = session, session.get_inputs()[0].name, shape[2]
        self.device = CARDS.get(provider, "CPU")
        self.run(np.zeros((SIZE, SIZE, 3), np.uint8))  # a card can also fail at work

    def run(self, picture):
        at = ((np.arange(self.side) + 0.5) * SIZE / self.side).astype(int)
        picture = picture[at][:, at].transpose(2, 0, 1)[None].astype(np.float32)  # BGR, not scaled
        return boxes_of(self.session.run(None, {self.name: picture})[0][0], self.side)

    def detect(self, picture):
        try:
            found = self.run(picture)
        except Exception as e:
            if self.device == "CPU":
                raise
            self.fell_back(self.device, e)
            self.open("CPUExecutionProvider")
            found = self.run(picture)
        return [[COCO[cls], score, *box] for score, cls, box in found if cls < len(COCO)]


core = ov.Core()
onnx = Onnx(MODEL, DEVICE) if MODEL.endswith(".onnx") else None
if DEVICE == "AUTO" or onnx and DEVICE == "GPU":  # GPU then means the card ONNX Runtime uses
    DEVICE = "GPU" if any(d.startswith("GPU") for d in core.available_devices) else "CPU"
if onnx is None:
    with open(LABELS) as f:
        labels = [line.strip() for line in f]
    compiled = core.compile_model(core.read_model(MODEL), DEVICE)
    request = compiled.create_infer_request()
lock = threading.Lock()  # one request object, one picture at a time
reid = None
if os.path.exists(REID_MODEL):
    reid = core.compile_model(core.read_model(REID_MODEL), DEVICE).create_infer_request()
reid_lock = threading.Lock()


def embed(raw):
    picture = np.frombuffer(raw, np.uint8).reshape(1, *PERSON, 3)
    picture = picture.transpose(0, 3, 1, 2).astype(np.float32)  # the model takes NCHW
    with reid_lock:
        return [float(v) for v in next(iter(reid.infer({0: picture}).values())).reshape(-1)]


face_models = None
paths = [os.path.join(MODELS, name + ".xml") for name in FACE_MODELS]
if all(os.path.exists(p) for p in paths):
    face_models = [core.compile_model(core.read_model(p), DEVICE).create_infer_request() for p in paths]
face_lock = threading.Lock()


def sample(picture, x, y):
    """The colours of picture at the points (x, y), between pixels."""
    h, w = picture.shape[:2]
    x, y = np.clip(x, 0, w - 1), np.clip(y, 0, h - 1)
    x0, y0 = x.astype(int), y.astype(int)
    x1, y1 = np.minimum(x0 + 1, w - 1), np.minimum(y0 + 1, h - 1)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]
    top = picture[y0, x0] * (1 - fx) + picture[y0, x1] * fx
    bottom = picture[y1, x0] * (1 - fx) + picture[y1, x1] * fx
    return top * (1 - fy) + bottom * fy


def tensor(picture):
    return picture.transpose(2, 0, 1)[None].astype(np.float32)  # the models take NCHW


def resize(picture, width, height):
    x = (np.arange(width) + 0.5) * picture.shape[1] / width - 0.5
    y = (np.arange(height) + 0.5) * picture.shape[0] / height - 0.5
    return sample(picture, *np.meshgrid(x, y))


def align(picture, points):
    """Turns and scales the face so its five points land on ALIGNED."""
    src, dst = points - points.mean(0), ALIGNED - ALIGNED.mean(0)
    u, s, vt = np.linalg.svd(dst.T @ src)
    d = np.array([1, np.sign(np.linalg.det(u @ vt))])
    rotation = u @ np.diag(d) @ vt
    scale = (s * d).sum() / max((src ** 2).sum(), 1e-6)
    y, x = np.mgrid[0:128, 0:128]
    # For each pixel of the result, where it comes from.
    back = (np.stack([x, y], -1) - ALIGNED.mean(0)) @ rotation / max(scale, 1e-6) + points.mean(0)
    return sample(picture, back[..., 0], back[..., 1])


def faces(picture):
    h, w = picture.shape[:2]
    finder, marker, namer = face_models
    out = []
    with face_lock:
        found = next(iter(finder.infer({0: tensor(resize(picture, 300, 300))}).values()))
        for _, _, score, x1, y1, x2, y2 in found.reshape(-1, 7):
            if score < 0.5:
                continue
            box = [float(np.clip(v, 0, 1)) for v in (x1, y1, x2, y2)]
            left, top, right, bottom = (int(v * n) for v, n in zip(box, (w, h, w, h)))
            if right - left < 8 or bottom - top < 8:
                continue
            face = picture[top:bottom, left:right]
            marks = next(iter(marker.infer({0: tensor(resize(face, 48, 48))}).values())).reshape(5, 2)
            points = marks * (right - left, bottom - top) + (left, top)
            vector = next(iter(namer.infer({0: tensor(align(picture, points))}).values())).reshape(-1)
            out.append({"score": float(score), "box": box, "embedding": [float(v) for v in vector]})
    return out


def detect(raw):
    picture = np.frombuffer(raw, np.uint8).reshape(1, SIZE, SIZE, 3)
    if onnx:
        with lock:
            return onnx.detect(picture[0])
    with lock:
        out = request.infer({0: picture})[compiled.output(0)]
        objects = []
        for _, cls, score, x1, y1, x2, y2 in out.reshape(-1, 7):
            if score < 0.3 or not 0 < int(cls) < len(labels):
                continue
            box = [float(np.clip(v, 0, 1)) for v in (x1, y1, x2, y2)]
            objects.append([labels[int(cls)], float(score), *box])
    return objects


def about():
    info = {"device": onnx.device if onnx else DEVICE, "model": os.path.basename(MODEL),
            "runtime": "ONNX Runtime" if onnx else "OpenVINO"}
    if onnx and onnx.reason:
        info["reason"] = onnx.reason
    return info


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30

    def reply(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, about())

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if self.path == "/embed" and reid is not None and length == PERSON[0] * PERSON[1] * 3:
            self.reply(200, {"embedding": embed(self.rfile.read(length))})
            return
        url = urlsplit(self.path)
        if url.path == "/faces" and face_models is not None:
            query = parse_qs(url.query)
            try:
                w, h = int(query["w"][0]), int(query["h"][0])
            except (KeyError, ValueError):
                w = h = 0
            if 0 < w <= MAX_SIDE and 0 < h <= MAX_SIDE and length == w * h * 3:
                picture = np.frombuffer(self.rfile.read(length), np.uint8).reshape(h, w, 3)
                self.reply(200, {"faces": faces(picture)})
                return
        if self.path != "/detect" or length != SIZE * SIZE * 3:
            self.close_connection = True
            self.reply(400, {"error": "expected a 300x300 BGR picture at /detect"})
            return
        self.reply(200, {"objects": detect(self.rfile.read(length))})

    def log_message(self, *args):
        pass


print(f"detector: {os.path.basename(MODEL)} on {about()['device']}, listening on {HOST}:{PORT}"
      f"{', with re-identification' if reid else ''}{', with faces' if face_models else ''}", flush=True)
ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
