// The microphone and recordings as what a camera's speaker takes: 16-bit mono
// PCM at 8 kHz.

export const RATE = 8000;

// toPcm8k lowers the rate by averaging the samples that fall together.
export function toPcm8k(samples: Float32Array, rate: number): Int16Array {
  const step = rate / RATE;
  const out = new Int16Array(Math.floor(samples.length / step));
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j];
    const v = Math.max(-1, Math.min(1, sum / (to - from)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

export function join(chunks: Int16Array[]): Int16Array {
  const out = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// micAllowed tells whether this page may ask for the microphone: browsers only
// allow it over HTTPS or from this computer.
export function micAllowed(): boolean {
  return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

// openMic hands over what is spoken until the returned function is called.
export async function openMic(onChunk: (pcm: Int16Array) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const tap = context.createScriptProcessor(2048, 1, 1);
  tap.onaudioprocess = (e) => onChunk(toPcm8k(e.inputBuffer.getChannelData(0), context.sampleRate));
  source.connect(tap);
  tap.connect(context.destination); // it writes silence, but only runs when connected
  return () => {
    tap.onaudioprocess = null;
    source.disconnect();
    tap.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void context.close();
  };
}

// readRecording turns a sound file of any kind the browser plays into PCM.
export async function readRecording(file: Blob): Promise<Int16Array> {
  const context = new AudioContext();
  try {
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      buffer.getChannelData(c).forEach((v, i) => (mono[i] += v / buffer.numberOfChannels));
    }
    return toPcm8k(mono, buffer.sampleRate);
  } finally {
    void context.close();
  }
}
