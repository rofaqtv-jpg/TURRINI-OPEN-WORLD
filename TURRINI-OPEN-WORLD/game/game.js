import { Vector3, type Engine, type Scene, type Texture } from "@babylonjs/core";
import { SoundEffects } from "../audio/SoundEffects";
import { AudioManager } from "../audio/AudioManager";
import { EngineSound } from "../audio/EngineSound";
import { MissionManager } from "../missions/MissionManager";
import { CollisionSystem } from "../physics/CollisionSystem";
import { HavokManager, PHYSICS_STEP } from "../physics/HavokManager";
import { PlayerController } from "../player/PlayerController";
import { PoliceSystem } from "../police/PoliceSystem";
import { HUD } from "../ui/HUD";
import { Menu } from "../ui/Menu";
import { TouchControls } from "../ui/TouchControls";
import { AssetLoader } from "../utils/AssetLoader";
import { InputManager, type InputSnapshot } from "../utils/InputManager";
import { formatMoney, RNG } from "../utils/math";
import type { BuildingBlueprint, CharacterBlueprint, PropBlueprint, VehicleBlueprint } from "../utils/Types";
import { VehicleManager } from "../vehicles/VehicleManager";
import type { CityBlueprints, CityTextures } from "../world/CityManager";
import { WorldManager, type WorldAssets } from "../world/WorldManager";
import { CameraRig, cameraYaw } from "./CameraRig";
import { GameEngine } from "./Engine";
import { SaveManager, type SaveData, type Settings, type Stats } from "./SaveManager";

// Built-in copies of the JSON blueprints: used only if a file cannot be fetched.
import compact from "../../game/assets/vehicles/compact.json";
import sedan from "../../game/assets/vehicles/sedan.json";
import sport from "../../game/assets/vehicles/sport.json";
import suv from "../../game/assets/vehicles/suv.json";
import pickup from "../../game/assets/vehicles/pickup.json";
import van from "../../game/assets/vehicles/van.json";
import truck from "../../game/assets/vehicles/truck.json";
import taxi from "../../game/assets/vehicles/taxi.json";
import police from "../../game/assets/vehicles/police.json";
import hero from "../../game/assets/characters/hero.json";
import citizenM from "../../game/assets/characters/citizen_m.json";
import citizenF from "../../game/assets/characters/citizen_f.json";
import citizenC from "../../game/assets/characters/citizen_c.json";
import glassTower from "../../game/assets/buildings/glass_tower.json";
import darkTower from "../../game/assets/buildings/dark_tower.json";
import officeBlock from "../../game/assets/buildings/office_block.json";
import brickApartment from "../../game/assets/buildings/brick_apartment.json";
import stuccoApartment from "../../game/assets/buildings/stucco_apartment.json";
import shopRow from "../../game/assets/buildings/shop_row.json";
import house from "../../game/assets/buildings/house.json";
import warehouse from "../../game/assets/buildings/warehouse.json";
import treeRound from "../../game/assets/models/tree_round.json";
import treePine from "../../game/assets/models/tree_pine.json";
import streetLamp from "../../game/assets/models/street_lamp.json";
import trafficLight from "../../game/assets/models/traffic_light.json";
import bench from "../../game/assets/models/bench.json";
import bin from "../../game/assets/models/bin.json";
import cone from "../../game/assets/models/cone.json";
import hydrant from "../../game/assets/models/hydrant.json";
import busStop from "../../game/assets/models/bus_stop.json";
import statue from "../../game/assets/models/statue.json";

const BUILTIN = {
  vehicles: { compact, sedan, sport, suv, pickup, van, truck, taxi, police } as unknown as Record<string, VehicleBlueprint>,
  characters: { hero, citizen_m: citizenM, citizen_f: citizenF, citizen_c: citizenC } as unknown as Record<string, CharacterBlueprint>,
  buildings: {
    glass_tower: glassTower,
    dark_tower: darkTower,
    office_block: officeBlock,
    brick_apartment: brickApartment,
    stucco_apartment: stuccoApartment,
    shop_row: shopRow,
    house,
    warehouse,
  } as unknown as Record<string, BuildingBlueprint>,
  props: {
    tree_round: treeRound,
    tree_pine: treePine,
    street_lamp: streetLamp,
    traffic_light: trafficLight,
    bench,
    bin,
    cone,
    hydrant,
    bus_stop: busStop,
    statue,
  } as unknown as Record<string, PropBlueprint>,
};

