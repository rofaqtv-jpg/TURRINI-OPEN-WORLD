import { Mission } from "./Mission";

/** Checkpoint sprint around a random rectangle of city blocks. */
export class RaceMission extends Mission {
  readonly id = "race";
  readonly title = "Checkpoint Sprint";
  readonly blurb = "Hit every checkpoint before the clock runs out";
  readonly poi = "race";
  readonly needsVehicle = true;
  readonly color = "blue" as const;

  private points: { x: number; z: number }[] = [];
  private index = 0;
  private time = 0;
  private bonus = 0;

  begin(): void {
    const game = this.game;
    const g = this.city.graph;
    const rng = game.rng;
    const n = g.n;
    const i0 = rng.int(1, n - 5);
    const i1 = Math.min(n - 1, i0 + rng.int(3, 4));
    const j0 = rng.int(1, n - 5);
    const j1 = Math.min(n - 1, j0 + rng.int(3, 4));
    const pts: { x: number; z: number }[] = [];
    const edge = (a: number, b: number): void => {
      const lane = g.lane(g.nodes[a], g.nodes[b], 1);
      pts.push({ x: (lane.x0 + lane.x1) / 2, z: (lane.z0 + lane.z1) / 2 });
    };
    for (let i = i0; i < i1; i++) edge(g.node(i, j0).id, g.node(i + 1, j0).id);
    for (let j = j0; j < j1; j++) edge(g.node(i1, j).id, g.node(i1, j + 1).id);
    for (let i = i1; i > i0; i--) edge(g.node(i, j1).id, g.node(i - 1, j1).id);
    for (let j = j1; j > j0; j--) edge(g.node(i0, j).id, g.node(i0, j - 1).id);

    // start from the checkpoint closest to the player
    const p = game.player.position;
    let best = 0;
    let bestD = Infinity;
    pts.forEach((pt, k) => {
      const d = Math.hypot(pt.x - p.x, pt.z - p.z);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    this.points = [...pts.slice(best), ...pts.slice(0, best)];
    this.index = 0;
    this.bonus = 0;
    this.time = 18;
    this.setObjective();
  }

  private setObjective(): void {
    const pt = this.points[this.index];
    this.objective = {
      text: `Checkpoint ${this.index + 1}/${this.points.length}`,
      x: pt.x,
      z: pt.z,
      radius: 7.5,
      color: "blue",
      time: this.time,
    };
  }

  update(dt: number): void {
    const o = this.objective;
    if (!o) return;
    this.time -= dt;
    o.time = this.time;
    if (this.time <= 0) {
      this.failure("Out of time");
      return;
    }
    if (!this.inside(o)) return;
    this.game.sfx.pickup();
    const prev = this.points[this.index];
    this.index++;
    if (this.index >= this.points.length) {
      this.success(600 + Math.round(this.time * 10) + this.bonus, "RACE WON");
      return;
    }
    const next = this.points[this.index];
    this.time += Math.hypot(next.x - prev.x, next.z - prev.z) / 13 + 3.5;
    this.bonus += 25;
    this.setObjective();
  }
}
