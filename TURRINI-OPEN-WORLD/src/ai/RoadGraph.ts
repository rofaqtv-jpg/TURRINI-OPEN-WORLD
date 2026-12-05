/**
 * The city road network: a grid of intersections (nodes) joined by 4-lane
 * roads. Used by the traffic AI, the police path-finding and the minimap.
 */

export interface RoadNode {
  id: number;
  /** grid indices of the intersection */
  i: number;
  j: number;
  x: number;
  z: number;
  links: number[];
}

export interface Lane {
  from: RoadNode;
  to: RoadNode;
  /** unit travel direction */
  dx: number;
  dz: number;
  /** lateral offset from the road centre line (to the right) */
  off: number;
  /** lane start / end (stop line) points */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export class RoadGraph {
  readonly nodes: RoadNode[] = [];
  /** number of roads per side */
  readonly n: number;
  /** half extent of the city (m) */
  readonly half: number;
  readonly pitch: number;

  constructor(
    readonly blocks: number,
    readonly blockSize: number,
    readonly roadWidth: number,
  ) {
    this.n = blocks + 1;
    this.pitch = blockSize + roadWidth;
    this.half = (blocks * blockSize + (blocks + 1) * roadWidth) / 2;
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        this.nodes.push({ id: j * this.n + i, i, j, x: this.roadCoord(i), z: this.roadCoord(j), links: [] });
      }
    }
    for (const node of this.nodes) {
      const { i, j } = node;
      if (i > 0) node.links.push(node.id - 1);
      if (i < this.n - 1) node.links.push(node.id + 1);
      if (j > 0) node.links.push(node.id - this.n);
      if (j < this.n - 1) node.links.push(node.id + this.n);
    }
  }

  roadCoord(i: number): number {
    return -this.half + this.roadWidth / 2 + i * this.pitch;
  }

  node(i: number, j: number): RoadNode {
    return this.nodes[j * this.n + i];
  }

  /** Nearest intersection to a world position. */
  nearest(x: number, z: number): RoadNode {
    const i = Math.max(0, Math.min(this.n - 1, Math.round((x + this.half - this.roadWidth / 2) / this.pitch)));
    const j = Math.max(0, Math.min(this.n - 1, Math.round((z + this.half - this.roadWidth / 2) / this.pitch)));
    return this.node(i, j);
  }

  /** Shortest path (BFS on the uniform grid). Returns node ids from `from` to `to`. */
  path(from: number, to: number): number[] {
    if (from === to) return [from];
    const prev = new Int32Array(this.nodes.length).fill(-1);
    const queue: number[] = [from];
    prev[from] = from;
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      if (cur === to) break;
      for (const next of this.nodes[cur].links) {
        if (prev[next] !== -1) continue;
        prev[next] = cur;
        queue.push(next);
      }
    }
    const out: number[] = [];
    let cur = to;
    while (cur !== from && cur !== -1) {
      out.push(cur);
      cur = prev[cur];
    }
    out.push(from);
    return out.reverse();
  }

  /** Lane geometry for driving from node `from` to adjacent node `to` (lane 0 = inner, 1 = outer). */
  lane(from: RoadNode, to: RoadNode, lane: number): Lane {
    const dx = Math.sign(to.x - from.x);
    const dz = Math.sign(to.z - from.z);
    const rx = dz;
    const rz = -dx;
    const off = lane === 0 ? 2 : 6;
    const hw = this.roadWidth / 2;
    return {
      from,
      to,
      dx,
      dz,
      off,
      x0: from.x + dx * hw + rx * off,
      z0: from.z + dz * hw + rz * off,
      x1: to.x - dx * hw + rx * off,
      z1: to.z - dz * hw + rz * off,
    };
  }
}
