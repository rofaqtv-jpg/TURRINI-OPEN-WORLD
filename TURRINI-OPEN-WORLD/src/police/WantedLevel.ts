/** Wanted level bookkeeping (GTA-style heat that decays when unseen). */

export type Crime = "hitped" | "hitcar" | "hitpolice" | "carjack" | "speeding" | "robbery";

const HEAT: Record<Crime, number> = {
  hitped: 1,
  hitcar: 0.34,
  hitpolice: 1,
  carjack: 0.5,
  speeding: 0.5,
  robbery: 3,
};

export class WantedLevel {
  /** continuous heat; stars = floor(heat) */
  heat = 0;
  /** seconds since a police unit last had eyes on the player */
  unseen = 0;

  get stars(): number {
    return Math.min(5, Math.floor(this.heat + 1e-6));
  }

  get wanted(): boolean {
    return this.stars > 0;
  }

  report(crime: Crime): void {
    if (crime === "robbery") this.heat = Math.max(this.heat, HEAT.robbery);
    else this.heat = Math.min(5, this.heat + HEAT[crime]);
    this.unseen = 0;
  }

  /** @param seen true while a police unit is within sight range */
  update(dt: number, seen: boolean): void {
    if (seen) {
      this.unseen = 0;
      return;
    }
    this.unseen += dt;
    if (this.heat > 0 && this.unseen > 9) {
      this.heat = Math.max(0, this.heat - dt / 6);
    }
  }

  clear(): void {
    this.heat = 0;
    this.unseen = 0;
  }
}
