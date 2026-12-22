#!/bin/sh
# Fetches Intel's person re-identification model (Apache-2.0, Open Model Zoo)
# into detector/models and checks it against Intel's published checksums.
set -eu
dir="$(dirname "$0")/models"
base=https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/person-reidentification-retail-0288/FP16
mkdir -p "$dir"
for f in xml bin; do
  curl -fsS -o "$dir/person-reidentification-retail-0288.$f" "$base/person-reidentification-retail-0288.$f"
done
cd "$dir"
shasum -a 384 -c <<'SUMS'
18814c6445b35224987bc44bcbdb47da6c3826e5da0b6aa00a88c06bf71491a8c4f42e1f62424c077cce46e76a41f7a2  person-reidentification-retail-0288.xml
0a5ca9d000ce63b078149a3aa3993cd6e92d52fdecf1ff58fbe717481c2043db348938c32fed964846817dc321825a4c  person-reidentification-retail-0288.bin
SUMS
