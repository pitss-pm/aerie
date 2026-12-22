#!/usr/bin/env python3
"""Aerie's object detector: an OpenVINO SSD model behind a small HTTP server.

It runs inside the Frigate image, which carries OpenVINO, the model and the
label map. POST /detect takes a 300x300 BGR picture as raw bytes and answers
{"objects": [[label, score, x1, y1, x2, y2], ...]} with coordinates from 0 to 1.

With a re-identification model (see fetch-reid.sh), POST /embed takes a 128x256
(width x height) BGR picture of a person and answers {"embedding": [...]}.
"""
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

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

with open(LABELS) as f:
    labels = [line.strip() for line in f]

core = ov.Core()
if DEVICE == "AUTO":
    DEVICE = "GPU" if any(d.startswith("GPU") for d in core.available_devices) else "CPU"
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


def detect(raw):
    picture = np.frombuffer(raw, np.uint8).reshape(1, SIZE, SIZE, 3)
    with lock:
        out = request.infer({0: picture})[compiled.output(0)]
        objects = []
        for _, cls, score, x1, y1, x2, y2 in out.reshape(-1, 7):
            if score < 0.3 or not 0 < int(cls) < len(labels):
                continue
            box = [float(np.clip(v, 0, 1)) for v in (x1, y1, x2, y2)]
            objects.append([labels[int(cls)], float(score), *box])
    return objects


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
        self.reply(200, {"device": DEVICE, "model": os.path.basename(MODEL)})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if self.path == "/embed" and reid is not None and length == PERSON[0] * PERSON[1] * 3:
            self.reply(200, {"embedding": embed(self.rfile.read(length))})
            return
        if self.path != "/detect" or length != SIZE * SIZE * 3:
            self.close_connection = True
            self.reply(400, {"error": "expected a 300x300 BGR picture at /detect"})
            return
        self.reply(200, {"objects": detect(self.rfile.read(length))})

    def log_message(self, *args):
        pass


print(f"detector: {os.path.basename(MODEL)} on {DEVICE}, listening on {HOST}:{PORT}"
      f"{', with re-identification' if reid else ''}", flush=True)
ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
