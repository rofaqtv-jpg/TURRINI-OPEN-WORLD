import type { AudioManager } from "./AudioManager";

/**
 * Gameplay sound effects layered on top of the mixer: UI blips, crashes,
 * sirens, weather and city ambience.
 */
export class SoundEffects {
  constructor(private readonly audio: AudioManager) {}

  click(): void {
    this.audio.play("blip", { volume: 0.35 });
  }

  pickup(): void {
    this.audio.play("pickup", { volume: 0.55 });
  }

  jingle(): void {
    this.audio.play("jingle", { volume: 0.7 });
  }

  fail(): void {
    this.audio.play("fail", { volume: 0.7 });
  }

  crash(speed: number): void {
    this.audio.play("crash", { volume: Math.min(1, Math.max(0.15, speed / 22)), rate: 0.85 + Math.random() * 0.3 });
  }

  thunder(): void {
    this.audio.play("thunder", { volume: 0.9, rate: 0.85 + Math.random() * 0.3 });
  }

  /** Siren loop: volume follows the nearest active police unit. */
  setSiren(volume: number, rate = 1): void {
    this.audio.loop("siren", "siren", volume, rate);
  }

  /** Rain + city ambience loops. */
  setAmbience(rain: number, city: number): void {
    this.audio.loop("rain", "rain", rain * 0.5, 1);
    this.audio.loop("ambient", "ambient", city * 0.3, 1);
  }
}
