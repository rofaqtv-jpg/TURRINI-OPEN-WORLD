import { Color4, DynamicTexture, ParticleSystem, Vector3, type Scene } from "@babylonjs/core";
import { damp, lerp, RNG } from "../utils/math";

export type WeatherType = "clear" | "cloudy" | "rain" | "storm" | "fog";

export const WEATHER_ORDER: WeatherType[] = ["clear", "cloudy", "rain", "storm", "fog"];

export interface WeatherState {
  type: WeatherType;
  cloudiness: number;
  /** fog density multiplier */
  fog: number;
  rain: number;
  wet: number;
  wind: number;
  /** multiplier applied to the sun intensity */
  sunDim: number;
}

const PRESETS: Record<WeatherType, Omit<WeatherState, "type">> = {
  clear: { cloudiness: 0.14, fog: 1.0, rain: 0, wet: 0, wind: 0.1, sunDim: 1 },
  cloudy: { cloudiness: 0.62, fog: 1.35, rain: 0, wet: 0, wind: 0.3, sunDim: 0.72 },
  rain: { cloudiness: 0.86, fog: 2.3, rain: 0.6, wet: 0.8, wind: 0.5, sunDim: 0.48 },
  storm: { cloudiness: 1.0, fog: 3.1, rain: 1.0, wet: 1.0, wind: 1.0, sunDim: 0.3 },
  fog: { cloudiness: 0.5, fog: 5.6, rain: 0, wet: 0.25, wind: 0.05, sunDim: 0.6 },
};

/**
 * Weather state machine (smooth transitions) + rain particles + lightning.
 */
export class WeatherSystem {
  public readonly state: WeatherState = { type: "clear", ...PRESETS.clear };
  /** 0..1 lightning flash intensity */
  public flash = 0;
  public auto = true;
  public onThunder: (() => void) | null = null;

  private readonly rain: ParticleSystem;
  private readonly rng = new RNG(99);
  private nextChange = 120;
  private nextBolt = 8;

  constructor(scene: Scene) {
    const tex = new DynamicTexture("rain-tex", { width: 16, height: 64 }, scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 16, 64);
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.5, "rgba(255,255,255,0.9)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(5, 0, 6, 64);
    tex.update();
    tex.hasAlpha = true;

    const ps = new ParticleSystem("rain", 1500, scene);
    ps.particleTexture = tex;
    ps.emitter = new Vector3(0, 20, 0);
    ps.minEmitBox = new Vector3(-17, 0, -17);
    ps.maxEmitBox = new Vector3(17, 0, 17);
    ps.direction1 = new Vector3(-0.12, -1, 0.04);
    ps.direction2 = new Vector3(0.08, -1, -0.04);
    ps.minEmitPower = 26;
    ps.maxEmitPower = 33;
    ps.minLifeTime = 0.36;
    ps.maxLifeTime = 0.5;
    ps.minSize = 0.07;
    ps.maxSize = 0.11;
    ps.minScaleX = 0.7;
    ps.maxScaleX = 1;
    ps.minScaleY = 5;
    ps.maxScaleY = 9;
    ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
    ps.color1 = new Color4(0.78, 0.84, 0.95, 0.55);
    ps.color2 = new Color4(0.62, 0.7, 0.86, 0.4);
    ps.colorDead = new Color4(0.6, 0.7, 0.85, 0);
    ps.blendMode = ParticleSystem.BLENDMODE_ADD;
    ps.emitRate = 0;
    ps.updateSpeed = 0.016;
    ps.start();
    this.rain = ps;
  }

  set(type: WeatherType, instant = false): void {
    this.state.type = type;
    if (instant) Object.assign(this.state, PRESETS[type]);
    this.nextChange = this.rng.range(110, 200);
  }

  cycle(): WeatherType {
    const i = WEATHER_ORDER.indexOf(this.state.type);
    const next = WEATHER_ORDER[(i + 1) % WEATHER_ORDER.length];
    this.set(next);
    return next;
  }

  update(dt: number, cameraPos: Vector3, maxParticles: number): void {
    const s = this.state;
    const p = PRESETS[s.type];
    const k = 0.35;
    s.cloudiness = damp(s.cloudiness, p.cloudiness, k, dt);
    s.fog = damp(s.fog, p.fog, k, dt);
    s.rain = damp(s.rain, p.rain, k, dt);
    s.wet = damp(s.wet, p.wet, k * 0.5, dt);
    s.wind = damp(s.wind, p.wind, k, dt);
    s.sunDim = damp(s.sunDim, p.sunDim, k, dt);

    if (this.auto) {
      this.nextChange -= dt;
      if (this.nextChange <= 0) {
        const weights = [5, 3, 2.2, 1, 1.2];
        s.type = this.rng.weighted(WEATHER_ORDER, weights);
        this.nextChange = this.rng.range(110, 200);
      }
    }

    // lightning
    if (s.type === "storm" && s.rain > 0.6) {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) {
        this.nextBolt = this.rng.range(5, 15);
        this.flash = 1;
        const delay = this.rng.range(0.4, 2.2);
        window.setTimeout(() => this.onThunder?.(), delay * 1000);
      }
    }
    this.flash = Math.max(0, this.flash - dt * 4.5);

    this.rain.emitRate = Math.round(1500 * s.rain * maxParticles);
    const e = this.rain.emitter as Vector3;
    e.set(cameraPos.x, cameraPos.y + 13, cameraPos.z);
    this.rain.direction1.set(-0.1 - s.wind * 0.3, -1, 0.05);
    this.rain.direction2.set(0.06 - s.wind * 0.2, -1, -0.05);
  }

  /** Grey level used to desaturate the sky. */
  get overcast(): number {
    return lerp(0, 0.75, this.state.cloudiness);
  }
}
