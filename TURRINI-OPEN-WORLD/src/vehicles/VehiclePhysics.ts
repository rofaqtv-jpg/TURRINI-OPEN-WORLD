import {
  PhysicsMotionType,
  Quaternion,
  TransformNode,
  Vector3,
  type PhysicsBody,
  type PhysicsShapeBox,
  type Scene,
} from "@babylonjs/core";
import type { Collidable, CollisionSystem } from "../physics/CollisionSystem";
import { CG, type HavokManager } from "../physics/HavokManager";
import { VehicleSuspension, type Wheel } from "../physics/VehicleSuspension";
import { approach, clamp, damp, DEG } from "../utils/math";
import type { VehicleBlueprint } from "../utils/Types";
import { basisFromQuat, quatFromYaw, yawFromQuat } from "../utils/vec";
import type { VehicleVisual } from "./VehicleFactory";

export type VehicleMode = "parked" | "player" | "traffic" | "police" | "abandoned";

export interface VehicleInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

export interface VehicleImpact {
  speed: number;
  other: Collidable | undefined;
  time: number;
}

const ROLL_RESIST = 14; // N per (m/s) per wheel
const LATERAL_STIFFNESS = 0.8;
const ROLL_INFLUENCE = 0.78;
const DRAG = 0.45;
const DOWNFORCE = 1.0;

let nextId = 1;

/**
 * A drivable car: Havok rigid body + four raycast wheels.
 * The same class is used for parked cars, the player's car, police cruisers and
 * (in kinematic mode) the AI traffic.
 */
