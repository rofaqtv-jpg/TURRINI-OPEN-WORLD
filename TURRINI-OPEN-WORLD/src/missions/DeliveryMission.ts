import { Vector3 } from "@babylonjs/core";
import { Mission } from "./Mission";

/** Courier job: collect a parcel, deliver it before the timer runs out. */
export class DeliveryMission extends Mission {
  readonly id = "delivery";
  readonly title = "Courier Run";
  readonly blurb = "Collect the parcel and deliver it on time";
  readonly poi = "depot";
  readonly needsVehicle = false;
  readonly color = "yellow" as const;

  private stage = 0;
  private from = { x: 0, z: 0 };
  private to = { x: 0, z: 0 };
  private time = 0;
  private reward = 0;

  begin(): void {
    const p = this.game.player.position;
    this.from = this.spot(p, 110);
    this.to = this.spot(new Vector3(this.from.x, 0, this.from.z), 170);
    this.stage = 0;
    this.objective = { text: "Collect the parcel", x: this.from.x, z: this.from.z, radius: 4.6, color: "yellow" };
  }

  update(dt: number): void {
    const o = this.objective;
    if (!o) return;
    if (this.stage === 0) {
      if (!this.inside(o)) return;
      this.stage = 1;
      this.game.sfx.pickup();
      const d = Math.hypot(this.to.x - this.from.x, this.to.z - this.from.z);
      this.time = 45 + d / 8;
      this.reward = Math.round(220 + d * 1.3);
      this.objective = { text: "Deliver the parcel", x: this.to.x, z: this.to.z, radius: 4.6, color: "green", time: this.time };
      this.game.hud.toast("Parcel collected — deliver it fast!", "good");
    } else {
      this.time -= dt;
      o.time = this.time;
      if (this.time <= 0) this.failure("The parcel arrived too late");
      else if (this.inside(o)) this.success(this.reward + Math.round(this.time * 4));
    }
  }
}
