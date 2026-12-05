import { Vector3 } from "@babylonjs/core";
import { DriverAI } from "../ai/DriverAI";
import type { Game } from "../core/Game";
import { RNG } from "../utils/math";
import type { Vehicle } from "../vehicles/VehiclePhysics";
import { WantedLevel, type Crime } from "./WantedLevel";

interface PoliceUnit {
  vehicle: Vehicle;
  ai: DriverAI;
  idle: number;
}

/**
 * Spawns and commands police cruisers, tracks the wanted level and handles
 * arrests.
 */
export class PoliceSystem {
  readonly wanted = new WantedLevel();
  readonly units: PoliceUnit[] = [];

  private readonly rng = new RNG(911);
  private readonly target = new Vector3();
  private readonly targetVel = new Vector3();
  private spawnTimer = 0;
  private bustTimer = 0;
  private speedTimer = 0;

  constructor(private readonly game: Game) {}

  report(crime: Crime): void {
    const before = this.wanted.stars;
    this.wanted.report(crime);
    if (this.wanted.stars > before) {
      this.game.hud.toast(`Wanted level ${"★".repeat(this.wanted.stars)}`, "warn");
      this.game.audio.play("pickup", { volume: 0.4, rate: 0.6 });
    }
  }

  clear(): void {
    this.wanted.clear();
    this.bustTimer = 0;
    for (const u of this.units) u.vehicle.sirenOn = false;
  }

  /** Number of cruisers currently chasing. */
  get activeUnits(): number {
    return this.units.length;
  }

  update(dt: number): void {
    const game = this.game;
    const player = game.player;
    const pp = player.position;
    const pv = player.vehicle;
    if (pv) pv.body.getLinearVelocityToRef(this.targetVel);
    else player.body.getLinearVelocityToRef(this.targetVel);

    let seen = false;
    let nearest = Infinity;
    for (const u of this.units) {
      const d = Math.hypot(u.vehicle.position.x - pp.x, u.vehicle.position.z - pp.z);
      if (d < 115) seen = true;
      if (d < nearest) nearest = d;
    }
    this.wanted.update(dt, seen);

    // speeding past a cruiser
    this.speedTimer -= dt;
    if (nearest < 45 && this.speedTimer <= 0) {
      const speed = pv ? Math.abs(pv.speed) : player.speed;
      if (speed > 30) {
        this.report("speeding");
        this.speedTimer = 12;
      }
    }

    if (!this.wanted.wanted) {
      // stand down
      let siren = false;
      for (let i = this.units.length - 1; i >= 0; i--) {
        const u = this.units[i];
        u.idle += dt;
        u.vehicle.sirenOn = false;
        u.vehicle.input.throttle = 0;
        u.vehicle.input.brake = 0.4;
        const d = Math.hypot(u.vehicle.position.x - pp.x, u.vehicle.position.z - pp.z);
        if (d > 95 || u.idle > 14) {
          game.vehicles.remove(u.vehicle);
          this.units.splice(i, 1);
        }
      }
      void siren;
      game.sfx.setSiren(0);
      this.bustTimer = 0;
      return;
    }

    this.spawnTimer -= dt;
    const want = Math.min(3, this.wanted.stars);
    if (this.units.length < want && this.spawnTimer <= 0) {
      this.spawnUnit();
      this.spawnTimer = 2.2;
    }

    this.target.copyFrom(pp);
    for (const u of this.units) {
      const v = u.vehicle;
      v.sirenOn = true;
      v.engineOn = true;
      v.lightsOn = true;
      u.ai.drive(v, this.target, this.targetVel, dt);
    }
    game.sfx.setSiren(nearest < 160 ? Math.max(0.08, 0.5 * (1 - nearest / 160)) : 0, 1);

    // arrest
    const speed = pv ? Math.abs(pv.speed) : player.speed;
    if (nearest < 9.5 && speed < 1.6) {
      this.bustTimer += dt;
      if (this.bustTimer > 2.6) {
        this.bustTimer = 0;
        void game.onBusted();
      }
    } else {
      this.bustTimer = Math.max(0, this.bustTimer - dt * 2);
    }
  }

  private spawnUnit(): void {
    const game = this.game;
    const g = game.world.city.graph;
    const pp = game.player.position;
    for (let tries = 0; tries < 30; tries++) {
      const node = this.rng.pick(g.nodes);
      const d = Math.hypot(node.x - pp.x, node.z - pp.z);
      if (d < 80 || d > 170) continue;
      const to = g.nodes[this.rng.pick(node.links)];
      const lane = g.lane(node, to, 1);
      const yaw = Math.atan2(lane.dx, lane.dz);
      const v = game.vehicles.spawn("police", lane.x0, lane.z0, yaw, "police");
      if (!v) return;
      v.engineOn = true;
      v.sirenOn = true;
      v.input.handbrake = false;
      this.units.push({ vehicle: v, ai: new DriverAI(game), idle: 0 });
      return;
    }
  }
}
