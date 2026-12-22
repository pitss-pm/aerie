# Sound and sound detection

## Sound

Turn **Sound** on per camera in Settings › Cameras (or set `audio: true`).
Cameras send G.711, which players cannot take, so ffmpeg converts it to AAC
(audio only; the video is not touched). It is then in the live view, where the
speaker button unmutes it, and in recordings and clips. **Sound is recorded
and uploaded with the video**, so it is off until you turn it on.

## Sound detection

Turn **Sound events** on per camera and drag the trigger level:

```yaml
sound_detection: { enabled: true, level: 60 }  # off by default
```

The level is 1 to 100: full scale is 100 and -60 dB or quieter is 0. A sound
at or above it starts an event labelled `sound`, which ends after 5 quiet
seconds. The page shows how loud each camera is now, to help choose. It works
with the `rtsp` source and G.711 cameras, whether or not sound is recorded.
It detects loudness only, not what made the sound.

## Talking through a camera

Not supported: it needs an audio channel back to the camera (ONVIF
backchannel), and the cameras this was built against offer none.
