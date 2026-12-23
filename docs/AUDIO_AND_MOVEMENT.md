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

A camera that accepts the ONVIF login below has an **ONVIF** tag on its live
card and in Settings › Cameras. It does not mean the camera can move or play
speech.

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

## Talking and voice messages

The phone button on a live card offers:

- **Talk**: your microphone plays on the camera (one way).
- **Two-way call**: the same, and the camera's sound plays here. Turn the
  camera's **Sound** switch on to hear it.
- **Voice message**: record up to 60 seconds, or send a sound file.

Browsers only give a page the microphone over HTTPS (or on `localhost`). Set
`api.tls_listen` and open `https://<server>:5443`:

```yaml
api:
  listen: ":5080"
  tls_listen: ":5443"
  # tls_cert: /etc/aerie/cert.pem   # otherwise a self-signed one is made and
  # tls_key: /etc/aerie/key.pem     # kept beside node.settings_file
```

The browser warns once about a self-signed certificate. Sending a sound file
works over plain HTTP too. A camera takes one voice at a time, and needs
`api.token` to be set.

For automations, `POST /api/aerie/talk/{camera}` takes raw 16-bit
little-endian mono PCM at 8 kHz:

```bash
ffmpeg -i hello.mp3 -ac 1 -ar 8000 -f s16le - | curl -X POST \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/octet-stream" \
  --data-binary @- http://aerie:5080/api/aerie/talk/front_door
```
