import { PhysicsMotionType, Quaternion, TransformNode, Vector3, type PhysicsBody } from "@babylonjs/core";
import type { Game } from "../core/Game";
import { CG } from "../physics/HavokManager";
import type { Vehicle } from "../vehicles/VehiclePhysics";
import type { InputSnapshot } from "../utils/InputManager";
import { damp, dampAngle } from "../utils/math";
import type { CharacterBlueprint } from "../utils/Types";
import { quatFromYaw } from "../utils/vec";
import { CharacterRig } from "./CharacterAnimation";

const HALF = 0.55;
const RADIUS = 0.32;
const CENTRE = HALF + RADIUS;
const WALK = 2.0;
const JOG = 4.3;
const SPRINT = 7.2;
const JUMP = 5.6;
const MASS = 75;

/**
 * On-foot character controller: a Havok capsule with locked rotation, moved by
 * setting its velocity relative to the camera. Also owns entering / leaving
 * vehicles.
 */
export class PlayerController {
  readonly node: TransformNode;
  readonly body: PhysicsBody;
  readonly rig: CharacterRig;
  vehicle: Vehicle | null = null;
  yaw = Math.PI;
  speed = 0;
  grounded = true;
  /** false while the title screen is showing */
  active = false;

  private jumpCooldown = 0;
  private stepAcc = 0;
  private readonly cur = new Vector3();
  private readonly vel = new Vector3();
  private readonly impulse = new Vector3();
  private readonly down = new Vector3();
  private readonly quat = new Quaternion();

  constructor(
    private readonly game: Game,
    bp: CharacterBlueprint,
  ) {
    this.node = new TransformNode("player", game.scene);
    this.node.rotationQuaternion = Quaternion.Identity();
    const { body } = game.havok.createCapsuleBody(
      this.node,
      HALF,
      RADIUS,
      PhysicsMotionType.DYNAMIC,
      CG.PLAYER,
      CG.STATIC | CG.VEHICLE | CG.TRAFFIC | CG.PED | CG.PROP,
    );
    this.body = body;
    body.setMassProperties({ mass: MASS, inertia: Vector3.Zero() });
    body.setLinearDamping(0.05);
    body.setAngularDamping(1);
    game.collisions.register(body, { kind: "player", ref: this });

    this.rig = new CharacterRig(game.scene, bp);
    for (const m of this.rig.shadowCasters) game.world.addShadowCaster(m);
  }

  get position(): Vector3 {
    return this.vehicle ? this.vehicle.position : this.node.position;
  }

  get inVehicle(): boolean {
    return this.vehicle !== null;
  }

  setActive(on: boolean): void {
    this.active = on;
    this.rig.setVisible(on);
  }

  teleport(x: number, z: number, yaw: number): void {
    if (this.vehicle) this.exit();
    const y = this.game.world.city.groundHeight(x, z) + CENTRE + 0.05;
    quatFromYaw(yaw, this.quat);
    this.game.havok.teleport(this.body, this.node, new Vector3(x, y, z), this.quat);
    this.yaw = yaw;
    this.speed = 0;
  }

  /** Called before every fixed physics step. */
  prePhysics(h: number, input: InputSnapshot | null, camYaw: number): void {
    if (this.vehicle) return;
    const body = this.body;
    const cur = this.cur;
    body.getLinearVelocityToRef(cur);
    const vel = this.vel;
    vel.copyFrom(cur);

    this.down.copyFrom(this.node.position);
    this.down.y -= CENTRE + 0.25;
    const hit = this.game.havok.raycast(this.node.position, this.down, CG.STATIC | CG.VEHICLE);
    this.grounded = !!hit && cur.y < 2.5;

    let mx = 0;
    let mz = 0;
    let target = 0;
    if (input && this.active) {
      const mag = Math.hypot(input.moveX, input.moveY);
      if (mag > 0.05) {
        const fx = Math.sin(camYaw);
        const fz = Math.cos(camYaw);
        mx = fx * input.moveY + fz * input.moveX;
        mz = fz * input.moveY - fx * input.moveX;
        const l = Math.hypot(mx, mz) || 1;
        mx /= l;
        mz /= l;
        const analog = Math.min(1, mag);
        target = (input.sprint ? SPRINT : analog < 0.55 ? WALK : JOG) * (0.45 + 0.55 * analog);
        this.yaw = dampAngle(this.yaw, Math.atan2(mx, mz), 12, h);
      }
    }
    const accel = this.grounded ? 16 : 3;
    vel.x = damp(cur.x, mx * target, accel, h);
    vel.z = damp(cur.z, mz * target, accel, h);

    this.jumpCooldown -= h;
    if (input && this.active && input.jump && this.grounded && this.jumpCooldown <= 0) {
      vel.y = JUMP;
      this.grounded = false;
      this.jumpCooldown = 0.4;
    }

    // Drive the capsule with an impulse (J = m * dv): unlike setLinearVelocity this
    // also wakes the body up, so a resting character never gets stuck asleep.
    this.impulse.set((vel.x - cur.x) * MASS, (vel.y - cur.y) * MASS, (vel.z - cur.z) * MASS);
    body.applyImpulse(this.impulse, this.node.position);
    this.speed = Math.hypot(vel.x, vel.z);
  }

