import type { CityManager } from "../world/CityManager";

export interface Blip {
  x: number;
  z: number;
  color: string;
  /** keep the blip visible on the rim when it is off the map */
  edge?: boolean;
  size?: number;
}

const TAU = Math.PI * 2;

/** Rotating circular minimap rendered on a 2D canvas. */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly map: HTMLCanvasElement;
  private readonly half: number;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly city: CityManager,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.half = city.graph.half + 70;
    this.map = document.createElement("canvas");
    this.map.width = this.map.height = Math.round(this.half * 2);
    this.render();
  }

  /** Pre-renders the static city map (1 px = 1 m). */
  private render(): void {
    const c = this.map.getContext("2d")!;
    const H = this.half;
    const S = this.map.width;
    const city = this.city;
    const g = city.graph;
    const X = (v: number): number => v + H;

    c.fillStyle = "#1d4f6e";
    c.fillRect(0, 0, S, S);
    const sand = H - 34;
    c.fillStyle = "#c9b98a";
    c.fillRect(X(-sand), X(-sand), sand * 2, sand * 2);
    const island = g.half + 90;
    c.fillStyle = "#3f6b3f";
    c.fillRect(X(-island), X(-island), island * 2, island * 2);
    c.fillStyle = "#5d6670";
    c.fillRect(X(-g.half), X(-g.half), g.half * 2, g.half * 2);

    for (const b of city.blocks) {
      c.fillStyle = b.kind === "park" ? "#4a8a4c" : "#3c444e";
      c.fillRect(X(b.minX), X(b.minZ), b.maxX - b.minX, b.maxZ - b.minZ);
    }
    c.fillStyle = "#252c35";
    for (const f of city.buildings) c.fillRect(X(f.x - f.w / 2), X(f.z - f.d / 2), f.w, f.d);

    c.strokeStyle = "rgba(255, 214, 110, 0.5)";
    c.lineWidth = 1.4;
    c.beginPath();
    for (let i = 0; i < g.n; i++) {
      const r = g.roadCoord(i);
      c.moveTo(X(r), X(-g.half));
      c.lineTo(X(r), X(g.half));
      c.moveTo(X(-g.half), X(r));
      c.lineTo(X(g.half), X(r));
    }
    c.stroke();
  }

  /**
   * @param px,pz  player position
   * @param yaw    player heading (map rotates so the heading points up)
   * @param radius visible radius in metres
   */
  draw(px: number, pz: number, yaw: number, radius: number, blips: Blip[]): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const R = W / 2;
    const s = R / radius;
    const th = yaw + Math.PI;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.save();
    ctx.beginPath();
    ctx.arc(R, R, R, 0, TAU);
    ctx.clip();
    ctx.fillStyle = "#1d4f6e";
    ctx.fillRect(0, 0, W, W);
    ctx.translate(R, R);
    ctx.rotate(th);
    ctx.scale(s, s);
    ctx.drawImage(this.map, -(px + this.half), -(pz + this.half));
    ctx.restore();

    const cs = Math.cos(th);
    const sn = Math.sin(th);
    const lim = R - 8;
    for (const b of blips) {
      const dx = (b.x - px) * s;
      const dz = (b.z - pz) * s;
      let x = dx * cs - dz * sn;
      let y = dx * sn + dz * cs;
      const d = Math.hypot(x, y);
      if (d > lim) {
        if (!b.edge) continue;
        x *= lim / d;
        y *= lim / d;
      }
      ctx.beginPath();
      ctx.fillStyle = b.color;
      ctx.arc(R + x, R + y, b.size ?? 5.5, 0, TAU);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
      ctx.stroke();
    }

    // player arrow
    ctx.beginPath();
    ctx.moveTo(R, R - 10);
    ctx.lineTo(R + 7, R + 8);
    ctx.lineTo(R, R + 4);
    ctx.lineTo(R - 7, R + 8);
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
}