const VEHICLE_IDS = ["compact", "sedan", "sport", "suv", "pickup", "van", "truck", "taxi", "police"];
const CHARACTER_IDS = ["hero", "citizen_m", "citizen_f", "citizen_c"];
const BUILDING_IDS = ["glass_tower", "dark_tower", "office_block", "brick_apartment", "stucco_apartment", "shop_row", "house", "warehouse"];
const PROP_IDS = ["tree_round", "tree_pine", "street_lamp", "traffic_light", "bench", "bin", "cone", "hydrant", "bus_stop", "statue"];
const FACADE_STYLES = ["facade_glass", "facade_office", "facade_brick", "facade_apartment", "facade_dark", "facade_industrial"];
const SOUNDS = ["engine", "siren", "horn", "crash", "skid", "rain", "thunder", "blip", "pickup", "jingle", "fail", "step", "door", "ambient"];

export type GameState = "loading" | "title" | "playing" | "paused";

const delay = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Top-level game object: owns every subsystem, the main loop (fixed-step
 * physics + variable-rate rendering), save games and the Android bridge.
 */
export class Game {
  readonly gfx: GameEngine;
  readonly engine: Engine;
  readonly scene: Scene;
  readonly rng = new RNG((Date.now() & 0xfffff) + 17);
  readonly input: InputManager;
  readonly assets: AssetLoader;
  readonly audio = new AudioManager();
  readonly sfx = new SoundEffects(this.audio);
  readonly engineSound = new EngineSound(this.audio);
  readonly save = new SaveManager();

  camera!: CameraRig;
  havok!: HavokManager;
  collisions!: CollisionSystem;
  world!: WorldManager;
  vehicles!: VehicleManager;
  player!: PlayerController;
  police!: PoliceSystem;
  missions!: MissionManager;
  hud!: HUD;
  touch!: TouchControls;
  menu!: Menu;

  state: GameState = "loading";
  money = 500;
  stats: Stats = { distance: 0, topSpeed: 0, missions: 0, earned: 0, busted: 0 };
  settings: Settings = { quality: -1, volume: 0.7, sensitivity: 1, invertY: false, showFps: false, mph: false };
  fps = 60;

  private acc = 0;
  private autosave = 0;
  private busy = false;
  private ambienceTimer = 0;
  private fpsTime = 0;
  private fpsFrames = 0;
  private lowTime = 0;
  private highTime = 0;
  private autoQuality = 1;
  private perfScale = 1;
  private qualityDrops = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.gfx = new GameEngine(canvas);
    this.engine = this.gfx.engine;
    this.scene = this.gfx.scene;

    this.input = new InputManager(canvas);
    this.assets = new AssetLoader(this.scene);
    this.assets.onProgress = (loaded, total) => HUD.setLoading(0.05 + 0.4 * (loaded / Math.max(1, total)), "LOADING ASSETS");

    // Software rasterisers (emulators, remote desktops) get the light preset straight away.
    if (this.gfx.isSoftwareRenderer()) {
      this.autoQuality = 0;
      this.perfScale = 1.5;
    }

    window.addEventListener("visibilitychange", () => {
      if (document.hidden) this.appPause();
    });
    this.installBridge();
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  async init(): Promise<void> {
    HUD.setLoading(0.03, "LOADING ASSETS");
    const loaded = await this.loadAssets();
    await delay(0);

    HUD.setLoading(0.5, "STARTING HAVOK PHYSICS");
    this.havok = await HavokManager.create(this.scene, this.assets.url("HavokPhysics.wasm"));
    this.collisions = new CollisionSystem();
    await delay(0);

    HUD.setLoading(0.58, "BUILDING THE CITY");
    await delay(0);
    this.world = new WorldManager(this, loaded.world);
    HUD.setLoading(0.78, "POPULATING THE STREETS");
    await delay(0);

    this.vehicles = new VehicleManager(this, loaded.vehicles);
    this.player = new PlayerController(this, loaded.world.characters[0]);
    this.camera = new CameraRig(this.scene, this.havok);
    this.police = new PoliceSystem(this);
    this.missions = new MissionManager(this);
    this.hud = new HUD(this);
    this.touch = new TouchControls(this);
    this.menu = new Menu(this);

    const spawn = this.world.city.pois["spawn"];
    this.player.teleport(spawn.x, spawn.z, spawn.yaw);
    this.player.setActive(false);
    this.vehicles.spawnParked();
    this.world.initDynamic(loaded.world);
    this.camera.snap({ position: this.player.position, yaw: this.player.yaw, speed: 0, inVehicle: false });

    HUD.setLoading(0.86, "DECODING AUDIO");
    await this.audio.decode();

    HUD.setLoading(0.92, "WARMING UP");
    this.applySettings();
    this.engine.runRenderLoop(() => this.frame());
    await this.scene.whenReadyAsync();
    HUD.setLoading(1, "READY");
    await delay(120);

    HUD.hideLoading();
    this.showTitle();
  }

