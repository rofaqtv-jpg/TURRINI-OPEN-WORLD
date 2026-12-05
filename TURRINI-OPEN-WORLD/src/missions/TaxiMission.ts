import { Vector3 } from "@babylonjs/core";
import { Mission } from "./Mission";

/** Taxi fare: pick up a passenger, stop at the destination. */
export class TaxiMission extends Mission {
  readonly id = "taxi";
  readonly title = "Taxi Fare";
  readonly blurb = "Pick up a passenger and drive them home";
  readonly poi = "taxi";
  readonly needsVehicle = true;
  readonly color = "yellow" as const;

  private stage = 0;
  private from = { x: 0, z: 0 };
  private to = { x: 0, z: 0 };
  private time = 0;
  private fare = 0;

  begin(): void {
    const p = this.game.player.position;
    this.from = this.spot(p, 70);
    this.to = this.spot(new Vector3(this.from.x, 0, this.from.z), 150);
    this.stage = 0;
    this.objective = { text: "Pick up the passenger", x: this.from.x, z: this.from.z, radius: 5.2, color: "yellow" };
  }

  update(dt: number): void {
    const o = this.objective;
    if (!o) return;
    if (!this.game.player.inVehicle) {
      this.failure("The passenger got out");
      return;
    }
    if (this.stage === 0) {
      if (this.inside(o) && this.speed() < 1.2) {
        this.stage = 1;
        this.game.sfx.pickup();
        const d = Math.hypot(this.to.x - this.from.x, this.to.z - this.from.z);
        this.time = 32 + d / 9;
        this.fare = Math.round(150 + d * 1.8);
        this.objective = { text: "Drive to the destination", x: this.to.x, z: this.to.z, radius: 5.2, color: "green", time: this.time };
        this.game.hud.toast("Passenger on board", "good");
      }
    } else {
      this.time -= dt;
      o.time = this.time;
      if (this.time <= 0) this.failure("The passenger is late");
      else if (this.inside(o) && this.speed() < 1.2) this.success(this.fare + Math.round(this.time * 3));
    }
  }
}
