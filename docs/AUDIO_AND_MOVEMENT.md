# Sound, sound detection and camera movement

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

## ONVIF tag

A camera that answers ONVIF has an **ONVIF** tag on its live card and in
Settings › Cameras. It only says the camera answers: moving it still needs the
login below, and it does not mean the camera can move or play speech.

## Pan and tilt

Cameras that offer PTZ over ONVIF get a move button on their live card; hold an
arrow to move. It needs the camera's ONVIF login:

```yaml
discovery:
  onvif: { username: admin, password: "{AERIE_ONVIF_PASSWORD}" }
```

A camera that refuses the login or cannot move says so on the button.

## Speaking through a camera

The megaphone button on a live card takes up to 300 characters, in English or
Hindi, and plays them through the camera's speaker. It needs `espeak-ng` and
`ffmpeg` on the node (both are in the Docker image). For automations:

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"text": "Hello, who is there?", "voice": "en"}' http://aerie:5080/api/aerie/say/front_door
```

Aerie announces an audio stream to the camera over RTSP and records into it.
Cameras need not advertise this, and one without a speaker may accept the
sound and stay silent.

Live two-way talk from a microphone is not implemented.