  /** Called once per rendered frame. */
  postPhysics(dt: number): void {
    if (this.vehicle) return;
    const p = this.node.position;
    this.rig.root.position.set(p.x, p.y - CENTRE, p.z);
    this.rig.root.rotation.y = this.yaw;
    this.rig.update(dt, this.speed, !this.grounded);
    if (this.grounded && this.speed > 1) {
      this.stepAcc += this.speed * dt;
      if (this.stepAcc > (this.speed > 5 ? 1.5 : 0.85)) {
        this.stepAcc = 0;
        this.game.audio.play("step", { volume: 0.22, rate: 0.9 + Math.random() * 0.25 });
      }
    }
    if (p.y < -30) {
      const s = this.game.world.city.pois["spawn"];
      this.teleport(s.x, s.z, s.yaw);
    }
  }

  tryEnter(): boolean {
    if (this.vehicle) return false;
    const v = this.game.vehicles.nearest(this.node.position, 4.8);
    if (!v) return false;
    this.enter(v);
    return true;
  }

  enter(v: Vehicle): void {
    const game = this.game;
    const wasTraffic = game.world.traffic.isTraffic(v);
    if (wasTraffic) game.world.traffic.release(v);
    if (v.kinematic) {
      const yaw = v.yaw;
      v.setKinematic(false, new Vector3(Math.sin(yaw) * v.speed, 0, Math.cos(yaw) * v.speed));
    }
    v.mode = "player";
    v.occupied = true;
    v.engineOn = v.alive;
    v.input.handbrake = false;
    this.vehicle = v;
    this.rig.setVisible(false);
    this.body.setGravityFactor(0);
    game.havok.teleport(this.body, this.node, new Vector3(0, -80, 0));
    this.speed = 0;
    game.vehicles.setCurrent(v);
    game.audio.play("door", { volume: 0.6 });
    if (wasTraffic) game.police.report("carjack");
  }

  exit(): boolean {
    const v = this.vehicle;
    if (!v) return false;
    const game = this.game;
    const yaw = v.yaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = fz;
    const rz = -fx;
    const w = v.bp.box.width / 2 + 0.95;
    const l = v.bp.box.length / 2 + 1.1;
    const candidates: [number, number][] = [
      [-w, 0],
      [w, 0],
      [0, -l],
      [0, l],
    ];
    let spot = v.position.clone();
    for (const [lx, lz] of candidates) {
      const to = new Vector3(v.position.x + rx * lx + fx * lz, v.position.y, v.position.z + rz * lx + fz * lz);
      if (!game.havok.raycast(v.position, to, CG.STATIC)) {
        spot = to;
        break;
      }
    }
    const ground = game.world.city.groundHeight(spot.x, spot.z);
    this.body.setGravityFactor(1);
    quatFromYaw(yaw, this.quat);
    game.havok.teleport(this.body, this.node, new Vector3(spot.x, Math.max(ground + CENTRE + 0.06, spot.y), spot.z), this.quat);
    this.yaw = yaw;
    this.vehicle = null;
    this.rig.setVisible(true);
    v.occupied = false;
    v.mode = "abandoned";
    v.engineOn = false;
    game.vehicles.controller.release(v);
    game.vehicles.setCurrent(null);
    game.audio.play("door", { volume: 0.6 });
    return true;
  }
}