export class Vehicle {
  public readonly id = nextId++;
  public readonly root: TransformNode;
  public readonly body: PhysicsBody;
  public readonly shape: PhysicsShapeBox;
  public readonly wheels: Wheel[];
  public readonly suspension: VehicleSuspension;
  public readonly input: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };

  public mode: VehicleMode = "parked";
  public steerAngle = 0;
  /** signed speed along the forward axis, m/s */
  public speed = 0;
  public health = 100;
  public engineOn = false;
  public lightsOn = false;
  public sirenOn = false;
  public horn = false;
  public braking = false;
  public slip = 0;
  public grounded = 0;
  public kinematic = false;
  public occupied = false;
  public impact: VehicleImpact | null = null;
  public readonly colorIndex: number;
  /** set by the traffic AI / police AI, free for gameplay code */
  public ai: unknown = null;

  private readonly right = new Vector3(1, 0, 0);
  private readonly up = new Vector3(0, 1, 0);
  private readonly fwd = new Vector3(0, 0, 1);
  private readonly lin = new Vector3();
  private readonly ang = new Vector3();
  private readonly com = new Vector3();
  private readonly impulse = new Vector3();
  private readonly point = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly comOffset: number;
  private readonly restLength: number;
  private flipTimer = 0;
  private blink = 0;

  constructor(
    scene: Scene,
    private readonly havok: HavokManager,
    collisions: CollisionSystem,
    public readonly bp: VehicleBlueprint,
    public readonly visual: VehicleVisual,
    colorIndex: number,
  ) {
    this.colorIndex = colorIndex;
    this.root = new TransformNode(`vehicle-${bp.id}-${this.id}`, scene);
    this.root.rotationQuaternion = Quaternion.Identity();
    for (const m of [visual.paint, visual.detail, visual.lights, visual.brake, visual.barRed, visual.barBlue, ...visual.wheels]) {
      if (m) m.parent = this.root;
    }

    const { body, shape } = havok.createBoxBody(
      this.root,
      new Vector3(bp.box.width, bp.box.height, bp.box.length),
      PhysicsMotionType.DYNAMIC,
      CG.VEHICLE,
      CG.ALL,
      0.3,
      0.12,
    );
    this.body = body;
    this.shape = shape;
    body.setLinearDamping(0.02);
    body.setAngularDamping(0.45);

    const spec = bp.physics;
    const s = spec.suspension;
    const share = spec.mass / 4;
    const k = (2 * Math.PI * s.frequency) ** 2 * share;
    const c = 2 * s.damping * Math.sqrt(k * share);
    const staticComp = (share * havok.gravity) / k;
    this.restLength = s.rest - staticComp;
    this.comOffset = spec.comY - bp.box.y;

    const drive = spec.drive;
    this.wheels = bp.wheels.map((w, i) => {
      const front = w.z > 0;
      const wheel: Wheel = {
        local: new Vector3(w.x, w.radius + this.restLength - bp.box.y, w.z),
        radius: w.radius,
        width: w.width,
        front,
        left: w.x < 0,
        driven: drive === "awd" || (drive === "fwd" ? front : !front),
        length: this.restLength,
        grounded: false,
        load: 0,
        steer: 0,
        spin: 0,
        slip: 0,
        hitPoint: new Vector3(),
        hitNormal: new Vector3(0, 1, 0),
        velocity: new Vector3(),
        node: visual.wheels[i] ?? null,
      };
      return wheel;
    });

    this.suspension = new VehicleSuspension(
      havok,
      body,
      this.root,
      this.wheels,
      { stiffness: k, damping: c, rest: s.rest, travel: s.travel },
      spec.mass * havok.gravity * 1.6,
    );
    this.applyMassProperties();

    collisions.register(body, {
      kind: "vehicle",
      ref: this,
      onCollision: (other, otherBody) => this.handleCollision(other, otherBody),
    });
  }

  private applyMassProperties(): void {
    const m = this.bp.physics.mass;
    const { width: w, height: h, length: l } = this.bp.box;
    this.body.setMassProperties({
      mass: m,
      centerOfMass: new Vector3(0, this.comOffset, 0),
      inertia: new Vector3((m / 12) * (h * h + l * l), (m / 12) * (w * w + l * l), (m / 12) * (w * w + h * h)),
      inertiaOrientation: Quaternion.Identity(),
    });
  }

  private handleCollision(other: Collidable | undefined, otherBody: PhysicsBody): void {
    const a = this.body.getLinearVelocity();
    const b = otherBody.getLinearVelocity();
    const speed = Vector3.Distance(a, b);
    if (!this.impact || speed > this.impact.speed) {
      this.impact = { speed, other, time: performance.now() / 1000 };
    }
  }

  get position(): Vector3 {
    return this.root.position;
  }

  get yaw(): number {
    return yawFromQuat(this.root.rotationQuaternion!);
  }

  get forward(): Vector3 {
    return this.fwd;
  }

  get speedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  get alive(): boolean {
    return this.health > 0;
  }

  /** Places the car at rest on the ground. */
  place(x: number, z: number, yaw: number, y?: number): void {
    quatFromYaw(yaw, this.tmpQuat);
    this.havok.teleport(this.body, this.root, new Vector3(x, (y ?? this.bp.box.y) + 0.04, z), this.tmpQuat);
    this.steerAngle = 0;
    this.speed = 0;
  }

  /** Switches between AI-driven kinematic motion and full physics. */
  setKinematic(on: boolean, velocity?: Vector3): void {
    if (on === this.kinematic) return;
    this.kinematic = on;
    if (on) {
      this.body.setMotionType(PhysicsMotionType.ANIMATED);
    } else {
      this.body.setMotionType(PhysicsMotionType.DYNAMIC);
      this.applyMassProperties();
      this.body.setLinearVelocity(velocity ?? Vector3.Zero());
    }
  }

  setKinematicPose(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    quatFromYaw(yaw, this.root.rotationQuaternion!);
    this.body.setTargetTransform(this.root.position, this.root.rotationQuaternion!);
  }

  /** Puts the car back on its wheels at the current location. */
  resetUpright(): void {
    const p = this.root.position;
    this.place(p.x, p.z, this.yaw, p.y + 0.6);
    this.flipTimer = 0;
  }

  /** Called before every fixed physics step. */
  prePhysics(dt: number): void {
    if (this.kinematic) return;
    const root = this.root;
    const body = this.body;
    basisFromQuat(root.rotationQuaternion!, this.right, this.up, this.fwd);
    const up = this.up;
    const fwd = this.fwd;
    const right = this.right;
    body.getLinearVelocityToRef(this.lin);
    body.getAngularVelocityToRef(this.ang);
    this.com.set(
      root.position.x + up.x * this.comOffset,
      root.position.y + up.y * this.comOffset,
      root.position.z + up.z * this.comOffset,
    );

    const spec = this.bp.physics;
    const inp = this.input;
    const vF = Vector3.Dot(this.lin, fwd);
    const alive = this.health > 0 && this.engineOn;

    // ---- controls -> drive / brake forces
    let drive = 0;
    let brake = 0;
    if (inp.throttle > 0 && alive) {
      if (vF < -1.5) {
        brake = inp.throttle * spec.brakeForce;
      } else {
        const k = 1 - (vF / spec.maxSpeed) ** 2;
        if (k > 0) drive = inp.throttle * spec.engineForce * k;
      }
    }
    if (inp.brake > 0) {
      if (vF > 1.5) {
        brake = Math.max(brake, inp.brake * spec.brakeForce);
      } else if (alive) {
        const k = 1 - Math.max(0, -vF) / (spec.maxSpeed * 0.3);
        if (k > 0) drive = -inp.brake * spec.engineForce * 0.6 * k;
      }
    }
    if (!alive) brake = Math.max(brake, spec.brakeForce * 0.06);

    // Speed-sensitive steering.
// Strong steering at low speed and reduced steering at high speed.
const speed = Math.abs(vF);

const steeringReduction = clamp(
  1 - speed * 0.012,
  0.48,
  1
);

const maxSteer =
  spec.maxSteer * DEG * steeringReduction;

const steerInput = clamp(inp.steer, -1, 1);

const target = steerInput * maxSteer;

// Faster response when turning, smooth return to center.
const steeringResponse =
  Math.abs(target) > Math.abs(this.steerAngle) ? 5.5 : 7.5;

this.steerAngle = approach(
  this.steerAngle,
  target,
  steeringResponse * dt
);
    // ---- suspension
    this.suspension.step(dt, this.com, this.lin, this.ang, up);
    this.grounded = this.suspension.groundedCount;

    // ---- tyres
    const share = spec.mass / 4;
    let driven = 0;
    for (const w of this.wheels) if (w.driven) driven++;
    const drivePer = driven ? drive / driven : 0;
    const brakePer = brake / 4;
    let maxSlip = 0;
    for (const w of this.wheels) {
      w.steer = w.front ? this.steerAngle : 0;
      if (!w.grounded) {
        w.slip = 0;
        w.spin += (vF / w.radius) * dt;
        continue;
      }
      const cs = Math.cos(w.steer);
      const sn = Math.sin(w.steer);
      const n = w.hitNormal;
      let fx = fwd.x * cs + right.x * sn;
      let fy = fwd.y * cs + right.y * sn;
      let fz = fwd.z * cs + right.z * sn;
      const d = fx * n.x + fy * n.y + fz * n.z;
      fx -= n.x * d;
      fy -= n.y * d;
      fz -= n.z * d;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      // wheel right = n x forward
      const rx = n.y * fz - n.z * fy;
      const ry = n.z * fx - n.x * fz;
      const rz = n.x * fy - n.y * fx;
      const vel = w.velocity;
      const vLong = vel.x * fx + vel.y * fy + vel.z * fz;
      const vLat = vel.x * rx + vel.y * ry + vel.z * rz;

      const hb = inp.handbrake && !w.front;
      const maxImp = w.load * spec.grip * (hb ? 0.55 : 1) * dt;

      let lat = -vLat * share * LATERAL_STIFFNESS;
      const latOver = Math.abs(lat) > maxImp;
      lat = clamp(lat, -maxImp, maxImp);

      let long = (w.driven ? drivePer : 0) * dt - vLong * ROLL_RESIST * dt;
      const brakeF = brakePer + (hb ? spec.brakeForce * 0.6 : 0);
      if (brakeF > 0) long -= Math.sign(vLong) * Math.min(brakeF * dt, Math.abs(vLong) * share);
      const longOver = Math.abs(long) > maxImp;
      long = clamp(long, -maxImp, maxImp);

      const total = Math.hypot(lat, long);
      const limit = maxImp * 1.1;
      if (total > limit) {
        const s = limit / total;
        lat *= s;
        long *= s;
      }

      // apply close to the centre-of-mass height to keep body roll in check
      const lift = (this.com.y - w.hitPoint.y) * ROLL_INFLUENCE;
      this.impulse.set(rx * lat + fx * long, ry * lat + fy * long, rz * lat + fz * long);
      this.point.set(w.hitPoint.x + up.x * lift, w.hitPoint.y + up.y * lift, w.hitPoint.z + up.z * lift);
      body.applyImpulse(this.impulse, this.point);

      const slip = Math.max(
        latOver ? Math.abs(vLat) / 5 : 0,
        longOver ? 0.6 + Math.abs(vLong) / 14 : 0,
        hb && Math.abs(vLong) > 4 ? 1 : 0,
        Math.abs(vLat) > 3.5 ? Math.abs(vLat) / 9 : 0,
      );
      w.slip = slip;
      if (slip > maxSlip) maxSlip = slip;
      w.spin += ((longOver ? vLong * 1.6 : vLong) / w.radius) * dt;
    }
    this.slip = damp(this.slip, maxSlip, 10, dt);
    this.speed = vF;
    this.braking = (brake > 0 && Math.abs(vF) > 0.5) || inp.handbrake;

    // ---- aerodynamic drag + downforce
    const sp = this.lin.length();
    if (sp > 0.5) {
      this.impulse.copyFrom(this.lin).scaleInPlace(-DRAG * sp * dt);
      body.applyImpulse(this.impulse, this.com);
    }
    if (this.grounded > 1) {
      this.impulse.copyFrom(up).scaleInPlace(-DOWNFORCE * vF * vF * dt);
      body.applyImpulse(this.impulse, this.com);
    }

    // ---- flip recovery
    if (up.y < 0.3 && Math.abs(vF) < 2.5) {
      this.flipTimer += dt;
      if (this.flipTimer > 2.2) this.resetUpright();
    } else {
      this.flipTimer = 0;
    }
  }

  /** Called once per rendered frame. */
  postPhysics(dt: number): void {
    for (const w of this.wheels) {
      const node = w.node;
      if (!node) continue;
      const targetY = w.local.y - w.length;
      node.position.y = this.kinematic ? targetY : damp(node.position.y, targetY, 28, dt);
      if (node.rotationQuaternion) {
        Quaternion.RotationYawPitchRollToRef(w.steer, w.spin, 0, node.rotationQuaternion);
      }
    }
    this.visual.lights.isVisible = this.lightsOn;
    this.visual.brake.isVisible = this.braking;
    if (this.visual.barRed && this.visual.barBlue) {
      this.blink += dt;
      const phase = Math.floor(this.blink / 0.16) % 2 === 0;
      this.visual.barRed.isVisible = this.sirenOn && phase;
      this.visual.barBlue.isVisible = this.sirenOn && !phase;
    }
  }

  dispose(): void {
    this.body.dispose();
    this.shape.dispose();
    for (const m of [this.visual.paint, this.visual.detail, this.visual.lights, this.visual.brake, this.visual.barRed, this.visual.barBlue]) {
      m?.dispose();
    }
    for (const w of this.visual.wheels) w.dispose();
    this.root.dispose();
  }
}
