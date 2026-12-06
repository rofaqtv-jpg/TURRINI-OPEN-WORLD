import type { Game } from "../core/Game";
import type { InputManager } from "../utils/InputManager";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`TouchControls: missing HTML element #${id}`);
  }
  return el as T;
};

export class TouchControls {
  private readonly input: InputManager;

  private readonly joystick = $("joystick");
  private readonly knob = $("joystick-knob");
  private readonly enter = $("btn-enter");

  private readonly foot = ["btn-sprint", "btn-jump"];

  private readonly drive = [
    "btn-left",
    "btn-right",
    "btn-gas",
    "btn-brake",
    "btn-hand",
    "btn-horn",
    "btn-lights",
    "btn-reset",
  ];

  private mode: "foot" | "drive" | null = null;

  private joyId = -1;

  private readonly heldPointers = new Map<
    string,
    Set<number>
  >();

  private leftHeld = false;
  private rightHeld = false;

  constructor(game: Game) {
    this.input = game.input;

    const t = this.input.touch;

    // Virtual joystick
    const move = (e: PointerEvent): void => {
      const r = this.joystick.getBoundingClientRect();
      const max = r.width / 2;

      if (max <= 0) return;

      let dx = e.clientX - (r.left + max);
      let dy = e.clientY - (r.top + max);

      const distance = Math.hypot(dx, dy);

      if (distance > max) {
        dx *= max / distance;
        dy *= max / distance;
      }

      this.knob.style.transform =
        `translate(${dx}px, ${dy}px)`;

      t.moveX = dx / max;
      t.moveY = -dy / max;
    };

    const releaseJoystick = (e: PointerEvent): void => {
      if (e.pointerId !== this.joyId) return;

      this.joyId = -1;

      this.knob.style.transform = "";

      t.moveX = 0;
      t.moveY = 0;
    };

    this.joystick.addEventListener("pointerdown", (e) => {
      e.preventDefault();

      if (this.joyId !== -1) return;

      this.joyId = e.pointerId;

      try {
        this.joystick.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture.
      }

      move(e);
    });

    this.joystick.addEventListener("pointermove", (e) => {
      if (e.pointerId === this.joyId) {
        move(e);
      }
    });

    this.joystick.addEventListener(
      "pointerup",
      releaseJoystick,
    );

    this.joystick.addEventListener(
      "pointercancel",
      releaseJoystick,
    );

    this.joystick.addEventListener(
      "lostpointercapture",
      releaseJoystick,
    );

    // Foot controls
    this.hold(
      $("btn-sprint"),
      (v) => (t.sprint = v),
    );

    this.hold(
      $("btn-jump"),
      (v) => (t.jump = v),
    );

    // Steering controls
    this.hold(
      $("btn-left"),
      (v) => {
        this.leftHeld = v;
        this.updateSteering();
      },
    );

    this.hold(
      $("btn-right"),
      (v) => {
        this.rightHeld = v;
        this.updateSteering();
      },
    );

    // Driving pedals
    this.hold(
      $("btn-gas"),
      (v) => (t.throttle = v ? 1 : 0),
    );

    this.hold(
      $("btn-brake"),
      (v) => (t.brake = v ? 1 : 0),
    );

    this.hold(
      $("btn-hand"),
      (v) => (t.handbrake = v),
    );

    this.hold(
      $("btn-horn"),
      (v) => (t.horn = v),
    );

    // Tap controls
    this.tap(this.enter, "interact");
    this.tap($("btn-cam"), "camera");
    this.tap($("btn-lights"), "lights");
    this.tap($("btn-reset"), "reset");
    this.tap($("btn-pause"), "pause");

    this.setMode("foot");
  }

  private updateSteering(): void {
    if (this.leftHeld && !this.rightHeld) {
      this.input.touch.steer = -1;
    } else if (this.rightHeld && !this.leftHeld) {
      this.input.touch.steer = 1;
    } else {
      this.input.touch.steer = 0;
    }
  }

  private hold(
    el: HTMLElement,
    set: (down: boolean) => void,
  ): void {
    const pointers = new Set<number>();

    this.heldPointers.set(el.id, pointers);

    const down = (e: PointerEvent): void => {
      e.preventDefault();

      if (pointers.has(e.pointerId)) return;

      pointers.add(e.pointerId);

      el.classList.add("down");

      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture.
      }

      set(true);
    };

    const up = (e: PointerEvent): void => {
      if (!pointers.has(e.pointerId)) return;

      e.preventDefault();

      pointers.delete(e.pointerId);

      if (pointers.size === 0) {
        el.classList.remove("down");
        set(false);
      }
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

  private releaseAll(): void {
    for (const pointers of this.heldPointers.values()) {
      pointers.clear();
    }

    document
      .querySelectorAll(".down")
      .forEach((el) => el.classList.remove("down"));

    const t = this.input.touch;

    t.moveX = 0;
    t.moveY = 0;
    t.sprint = false;
    t.jump = false;
    t.throttle = 0;
    t.brake = 0;
    t.steer = 0;
    t.handbrake = false;
    t.horn = false;

    this.leftHeld = false;
    this.rightHeld = false;

    this.joyId = -1;

    this.knob.style.transform = "";
  }

  setMode(mode: "foot" | "drive"): void {
    if (this.mode === mode) return;

    this.releaseAll();

    this.mode = mode;

    this.joystick.classList.toggle(
      "hidden",
      mode !== "foot",
    );

    for (const id of this.foot) {
      $(id).classList.toggle(
        "hidden",
        mode !== "foot",
      );
    }

    for (const id of this.drive) {
      $(id).classList.toggle(
        "hidden",
        mode !== "drive",
      );
    }
  }

  update(inVehicle: boolean, canEnter: boolean): void {
    const show = inVehicle || canEnter;

    this.enter.classList.toggle("hidden", !show);

    const label = inVehicle ? "EXIT" : "CAR";

    if (this.enter.textContent !== label) {
      this.enter.textContent = label;
    }

    const mode = inVehicle ? "drive" : "foot";

    if (mode !== this.mode) {
      this.setMode(mode);
    }
  }
}
