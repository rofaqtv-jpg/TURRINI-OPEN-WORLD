import { Vector3 } from "@babylonjs/core";
import type { Game } from "../core/Game";
import type { MarkerColor } from "./Marker";

export interface Objective {
  text: string;
  x: number;
  z: number;
  radius: number;
  color: MarkerColor;
  /** remaining seconds (optional countdown) */
  time?: number;
  /** hide the world marker (e.g. "lose the police") */
  hidden?: boolean;
}

export type MissionState = "idle" | "active" | "done" | "failed";

/** Base class for all missions: one objective at a time, started at a POI. */
export abstract class Mission {
  state: MissionState = "idle";
  objective: Objective | null = null;

  abstract readonly id: string;
  abstract readonly title: string;
  abstract readonly blurb: string;
  /** id of the point of interest where the mission starts */
  abstract readonly poi: string;
  abstract readonly needsVehicle: boolean;
  abstract readonly color: MarkerColor;

  constructor(protected readonly game: Game) {}

  abstract begin(): void;
  abstract update(dt: number): void;

  protected get city() {
    return this.game.world.city;
  }

  protected inside(o: { x: number; z: number; radius?: number }): boolean {
    const p = this.game.player.position;
    return Math.hypot(p.x - o.x, p.z - o.z) < (o.radius ?? 3.5);
  }

  protected speed(): number {
    const pl = this.game.player;
    return pl.vehicle ? Math.abs(pl.vehicle.speed) : pl.speed;
  }

  protected success(reward: number, text = "MISSION COMPLETE"): void {
    this.state = "done";
    this.objective = null;
    this.game.missions.complete(this, reward, text);
  }

  protected failure(reason: string): void {
    this.state = "failed";
    this.objective = null;
    this.game.missions.failed(this, reason);
  }

  /** Random destination away from a point. */
  protected spot(avoid: Vector3, minDist: number): { x: number; z: number } {
    return this.city.randomSidewalk(this.game.rng, avoid, minDist, 1.4);
  }
}
