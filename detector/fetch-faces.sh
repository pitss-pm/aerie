#!/bin/sh
# Fetches the face models (Intel Open Model Zoo, Apache-2.0) into
# detector/models: detection, five landmarks and re-identification.
set -eu
dir="$(dirname "$0")/models"
base=https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1
mkdir -p "$dir"
for m in face-detection-retail-0004 landmarks-regression-retail-0009 face-reidentification-retail-0095; do
  for f in xml bin; do
    curl -fsS -o "$dir/$m.$f" "$base/$m/FP16/$m.$f"
  done
done
cd "$dir"
shasum -a 384 -c <<'SUMS'
394185d3e42c34d7f9d43229ec8f5755c07e19fd6469d23883e71707fdd8eb66d90cbd62248db90ff3ba1c94adac599b  face-detection-retail-0004.bin
a7f8d1d41998503c4f3cdd8c12275f04f1736e5142127edcb4c76c3e17188499390574095a5b2a9dd78d3d0f77d02034  face-detection-retail-0004.xml
6d51703e854509dafdab9dfc6b932136d301d95be6d52c9c23b5a4f5de1ffec80e8d38b87e0e9556ad36f0dded1588ed  face-reidentification-retail-0095.bin
689fb39e94bbd0d22cfeeb9292d0b91ac753424a7ee2c0555070e4038a00bfcaad473b47303012b9a393027dbad0dbce  face-reidentification-retail-0095.xml
0e6e830387f56783de313e0f7022b7808fd2e9e0b28b411a65608e2c1df0bcf939c65fb699fc51868df30232d6308515  landmarks-regression-retail-0009.bin
393eda465df2a886f7edd932e2f1cd6930ae91f85708f91b4cd60e411acfb86e9de9e083907901208e9e8af639846572  landmarks-regression-retail-0009.xml
SUMS
