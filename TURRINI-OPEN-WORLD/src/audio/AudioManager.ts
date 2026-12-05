import { clamp } from "../utils/math";

export interface PlayOptions {
  volume?: number;
  rate?: number;
  /** -1 (left) .. 1 (right) */
  pan?: number;
}

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * WebAudio mixer. Sound files (game/assets/sounds/*.wav) are decoded once and
 * played through a master gain. Everything degrades to silence when the
 * WebView has no audio support.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly raw = new Map<string, ArrayBuffer>();
  private readonly loops = new Map<string, Loop>();
  private volume = 0.7;

  constructor(private readonly baseUrl = "assets/sounds/") {
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      }
    } catch {
      this.ctx = null;
    }
  }

  /** Fetches the raw WAV files (no decoding yet). */
  async load(names: string[]): Promise<void> {
    await Promise.all(
      names.map(async (n) => {
        try {
          const res = await fetch(`${this.baseUrl}${n}.wav`);
          if (!res.ok) throw new Error(String(res.status));
          this.raw.set(n, await res.arrayBuffer());
        } catch {
          console.warn(`[audio] missing sound ${n}`);
        }
      }),
    );
  }

  /** Decodes the fetched files; safe to call before the first user gesture. */
  async decode(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const [name, buf] of this.raw) {
      try {
        this.buffers.set(name, await ctx.decodeAudioData(buf.slice(0)));
      } catch {
        console.warn(`[audio] could not decode ${name}`);
      }
    }
    this.raw.clear();
  }

  /** Call from a user gesture: resumes the audio context. */
  unlock(): void {
    void this.ctx?.resume();
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  resume(): void {
    void this.ctx?.resume();
  }

  play(name: string, o: PlayOptions = {}): void {
    const ctx = this.ctx;
    const buf = this.buffers.get(name);
    if (!ctx || !buf || !this.master || ctx.state !== "running") return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate ?? 1;
    const gain = ctx.createGain();
    gain.gain.value = o.volume ?? 1;
    src.connect(gain);
    if (o.pan !== undefined && typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(o.pan, -1, 1);
      gain.connect(panner);
      panner.connect(this.master);
    } else {
      gain.connect(this.master);
    }
    src.start();
  }

  /** Starts or updates a named loop; volume 0 fades it out. */
  loop(name: string, key: string, volume: number, rate = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    let l = this.loops.get(key);
    if (volume <= 0.002) {
      if (l) l.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
      return;
    }
    if (!l) {
      const buf = this.buffers.get(name);
      if (!buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.master);
      src.start();
      l = { src, gain };
      this.loops.set(key, l);
    }
    l.gain.gain.setTargetAtTime(volume, ctx.currentTime, 0.08);
    l.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.08);
  }
}
