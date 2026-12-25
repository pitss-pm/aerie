# Graphics cards

Aerie can decode video on an NVIDIA, AMD or Intel graphics card. It is off
unless you turn it on, and whatever the card cannot do is done by the CPU.

```yaml
node:
  gpu: nvidia       # for all cameras: off (default), auto, nvidia, amd or intel
pool:
  cameras:
    porch:
      gpu: "off"    # this one's own choice; leave it out to follow node.gpu
```

Settings > Features > Graphics card has the same choices, says what each camera
uses, and wins over the file once saved. So a single camera can be tried on the
card while the rest stay off, or be left out while the rest use it. Changing a
choice does not reconnect a camera or interrupt its recording, and leaves the
analysis of the others alone.

`auto` takes the first that works of NVIDIA, AMD and Intel. In a mesh, `node.gpu`
belongs to each device and a camera's own choice goes with the camera. Update all
devices before giving a camera its own choice: older versions do not know `gpu`
on a camera and refuse the shared camera list.

| Work | With a card |
|---|---|
| Looking for motion (one ffmpeg per camera, always running) | decoded by the card (NVDEC or VAAPI); pictures are dropped to the analysed rate before they leave it |
| Live view in browsers that cannot play the camera's video | decoded by the card; made into MPEG-1 by the CPU, as no card encodes that |
| `output_args: preset-record-h264` | made into H.264 by NVENC or VAAPI |
| Recordings, live view, clips and downloads | copied as the camera sent them, so there is nothing to speed up |
| Stills, and the sharp pictures that faces are looked for in | CPU: each is one keyframe in an ffmpeg of its own, which would have to open the card for it |
| Objects and faces | the [detector](#object-detector), a container of its own |

`preset-record-h264` is for `source: ffmpeg` cameras whose video browsers cannot
play, such as MJPEG. Without a card, libx264 does it. Changing the setting does
not interrupt such a recording: it takes effect when the camera next connects. `output_args` that you
write yourself are used as they are.

## The image

The default image is small and has no graphics drivers: its ffmpeg has VAAPI but
not CUDA. The `gpu` target is Debian with an ffmpeg that has CUDA, NVENC and
VAAPI, and the AMD and Intel (amd64 only) VAAPI drivers:

```bash
docker build --target gpu -t aerie:gpu .
```

### NVIDIA

Install the driver and the
[NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)
on the host, then add to the service:

```yaml
services:
  aerie:
    image: aerie:gpu
    build: { context: ., target: gpu }
    deploy:
      resources:
        reservations:
          devices:
            - { driver: nvidia, count: 1, capabilities: [gpu] }
```

The image sets `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`. If you set it
yourself, keep `video`, which NVIDIA requires for NVDEC and NVENC.

### AMD and Intel

```yaml
services:
  aerie:
    image: aerie:gpu
    build: { context: ., target: gpu }
    devices: [/dev/dri:/dev/dri]
    group_add: ["992"]   # stat -c %g /dev/dri/renderD128
```

Aerie runs as user 65534, so it needs the group that owns the render node; the
number differs between systems. With several cards of one make the first that
works is used; pass only one `/dev/dri/renderD*` to choose.

## When it is not used

At start, and when the setting is applied, ffmpeg decodes a second of test video
on the card. Only if pictures come back is the card used. Otherwise the CPU is,
with one line in the log and the reason in Settings. **Apply** or **Try again**
tests the card once more.

A card can also fail one camera later, for example for a format it does not know
(older cards lack H.265, and 10-bit video is not supported on NVIDIA here), when
its memory is full, or when the video is damaged: Intel's driver gives up on
missing pictures that NVIDIA's and the CPU cover up. That camera alone goes to the CPU, with one line in the log. It
tries the card again when its analysis next starts after ten minutes, or when
the setting is applied. Cameras read over RTSP do not pass through ffmpeg, so
their recording goes on whatever the card does.

| Reason shown | What to do |
|---|---|
| this ffmpeg was built without CUDA | use the `gpu` image |
| the NVIDIA driver is not visible here | pass the GPU to the container |
| the NVIDIA video library is not visible here | add `video` to `NVIDIA_DRIVER_CAPABILITIES` |
| no AMD graphics card was found in /dev/dri | pass `/dev/dri` to the container |
| the render node cannot be opened | `group_add` the group of `/dev/dri/renderD*` |

## What to expect

Seven synthetic cameras (four 1080p H.264, three 1440p H.265, 20 fps, 5 and
11 Mbit/s) with motion detection, on an i7-7700HQ:

| Decoding on | CPU used by the container | of which long-running ffmpeg |
|---|---|---|
| CPU | 4.8 cores | 2.6 cores |
| GeForce GTX 1050 | 2.7 cores | 0.5 cores |
| Intel HD 630 (two cameras fell back) | 3.9 cores | 1.6 cores |

Looking for motion in the decoded pictures (about 1.5 cores here) stays on the
CPU.

## Limits

- Each camera's ffmpeg opens the card for itself, which takes graphics memory:
  126 to 198 MB a camera above, 1.1 GB in all. Cameras that no longer fit use the
  CPU.
- NVIDIA does not cap how many streams are decoded, but caps encoding on GeForce
  cards per system; the number is in the
  [NVENC application note](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/nvenc-application-note/index.html).
  Only `preset-record-h264` encodes. Beyond the cap the CPU does: of 16 such
  cameras on a GTX 1050 with driver 580, the card took 8.
- Which formats a card decodes is in NVIDIA's
  [support matrix](https://developer.nvidia.com/video-encode-decode-support-matrix),
  or for VAAPI in what `vainfo` prints.

## Object detector

`detector/detector.py` uses OpenVINO, which runs on the CPU and on
[Intel graphics](https://docs.openvino.ai/systemrequirements), not on NVIDIA or
AMD cards. For those it can find objects with
[ONNX Runtime](https://onnxruntime.ai/docs/execution-providers/) instead: set
`MODEL` to a [YOLOX](https://github.com/Megvii-BaseDetection/YOLOX) `.onnx`
file. `detector/fetch-onnx.sh` downloads YOLOX-Tiny to `detector/models`;
YOLOX-S and larger work too.

NVIDIA, where Frigate's `-tensorrt` image has ONNX Runtime with CUDA:

```bash
docker run -d --name aerie-detector --restart unless-stopped \
  --network host --gpus all -v ./detector:/detector:ro \
  -e MODEL=/detector/models/yolox_tiny.onnx \
  --entrypoint python3 ghcr.io/blakeblackshear/frigate:stable-tensorrt /detector/detector.py
```

AMD, where the `-rocm` image has it with MIGraphX (ONNX Runtime 1.23 removed the
older ROCm provider):

```bash
docker run -d --name aerie-detector --restart unless-stopped \
  --network host --device /dev/kfd --device /dev/dri -v ./detector:/detector:ro \
  -e MODEL=/detector/models/yolox_tiny.onnx \
  --entrypoint python3 ghcr.io/blakeblackshear/frigate:stable-rocm /detector/detector.py
```

`DEVICE` is `AUTO` (the card if it works, else the CPU), `GPU` (the same, and
says so when there is none) or `CPU`. The card has to find objects in a blank
picture first, and if it fails later the CPU takes over. Settings shows which is
in use. On a CPU, keep the default model: YOLOX-Tiny took about seven times as
long there (40 ms a picture against 6 ms on an Apple M-series CPU).

**Faces and re-identification stay with OpenVINO**, on Intel graphics or the
CPU. Intel publishes those models for OpenVINO only, and a face is recognised by
comparing it with saved ones, which only works between results of the same model.
Changing the object model or card leaves saved faces valid.