  private async loadAssets(): Promise<{ world: WorldAssets; vehicles: VehicleBlueprint[] }> {
    const A = this.assets;
    const json = <T>(path: string, fallback: T): Promise<T> => A.track(A.json(path, fallback));
    const tex = (name: string, fallback: [number, number, number]): Promise<Texture> => A.track(A.texture(`textures/${name}.png`, { fallback }));

    const vehicleP = Promise.all(VEHICLE_IDS.map((id) => json(`vehicles/${id}.json`, BUILTIN.vehicles[id])));
    const charP = Promise.all(CHARACTER_IDS.map((id) => json(`characters/${id}.json`, BUILTIN.characters[id])));
    const buildingP = Promise.all(BUILDING_IDS.map((id) => json(`buildings/${id}.json`, BUILTIN.buildings[id])));
    const propP = Promise.all(PROP_IDS.map((id) => json(`models/${id}.json`, BUILTIN.props[id])));
    const soundP = A.track(this.audio.load(SOUNDS));

    const t = {
      asphalt: tex("asphalt", [60, 60, 64]),
      sidewalk: tex("sidewalk", [170, 168, 162]),
      grass: tex("grass", [76, 118, 52]),
      roof: tex("roof", [84, 86, 90]),
      sand: tex("sand", [214, 196, 150]),
      water: tex("water", [30, 88, 136]),
      shopA: tex("shop_a", [190, 60, 50]),
      shopB: tex("shop_b", [50, 110, 160]),
      shopALit: tex("shop_a_lit", [0, 0, 0]),
      shopBLit: tex("shop_b_lit", [0, 0, 0]),
    };
    const facadeP: Record<string, Promise<Texture>> = {};
    const litP: Record<string, Promise<Texture>> = {};
    for (const style of FACADE_STYLES) {
      facadeP[style] = tex(style, [150, 150, 150]);
      litP[style] = tex(`${style}_lit`, [0, 0, 0]);
    }

    const [vehicles, characters, buildings, props] = await Promise.all([vehicleP, charP, buildingP, propP]);
    await soundP;
    const [asphalt, sidewalk, grass, roof, sand, water, shopA, shopB, shopALit, shopBLit] = await Promise.all([
      t.asphalt,
      t.sidewalk,
      t.grass,
      t.roof,
      t.sand,
      t.water,
      t.shopA,
      t.shopB,
      t.shopALit,
      t.shopBLit,
    ]);
    const facades: Record<string, Texture> = {};
    const lit: Record<string, Texture> = {};
    await Promise.all(
      FACADE_STYLES.map(async (style) => {
        facades[style] = await facadeP[style];
        lit[style] = await litP[style];
      }),
    );

    const city: CityBlueprints = { buildings, props: {} };
    PROP_IDS.forEach((id, i) => (city.props[id] = props[i]));
    const textures: CityTextures = {
      asphalt,
      sidewalk,
      grass,
      roof,
      sand,
      water,
      facades,
      lit,
      shops: [shopA, shopB],
      shopLit: [shopALit, shopBLit],
    };
    return { world: { city, textures, characters }, vehicles };
  }

  /* ------------------------------------------------------------------ */
  /* main loop                                                           */
  /* ------------------------------------------------------------------ */

  private frame(): void {
    const raw = this.engine.getDeltaTime() / 1000;
    const dt = Math.min(raw, 0.1);
    this.trackFps(raw);
    const input = this.input.poll();

    if (input.pause) {
      if (this.state === "playing") this.pause();
      else if (this.state === "paused") this.resume();
    }
    if (this.state === "playing" || this.state === "title") this.simulate(dt, input);

    this.hud.update(dt);
    this.touch.update(this.player.inVehicle, this.hud.nearVehicleName !== null);
    this.scene.render();
  }

