import { Color4, Vector3 } from "@babylonjs/core";
import type { Game } from "../core/Game";
import { approach, dampAngle, lerp, RNG } from "../utils/math";
import type { Vehicle } from "../vehicles/VehiclePhysics";
import type { Lane, RoadNode } from "../ai/RoadGraph";

export type SignalState = "green" | "yellow" | "red";

const PHASES: { ns: SignalState; ew: SignalState; t: number }[] = [
  { ns: "green", ew: "red", t: 11 },
  { ns: "yellow", ew: "red", t: 2.5 },
  { ns: "red", ew: "red", t: 1.2 },
  { ns: "red", ew: "green", t: 11 },
  { ns: "red", ew: "yellow", t: 2.5 },
  { ns: "red", ew: "red", t: 1.2 },
];

const ON: Record<"red" | "yellow" | "green", Color4> = {
  red: new Color4(1, 0.14, 0.08, 1),
  yellow: new Color4(1, 0.74, 0.1, 1),
  green: new Color4(0.16, 1, 0.38, 1),
};
const OFF: Record<"red" | "yellow" | "green", Color4> = {
  red: new Color4(0.2, 0.03, 0.02, 1),
  yellow: new Color4(0.2, 0.14, 0.02, 1),
  green: new Color4(0.02, 0.18, 0.06, 1),
};

interface Point {
  x: number;
  z: number;
}

interface TrafficCar {
  vehicle: Vehicle;
  from: RoadNode;
  to: RoadNode;
  after: RoadNode;
  lane: Lane;
  path: Point[];
  /** waypoints left on the current turn curve */
  turnLeft: number;
  /** true when the manoeuvre at the end of the lane is a turn */
  turnAhead: boolean;
  cruise: number;
  turnSpeed: number;
  speed: number;
  x: number;
  z: number;
  yaw: number;
  state: "drive" | "crashed";
  timer: number;
}

/**
 * AI traffic: cars follow the lane graph, obey the signals, keep their
 * distance and drive as kinematic bodies until something hits them.
 */
export class TrafficSystem {
  readonly cars: TrafficCar[] = [];
  desired = 14;

  private readonly rng = new RNG(4242);
  private phaseIndex = 0;
  private phaseTime = 0;
  private spawnTimer = 0;

  constructor(private readonly game: Game) {}

  spawnInitial(): void {
    for (let i = 0; i < this.desired; i++) this.spawn(true);
    this.applySignals();
  }

  signal(axis: "ns" | "ew"): SignalState {
    return PHASES[this.phaseIndex][axis];
  }

  update(dt: number): void {
    this.updateSignals(dt);
    const playing = this.game.state === "playing";
    const pp = this.game.player.position;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.5;
      if (this.cars.length < this.desired) this.spawn(false);
    }

    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      const v = c.vehicle;
      const dPlayer = Math.hypot(c.x - pp.x, c.z - pp.z);

      if (c.state === "crashed") {
        c.timer += dt;
        if (c.timer > 4 && dPlayer > (playing ? 75 : 30)) this.recycle(i);
        continue;
      }
      if (playing && dPlayer > 250) {
        this.recycle(i);
        continue;
      }

      if (c.path.length === 0) this.advance(c);
      let wp = c.path[0];
      let dx = wp.x - c.x;
      let dz = wp.z - c.z;
      let dist = Math.hypot(dx, dz);
      if (dist < 1.3) {
        c.path.shift();
        if (c.turnLeft > 0) c.turnLeft--;
        if (c.path.length === 0) {
          this.advance(c);
          wp = c.path[0];
          dx = wp.x - c.x;
          dz = wp.z - c.z;
          dist = Math.hypot(dx, dz);
        }
      }

      const heading = Math.atan2(dx, dz);
      c.yaw = dampAngle(c.yaw, heading, 7, dt);

