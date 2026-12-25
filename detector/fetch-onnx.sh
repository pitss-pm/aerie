#!/bin/sh
# Fetches YOLOX-Tiny (Megvii, Apache-2.0) into detector/models: an object model
# for ONNX Runtime, which can use NVIDIA and AMD graphics cards.
set -eu
dir="$(dirname "$0")/models"
mkdir -p "$dir"
curl -fsSL -o "$dir/yolox_tiny.onnx" https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx
cd "$dir"
shasum -a 384 -c <<'SUMS'
d1394252767a9433ccc86954e6b0ed5e3f880643b6625ebfcce9fe51d9401ba351f6cc32c9345cc3f4236681ce72a257  yolox_tiny.onnx
SUMS
