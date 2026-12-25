"""Tests for detector/detector.py.

The detector is started as a subprocess, with stub openvino and onnxruntime
packages on PYTHONPATH: no graphics card or model is needed. The ONNX Runtime
stub is driven by environment variables.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

try:
    import numpy as np
except ImportError:  # the detector itself needs numpy too
    np = None

DETECTOR = Path(__file__).with_name("detector.py")
SIZE = 300

OPENVINO_STUB = '''
import numpy as np


class Core:
    def __init__(self):
        self.available_devices = ["CPU"]

    def read_model(self, path):
        return path

    def compile_model(self, model, device):
        return Compiled(device)


class Compiled:
    def __init__(self, device):
        self.device = device

    def create_infer_request(self):
        return Request()

    def output(self, i):
        return "output"


class Request:
    def infer(self, feed):
        return {"output": np.zeros((1, 1, 7), np.float32)}
'''

ONNXRUNTIME_STUB = '''
import os

import numpy as np


def _log(what):
    path = os.environ.get("ORT_LOG")
    if path:
        with open(path, "a") as f:
            f.write(what + "\\n")


def get_available_providers():
    _log("providers")
    return [p for p in os.environ.get("ORT_PROVIDERS", "CPUExecutionProvider").split(",") if p]


class _Input:
    name = "images"
    shape = [1, 3, 320, 320]


class InferenceSession:
    def __init__(self, path, providers=None, **kwargs):
        provider = (providers or ["CPUExecutionProvider"])[0]
        _log("session:" + provider)
        if provider == os.environ.get("ORT_FAIL_PROVIDER"):
            raise RuntimeError("the driver for " + provider + " could not be loaded")
        self.provider = provider
        self.runs = 0

    def get_providers(self):
        if os.environ.get("ORT_SILENT") == "1":
            return ["CPUExecutionProvider"]
        return [self.provider]

    def get_inputs(self):
        return [_Input()]

    def run(self, names, feed):
        self.runs += 1
        if self.provider == os.environ.get("ORT_FAIL_LATER") and self.runs >= 2:
            raise RuntimeError("CUDA_ERROR_OUT_OF_MEMORY")
        raw = os.environ.get("ORT_RAW")
        if raw:
            return [np.load(raw)]
        return [np.zeros((1, 2100, 85), np.float32)]
'''


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def get_json(base):
    with urllib.request.urlopen(base + "/", timeout=5) as r:
        return json.load(r)


def post_detect(base):
    body = bytes(SIZE * SIZE * 3)
    req = urllib.request.Request(base + "/detect", data=body, headers={"Content-Type": "application/octet-stream"})
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.load(r)


# raw_yolox computes a YOLOX output that says what boxes_of must find: each
# box is (x1, y1, x2, y2), class, score, and the stride whose grid holds its
# centre.
def raw_yolox(side, boxes):
    n = sum((side // s) ** 2 for s in (8, 16, 32))
    raw = np.zeros((n, 85), np.float32)
    start, grids = 0, {}
    for s in (8, 16, 32):
        grid = side // s
        cells = np.stack(np.meshgrid(np.arange(grid), np.arange(grid)), -1).reshape(-1, 2)
        grids[s] = (start, grid, cells)
        start += grid * grid
    for (x1, y1, x2, y2), cls, score, stride in boxes:
        cx, cy = (x1 + x2) / 2 * side, (y1 + y2) / 2 * side
        start, grid, cells = grids[stride]
        gx = min(max(int(cx // stride), 0), grid - 1)
        gy = min(max(int(cy // stride), 0), grid - 1)
        row = start + gy * grid + gx
        cell = cells[gy * grid + gx]
        raw[row, 0] = cx / stride - cell[0]
        raw[row, 1] = cy / stride - cell[1]
        raw[row, 2] = np.log((x2 - x1) * side / stride)
        raw[row, 3] = np.log((y2 - y1) * side / stride)
        raw[row, 4] = 1.0
        raw[row, 5 + cls] = score
    return raw


@unittest.skipUnless(np is not None, "numpy is needed")
class DetectorTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name)
        stubs = cls.root / "stubs"
        (stubs / "openvino").mkdir(parents=True)
        (stubs / "onnxruntime").mkdir()
        (stubs / "openvino" / "__init__.py").write_text(OPENVINO_STUB)
        (stubs / "onnxruntime" / "__init__.py").write_text(ONNXRUNTIME_STUB)
        cls.stubs = stubs
        (cls.root / "labels.txt").write_text("person\ncar\n")
        (cls.root / "model.onnx").write_text("")
        (cls.root / "model.xml").write_text("")
        (cls.root / "models").mkdir()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def start(self, model="model.onnx", env=None):
        port = free_port()
        e = os.environ.copy()
        e.update({
            "PYTHONPATH": str(self.stubs) + os.pathsep + e.get("PYTHONPATH", ""),
            "MODEL": str(self.root / model),
            "LABELS": str(self.root / "labels.txt"),
            "HOST": "127.0.0.1",
            "PORT": str(port),
            "MODELS": str(self.root / "models"),
            "REID_MODEL": str(self.root / "missing.xml"),
            "DEVICE": "AUTO",
        })
        e.update(env or {})
        proc = subprocess.Popen([sys.executable, str(DETECTOR)], env=e,
                                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        self.addCleanup(self.stop, proc)
        self.wait_until_up(port, proc)
        return f"http://127.0.0.1:{port}"

    def wait_until_up(self, port, proc):
        deadline = time.time() + 10
        while time.time() < deadline:
            if proc.poll() is not None:
                self.fail(f"the detector exited: {proc.stderr.read()}")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=0.2) as r:
                    if r.status == 200:
                        return
            except Exception:
                pass
            time.sleep(0.01)
        self.fail("the detector did not start")

    def stop(self, proc):
        if proc.poll() is None:
            proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        if proc.stderr:
            proc.stderr.close()

    def test_cuda_works(self):
        base = self.start(env={"ORT_PROVIDERS": "CUDAExecutionProvider,CPUExecutionProvider"})
        info = get_json(base)
        self.assertEqual(info["device"], "NVIDIA (CUDA)")
        self.assertEqual(info["runtime"], "ONNX Runtime")
        self.assertNotIn("reason", info)

    def test_migraphx(self):
        base = self.start(env={"ORT_PROVIDERS": "MIGraphXExecutionProvider,CPUExecutionProvider"})
        info = get_json(base)
        self.assertEqual(info["device"], "AMD (MIGraphX)")
        self.assertNotIn("reason", info)

    def test_provider_silently_not_used(self):
        base = self.start(env={"ORT_PROVIDERS": "CUDAExecutionProvider,CPUExecutionProvider", "ORT_SILENT": "1"})
        info = get_json(base)
        self.assertEqual(info["device"], "CPU")
        self.assertIn("could not open it", info["reason"])

    def test_session_raises(self):
        base = self.start(env={"ORT_PROVIDERS": "CUDAExecutionProvider,CPUExecutionProvider",
                               "ORT_FAIL_PROVIDER": "CUDAExecutionProvider"})
        info = get_json(base)
        self.assertEqual(info["device"], "CPU")
        self.assertIn("NVIDIA (CUDA)", info["reason"])
        self.assertIn("could not be loaded", info["reason"])

    def test_card_works_then_raises(self):
        base = self.start(env={"ORT_PROVIDERS": "CUDAExecutionProvider,CPUExecutionProvider",
                               "ORT_FAIL_LATER": "CUDAExecutionProvider"})
        # The request that hits the failing card is still answered, on the CPU.
        self.assertEqual(post_detect(base), {"objects": []})
        info = get_json(base)
        self.assertEqual(info["device"], "CPU")
        self.assertIn("CUDA_ERROR_OUT_OF_MEMORY", info["reason"])

    def test_device_cpu_never_tries_a_card(self):
        log = self.root / "cpu.log"
        base = self.start(env={"ORT_PROVIDERS": "CUDAExecutionProvider,CPUExecutionProvider",
                               "DEVICE": "CPU", "ORT_LOG": str(log)})
        info = get_json(base)
        self.assertEqual(info["device"], "CPU")
        self.assertNotIn("reason", info)
        written = log.read_text() if log.exists() else ""
        self.assertNotIn("CUDA", written)
        self.assertIn("session:CPUExecutionProvider", written)

    def test_device_gpu_without_a_gpu_build(self):
        base = self.start(env={"ORT_PROVIDERS": "CPUExecutionProvider", "DEVICE": "GPU"})
        info = get_json(base)
        self.assertEqual(info["device"], "CPU")
        self.assertIn("no NVIDIA or AMD support", info["reason"])

    def test_decoding_two_people_and_a_car(self):
        person = (0.20, 0.20, 0.40, 0.50)
        other_person = (0.18, 0.18, 0.38, 0.48)  # overlaps the first
        car = (0.60, 0.60, 0.80, 0.80)
        raw = raw_yolox(320, [(other_person, 0, 0.8, 8), (person, 0, 0.9, 8), (car, 2, 0.7, 8)])
        path = self.root / "raw.npy"
        np.save(path, raw[None])

        base = self.start(env={"ORT_PROVIDERS": "CUDAExecutionProvider,CPUExecutionProvider", "ORT_RAW": str(path)})
        objects = post_detect(base)["objects"]
        found = {o[0]: o for o in objects}
        self.assertEqual(sorted(found), ["car", "person"], f"objects: {objects}")
        for label, box, score in (("person", person, 0.9), ("car", car, 0.7)):
            got = found[label]
            self.assertAlmostEqual(got[1], score, places=5)
            for value, want in zip(got[2:], box):
                self.assertAlmostEqual(value, want, places=5, msg=f"{label}: {got}")

    def test_default_xml_answers_about(self):
        base = self.start(model="model.xml", env={})
        info = get_json(base)
        self.assertEqual(info["device"], "CPU")
        self.assertEqual(info["model"], "model.xml")
        self.assertEqual(info["runtime"], "OpenVINO")


if __name__ == "__main__":
    unittest.main()
