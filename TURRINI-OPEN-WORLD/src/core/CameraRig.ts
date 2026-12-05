import {
  ArcRotateCamera,
  Vector3,
  type AbstractMesh,
  type Scene,
} from "@babylonjs/core";
import { CG, type HavokManager } from "../physics/HavokManager";
import { clamp, damp, dampAngle } from "../utils/math";

export interface CameraFocus {
  position: Vector3;
  /** heading the camera should sit behind */
  yaw: number;
  speed: number;
  inVehicle: boolean;
}

/** Heading (yaw) the camera looks along, derived from its orbit angle. */
export function cameraYaw(alpha: number): number {
  return Math.atan2(-Math.cos(alpha), -Math.sin(alpha));
}

/**
 * Third-person orbit camera with drag-look, automatic recentring behind the
 * player / vehicle, wall avoidance and a cinematic title orbit.
 */
export class CameraRig {
  public readonly camera: ArcRotateCamera;
  public sensitivity = 1;
  public invertY = false;
  public mode = 0;

  private readonly target = new Vector3();
  private manual = 0;
  private currentDist = 8;
  private shake = 0;
  private readonly desired = new Vector3();
  private readonly dir = new Vector3();
  private orbit = 0;

  constructor(
    scene: Scene,
    private readonly havok: HavokManager,
  ) {
    this.camera = new ArcRotateCamera("camera", -Math.PI / 2, 1.15, 6, Vector3.Zero(), scene);
    this.camera.fov = 0.92;
    this.camera.minZ = 0.25;
    this.camera.maxZ = 1500;
    this.camera.inputs.clear();
    scene.activeCamera = this.camera;
  }

  /** Instantly frames the focus point. */
  snap(f: CameraFocus): void {
    this.target.copyFrom(f.position);
    this.camera.alpha = Math.atan2(-Math.cos(f.yaw), -Math.sin(f.yaw));
    this.camera.beta = f.inVehicle ? 1.22 : 1.2;
    this.currentDist = f.inVehicle ? 8 : 4.8;
    this.manual = 0;
  }

  addLook(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    const k = 0.0052 * this.sensitivity;
    this.camera.alpha -= dx * k;
    this.camera.beta = clamp(this.camera.beta - dy * k * (this.invertY ? -1 : 1), 0.3, 1.5);
    this.manual = 1.6;
  }

  toggleMode(): void {
    this.mode = (this.mode + 1) % 2;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  update(dt: number, f: CameraFocus): void {
    const cam = this.camera;
    this.manual = Math.max(0, this.manual - dt);

    // follow target (a little above the focus)
    const lift = f.inVehicle ? 1.1 : 1.25;
    this.target.x = damp(this.target.x, f.position.x, 14, dt);
    this.target.z = damp(this.target.z, f.position.z, 14, dt);
    this.target.y = damp(this.target.y, f.position.y + lift, 8, dt);

    // recentre behind the heading when the player is not steering the camera
    if (this.manual <= 0) {
      const want = Math.atan2(-Math.cos(f.yaw), -Math.sin(f.yaw));
      const rate = f.inVehicle ? 2.6 : f.speed > 1 ? 1.1 : 0;
      if (rate > 0) cam.alpha = dampAngle(cam.alpha, want, rate, dt);
      const restBeta = f.inVehicle ? 1.22 : 1.2;
      cam.beta = damp(cam.beta, restBeta, 0.8, dt);
    }

    // distance
    let wantDist: number;
    if (f.inVehicle) {
      wantDist = (this.mode === 0 ? 7.6 : 13) + clamp(f.speed / 30, 0, 1) * 2.2;
    } else {
      wantDist = this.mode === 0 ? 4.8 : 8;
    }

    // keep the camera out of walls
    const sb = Math.sin(cam.beta);
    this.dir.set(Math.cos(cam.alpha) * sb, Math.cos(cam.beta), Math.sin(cam.alpha) * sb);
    this.desired.copyFrom(this.target).addInPlaceFromFloats(this.dir.x * wantDist, this.dir.y * wantDist, this.dir.z * wantDist);
    const hit = this.havok.raycast(this.target, this.desired, CG.STATIC);
    const free = hit ? Math.max(1.4, hit.hitDistance - 0.35) : wantDist;
    this.currentDist = free < this.currentDist ? damp(this.currentDist, free, 30, dt) : damp(this.currentDist, free, 3, dt);
    cam.radius = this.currentDist;

    cam.fov = damp(cam.fov, 0.92 + clamp(f.speed / 55, 0, 1) * 0.22, 3, dt);

    cam.target.copyFrom(this.target);
    if (this.shake > 0.001) {
      cam.target.x += (Math.random() - 0.5) * this.shake * 0.5;
      cam.target.y += (Math.random() - 0.5) * this.shake * 0.5;
      cam.target.z += (Math.random() - 0.5) * this.shake * 0.5;
      this.shake = damp(this.shake, 0, 7, dt);
    }
  }

  /** Slow cinematic orbit used behind the title menu. */
  updateOrbit(dt: number, centre: Vector3, radius: number, height: number): void {
    const cam = this.camera;
    this.orbit += dt * 0.045;
    this.target.x = damp(this.target.x, centre.x, 2, dt);
    this.target.y = damp(this.target.y, centre.y + height, 2, dt);
    this.target.z = damp(this.target.z, centre.z, 2, dt);
    cam.alpha = this.orbit;
    cam.beta = damp(cam.beta, 1.32, 2, dt);
    cam.radius = damp(cam.radius, radius, 2, dt);
    cam.fov = damp(cam.fov, 0.85, 2, dt);
    cam.target.copyFrom(this.target);
  }

  /** Meshes that should receive camera clipping protection (kept for API symmetry). */
  static isMesh(m: AbstractMesh): boolean {
    return m.getTotalVertices() > 0;
  }
}