  private simulate(dt: number, input: InputSnapshot): void {
    const playing = this.state === "playing";
    if (playing) {
      this.camera.addLook(input.lookX, input.lookY);
      if (input.camera) this.camera.toggleMode();
      if (input.interact) {
        if (this.player.inVehicle) this.player.exit();
        else this.player.tryEnter();
      }
    }

    // fixed-step physics (at most 8 steps per frame keeps real time down to ~8 fps)
    this.acc += dt;
    let steps = 0;
    const camYaw = cameraYaw(this.camera.camera.alpha);
    while (this.acc >= PHYSICS_STEP && steps < 8) {
      this.player.prePhysics(PHYSICS_STEP, playing ? input : null, camYaw);
      this.vehicles.prePhysics(PHYSICS_STEP);
      this.havok.step(PHYSICS_STEP);
      this.acc -= PHYSICS_STEP;
      steps++;
    }
    if (steps === 8) this.acc = 0;

    this.player.postPhysics(dt);
    this.vehicles.postPhysics(dt);
    this.world.update(dt);

    const v = this.player.vehicle;
    if (playing) {
      this.vehicles.update(dt, input);
      this.police.update(dt);
      this.missions.update(dt);
      this.engineSound.update(v, v ? v.input.throttle : 0);
      if (v) {
        this.stats.distance += Math.abs(v.speed) * dt;
        this.stats.topSpeed = Math.max(this.stats.topSpeed, v.speedKmh);
        v.body.getLinearVelocityToRef(this.tmpVel);
        const moving = Math.abs(v.speed) > 4;
        const yaw = v.speed < -1.5 || !moving ? v.yaw : Math.atan2(this.tmpVel.x, this.tmpVel.z);
        this.camera.update(dt, { position: v.position, yaw, speed: Math.abs(v.speed), inVehicle: true });
      } else {
        this.camera.update(dt, { position: this.player.position, yaw: this.player.yaw, speed: this.player.speed, inVehicle: false });
      }
      this.autosave += dt;
      if (this.autosave > 30) {
        this.autosave = 0;
        this.saveNow();
      }
    } else {
      this.engineSound.update(null, 0);
      this.camera.updateOrbit(dt, this.tmpVel.set(0, 0, 0), 320, 60);
    }

    this.ambienceTimer -= dt;
    if (this.ambienceTimer <= 0) {
      this.ambienceTimer = 0.25;
      this.sfx.setAmbience(this.world.weather.state.rain, playing ? 1 : 0.5);
    }
  }

  private readonly tmpVel = new Vector3();

  private trackFps(dt: number): void {
    this.fpsTime += dt;
    this.fpsFrames++;
    if (this.fpsTime < 0.5) return;
    this.fps = this.fpsFrames / this.fpsTime;
    this.fpsTime = 0;
    this.fpsFrames = 0;

    if (this.settings.quality !== -1 || this.state !== "playing") return;
    this.lowTime = this.fps < 22 ? this.lowTime + 0.5 : 0;
    this.highTime = this.fps > 52 ? this.highTime + 0.5 : 0;
    if (this.lowTime >= 3 && this.autoQuality > 0) {
      this.autoQuality--;
      this.qualityDrops++;
      this.lowTime = 0;
      this.setQuality(this.autoQuality);
    } else if (this.lowTime >= 3 && this.autoQuality === 0 && this.perfScale < 2 && this.fps < 16) {
      // last resort on very slow GPUs: render below CSS resolution
      this.perfScale = this.perfScale < 1.5 ? 1.5 : 2;
      this.lowTime = 0;
      this.setQuality(0);
    } else if (this.highTime >= 12 && this.autoQuality < 2 && this.qualityDrops === 0) {
      this.autoQuality++;
      this.highTime = 0;
      this.setQuality(this.autoQuality);
    }
  }

  /* ------------------------------------------------------------------ */
  /* game flow                                                           */
  /* ------------------------------------------------------------------ */

  private showTitle(): void {
    this.state = "title";
    this.hud.show(false);
    this.player.setActive(false);
    this.menu.showTitle(true);
    try {
      (window as unknown as { TurriniNative?: { onReady?(): void } }).TurriniNative?.onReady?.();
    } catch {
      /* native shell not present */
    }
  }

  newGame(): void {
    this.money = 500;
    this.stats = { distance: 0, topSpeed: 0, missions: 0, earned: 0, busted: 0 };
    this.world.clock = 9.5;
    this.world.weather.auto = true;
    this.world.weather.set("clear", true);
    this.resetWorld();
    this.startPlaying("TURRINI CITY", "Find a car — or earn one");
  }

  continueGame(): void {
    const d = this.save.load();
    if (!d) {
      this.newGame();
      return;
    }
    this.money = d.money;
    this.stats = { ...d.stats };
    this.world.clock = d.clock;
    this.world.weather.set((d.weather as never) ?? "clear", true);
    if (d.settings) this.settings = { ...this.settings, ...d.settings };
    this.applySettings();
    this.resetWorld();
    if (d.player) this.player.teleport(d.player.x, d.player.z, d.player.yaw);
    this.camera.snap({ position: this.player.position, yaw: this.player.yaw, speed: 0, inVehicle: false });
    this.startPlaying("WELCOME BACK", formatMoney(this.money));
  }

