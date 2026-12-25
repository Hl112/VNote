export interface AudioCaptureHandle {
  stop(): Promise<void>;
}

export interface SystemAudioCapture {
  audioStream: MediaStream;
  fullStream: MediaStream;
  stopTracks(): void;
}

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_FRAMES = 640; // 40 ms at 16 kHz

const WORKLET_SOURCE = `
class Pcm16Processor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(${CHUNK_FRAMES});
    this.len = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch = input[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.len++] = ch[i];
      if (this.len === this.buf.length) this.flush();
    }
    return true;
  }
  flush() {
    const n = this.len;
    if (n === 0) return;
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      let s = this.buf[i];
      if (s > 1) s = 1; else if (s < -1) s = -1;
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    this.port.postMessage(out.buffer, [out.buffer]);
    this.len = 0;
  }
}
registerProcessor('pcm16-processor', Pcm16Processor);
`;

export async function captureMicrophone(deviceId: string): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1
  };
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { ...base, deviceId: { exact: deviceId } },
        video: false
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name !== 'OverconstrainedError' && name !== 'NotFoundError') throw err;
      // Selected device is gone: fall back to the system default microphone.
      return navigator.mediaDevices.getUserMedia({ audio: base, video: false });
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: base, video: false });
}

/**
 * Captures system playback audio through Electron's loopback display-media handler.
 * The video track is kept alive (disabled) because stopping it would end the capture session.
 */
export async function captureSystemAudio(): Promise<SystemAudioCapture> {
  const fullStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  const audioTracks = fullStream.getAudioTracks();
  if (audioTracks.length === 0) {
    fullStream.getTracks().forEach((t) => t.stop());
    throw new Error(
      'Không nhận được âm thanh hệ thống. Hãy kiểm tra thiết bị phát âm thanh của Windows rồi thử lại.'
    );
  }
  for (const track of fullStream.getVideoTracks()) track.enabled = false;
  return {
    audioStream: new MediaStream(audioTracks),
    fullStream,
    stopTracks: () => fullStream.getTracks().forEach((t) => t.stop())
  };
}

export function describeCaptureError(err: unknown, kind: 'mic' | 'system'): string {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : '';
  if (kind === 'mic') {
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Không có quyền truy cập micro. Kiểm tra quyền micro trong Cài đặt Windows cho VNote.';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return 'Không tìm thấy micro. Hãy chọn thiết bị khác trong thanh điều khiển.';
    }
    if (name === 'NotReadableError' || name === 'AbortError') {
      return 'Micro đang được ứng dụng khác sử dụng hoặc không thể khởi động.';
    }
    return `Không mở được micro${message ? `: ${message}` : '.'}`;
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Không được phép ghi âm thanh hệ thống.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'Không bắt đầu được ghi âm thanh hệ thống. Thử tắt bớt ứng dụng đang chiếm thiết bị ghi âm.';
  }
  return message || 'Không lấy được âm thanh hệ thống.';
}

/**
 * Converts a MediaStream to 16 kHz mono signed 16-bit PCM chunks (~40 ms each).
 * The AudioContext resamples the source automatically.
 */
export async function startPcmPipeline(
  stream: MediaStream,
  onChunk: (pcm: Uint8Array, rms: number) => void
): Promise<AudioCaptureHandle> {
  const ctx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE, latencyHint: 'interactive' });
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }

  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm16-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers'
  });
  const sink = ctx.createGain();
  sink.gain.value = 0;
  source.connect(node);
  node.connect(sink);
  sink.connect(ctx.destination);

  let stopped = false;
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    if (stopped) return;
    const buffer = event.data;
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 2) return;
    const ints = new Int16Array(buffer);
    let sum = 0;
    for (let i = 0; i < ints.length; i++) {
      const v = ints[i] / 32768;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / ints.length);
    onChunk(new Uint8Array(buffer), rms);
  };

  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => undefined);
  }

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      node.port.onmessage = null;
      try {
        source.disconnect();
        node.disconnect();
        sink.disconnect();
      } catch {
        // already disconnected
      }
      try {
        await ctx.close();
      } catch {
        // already closed
      }
    }
  };
}

/**
 * Smoothly maps PCM RMS to a 0..1 level for the UI meters.
 */
export function rmsToLevel(rms: number): number {
  const boosted = Math.min(1, Math.max(0, rms * 7));
  return Math.round(boosted * 100) / 100;
}
