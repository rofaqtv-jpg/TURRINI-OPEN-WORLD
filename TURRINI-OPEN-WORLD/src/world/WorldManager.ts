import {
  Color3,
  DirectionalLight,
  HemisphericLight,
  ShadowGenerator,
  Vector3,
  type AbstractMesh,
} from "@babylonjs/core";
import type { Game } from "../core/Game";
import { PedestrianSystem } from "../ai/PedestrianSystem";
import { clamp, lerp, smoothstep } from "../utils/math";
import type { CharacterBlueprint } from "../utils/Types";
import { CityManager, type CityBlueprints, type CityTextures } from "./CityManager";
import { SkyDome } from "./SkyDome";
import { TrafficSystem } from "./TrafficSystem";
import { WeatherSystem } from "./WeatherSystem";

export interface WorldAssets {
  city: CityBlueprints;
  textures: CityTextures;
  characters: CharacterBlueprint[];
}

type RGB = [number, number, number];

interface EnvKey {
  h: number;
  top: RGB;
  hor: RGB;
  sun: RGB;
  sunI: number;
  hemi: number;
}

/** Time-of-day colour keyframes (24h clock). */
const KEYS: EnvKey[] = [
  { h: 0, top: [0.015, 0.025, 0.07], hor: [0.05, 0.07, 0.14], sun: [0.55, 0.65, 1.0], sunI: 0.2, hemi: 0.3 },
  { h: 5.0, top: [0.03, 0.05, 0.14], hor: [0.16, 0.14, 0.22], sun: [0.6, 0.6, 0.9], sunI: 0.18, hemi: 0.32 },
  { h: 6.3, top: [0.2, 0.32, 0.6], hor: [0.98, 0.6, 0.36], sun: [1.0, 0.62, 0.35], sunI: 0.7, hemi: 0.5 },
  { h: 8.0, top: [0.22, 0.47, 0.85], hor: [0.82, 0.86, 0.92], sun: [1.0, 0.93, 0.82], sunI: 1.05, hemi: 0.62 },
  { h: 12.5, top: [0.17, 0.42, 0.86], hor: [0.72, 0.84, 0.96], sun: [1.0, 0.98, 0.94], sunI: 1.2, hemi: 0.68 },
  { h: 16.5, top: [0.2, 0.42, 0.8], hor: [0.86, 0.84, 0.8], sun: [1.0, 0.9, 0.75], sunI: 1.05, hemi: 0.62 },
  { h: 18.3, top: [0.2, 0.26, 0.52], hor: [1.0, 0.56, 0.3], sun: [1.0, 0.55, 0.3], sunI: 0.75, hemi: 0.48 },
  { h: 19.6, top: [0.07, 0.08, 0.22], hor: [0.6, 0.28, 0.26], sun: [0.8, 0.45, 0.4], sunI: 0.25, hemi: 0.36 },
  { h: 21.0, top: [0.02, 0.03, 0.09], hor: [0.07, 0.08, 0.16], sun: [0.55, 0.65, 1.0], sunI: 0.2, hemi: 0.3 },
  { h: 24, top: [0.015, 0.025, 0.07], hor: [0.05, 0.07, 0.14], sun: [0.55, 0.65, 1.0], sunI: 0.2, hemi: 0.3 },
];

const mix3 = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const grey = (c: RGB, k: number): RGB => {
  const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  return [lerp(c[0], l * k, 1), lerp(c[1], l * k, 1), lerp(c[2], l * k, 1)];
};

/**
 * Owns the city, sky, lighting, day/night cycle, weather, traffic and
 * pedestrians. Everything environmental lives here.
 */
export class WorldManager {
  readonly city: CityManager;
  readonly sky: SkyDome;
  readonly weather: WeatherSystem;
  readonly sun: DirectionalLight;
  readonly hemi: HemisphericLight;
  readonly shadows: ShadowGenerator;
  traffic!: TrafficSystem;
  peds!: PedestrianSystem;

