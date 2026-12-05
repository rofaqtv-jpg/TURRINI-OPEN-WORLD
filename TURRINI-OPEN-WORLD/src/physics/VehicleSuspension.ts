import { Vector3, type Matrix, type PhysicsBody, type TransformNode } from "@babylonjs/core";
import { clamp } from "../utils/math";
import { CG, type HavokManager } from "./HavokManager";

/** A single wheel with its raycast suspension state. */
export interface Wheel {
  /** suspension attachment point in chassis space */
  local: Vector3;
  radius: number;
  width: number;
  front: boolean;
  left: boolean;
  driven: boolean;
  /** current suspension length (attachment point -> wheel centre) */
  length: number;
  grounded: boolean;
  /** normal force in newtons */
  load: number;
  steer: number;
  spin: number;
  slip: number;
  hitPoint: Vector3;
  hitNormal: Vector3;
  /** chassis velocity at the contact point */
  velocity: Vector3;
  /** visual wheel node */
  node: TransformNode | null;
}

export interface SuspensionTuning {
  stiffness: number;
  damping: number;
  /** free length of the spring */
  rest: number;
  /** maximum compression */
  travel: number;
}

/**
 * Raycast suspension: one ray per wheel, spring + damper force applied at the
 * contact point. Tyre (friction) forces are handled by VehiclePhysics.
 */
export class VehicleSuspension {
  public groundedCount = 0;

  private readonly origin = new Vector3();
  private readonly end = new Vector3();
  private readonly arm = new Vector3();
  private readonly impulse = new Vector3();

  constructor(
    private readonly havok: HavokManager,
    private readonly body: PhysicsBody,
    private readonly root: TransformNode,
    readonly wheels: Wheel[],
    private readonly tuning: SuspensionTuning,
    private readonly maxLoad: number,
  ) {}

  step(dt: number, com: Vector3, linVel: Vector3, angVel: Vector3, up: Vector3): void {
    const { rest, travel, stiffness, damping } = this.tuning;
    this.root.computeWorldMatrix(true);
    const world = this.root.getWorldMatrix();
    let grounded = 0;
    for (const w of this.wheels) {
      Vector3.TransformCoordinatesToRef(w.local, world, this.origin);
      const rayLen = rest + w.radius;
      this.end.set(this.origin.x - up.x * rayLen, this.origin.y - up.y * rayLen, this.origin.z - up.z * rayLen);
      const hit = this.havok.raycast(this.origin, this.end, CG.STATIC, this.body);
      if (hit && hit.hitDistance <= rayLen) {
        const len = clamp(hit.hitDistance - w.radius, rest - travel, rest);
        w.grounded = true;
        w.length = len;
        w.hitPoint.copyFrom(hit.hitPointWorld);
        w.hitNormal.copyFrom(hit.hitNormalWorld);
        // velocity of the chassis at the contact point: v + w x r
        this.arm.copyFrom(w.hitPoint).subtractInPlace(com);
        Vector3.CrossToRef(angVel, this.arm, w.velocity);
        w.velocity.addInPlace(linVel);
        const vn = Vector3.Dot(w.velocity, w.hitNormal);
        const force = clamp(stiffness * (rest - len) - damping * vn, 0, this.maxLoad);
        w.load = force;
        grounded++;
        this.impulse.copyFrom(w.hitNormal).scaleInPlace(force * dt);
        this.body.applyImpulse(this.impulse, w.hitPoint);
      } else {
        w.grounded = false;
        w.length = rest;
        w.load = 0;
      }
    }
    this.groundedCount = grounded;
  }
}
