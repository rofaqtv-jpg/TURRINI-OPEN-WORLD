/** Keyboard + mouse + touch state, merged into one snapshot per frame. */

export interface TouchState {
  /** on-foot joystick, -1..1 */
  moveX: number;
  moveY: number;
  sprint: boolean;
  jump: boolean;
  /** vehicle pedals / steering, -1..1 or 0..1 */
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  horn: boolean;
}

export interface InputSnapshot extends TouchState {
  /** edge triggered */
  interact: boolean;
  lights: boolean;
  camera: boolean;
  reset: boolean;
  pause: boolean;
  /** accumulated camera look deltas (pixels) since the last frame */
  lookX: number;
  lookY: number;
  zoom: number;
  anyKey: boolean;
}

const PREVENT = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Tab"]);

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

  /** Written by TouchControls. */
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
  /** Edge-triggered actions raised by on-screen buttons. */
  public readonly touchPressed = new Set<string>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener("keydown", (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.dragging = false;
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
        /* synthetic events have no capturable pointer */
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
      if (e.pointerId === this.dragId) {
        this.dragging = false;
        this.dragId = -1;
      }
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom += Math.sign(e.deltaY);
      },
      { passive: false },
    );
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private down(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  private hit(...codes: string[]): boolean {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  /** Call once per frame; clears the edge-triggered state. */
  poll(): InputSnapshot {
    const t = this.touch;
    const k = this.enabled;
    const kbX = k ? (this.down("KeyD", "ArrowRight") ? 1 : 0) - (this.down("KeyA", "ArrowLeft") ? 1 : 0) : 0;
    const kbY = k ? (this.down("KeyW", "ArrowUp") ? 1 : 0) - (this.down("KeyS", "ArrowDown") ? 1 : 0) : 0;
    let moveX = kbX + t.moveX;
    let moveY = kbY + t.moveY;
    const ml = Math.hypot(moveX, moveY);
    if (ml > 1) {
      moveX /= ml;
      moveY /= ml;
    }
    const snap: InputSnapshot = {
      moveX,
      moveY,
      sprint: k && (this.down("ShiftLeft", "ShiftRight") || t.sprint),
      jump: k && (this.down("Space") || t.jump),
      throttle: k ? Math.max(this.down("KeyW", "ArrowUp") ? 1 : 0, t.throttle) : 0,
      brake: k ? Math.max(this.down("KeyS", "ArrowDown") ? 1 : 0, t.brake) : 0,
      steer: k ? Math.max(-1, Math.min(1, kbX + t.steer)) : 0,
      handbrake: k && (this.down("Space") || t.handbrake),
      horn: k && (this.down("KeyH") || t.horn),
      interact: k && (this.hit("KeyF", "KeyE", "Enter") || this.touchPressed.has("interact")),
      lights: k && (this.hit("KeyL") || this.touchPressed.has("lights")),
      camera: k && (this.hit("KeyC") || this.touchPressed.has("camera")),
      reset: k && (this.hit("KeyR") || this.touchPressed.has("reset")),
      pause: this.hit("Escape", "KeyP") || this.touchPressed.has("pause"),
      lookX: this.lookX,
      lookY: this.lookY,
      zoom: this.zoom,
      anyKey: this.pressed.size > 0 || this.touchPressed.size > 0,
    };
    this.pressed.clear();
    this.touchPressed.clear();
    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 0;
    return snap;
  }
}
