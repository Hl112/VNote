/** Stateful PCM16 LE resampler (e.g. 16 kHz renderer audio → 24 kHz OpenAI Realtime input). */
export class Pcm16Resampler {
  private readonly ratio: number;
  private last = 0;
  private hasLast = false;
  private phase = 0;

  constructor(
    private readonly fromRate = 16000,
    private readonly toRate = 24000
  ) {
    this.ratio = fromRate / toRate;
  }

  /** Returns PCM16 LE bytes at the target rate for one PCM16 LE input chunk. */
  process(chunk: Uint8Array): Uint8Array {
    const sampleCount = Math.floor(chunk.byteLength / 2);
    if (sampleCount === 0) return new Uint8Array(0);
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const out: number[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const x = view.getInt16(i * 2, true);
      if (!this.hasLast) {
        this.last = x;
        this.hasLast = true;
        continue;
      }
      while (this.phase < 1) {
        const v = this.last + (x - this.last) * this.phase;
        out.push(Math.max(-32768, Math.min(32767, Math.round(v))));
        this.phase += this.ratio;
      }
      this.phase -= 1;
      this.last = x;
    }
    const bytes = new Uint8Array(out.length * 2);
    const outView = new DataView(bytes.buffer);
    for (let i = 0; i < out.length; i++) outView.setInt16(i * 2, out[i], true);
    return bytes;
  }

  reset(): void {
    this.last = 0;
    this.hasLast = false;
    this.phase = 0;
  }
}

/** RMS of PCM16 LE samples normalized to 0..1. */
export function pcm16Rms(chunk: Uint8Array): number {
  const sampleCount = Math.floor(chunk.byteLength / 2);
  if (sampleCount === 0) return 0;
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  let sum = 0;
  for (let i = 0; i < sampleCount; i++) {
    const v = view.getInt16(i * 2, true) / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / sampleCount);
}

/** Concatenates PCM16 LE Uint8Array chunks. */
export function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
