import type { Game } from "../core/Game";
import type { WeatherType } from "../world/WeatherSystem";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Title screen, pause menu and settings panel. */
export class Menu {
  private readonly title = $("title");
  private readonly pause = $("pause");
  private readonly settings = $("settings");
  private from: "title" | "pause" = "title";

  constructor(private readonly game: Game) {
    const g = game;
    $("btn-play").addEventListener("click", () => {
      g.sfx.click();
      g.newGame();
    });
    $("btn-continue").addEventListener("click", () => {
      g.sfx.click();
      g.continueGame();
    });
    $("btn-title-settings").addEventListener("click", () => {
      g.sfx.click();
      this.openSettings("title");
    });
    $("btn-resume").addEventListener("click", () => {
      g.sfx.click();
      g.resume();
    });
    $("btn-pause-settings").addEventListener("click", () => {
      g.sfx.click();
      this.openSettings("pause");
    });
    $("btn-save").addEventListener("click", () => {
      g.sfx.click();
      g.saveNow();
      g.hud.toast("Game saved", "good");
    });
    $("btn-quit").addEventListener("click", () => {
      g.sfx.click();
      g.quitToTitle();
    });
    $("btn-settings-back").addEventListener("click", () => {
      g.sfx.click();
      this.closeSettings();
    });

    this.seg("seg-quality", (v) => {
      g.settings.quality = Number(v);
      g.applySettings();
    });
    this.seg("seg-invert", (v) => {
      g.settings.invertY = v === "1";
      g.applySettings();
    });
    this.seg("seg-units", (v) => {
      g.settings.mph = v === "1";
      g.applySettings();
    });
    this.seg("seg-fps", (v) => {
      g.settings.showFps = v === "1";
      g.applySettings();
    });
    this.seg("seg-weather", (v) => {
      const w = g.world.weather;
      if (v === "auto") w.auto = true;
      else {
        w.auto = false;
        w.set(v as WeatherType);
      }
    });
    this.seg("seg-time", (v) => {
      g.world.clock = Number(v);
    });

    const vol = $<HTMLInputElement>("rng-volume");
    vol.addEventListener("input", () => {
      g.settings.volume = Number(vol.value) / 100;
      g.applySettings();
    });
    const sens = $<HTMLInputElement>("rng-sens");
    sens.addEventListener("input", () => {
      g.settings.sensitivity = Number(sens.value) / 100;
      g.applySettings();
    });
  }

  private seg(id: string, onPick: (value: string) => void): void {
    const root = $(id);
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>("button"));
    for (const b of buttons) {
      b.addEventListener("click", () => {
        this.game.sfx.click();
        onPick(b.dataset.v ?? "");
        this.refresh();
      });
    }
  }

  private mark(id: string, value: string): void {
    const root = $(id);
    for (const b of Array.from(root.querySelectorAll<HTMLButtonElement>("button"))) {
      b.classList.toggle("on", b.dataset.v === value);
    }
  }

  refresh(): void {
    const g = this.game;
    const s = g.settings;
    this.mark("seg-quality", String(s.quality));
    this.mark("seg-invert", s.invertY ? "1" : "0");
    this.mark("seg-units", s.mph ? "1" : "0");
    this.mark("seg-fps", s.showFps ? "1" : "0");
    this.mark("seg-weather", g.world.weather.auto ? "auto" : g.world.weather.state.type);
    $<HTMLInputElement>("rng-volume").value = String(Math.round(s.volume * 100));
    $("val-volume").textContent = `${Math.round(s.volume * 100)}%`;
    $<HTMLInputElement>("rng-sens").value = String(Math.round(s.sensitivity * 100));
    $("val-sens").textContent = `${Math.round(s.sensitivity * 100)}%`;
  }

  showTitle(v: boolean): void {
    this.title.classList.toggle("hidden", !v);
    if (v) $("btn-continue").classList.toggle("hidden", !this.game.save.hasSave());
  }

  showPause(v: boolean): void {
    this.pause.classList.toggle("hidden", !v);
  }

  private openSettings(from: "title" | "pause"): void {
    this.from = from;
    this.title.classList.add("hidden");
    this.pause.classList.add("hidden");
    this.refresh();
    this.settings.classList.remove("hidden");
  }

  private closeSettings(): void {
    this.settings.classList.add("hidden");
    if (this.from === "title") this.showTitle(true);
    else this.showPause(true);
    this.game.saveNow();
  }

  hideAll(): void {
    this.title.classList.add("hidden");
    this.pause.classList.add("hidden");
    this.settings.classList.add("hidden");
  }
}
