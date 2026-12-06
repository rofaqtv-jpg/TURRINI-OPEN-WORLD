/** Keyboard + mouse + touch state, merged into one snapshot per frame. */

export interface TouchState {
  moveX: number;
  moveY: number;
  sprint: boolean;
  jump: boolean;
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  horn: boolean;
}

export interface InputSnapshot extends TouchState {
  interact: boolean;
  lights: boolean;
  camera: boolean;
  reset: boolean;
  pause: boolean;
  lookX: number;
  lookY: number;
  zoom: number;
  anyKey: boolean;
}

const PREVENT = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
  "Tab",
]);

export class InputManager {
  private keys = new Set<string>();
  private pressed = new Set<string>();

  private lookX = 0;
  private lookY = 0;
  private zoom = 0;

  private dragging = false;
  private dragId = -1;
  private lastX = 0;
  private lastY = 0;

  public enabled = true;

  public readonly touch: TouchState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    jump: false,
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    horn: false,
  };

  public readonly touchPressed = new Set<string>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener("keydown", (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();

      if (!e.repeat) {
        this.pressed.add(e.code);
      }

      this.keys.add(e.code);
    });

    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener("blur", () => {
      this.keys.clear();
      this.pressed.clear();
      this.resetTouch();
      this.dragging = false;
      this.dragId = -1;
    });

    canvas.addEventListener("pointerdown", (e) => {
      if (this.dragging) return;

      this.dragging = true;
      this.dragId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;

      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events.
      }
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!this.dragging || e.pointerId !== this.dragId) return;

      this.lookX += e.clientX - this.lastX;
      this.lookY += e.clientY - this.lastY;

      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });

    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.dragId) return;

      this.dragging = false;
      this.dragId = -1;
    };

    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("lostpointercapture", end);

    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom += Math.sign(e.deltaY);
      },
      { passive: false },
    );

    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
    });
  }

  private resetTouch(): void {
    this.touch.moveX = 0;
    this.touch.moveY = 0;
    this.touch.sprint = false;
    this.touch.jump = false;
    this.touch.throttle = 0;
    this.touch.brake = 0;
    this.touch.steer = 0;
    this.touch.handbrake = false;
    this.touch.horn = false;

    this.touchPressed.clear();
  }

  private down(...codes: string[]): boolean {
    return codes.some((code) => this.keys.has(code));
  }

  private hit(...codes: string[]): boolean {
    return codes.some((code) => this.pressed.has(code));
  }

  /** Call once per frame. */
  poll(): InputSnapshot {
    const t = this.touch;
    const active = this.enabled;

    const kbX = active
      ? (this.down("KeyD", "ArrowRight") ? 1 : 0) -
        (this.down("KeyA", "ArrowLeft") ? 1 : 0)
      : 0;

    const kbY = active
      ? (this.down("KeyW", "ArrowUp") ? 1 : 0) -
        (this.down("KeyS", "ArrowDown") ? 1 : 0)
      : 0;

    let moveX = active ? kbX + t.moveX : 0;
    let moveY = active ? kbY + t.moveY : 0;

    const moveLength = Math.hypot(moveX, moveY);

    if (moveLength > 1) {
      moveX /= moveLength;
      moveY /= moveLength;
    }

    const keyboardSteer = kbX;
    const touchSteer = active ? clampInput(t.steer) : 0;

    const steer = clampInput(keyboardSteer + touchSteer);

    const snap: InputSnapshot = {
      moveX,
      moveY,

      sprint: active && (
        this.down("ShiftLeft", "ShiftRight") || t.sprint
      ),

      jump: active && (
        this.down("Space") || t.jump
      ),

      throttle: active
        ? Math.max(
            this.down("KeyW", "ArrowUp") ? 1 : 0,
            clampInput(t.throttle, 0, 1),
          )
        : 0,

      brake: active
        ? Math.max(
            this.down("KeyS", "ArrowDown") ? 1 : 0,
            clampInput(t.brake, 0, 1),
          )
        : 0,

      steer,

      handbrake: active && (
        this.down("Space") || t.handbrake
      ),

      horn: active && (
        this.down("KeyH") || t.horn
      ),

      interact: active && (
        this.hit("KeyF", "KeyE", "Enter") ||
        this.touchPressed.has("interact")
      ),

      lights: active && (
        this.hit("KeyL") ||
        this.touchPressed.has("lights")
      ),

      camera: active && (
        this.hit("KeyC") ||
        this.touchPressed.has("camera")
      ),

      reset: active && (
        this.hit("KeyR") ||
        this.touchPressed.has("reset")
      ),

      pause:
        this.hit("Escape", "KeyP") ||
        this.touchPressed.has("pause"),

      lookX: this.lookX,
      lookY: this.lookY,
      zoom: this.zoom,

      anyKey:
        this.pressed.size > 0 ||
        this.touchPressed.size > 0,
    };

    this.pressed.clear();
    this.touchPressed.clear();

    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 0;

    return snap;
  }
}

function clampInput(
  value: number,
  min = -1,
  max = 1,
): number {
  return Math.max(min, Math.min(max, value));
}