  private resetWorld(): void {
    this.missions.cancel();
    this.police.clear();
    for (const u of this.police.units) this.vehicles.remove(u.vehicle);
    this.police.units.length = 0;
    if (this.player.inVehicle) this.player.exit();
    const s = this.world.city.pois["spawn"];
    this.player.teleport(s.x, s.z, s.yaw);
    this.camera.snap({ position: this.player.position, yaw: this.player.yaw, speed: 0, inVehicle: false });
  }

  private startPlaying(title: string, sub: string): void {
    this.audio.unlock();
    this.menu.hideAll();
    this.hud.show(true);
    this.player.setActive(true);
    this.state = "playing";
    this.hud.bannerShow(title, sub, "info", 3.4);
  }

  pause(): void {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.menu.showPause(true);
    this.audio.suspend();
    this.saveNow();
  }

  resume(): void {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.menu.hideAll();
    this.audio.resume();
  }

  quitToTitle(): void {
    this.saveNow();
    this.audio.resume();
    this.missions.cancel();
    this.police.clear();
    if (this.player.inVehicle) this.player.exit();
    this.showTitle();
  }

  /** The police arrested the player. */
  async onBusted(): Promise<void> {
    if (this.busy || this.state !== "playing") return;
    this.busy = true;
    this.missions.cancel();
    this.hud.bannerShow("BUSTED", "The police confiscated your bribe", "fail", 2.4);
    await this.hud.fadeTo(true);
    const poi = this.world.city.pois["police"];
    this.player.teleport(poi.x, poi.z, poi.yaw);
    const fine = Math.min(500, Math.round(this.money * 0.1));
    this.money -= fine;
    this.stats.busted++;
    this.resetWorld();
    await delay(250);
    await this.hud.fadeTo(false);
    this.hud.toast(`Released from custody  -${formatMoney(fine)}`, "warn", 4);
    this.busy = false;
  }

  addMoney(n: number): void {
    this.money += Math.round(n);
  }

  spend(n: number): void {
    this.money = Math.max(0, this.money - Math.round(n));
  }

  haptics(ms: number): void {
    const native = (window as unknown as { TurriniNative?: { vibrate?(ms: number): void } }).TurriniNative;
    try {
      native?.vibrate?.(Math.round(ms));
    } catch {
      /* bridge not available */
    }
  }

  saveNow(): void {
    if (this.state === "loading") return;
    const p = this.player.position;
    const data: SaveData = {
      version: 1,
      money: this.money,
      clock: this.world.clock,
      weather: this.world.weather.state.type,
      stats: { ...this.stats },
      player: { x: p.x, z: p.z, yaw: this.player.vehicle ? this.player.vehicle.yaw : this.player.yaw },
      settings: { ...this.settings },
      savedAt: Date.now(),
    };
    this.save.save(data);
  }

  applySettings(): void {
    const s = this.settings;
    this.audio.setVolume(s.volume);
    this.camera.sensitivity = s.sensitivity;
    this.camera.invertY = s.invertY;
    this.hud.setFpsVisible(s.showFps);
    this.setQuality(s.quality < 0 ? this.autoQuality : s.quality);
  }

  private setQuality(q: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const scale = q === 0 ? Math.min(dpr, 1) : q === 1 ? Math.min(dpr, 1.35) : Math.min(dpr, 2);
    this.engine.setHardwareScalingLevel(Math.max(1, this.perfScale) / Math.max(1, scale));
    this.world.setQuality(q);
    this.vehicles.setLowQuality(q === 0);
  }

  /* ------------------------------------------------------------------ */
  /* Android bridge                                                      */
  /* ------------------------------------------------------------------ */

  private installBridge(): void {
    const bridge = {
      onBackPressed: (): boolean => {
        if (this.state === "playing") {
          this.pause();
          return true;
        }
        if (this.state === "paused") {
          this.resume();
          return true;
        }
        return false;
      },
      onPause: (): void => this.appPause(),
      onResume: (): void => this.appResume(),
      getState: (): string => this.state,
    };
    (window as unknown as { turriniBridge: typeof bridge }).turriniBridge = bridge;
  }

  private appPause(): void {
    if (this.state === "playing") this.pause();
    else this.audio.suspend();
  }

  private appResume(): void {
    if (this.state !== "paused") this.audio.resume();
  }
}

