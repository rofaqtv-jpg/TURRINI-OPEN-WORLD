import { Vector3 } from "@babylonjs/core";
import type { Game } from "../core/Game";
import { CG } from "../physics/HavokManager";
import { clamp } from "../utils/math";
import type { Vehicle } from "../vehicles/VehiclePhysics";

/**
 * Pursuit driver for police cruisers. Routes over the road graph until it has
 * a clear line of sight, then aims at the predicted player position.
 */
export class DriverAI {
  private readonly goal = new Vector3();
  private routeTimer = 0;
  private stuck = 0;
  private reverse = 0;
  private direct = false;

  constructor(private readonly game: Game) {}

  drive(v: Vehicle, target: Vector3, targetVel: Vector3, dt: number): void {
    this.routeTimer -= dt;
    if (this.routeTimer <= 0) {
      this.routeTimer = 0.5;
      this.plan(v, target, targetVel);
    }

    const yaw = v.yaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const dx = this.goal.x - v.position.x;
    const dz = this.goal.z - v.position.z;
    const f = dx * fx + dz * fz;
    const l = dx * fz - dz * fx;
    const dist = Math.hypot(dx, dz);
    const ang = Math.atan2(l, f);

    let steer = clamp(ang / 0.5, -1, 1);
    const top = this.direct ? 34 : 23;
    const want = Math.abs(ang) > 0.8 ? 7 : Math.abs(ang) > 0.35 ? 14 : top;
    let throttle = 0;
    let brake = 0;
    if (v.speed > want + 3) brake = 0.8;
    else if (v.speed > want) throttle = 0;
    else throttle = clamp((want - v.speed) / 6, 0.3, 1);

    // target right behind us and close: back up
    if (f < 0 && dist < 11) {
      throttle = 0;
      brake = 1;
      steer = -steer;
    }

    // unstick
    if (Math.abs(v.speed) < 0.8 && throttle > 0.4) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 2);
    if (this.stuck > 1.1) {
      this.reverse = 1.4;
      this.stuck = 0;
    }
    if (this.reverse > 0) {
      this.reverse -= dt;
      throttle = 0;
      brake = 1;
      steer = -steer;
    }

    v.input.steer = steer;
    v.input.throttle = throttle;
    v.input.brake = brake;
    v.input.handbrake = false;
  }

  private plan(v: Vehicle, target: Vector3, targetVel: Vector3): void {
    const game = this.game;
    const g = game.world.city.graph;
    const from = v.position;
    const to = new Vector3(target.x, from.y, target.z);
    this.direct = !game.havok.raycast(from, to, CG.STATIC);

    if (this.direct) {
      this.goal.set(target.x + targetVel.x * 0.6, target.y, target.z + targetVel.z * 0.6);
      return;
    }

    const a = g.nearest(from.x, from.z);
    const b = g.nearest(target.x, target.z);
    const path = g.path(a.id, b.id);
    const dA = Math.hypot(a.x - from.x, a.z - from.z);
    const node = dA < 18 && path.length > 1 ? g.nodes[path[1]] : a;
    // keep to the right-hand side of the road
    const mx = Math.sign(node.x - from.x);
    const mz = Math.sign(node.z - from.z);
    let ox = 0;
    let oz = 0;
    if (Math.abs(node.x - from.x) > Math.abs(node.z - from.z)) oz = -mx * 4;
    else ox = mz * 4;
    this.goal.set(node.x + ox, from.y, node.z + oz);
  }
}
