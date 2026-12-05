import type { Game } from "../core/Game";
import { formatClock, formatMoney, formatTimer } from "../utils/math";
import { Minimap, type Blip } from "./Minimap";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** In-game heads-up display (DOM overlay): minimap, money, wanted stars, speedo, objective, toasts. */
export class HUD {
  readonly minimap: Minimap;
  /** vehicle currently close enough to enter (null when none) */
  nearVehicleName: string | null = null;

  private readonly root = $("hud");
  private readonly money = $("money");
  private readonly wanted = $("wanted");
  private readonly stars = Array.from(this.wanted.querySelectorAll<HTMLElement>(".star"));
  private readonly clock = $("clock");
  private readonly weather = $("weather");
  private readonly fps = $("fps");
  private readonly objective = $("objective");
  private readonly objText = $("obj-text");
  private readonly objTimer = $("obj-timer");
  private readonly speedo = $("speedo");
  private readonly speed = $("speed");
  private readonly unit = $("unit");
  private readonly gear = $("gear");
  private readonly healthBar = $("health-bar");
  private readonly prompt = $("prompt");
  private readonly toasts = $("toasts");
  private readonly banner = $("banner");
  private readonly bannerTitle = $("banner-title");
  private readonly bannerSub = $("banner-sub");
  private readonly fade = $("fade");

  private lastMoney = -1;
  private lastStars = -1;
  private lastClock = "";
  private lastSpeed = -1;
  private lastGear = "";
  private lastObj = "";
  private lastPrompt = "";
  private lastWeather = "";
  private bannerTimer = 0;
  private acc = 1;
  private blink = 0;

  constructor(private readonly game: Game) {
    this.minimap = new Minimap($<HTMLCanvasElement>("minimap-canvas"), game.world.city);
  }

  static setLoading(progress: number, text: string): void {
    $("bar-fill").style.width = `${Math.round(Math.min(1, progress) * 100)}%`;
    $("load-text").textContent = text;
  }

  static hideLoading(): void {
    $("loading").classList.add("hidden");
  }

  static showFatal(message: string): void {
    const el = $("fatal");
    el.style.display = "flex";
    el.textContent = message;
  }

  show(v: boolean): void {
    this.root.classList.toggle("hidden", !v);
  }

  setFpsVisible(v: boolean): void {
    this.fps.classList.toggle("hidden", !v);
  }

  toast(text: string, kind: "info" | "warn" | "good" = "info", seconds = 3.2): void {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild?.remove();
    window.setTimeout(() => {
      el.classList.add("out");
      window.setTimeout(() => el.remove(), 380);
    }, seconds * 1000);
  }

  bannerShow(title: string, sub: string, kind: "info" | "win" | "fail", seconds = 3): void {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.banner.classList.remove("hidden", "win", "fail");
    if (kind !== "info") this.banner.classList.add(kind);
    // restart the entry animation
    this.banner.style.animation = "none";
    void this.banner.offsetWidth;
    this.banner.style.animation = "";
    this.bannerTimer = seconds;
  }

  fadeTo(on: boolean): Promise<void> {
    this.fade.classList.toggle("on", on);
    return new Promise((resolve) => window.setTimeout(resolve, 480));
  }

  update(dt: number): void {
    const game = this.game;
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.banner.classList.add("hidden");
    }
    if (game.state === "loading") return;

    if (game.money !== this.lastMoney) {
      this.money.textContent = formatMoney(game.money);
      if (this.lastMoney >= 0 && game.money > this.lastMoney) {
        this.money.classList.remove("bump");
        void this.money.offsetWidth;
        this.money.classList.add("bump");
      }
      this.lastMoney = game.money;
    }
    const stars = game.police.wanted.stars;
    if (stars !== this.lastStars) {
      this.stars.forEach((s, i) => s.classList.toggle("on", i < stars));
      this.wanted.classList.toggle("flash", stars > 0);
      this.lastStars = stars;
    }

    this.acc += dt;
    if (this.acc < 0.1) return;
    this.acc = 0;
    this.blink += 0.1;

    const p = game.player;
    const v = p.vehicle;
    const clock = formatClock(game.world.clock);
    if (clock !== this.lastClock) {
      this.clock.textContent = clock;
      this.lastClock = clock;
    }
    const w = game.world.weather.state.type;
    if (w !== this.lastWeather) {
      this.weather.textContent = w;
      this.lastWeather = w;
    }
    if (game.settings.showFps) this.fps.textContent = `${Math.round(game.fps)} fps`;

    // speedometer
    this.speedo.classList.toggle("hidden", !v);
    if (v) {
      const kmh = v.speedKmh;
      const shown = Math.round(game.settings.mph ? kmh * 0.621371 : kmh);
      if (shown !== this.lastSpeed) {
        this.speed.textContent = String(shown);
        this.lastSpeed = shown;
      }
      const g = v.speed < -0.5 ? "R" : kmh < 1 ? "N" : String(Math.min(5, 1 + Math.floor(kmh / 38)));
      if (g !== this.lastGear) {
        this.gear.textContent = g;
        this.lastGear = g;
      }
      this.healthBar.style.width = `${Math.max(0, Math.round(v.health))}%`;
      this.unit.textContent = game.settings.mph ? "MPH" : "KM/H";
    }

    // objective
    const o = game.missions.active?.objective ?? null;
    const objKey = o ? `${o.text}|${o.time !== undefined ? formatTimer(o.time) : ""}` : "";
    if (objKey !== this.lastObj) {
      this.objective.classList.toggle("hidden", !o);
      if (o) {
        this.objText.textContent = o.text;
        this.objTimer.textContent = o.time !== undefined ? formatTimer(o.time) : "";
        this.objTimer.classList.toggle("low", o.time !== undefined && o.time < 10);
      }
      this.lastObj = objKey;
    }

    // prompt
    let prompt = "";
    this.nearVehicleName = null;
    if (!v && game.state === "playing") {
      const near = game.vehicles.nearest(p.position, 4.8);
      if (near) {
        this.nearVehicleName = near.bp.name;
        prompt = `<b>F</b> &nbsp;enter ${near.bp.name}`;
      }
    }
    if (prompt !== this.lastPrompt) {
      this.prompt.classList.toggle("hidden", !prompt);
      this.prompt.innerHTML = prompt;
      this.lastPrompt = prompt;
    }

    // minimap
    const blips: Blip[] = game.missions.blips().map((b) => ({ ...b, edge: true, size: 6.5 }));
    const flash = Math.floor(this.blink * 5) % 2 === 0;
    for (const u of game.police.units) {
      blips.push({ x: u.vehicle.position.x, z: u.vehicle.position.z, color: flash ? "#ff4d4d" : "#4d7dff", size: 6 });
    }
    const pos = p.position;
    const yaw = v ? v.yaw : p.yaw;
    const speed = v ? Math.abs(v.speed) : p.speed;
    this.minimap.draw(pos.x, pos.z, yaw, 95 + Math.min(120, speed * 3.2), blips);
  }
}