      let vmax = c.turnLeft > 0 ? c.turnSpeed : c.cruise;
      if (c.turnLeft === 0 && c.turnAhead && dist < 17) {
        vmax = Math.min(vmax, lerp(c.turnSpeed, c.cruise, Math.max(0, (dist - 3) / 14)));
      }
      if (c.turnLeft === 0 && dist < 19) {
        const sig = this.signal(Math.abs(c.lane.dz) > 0.5 ? "ns" : "ew");
        if (sig !== "green" && (sig === "red" || dist > 7)) {
          vmax = Math.min(vmax, Math.max(0, (dist - 6) * 1.1));
        }
      }
      const look = Math.max(9, c.speed * 1.7);
      const block = this.blockedAhead(c, look);
      if (block < Infinity) vmax = Math.min(vmax, Math.max(0, (block - 5.5) * 1.3));

      c.speed = approach(c.speed, vmax, (vmax < c.speed ? 10 : 3.2) * dt);
      c.x += Math.sin(c.yaw) * c.speed * dt;
      c.z += Math.cos(c.yaw) * c.speed * dt;
      v.setKinematicPose(c.x, v.bp.box.y, c.z, c.yaw);
      v.speed = c.speed;
      v.braking = vmax < c.speed - 0.6;
      for (const w of v.wheels) w.spin += (c.speed / w.radius) * dt;
    }
  }

  /** Distance to the nearest obstacle in front of the car (Infinity when clear). */
  private blockedAhead(c: TrafficCar, look: number): number {
    const fx = Math.sin(c.yaw);
    const fz = Math.cos(c.yaw);
    let min = Infinity;
    const test = (ox: number, oz: number, r: number): void => {
      const dx = ox - c.x;
      const dz = oz - c.z;
      const f = dx * fx + dz * fz;
      if (f < 0.5 || f > look) return;
      const l = dx * fz - dz * fx;
      if (Math.abs(l) > 2.1 + r) return;
      const d = f - r;
      if (d < min) min = d;
    };
    for (const v of this.game.vehicles.vehicles) {
      if (v === c.vehicle) continue;
      const p = v.position;
      test(p.x, p.z, 2.2);
    }
    if (this.game.player.active && !this.game.player.inVehicle) {
      const p = this.game.player.position;
      test(p.x, p.z, 0.6);
    }
    for (const p of this.game.world.peds.peds) {
      if (p.state === "ragdoll") continue;
      test(p.x, p.z, 0.5);
    }
    return min;
  }

  /** Reached the end of the lane: follow the pre-selected manoeuvre. */
  private advance(c: TrafficCar): void {
    const g = this.game.world.city.graph;
    const next = c.after;
    const dx2 = Math.sign(next.x - c.to.x);
    const dz2 = Math.sign(next.z - c.to.z);
    const cross = c.lane.dx * dz2 - c.lane.dz * dx2;
    const laneIdx = cross < 0 ? 1 : cross > 0 ? 0 : c.lane.off > 4 ? 1 : 0;
    const lane2 = g.lane(c.to, next, laneIdx);
    const p1: Point = { x: c.lane.x1, z: c.lane.z1 };
    const q0: Point = { x: lane2.x0, z: lane2.z0 };
    const path: Point[] = [];
    if (cross === 0) {
      path.push(q0);
      c.turnLeft = 0;
    } else {
      const a = (q0.x - p1.x) * c.lane.dx + (q0.z - p1.z) * c.lane.dz;
      const kx = p1.x + c.lane.dx * a;
      const kz = p1.z + c.lane.dz * a;
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        const u = 1 - t;
        path.push({ x: u * u * p1.x + 2 * u * t * kx + t * t * q0.x, z: u * u * p1.z + 2 * u * t * kz + t * t * q0.z });
      }
      c.turnLeft = 6;
      c.turnSpeed = cross < 0 ? 5 : 6.5;
    }
    path.push({ x: lane2.x1, z: lane2.z1 });
    c.from = c.to;
    c.to = next;
    c.lane = lane2;
    c.path = path;
    const after = this.chooseNext(c.from, c.to);
    c.after = after.node;
    c.turnAhead = after.turn;
  }

  private chooseNext(from: RoadNode, to: RoadNode): { node: RoadNode; turn: boolean } {
    const g = this.game.world.city.graph;
    const dx = Math.sign(to.x - from.x);
    const dz = Math.sign(to.z - from.z);
    const options = to.links.filter((id) => id !== from.id);
    const straight = options.find((id) => {
      const n = g.nodes[id];
      return Math.sign(n.x - to.x) === dx && Math.sign(n.z - to.z) === dz;
    });
    if (straight && this.rng.chance(0.58)) return { node: g.nodes[straight], turn: false };
    const node = g.nodes[this.rng.pick(options)];
    const dx2 = Math.sign(node.x - to.x);
    const dz2 = Math.sign(node.z - to.z);
    return { node, turn: dx * dz2 - dz * dx2 !== 0 };
  }

  private spawn(initial: boolean): void {
    const game = this.game;
    const g = game.world.city.graph;
    const pp = game.player.position;
    for (let tries = 0; tries < 30; tries++) {
      const from = this.rng.pick(g.nodes);
      const to = g.nodes[this.rng.pick(from.links)];
      const lane = g.lane(from, to, this.rng.int(0, 1));
      const t = initial ? this.rng.range(0.05, 0.9) : this.rng.range(0.05, 0.35);
      const x = lerp(lane.x0, lane.x1, t);
      const z = lerp(lane.z0, lane.z1, t);
      const dp = Math.hypot(x - pp.x, z - pp.z);
      if (dp < (initial ? 22 : 75) || dp > 235) continue;
      if (this.cars.some((o) => Math.hypot(o.x - x, o.z - z) < 17)) continue;
      const ids = ["sedan", "sedan", "compact", "compact", "suv", "pickup", "van", "truck", "taxi", "taxi", "sport"];
      const id = this.rng.pick(ids);
      const vehicle = game.vehicles.spawn(id, x, z, Math.atan2(lane.dx, lane.dz), "traffic");
      if (!vehicle) return;
      vehicle.setKinematic(true);
      vehicle.engineOn = true;
      const after = this.chooseNext(from, to);
      this.cars.push({
        vehicle,
        from,
        to,
        after: after.node,
        lane,
        path: [{ x: lane.x1, z: lane.z1 }],
        turnLeft: 0,
        turnAhead: after.turn,
        cruise: this.rng.range(9.5, 13.5),
        turnSpeed: 5.5,
        speed: initial ? 8 : 0,
        x,
        z,
        yaw: Math.atan2(lane.dx, lane.dz),
        state: "drive",
        timer: 0,
      });
      return;
    }
  }

  private recycle(index: number): void {
    const c = this.cars[index];
    this.cars.splice(index, 1);
    this.game.vehicles.remove(c.vehicle);
  }

  /** A vehicle hit this traffic car: hand it over to the physics engine. */
  crash(vehicle: Vehicle, velocity: Vector3): void {
    const c = this.cars.find((k) => k.vehicle === vehicle);
    if (!c || c.state === "crashed") return;
    c.state = "crashed";
    c.timer = 0;
    vehicle.setKinematic(false, velocity);
    vehicle.mode = "abandoned";
    vehicle.engineOn = false;
    vehicle.input.throttle = 0;
    vehicle.input.brake = 0;
    vehicle.input.steer = 0;
    vehicle.input.handbrake = true;
  }

  /** The player took this car: it leaves the traffic system. */
  release(vehicle: Vehicle): void {
    const i = this.cars.findIndex((k) => k.vehicle === vehicle);
    if (i >= 0) this.cars.splice(i, 1);
  }

  isTraffic(vehicle: Vehicle): boolean {
    return this.cars.some((k) => k.vehicle === vehicle);
  }

  private updateSignals(dt: number): void {
    this.phaseTime += dt;
    const p = PHASES[this.phaseIndex];
    if (this.phaseTime >= p.t) {
      this.phaseTime -= p.t;
      this.phaseIndex = (this.phaseIndex + 1) % PHASES.length;
      this.applySignals();
    }
  }

  private applySignals(): void {
    const p = PHASES[this.phaseIndex];
    const lamps = this.game.world.city.signalLamps;
    for (const group of [lamps.ns, lamps.ew]) {
      const state = group === lamps.ns ? p.ns : p.ew;
      for (const lamp of group) {
        lamp.red.instancedBuffers.color = state === "red" ? ON.red : OFF.red;
        lamp.yellow.instancedBuffers.color = state === "yellow" ? ON.yellow : OFF.yellow;
        lamp.green.instancedBuffers.color = state === "green" ? ON.green : OFF.green;
      }
    }
  }
}