  /** time of day in hours (0..24) */
  clock = 10.5;
  /** real seconds per in-game day */
  dayLength = 900;
  /** 0 = day, 1 = night */
  night = 0;
  quality = 1;

  private readonly sunDir = new Vector3(0, 1, 0);
  private readonly top = new Color3();
  private readonly hor = new Color3();
  private readonly sunCol = new Color3();
  private readonly groundCol = new Color3();
  private readonly keySun = new Color3();
  private time = 0;
  private shadowRange = 70;
  private poolsOn = false;
  private rainScale = 0.8;

  constructor(
    private readonly game: Game,
    assets: WorldAssets,
  ) {
    const scene = game.scene;
    this.city = new CityManager(scene, game.havok, assets.city, assets.textures);
    this.sky = new SkyDome(scene);
    this.weather = new WeatherSystem(scene);

    this.hemi = new HemisphericLight("hemi", new Vector3(0.2, 1, 0.1), scene);
    this.hemi.specular = new Color3(0.05, 0.05, 0.05);
    this.hemi.groundColor = new Color3(0.32, 0.32, 0.34);

    this.sun = new DirectionalLight("sun", new Vector3(-0.4, -1, -0.3), scene);
    this.sun.autoUpdateExtends = false;
    this.sun.autoCalcShadowZBounds = false;
    this.sun.shadowMinZ = 1;
    this.sun.shadowMaxZ = 420;
    this.sun.specular = new Color3(0.5, 0.5, 0.5);

    this.shadows = new ShadowGenerator(1024, this.sun);
    this.shadows.usePercentageCloserFiltering = true;
    this.shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    this.shadows.bias = 0.0018;
    this.shadows.normalBias = 0.03;
    this.shadows.setDarkness(0.3);

    // static shadow casters
    for (const m of this.city.meshes) {
      if (m.name.startsWith("city-facade") || m.name.startsWith("city-shop") || m.name === "city-roofs" || m.name === "city-props") {
        this.shadows.addShadowCaster(m, false);
      }
    }
    for (const t of this.city.treeInstances) this.shadows.addShadowCaster(t, false);

    this.applyShadowRange();
    this.applyEnvironment(0, Vector3.Zero());
  }

  /** Creates the traffic and pedestrian systems (needs player + vehicles). */
  initDynamic(assets: WorldAssets): void {
    this.traffic = new TrafficSystem(this.game);
    this.peds = new PedestrianSystem(this.game, assets.characters);
    this.traffic.spawnInitial();
    this.peds.spawnInitial();
  }

  addShadowCaster(mesh: AbstractMesh): void {
    this.shadows.addShadowCaster(mesh, false);
  }

  removeShadowCaster(mesh: AbstractMesh): void {
    this.shadows.removeShadowCaster(mesh, false);
  }

  setQuality(level: number): void {
    this.quality = level;
    this.sun.shadowEnabled = level > 0;
    this.shadowRange = level === 2 ? 105 : 72;
    this.rainScale = level === 0 ? 0.5 : level === 1 ? 0.8 : 1;
    if (this.traffic) this.traffic.desired = level === 0 ? 9 : level === 1 ? 13 : 18;
    if (this.peds) this.peds.desired = level === 0 ? 8 : level === 1 ? 14 : 22;
    this.applyShadowRange();
  }

  private applyShadowRange(): void {
    const r = this.shadowRange;
    this.sun.orthoLeft = -r;
    this.sun.orthoRight = r;
    this.sun.orthoTop = r;
    this.sun.orthoBottom = -r;
  }

  update(dt: number): void {
    this.time += dt;
    this.clock = (this.clock + (dt * 24) / this.dayLength) % 24;
    this.weather.update(dt, this.game.camera.camera.position, this.rainScale);
    this.traffic.update(dt);
    this.peds.update(dt);
    this.applyEnvironment(dt, this.game.player.position);
  }

