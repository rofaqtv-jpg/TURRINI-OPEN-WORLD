import type { Game } from "../core/Game";
import type { InputManager } from "../utils/InputManager";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/**
 * On-screen controls for touch devices: a virtual joystick while walking and
 * steering / pedal buttons while driving. Writes into InputManager.touch.
 */
export class TouchControls {
  private readonly input: InputManager;
  private readonly joystick = $("joystick");
  private readonly knob = $("joystick-knob");
  private readonly enter = $("btn-enter");
  private readonly foot = ["btn-sprint", "btn-jump"];
  private readonly drive = ["btn-left", "btn-right", "btn-gas", "btn-brake", "btn-hand", "btn-horn", "btn-lights", "btn-reset"];
  private mode: "foot" | "drive" = "foot";
  private joyId = -1;

  constructor(game: Game) {
    this.input = game.input;
    const t = this.input.touch;

    // joystick
    const move = (e: PointerEvent): void => {
      const r = this.joystick.getBoundingClientRect();
      const max = r.width / 2;
      let dx = e.clientX - (r.left + max);
      let dy = e.clientY - (r.top + max);
      const d = Math.hypot(dx, dy);
      if (d > max) {
        dx *= max / d;
        dy *= max / d;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      t.moveX = dx / max;
      t.moveY = -dy / max;
    };
    const release = (e: PointerEvent): void => {
      if (e.pointerId !== this.joyId) return;
      this.joyId = -1;
      this.knob.style.transform = "";
      t.moveX = 0;
      t.moveY = 0;
    };
    this.joystick.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.joyId = e.pointerId;
      try {
        this.joystick.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      move(e);
    });
    this.joystick.addEventListener("pointermove", (e) => {
      if (e.pointerId === this.joyId) move(e);
    });
    this.joystick.addEventListener("pointerup", release);
    this.joystick.addEventListener("pointercancel", release);

    this.hold($("btn-sprint"), (v) => (t.sprint = v));
    this.hold($("btn-jump"), (v) => (t.jump = v));
    this.hold($("btn-left"), (v) => (t.steer = v ? -1 : t.steer < 0 ? 0 : t.steer));
    this.hold($("btn-right"), (v) => (t.steer = v ? 1 : t.steer > 0 ? 0 : t.steer));
    this.hold($("btn-gas"), (v) => (t.throttle = v ? 1 : 0));
    this.hold($("btn-brake"), (v) => (t.brake = v ? 1 : 0));
    this.hold($("btn-hand"), (v) => (t.handbrake = v));
    this.hold($("btn-horn"), (v) => (t.horn = v));

    this.tap(this.enter, "interact");
    this.tap($("btn-cam"), "camera");
    this.tap($("btn-lights"), "lights");
    this.tap($("btn-reset"), "reset");
    this.tap($("btn-pause"), "pause");

    this.setMode("foot");
  }

  private hold(el: HTMLElement, set: (down: boolean) => void): void {
    const down = (e: PointerEvent): void => {
      e.preventDefault();
      el.classList.add("down");
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      set(true);
    };
    const up = (e: PointerEvent): void => {
      e.preventDefault();
      el.classList.remove("down");
      set(false);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
  }

  private tap(el: HTMLElement, action: string): void {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.input.touchPressed.add(action);
    });
  }

  setMode(mode: "foot" | "drive"): void {
    this.mode = mode;
    this.joystick.classList.toggle("hidden", mode !== "foot");
    for (const id of this.foot) $(id).classList.toggle("hidden", mode !== "foot");
    for (const id of this.drive) $(id).classList.toggle("hidden", mode !== "drive");
    if (mode === "drive") {
      this.input.touch.moveX = 0;
      this.input.touch.moveY = 0;
      this.knob.style.transform = "";
    }
  }

  /** Shows / hides the enter-exit button. */
  update(inVehicle: boolean, canEnter: boolean): void {
    const show = inVehicle || canEnter;
    this.enter.classList.toggle("hidden", !show);
    const label = inVehicle ? "EXIT" : "CAR";
    if (this.enter.textContent !== label) this.enter.textContent = label;
    const mode = inVehicle ? "drive" : "foot";
    if (mode !== this.mode) this.setMode(mode);
  }
}
