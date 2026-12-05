import { Matrix, Mesh, Vector3, VertexData, type Material, type Scene } from "@babylonjs/core";

export type RGB = [number, number, number];
export type UVRect = [number, number, number, number];

const TAU = Math.PI * 2;

export interface BoxOptions {
  rotY?: number;
  /** u0, v0, u1, v1 used on the four vertical faces */
  uv?: UVRect;
  /** u0, v0, u1, v1 used on the top face (defaults to uv) */
  topUV?: UVRect;
  /** faces to skip: any of "xXyYzZ" (lower case = negative side) */
  skip?: string;
  topColor?: RGB;
}

export interface CylinderOptions {
  /** radius multiplier of the top ring (0 = cone) */
  topScale?: number;
  capTop?: boolean;
  capBottom?: boolean;
  topColor?: RGB;
}

const _p = new Vector3();
const _n = new Vector3();

/**
 * Accumulates coloured geometry into a single mesh (one draw call).
 * Every face is flat shaded and wound automatically so that it faces its normal.
 */
export class BatchMesh {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];
  private transform: Matrix | null = null;

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  /** Optional transform applied to every vertex added afterwards. */
  setTransform(m: Matrix | null): void {
    this.transform = m;
  }

  private vertex(p: Vector3, n: Vector3, c: RGB, u: number, v: number): number {
    let px = p.x;
    let py = p.y;
    let pz = p.z;
    let nx = n.x;
    let ny = n.y;
    let nz = n.z;
    const m = this.transform;
    if (m) {
      const a = m.m;
      px = a[0] * p.x + a[4] * p.y + a[8] * p.z + a[12];
      py = a[1] * p.x + a[5] * p.y + a[9] * p.z + a[13];
      pz = a[2] * p.x + a[6] * p.y + a[10] * p.z + a[14];
      nx = a[0] * n.x + a[4] * n.y + a[8] * n.z;
      ny = a[1] * n.x + a[5] * n.y + a[9] * n.z;
      nz = a[2] * n.x + a[6] * n.y + a[10] * n.z;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
    }
    const idx = this.positions.length / 3;
    this.positions.push(px, py, pz);
    this.normals.push(nx, ny, nz);
    this.colors.push(c[0], c[1], c[2], 1);
    this.uvs.push(u, v);
    return idx;
  }

  /** Babylon (left-handed): a triangle is front facing when its cross product opposes the normal. */
  private tri(a: number, b: number, c: number, p0: Vector3, p1: Vector3, p2: Vector3, n: Vector3): void {
    const ux = p1.x - p0.x;
    const uy = p1.y - p0.y;
    const uz = p1.z - p0.z;
    const vx = p2.x - p0.x;
    const vy = p2.y - p0.y;
    const vz = p2.z - p0.z;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx * n.x + cy * n.y + cz * n.z > 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  addTriangle(p0: Vector3, p1: Vector3, p2: Vector3, n: Vector3, c: RGB): void {
    const a = this.vertex(p0, n, c, 0, 0);
    const b = this.vertex(p1, n, c, 1, 0);
    const d = this.vertex(p2, n, c, 1, 1);
    this.tri(a, b, d, p0, p1, p2, n);
  }

  /** Quad p0..p3 in order around the face; uv corners map to (u0,v0),(u1,v0),(u1,v1),(u0,v1). */
  addQuad(
    p0: Vector3,
    p1: Vector3,
    p2: Vector3,
    p3: Vector3,
    n: Vector3,
    c: RGB,
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1,
    c2?: RGB,
  ): void {
    const a = this.vertex(p0, n, c, u0, v0);
    const b = this.vertex(p1, n, c, u1, v0);
    const d = this.vertex(p2, n, c2 ?? c, u1, v1);
    const e = this.vertex(p3, n, c2 ?? c, u0, v1);
    this.tri(a, b, d, p0, p1, p2, n);
    this.tri(a, d, e, p0, p2, p3, n);
  }

  addBox(center: Vector3, size: Vector3, color: RGB, o: BoxOptions = {}): void {
    const hx = size.x / 2;
    const hy = size.y / 2;
    const hz = size.z / 2;
    const cs = Math.cos(o.rotY ?? 0);
    const sn = Math.sin(o.rotY ?? 0);
    const P = (x: number, y: number, z: number): Vector3 =>
      new Vector3(center.x + x * cs + z * sn, center.y + y, center.z - x * sn + z * cs);
    const N = (x: number, y: number, z: number): Vector3 => new Vector3(x * cs + z * sn, y, -x * sn + z * cs);
    const uv = o.uv ?? [0, 0, 1, 1];
    const tuv = o.topUV ?? uv;
    const skip = o.skip ?? "";
    const [u0, v0, u1, v1] = uv;
    const [tu0, tv0, tu1, tv1] = tuv;
    if (!skip.includes("X"))
      this.addQuad(P(hx, -hy, hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), N(1, 0, 0), color, u0, v0, u1, v1);
    if (!skip.includes("x"))
      this.addQuad(P(-hx, -hy, -hz), P(-hx, -hy, hz), P(-hx, hy, hz), P(-hx, hy, -hz), N(-1, 0, 0), color, u0, v0, u1, v1);
    if (!skip.includes("Z"))
      this.addQuad(P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz), N(0, 0, 1), color, u0, v0, u1, v1);
    if (!skip.includes("z"))
      this.addQuad(P(hx, -hy, -hz), P(-hx, -hy, -hz), P(-hx, hy, -hz), P(hx, hy, -hz), N(0, 0, -1), color, u0, v0, u1, v1);
    if (!skip.includes("Y"))
      this.addQuad(
        P(-hx, hy, hz),
        P(hx, hy, hz),
        P(hx, hy, -hz),
        P(-hx, hy, -hz),
        N(0, 1, 0),
        o.topColor ?? color,
        tu0,
        tv0,
        tu1,
        tv1,
      );
    if (!skip.includes("y"))
      this.addQuad(P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), N(0, -1, 0), color, tu0, tv0, tu1, tv1);
  }

  /** Vertical cylinder / cone along the y axis. */
  addCylinder(center: Vector3, dx: number, height: number, dz: number, color: RGB, sides = 8, o: CylinderOptions = {}): void {
    const rx = dx / 2;
    const rz = dz / 2;
    const ts = o.topScale ?? 1;
    const y0 = center.y - height / 2;
    const y1 = center.y + height / 2;
    const tc = o.topColor ?? color;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * TAU;
      const a1 = ((i + 1) / sides) * TAU;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const am = (a0 + a1) / 2;
      const slope = ((1 - ts) * Math.min(rx, rz)) / Math.max(height, 0.001);
      const n = new Vector3(Math.cos(am), slope, Math.sin(am)).normalize();
      this.addQuad(
        new Vector3(center.x + rx * c0, y0, center.z + rz * s0),
        new Vector3(center.x + rx * c1, y0, center.z + rz * s1),
        new Vector3(center.x + rx * ts * c1, y1, center.z + rz * ts * s1),
        new Vector3(center.x + rx * ts * c0, y1, center.z + rz * ts * s0),
        n,
        color,
        0,
        0,
        1,
        1,
        tc,
      );
    }
    const cap = (y: number, r: number, up: boolean, col: RGB): void => {
      const n = new Vector3(0, up ? 1 : -1, 0);
      const ctr = new Vector3(center.x, y, center.z);
      for (let i = 0; i < sides; i++) {
        const a0 = (i / sides) * TAU;
        const a1 = ((i + 1) / sides) * TAU;
        this.addTriangle(
          ctr,
          new Vector3(center.x + rx * r * Math.cos(a0), y, center.z + rz * r * Math.sin(a0)),
          new Vector3(center.x + rx * r * Math.cos(a1), y, center.z + rz * r * Math.sin(a1)),
          n,
          col,
        );
      }
    };
    if (o.capTop !== false && ts > 0.02) cap(y1, ts, true, tc);
    if (o.capBottom) cap(y0, 1, false, color);
  }

  /** Low-poly ellipsoid. */
  addSphere(center: Vector3, dx: number, dy: number, dz: number, color: RGB, lon = 8, lat = 5): void {
    const P = (th: number, ph: number): Vector3 =>
      new Vector3(
        center.x + (Math.sin(th) * Math.cos(ph) * dx) / 2,
        center.y + (Math.cos(th) * dy) / 2,
        center.z + (Math.sin(th) * Math.sin(ph) * dz) / 2,
      );
    for (let j = 0; j < lat; j++) {
      const th0 = (j / lat) * Math.PI;
      const th1 = ((j + 1) / lat) * Math.PI;
      const tm = (th0 + th1) / 2;
      for (let i = 0; i < lon; i++) {
        const ph0 = (i / lon) * TAU;
        const ph1 = ((i + 1) / lon) * TAU;
        const pm = (ph0 + ph1) / 2;
        const n = new Vector3(
          (Math.sin(tm) * Math.cos(pm)) / dx,
          Math.cos(tm) / dy,
          (Math.sin(tm) * Math.sin(pm)) / dz,
        ).normalize();
        this.addQuad(P(th0, ph0), P(th0, ph1), P(th1, ph1), P(th1, ph0), n, color);
      }
    }
  }

  /**
   * Extrudes a side profile ([z, y] points, convex, any winding) across the x axis.
   * The colour callback receives the ribbon face index (or -1 for the two side caps)
   * and may return null to skip that face.
   */
  addExtrude(profile: number[][], width: number, color: RGB | ((face: number, kind: "side" | "cap") => RGB | null)): void {
    const hw = width / 2;
    const n = profile.length;
    let cz = 0;
    let cy = 0;
    for (const p of profile) {
      cz += p[0];
      cy += p[1];
    }
    cz /= n;
    cy /= n;
    const col = (face: number, kind: "side" | "cap"): RGB | null => (typeof color === "function" ? color(face, kind) : color);
    for (let i = 0; i < n; i++) {
      const a = profile[i];
      const b = profile[(i + 1) % n];
      const c = col(i, "side");
      if (!c) continue;
      let nz = b[1] - a[1];
      let ny = -(b[0] - a[0]);
      const mz = (a[0] + b[0]) / 2 - cz;
      const my = (a[1] + b[1]) / 2 - cy;
      if (nz * mz + ny * my < 0) {
        nz = -nz;
        ny = -ny;
      }
      const len = Math.hypot(nz, ny) || 1;
      nz /= len;
      ny /= len;
      this.addQuad(
        new Vector3(-hw, a[1], a[0]),
        new Vector3(hw, a[1], a[0]),
        new Vector3(hw, b[1], b[0]),
        new Vector3(-hw, b[1], b[0]),
        new Vector3(0, ny, nz),
        c,
      );
    }
    const capColor = col(-1, "cap");
    if (capColor) {
      for (const side of [-1, 1]) {
        const normal = new Vector3(side, 0, 0);
        for (let i = 1; i < n - 1; i++) {
          this.addTriangle(
            new Vector3(side * hw, profile[0][1], profile[0][0]),
            new Vector3(side * hw, profile[i][1], profile[i][0]),
            new Vector3(side * hw, profile[i + 1][1], profile[i + 1][0]),
            normal,
            capColor,
          );
        }
      }
    }
  }

  /** Horizontal rectangle with world-space UVs (uv = world / scale). */
  addGround(x0: number, z0: number, x1: number, z1: number, y: number, color: RGB, uvScale = 8): void {
    this.addQuad(
      new Vector3(x0, y, z1),
      new Vector3(x1, y, z1),
      new Vector3(x1, y, z0),
      new Vector3(x0, y, z0),
      new Vector3(0, 1, 0),
      color,
      x0 / uvScale,
      z1 / uvScale,
      x1 / uvScale,
      z0 / uvScale,
    );
  }

  /** Vertical wall from (ax,az) to (bx,bz) with the given outward normal. */
  addWall(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    y0: number,
    y1: number,
    nx: number,
    nz: number,
    color: RGB,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
  ): void {
    _p.set(ax, y0, az);
    _n.set(bx, y0, bz);
    this.addQuad(
      new Vector3(ax, y0, az),
      new Vector3(bx, y0, bz),
      new Vector3(bx, y1, bz),
      new Vector3(ax, y1, az),
      new Vector3(nx, 0, nz),
      color,
      u0,
      v0,
      u1,
      v1,
    );
  }

  build(name: string, scene: Scene, material?: Material): Mesh {
    const mesh = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = this.positions;
    vd.normals = this.normals;
    vd.colors = this.colors;
    vd.uvs = this.uvs;
    vd.indices = this.indices;
    vd.applyToMesh(mesh);
    if (material) mesh.material = material;
    mesh.isPickable = false;
    return mesh;
  }
}