  private sample(h: number): EnvKey {
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const t = clamp((h - a.h) / (b.h - a.h), 0, 1);
    return { h, top: mix3(a.top, b.top, t), hor: mix3(a.hor, b.hor, t), sun: mix3(a.sun, b.sun, t), sunI: lerp(a.sunI, b.sunI, t), hemi: lerp(a.hemi, b.hemi, t) };
  }

  private applyEnvironment(dt: number, focus: Vector3): void {
    const scene = this.game.scene;
    const w = this.weather.state;
    const th = ((this.clock - 6) / 12) * Math.PI;
    const elev = Math.sin(th);
    this.night = 1 - smoothstep(-0.12, 0.14, elev);

    if (elev > -0.08) {
      this.sunDir.set(Math.cos(th) * 0.85, Math.max(elev, 0.16), 0.38).normalize();
    } else {
      this.sunDir.set(0.35, 0.8, -0.45).normalize();
    }

    const k = this.sample(this.clock);
    const cloud = w.cloudiness;
    const top = grey(k.top, 0.7 + 0.3 * (1 - this.night));
    const hor = grey(k.hor, 0.78);
    const over = cloud * 0.72;
    this.top.set(lerp(k.top[0], top[0], over), lerp(k.top[1], top[1], over), lerp(k.top[2], top[2], over));
    this.hor.set(lerp(k.hor[0], hor[0], over), lerp(k.hor[1], hor[1], over), lerp(k.hor[2], hor[2], over));
    this.sunCol.set(k.sun[0], k.sun[1], k.sun[2]);
    this.keySun.set(k.sun[0], k.sun[1], k.sun[2]);
    this.groundCol.set(this.hor.r * 0.55, this.hor.g * 0.55, this.hor.b * 0.55);

    const flash = this.weather.flash;
    this.sun.diffuse.copyFrom(this.keySun);
    this.sun.intensity = k.sunI * w.sunDim * (1 - cloud * 0.25) + flash * 0.8;
    this.hemi.intensity = k.hemi * (0.72 + 0.28 * w.sunDim) + flash * 0.7;
    this.hemi.diffuse.set(lerp(1, 0.82, this.night), lerp(1, 0.88, this.night), lerp(1, 1.05, this.night));

    scene.fogColor.copyFrom(this.hor);
    scene.fogDensity = 0.00115 * w.fog * (1 + this.night * 0.25);
    scene.clearColor.set(this.hor.r, this.hor.g, this.hor.b, 1);

    this.sky.update(
      this.top,
      this.hor,
      this.groundCol,
      this.sunDir,
      this.keySun.scale(1 - cloud * 0.75),
      this.night * (1 - cloud * 0.6),
      this.quality === 0 ? 0 : cloud,
      this.time,
      flash * 0.55,
    );

    // lit windows + shop fronts
    const glow = this.night;
    for (const m of this.city.facadeMats) {
      const base = m.name.startsWith("city-shop") ? 0.22 : 0;
      m.emissiveColor.set(base + glow * 0.95, base + glow * 0.9, base + glow * 0.75);
    }

    // street lamp light pools
    const pools = this.night > 0.38;
    if (pools !== this.poolsOn) {
      this.poolsOn = pools;
      for (const p of this.city.poolInstances) p.isVisible = pools && this.quality > 0;
    }

    // wet roads
    const road = this.city.matRoad;
    const wet = w.wet;
    const d = lerp(1, 0.58, wet);
    road.diffuseColor.set(d, d, d * 1.02);
    const s = lerp(0.06, 0.55, wet);
    road.specularColor.set(s, s, s);
    road.specularPower = lerp(20, 90, wet);

    // shadow frustum follows the action
    this.sun.direction.set(-this.sunDir.x, -this.sunDir.y, -this.sunDir.z);
    this.sun.position.set(focus.x + this.sunDir.x * 200, focus.y + this.sunDir.y * 200, focus.z + this.sunDir.z * 200);
    void dt;
  }
}
