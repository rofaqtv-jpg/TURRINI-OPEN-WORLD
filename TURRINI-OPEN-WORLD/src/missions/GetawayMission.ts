import { Mission } from "./Mission";

/** Rob the bank, then shake the police. */
export class GetawayMission extends Mission {
  readonly id = "getaway";
  readonly title = "Bank Job";
  readonly blurb = "Crack the vault and lose the police";
  readonly poi = "bank";
  readonly needsVehicle = false;
  readonly color = "red" as const;

  private stage = 0;
  private timer = 0;

  begin(): void {
    const poi = this.city.pois["bank"];
    this.stage = 0;
    this.timer = 7;
    this.objective = { text: "Stay close — cracking the vault", x: poi.x, z: poi.z, radius: 6.5, color: "red", time: this.timer };
  }

  update(dt: number): void {
    const o = this.objective;
    if (!o) return;
    const game = this.game;
    if (this.stage === 0) {
      if (!this.inside(o)) {
        this.failure("You abandoned the job");
        return;
      }
      this.timer -= dt;
      o.time = this.timer;
      if (this.timer <= 0) {
        this.stage = 1;
        game.police.report("robbery");
        game.sfx.crash(18);
        this.objective = { text: "Lose the police", x: 0, z: 0, radius: 0, color: "red", hidden: true };
        game.hud.toast("The alarm is ringing — get away!", "warn");
      }
    } else if (!game.police.wanted.wanted) {
      this.success(1500, "CLEAN GETAWAY");
    }
  }
}
