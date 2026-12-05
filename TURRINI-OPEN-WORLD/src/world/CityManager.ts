import {
  Color3,
  Color4,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PhysicsMotionType,
  StandardMaterial,
  Vector3,
  type InstancedMesh,
  type PhysicsBody,
  type Scene,
  type Texture,
} from "@babylonjs/core";
import { RoadGraph } from "../ai/RoadGraph";
import { CG, type HavokManager } from "../physics/HavokManager";
import { BatchMesh, type RGB } from "../utils/BatchMesh";
import { hexToRgb, RNG, TAU } from "../utils/math";
import { addPart, placement } from "../utils/ModelBuilder";
import type { BuildingBlueprint, District, PropBlueprint } from "../utils/Types";
import { createGlowMaterial, createGlowTexture } from "./SkyDome";

/** City layout constants (metres). */
export const CITY = {
  /** blocks per side */
  N: 10,
  BLOCK: 56,
  ROAD: 16,
  SIDEWALK: 4,
  CURB: 0.14,
  /** grass ring outside the perimeter roads */
  OUTSKIRT: 90,
} as const;

const { N, BLOCK, ROAD, SIDEWALK, CURB, OUTSKIRT } = CITY;
const FLOOR = 3.5;
const TILE = 7;
const WHITE: RGB = [1, 1, 1];

export type BlockKind = District | "park";

export interface BlockInfo {
  i: number;
  j: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  kind: BlockKind;
}

export interface ParkingSpot {
  x: number;
  z: number;
  yaw: number;
}

export interface PointOfInterest {
  id: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  radius: number;
}

export interface BuildingFootprint {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

export interface SignalLamp {
  red: InstancedMesh;
  yellow: InstancedMesh;
  green: InstancedMesh;
}

export interface CityTextures {
  asphalt: Texture;
  sidewalk: Texture;
  grass: Texture;
  roof: Texture;
  sand: Texture;
  water: Texture;
  facades: Record<string, Texture>;
  lit: Record<string, Texture>;
  shops: Texture[];
  shopLit: Texture[];
}

export interface CityBlueprints {
  buildings: BuildingBlueprint[];
  props: Record<string, PropBlueprint>;
}

interface SpecialDef {
  id: string;
  bi: number;
  bj: number;
  side: "n" | "s" | "e" | "w";
  onRoad: boolean;
}

const SPECIALS: SpecialDef[] = [
  { id: "bank", bi: 2, bj: 4, side: "e", onRoad: true },
  { id: "police", bi: 6, bj: 3, side: "s", onRoad: false },
  { id: "depot", bi: 1, bj: 8, side: "e", onRoad: true },
  { id: "garage1", bi: 7, bj: 7, side: "s", onRoad: true },
  { id: "garage2", bi: 2, bj: 2, side: "n", onRoad: true },
  { id: "taxi", bi: 5, bj: 6, side: "w", onRoad: true },
];

const PARK_BLOCKS = new Set(["4,4", "5,4", "4,5", "5,5"]);

/**
 * Procedurally generates the whole city: roads, markings, sidewalks, buildings,
 * parks, props and the Havok static colliders. Fully deterministic for a seed.
 */
export class CityManager {
  readonly graph: RoadGraph;
  readonly blocks: BlockInfo[] = [];
  readonly buildings: BuildingFootprint[] = [];
  readonly parkingSpots: ParkingSpot[] = [];
  readonly pois: Record<string, PointOfInterest> = {};
  readonly signalLamps: { ns: SignalLamp[]; ew: SignalLamp[] } = { ns: [], ew: [] };
  readonly treeInstances: InstancedMesh[] = [];
  readonly poolInstances: InstancedMesh[] = [];
  readonly breakables: { mesh: InstancedMesh; body: PhysicsBody }[] = [];
  /** static meshes (ground, roads, buildings...) */
  readonly meshes: Mesh[] = [];
  readonly poolMesh: Mesh;

  readonly matRoad: StandardMaterial;
  readonly matMark: StandardMaterial;
  readonly facadeMats: StandardMaterial[] = [];
  readonly matProps: StandardMaterial;
  private readonly styleMats = new Map<string, StandardMaterial>();

  private readonly road = new BatchMesh();
  private readonly marks = new BatchMesh();
  private readonly walk = new BatchMesh();
  private readonly grass = new BatchMesh();
  private readonly roof = new BatchMesh();
  private readonly props = new BatchMesh();
  private readonly sand = new BatchMesh();
  private readonly water = new BatchMesh();
  private readonly facades = new Map<string, BatchMesh>();
  private readonly shops: BatchMesh[] = [new BatchMesh(), new BatchMesh()];
  private readonly treeMeshes = new Map<string, Mesh>();
  private readonly breakableMeshes = new Map<string, Mesh>();
  private readonly lampMesh: Mesh;
  private readonly rng: RNG;

  constructor(
    private readonly scene: Scene,
    private readonly havok: HavokManager,
    private readonly blueprints: CityBlueprints,
    textures: CityTextures,
    seed = 20261204,
  ) {
    this.rng = new RNG(seed);
    this.graph = new RoadGraph(N, BLOCK, ROAD);

    // ---- materials
    const mk = (name: string, tex: Texture | null, spec = 0.04, power = 32): StandardMaterial => {
      const m = new StandardMaterial(name, scene);
      if (tex) m.diffuseTexture = tex;
      m.diffuseColor = new Color3(1, 1, 1);
      m.specularColor = new Color3(spec, spec, spec);
      m.specularPower = power;
      return m;
    };
    this.matRoad = mk("city-road", textures.asphalt, 0.06, 20);
    this.matMark = mk("city-mark", null, 0);
    this.matMark.zOffset = -2;
    const matWalk = mk("city-walk", textures.sidewalk, 0.02);
    const matGrass = mk("city-grass", textures.grass, 0);
    const matRoof = mk("city-roof", textures.roof, 0.02);
    const matSand = mk("city-sand", textures.sand, 0);
    const matWater = mk("city-water", textures.water, 0.55, 80);
    matWater.alpha = 0.94;
    this.matProps = mk("city-props", null, 0.08, 24);

    const facadeMat = (style: string, tex: Texture, lit: Texture | undefined, glossy: boolean): StandardMaterial => {
      let m = this.styleMats.get(style);
      if (m) return m;
      m = mk(`city-${style}`, tex, glossy ? 0.4 : 0.04, glossy ? 64 : 24);
      if (lit) {
        m.emissiveTexture = lit;
        m.emissiveColor = new Color3(0, 0, 0);
      }
      this.styleMats.set(style, m);
      this.facadeMats.push(m);
      return m;
    };
    const glossy = (style: string): boolean => style === "facade_glass" || style === "facade_dark" || style.startsWith("shop");
    for (const style of Object.keys(textures.facades)) {
      facadeMat(style, textures.facades[style], textures.lit[style], glossy(style));
    }
    const shopMats = textures.shops.map((tex, i) => facadeMat(`shop${i}`, tex, textures.shopLit[i], true));

    // ---- prop source meshes
    for (const id of ["tree_round", "tree_pine"]) {
      const bp = blueprints.props[id];
      if (!bp) continue;
      const b = new BatchMesh();
      for (const p of bp.parts) addPart(b, p);
      const mesh = b.build(`prop-${id}`, scene, this.matProps);
      mesh.isVisible = false;
      this.treeMeshes.set(id, mesh);
    }
    for (const bp of Object.values(blueprints.props)) {
      if (!bp.dynamic) continue;
      const b = new BatchMesh();
      for (const p of bp.parts) addPart(b, p);
      const mesh = b.build(`prop-${bp.id}`, scene, this.matProps);
      mesh.isVisible = false;
      this.breakableMeshes.set(bp.id, mesh);
    }

    // ---- traffic signal lamp (instanced, colour per instance)
    {
      const b = new BatchMesh();
      b.addBox(Vector3.Zero(), new Vector3(0.3, 0.3, 0.1), WHITE);
      this.lampMesh = b.build("signal-lamp", scene, this.matProps);
      this.lampMesh.isVisible = false;
      this.lampMesh.registerInstancedBuffer("color", 4);
      this.lampMesh.instancedBuffers.color = new Color4(0.2, 0.2, 0.2, 1);
    }

    // ---- light pool sprite (street lamps)
    {
      const glow = createGlowTexture(scene, "pool-glow", 128);
      const mat = createGlowMaterial(scene, "pool-mat", glow, new Color3(1, 0.82, 0.5));
      this.poolMesh = MeshBuilder.CreateGround("lamp-pool", { width: 1, height: 1 }, scene);
      this.poolMesh.material = mat;
      this.poolMesh.isVisible = false;
      this.poolMesh.isPickable = false;
    }

    // ---- generate
    this.buildGround();
    this.buildRoads();
    for (let bj = 0; bj < N; bj++) {
      for (let bi = 0; bi < N; bi++) {
        const minX = this.graph.roadCoord(bi) + ROAD / 2;
        const maxX = this.graph.roadCoord(bi + 1) - ROAD / 2;
        const minZ = this.graph.roadCoord(bj) + ROAD / 2;
        const maxZ = this.graph.roadCoord(bj + 1) - ROAD / 2;
        const kind = this.kindOf(bi, bj);
        const b: BlockInfo = { i: bi, j: bj, minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, kind };
        this.blocks.push(b);
        this.buildSlab(b);
        this.buildStreetFurniture(b);
        if (kind === "park") this.buildPark(b);
        else this.fillBlock(b, kind);
      }
    }
    this.buildSignals();
    this.buildOutskirts();
    this.buildPois();

    // ---- finalise meshes
    const add = (batch: BatchMesh, name: string, mat: StandardMaterial, receiveShadows = true): Mesh => {
      if (batch.vertexCount === 0) return new Mesh(name, scene);
      const mesh = batch.build(name, scene, mat);
      mesh.receiveShadows = receiveShadows;
      mesh.freezeWorldMatrix();
      mesh.doNotSyncBoundingInfo = true;
      this.meshes.push(mesh);
      return mesh;
    };
    add(this.road, "city-roads", this.matRoad);
    add(this.marks, "city-markings", this.matMark, false);
    add(this.walk, "city-sidewalks", matWalk);
    add(this.grass, "city-grass", matGrass);
    add(this.roof, "city-roofs", matRoof, false);
    add(this.props, "city-props", this.matProps);
    add(this.sand, "city-sand", matSand);
    add(this.water, "city-water", matWater, false);
    for (const [style, batch] of this.facades) {
      const mat = this.styleMats.get(style);
      if (mat) add(batch, `city-${style}`, mat);
    }
    this.shops.forEach((batch, i) => add(batch, `city-shop${i}`, shopMats[i]));
  }

  /* ------------------------------------------------------------------ */
  /* queries                                                             */
  /* ------------------------------------------------------------------ */

  blockAt(i: number, j: number): BlockInfo {
    return this.blocks[j * N + i];
  }

  /** Height of the walkable surface (curb on blocks, 0 on roads). */
  groundHeight(x: number, z: number): number {
    const g = this.graph;
    const i = Math.floor((x + g.half) / g.pitch);
    const j = Math.floor((z + g.half) / g.pitch);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    const bx = g.roadCoord(i) + ROAD / 2;
    const bz = g.roadCoord(j) + ROAD / 2;
    return x > bx && x < bx + BLOCK && z > bz && z < bz + BLOCK ? CURB : 0;
  }

  isRoad(x: number, z: number): boolean {
    return this.groundHeight(x, z) === 0 && Math.abs(x) < this.graph.half + ROAD && Math.abs(z) < this.graph.half + ROAD;
  }

  /** Half extent of the playable area (invisible walls). */
  get worldLimit(): number {
    return this.graph.half + OUTSKIRT + 12;
  }

  kindOf(bi: number, bj: number): BlockKind {
    if (PARK_BLOCKS.has(`${bi},${bj}`)) return "park";
    if (bj >= 8 && bi <= 3) return "industrial";
    const d = Math.hypot(bi - 4.5, bj - 4.5);
    if (d < 2.7) return "downtown";
    if (d < 4.3) return "midtown";
    if (d < 5.6) return "residential";
    return "suburb";
  }

  /** A random point on a sidewalk (used for pedestrians and mission targets). */
  randomSidewalk(rng: RNG, avoid?: Vector3, minDist = 0, inset = 2): { x: number; z: number } {
    for (let tries = 0; tries < 40; tries++) {
      const b = rng.pick(this.blocks);
      const side = rng.int(0, 3);
      const t = rng.range(0.15, 0.85);
      let x: number;
      let z: number;
      if (side === 0) {
        x = b.minX + inset + t * (BLOCK - 2 * inset);
        z = b.minZ + inset;
      } else if (side === 1) {
        x = b.minX + inset + t * (BLOCK - 2 * inset);
        z = b.maxZ - inset;
      } else if (side === 2) {
        x = b.minX + inset;
        z = b.minZ + inset + t * (BLOCK - 2 * inset);
      } else {
        x = b.maxX - inset;
        z = b.minZ + inset + t * (BLOCK - 2 * inset);
      }
      if (avoid && Math.hypot(x - avoid.x, z - avoid.z) < minDist) continue;
      return { x, z };
    }
    const b = this.blocks[0];
    return { x: b.cx, z: b.minZ + 2 };
  }

  /* ------------------------------------------------------------------ */
  /* generation                                                          */
  /* ------------------------------------------------------------------ */

  private facadeBatch(style: string): BatchMesh {
    let b = this.facades.get(style);
    if (!b) {
      b = new BatchMesh();
      this.facades.set(style, b);
    }
    return b;
  }

  private buildGround(): void {
    const H = this.graph.half;
    const g = this.grass;
    g.addGround(-H - OUTSKIRT, -H - OUTSKIRT, H + OUTSKIRT, -H, 0, WHITE, 6);
    g.addGround(-H - OUTSKIRT, H, H + OUTSKIRT, H + OUTSKIRT, 0, WHITE, 6);
    g.addGround(-H - OUTSKIRT, -H, -H, H, 0, WHITE, 6);
    g.addGround(H, -H, H + OUTSKIRT, H, 0, WHITE, 6);

    const S = H + OUTSKIRT;
    const B = 34;
    this.sand.addGround(-S - B, -S - B, S + B, -S, 0, WHITE, 5);
    this.sand.addGround(-S - B, S, S + B, S + B, 0, WHITE, 5);
    this.sand.addGround(-S - B, -S, -S, S, 0, WHITE, 5);
    this.sand.addGround(S, -S, S + B, S, 0, WHITE, 5);
    // sea
    const W = 2600;
    this.water.addGround(-W, -W, W, W, -0.5, WHITE, 46);

    // one big slab under everything + invisible walls around the island
    const size = 2 * (S + B + 10);
    this.havok.createStaticBox(new Vector3(size, 2, size), new Vector3(0, -1, 0));
    const L = this.worldLimit;
    const t = 4;
    const h = 40;
    this.havok.createStaticBox(new Vector3(2 * L + t, h, t), new Vector3(0, h / 2, L + t / 2));
    this.havok.createStaticBox(new Vector3(2 * L + t, h, t), new Vector3(0, h / 2, -L - t / 2));
    this.havok.createStaticBox(new Vector3(t, h, 2 * L + t), new Vector3(L + t / 2, h / 2, 0));
    this.havok.createStaticBox(new Vector3(t, h, 2 * L + t), new Vector3(-L - t / 2, h / 2, 0));
  }

  private buildRoads(): void {
    const g = this.graph;
    const hw = ROAD / 2;
    const r = this.road;
    const m = this.marks;
    const WHITE_M: RGB = [0.9, 0.9, 0.88];
    const YELLOW_M: RGB = [0.93, 0.72, 0.12];

    for (const node of g.nodes) {
      r.addGround(node.x - hw, node.z - hw, node.x + hw, node.z + hw, 0, WHITE, 8);
    }

    for (const node of g.nodes) {
      for (const id of node.links) {
        if (id < node.id) continue;
        const o = g.nodes[id];
        const horiz = o.j === node.j;
        const sx = horiz ? node.x + hw : node.x;
        const sz = horiz ? node.z : node.z + hw;
        if (horiz) r.addGround(node.x + hw, node.z - hw, o.x - hw, node.z + hw, 0, WHITE, 8);
        else r.addGround(node.x - hw, node.z + hw, node.x + hw, o.z - hw, 0, WHITE, 8);

        const rect = (a0: number, a1: number, l0: number, l1: number, col: RGB): void => {
          if (horiz) m.addGround(sx + a0, sz + l0, sx + a1, sz + l1, 0.02, col);
          else m.addGround(sx + l0, sz + a0, sx + l1, sz + a1, 0.02, col);
        };
        const plus = horiz ? -1 : 1; // lateral sign of the lane travelling in the + direction
        // zebra crossings at both ends
        for (let l = -7.2; l < 7.2; l += 1.2) {
          rect(0.6, 3.6, l, l + 0.6, WHITE_M);
          rect(BLOCK - 3.6, BLOCK - 0.6, l, l + 0.6, WHITE_M);
        }
        // stop lines
        rect(BLOCK - 4.6, BLOCK - 4.2, Math.min(0.4 * plus, 7.6 * plus), Math.max(0.4 * plus, 7.6 * plus), WHITE_M);
        rect(4.2, 4.6, Math.min(-0.4 * plus, -7.6 * plus), Math.max(-0.4 * plus, -7.6 * plus), WHITE_M);
        // double yellow centre line
        rect(5.2, BLOCK - 5.2, -0.24, -0.09, YELLOW_M);
        rect(5.2, BLOCK - 5.2, 0.09, 0.24, YELLOW_M);
        // dashed lane dividers
        for (let a = 6.5; a < BLOCK - 9; a += 7) {
          rect(a, a + 3, 3.92, 4.08, WHITE_M);
          rect(a, a + 3, -4.08, -3.92, WHITE_M);
        }
      }
    }
  }

  private buildSlab(b: BlockInfo): void {
    const y = CURB;
    const { minX, maxX, minZ, maxZ } = b;
    if (b.kind === "park" || b.kind === "residential" || b.kind === "suburb") {
      const s = SIDEWALK;
      this.walk.addGround(minX, minZ, maxX, minZ + s, y, WHITE, 4);
      this.walk.addGround(minX, maxZ - s, maxX, maxZ, y, WHITE, 4);
      this.walk.addGround(minX, minZ + s, minX + s, maxZ - s, y, WHITE, 4);
      this.walk.addGround(maxX - s, minZ + s, maxX, maxZ - s, y, WHITE, 4);
      this.grass.addGround(minX + s, minZ + s, maxX - s, maxZ - s, y, WHITE, 6);
    } else {
      this.walk.addGround(minX, minZ, maxX, maxZ, y, WHITE, 4);
    }
    const curb: RGB = [0.62, 0.62, 0.6];
    this.walk.addWall(minX, minZ, maxX, minZ, 0, y, 0, -1, curb, 0, 0, 1, 1);
    this.walk.addWall(minX, maxZ, maxX, maxZ, 0, y, 0, 1, curb, 0, 0, 1, 1);
    this.walk.addWall(minX, minZ, minX, maxZ, 0, y, -1, 0, curb, 0, 0, 1, 1);
    this.walk.addWall(maxX, minZ, maxX, maxZ, 0, y, 1, 0, curb, 0, 0, 1, 1);
    this.havok.createStaticBox(new Vector3(BLOCK, y, BLOCK), new Vector3(b.cx, y / 2, b.cz));
  }

  /** Street lamps, trees and small props along the four sidewalks of a block. */
  private buildStreetFurniture(b: BlockInfo): void {
    const lamp = this.blueprints.props["street_lamp"];
    const y = CURB;
    const lampAt = (x: number, z: number, yaw: number): void => {
      if (!lamp) return;
      const m = placement(x, y, z, yaw);
      for (const p of lamp.parts) addPart(this.props, p, undefined, m);
      this.havok.createStaticBox(new Vector3(0.28, 7.2, 0.28), new Vector3(x, y + 3.6, z));
      const pool = this.poolMesh.createInstance("pool");
      pool.position.set(x + Math.sin(yaw) * 1.7, 0.05, z + Math.cos(yaw) * 1.7);
      pool.scaling.set(15, 1, 15);
      pool.isVisible = false;
      pool.isPickable = false;
      pool.freezeWorldMatrix();
      this.poolInstances.push(pool);
    };
    const off = 0.7;
    lampAt(b.cx, b.minZ + off, Math.PI);
    lampAt(b.cx, b.maxZ - off, 0);
    lampAt(b.minX + off, b.cz, -Math.PI / 2);
    lampAt(b.maxX - off, b.cz, Math.PI / 2);

    if (b.kind === "midtown" || b.kind === "downtown") {
      const rng = this.rng;
      const mid = 2.2;
      this.addTree(b.cx + rng.range(-3, 3), b.minZ + mid, y, rng);
      this.addTree(b.cx + rng.range(-3, 3), b.maxZ - mid, y, rng);
      this.addTree(b.minX + mid, b.cz + rng.range(-3, 3), y, rng);
      this.addTree(b.maxX - mid, b.cz + rng.range(-3, 3), y, rng);
    }
    if (b.kind === "midtown" || b.kind === "residential") {
      const rng = this.rng;
      if (rng.chance(0.5)) this.addBreakable("bin", b.cx + 9, y, b.minZ + 1.4);
      if (rng.chance(0.5)) this.addBreakable("bin", b.cx - 9, y, b.maxZ - 1.4);
      if (rng.chance(0.35)) this.addBreakable("hydrant", b.minX + 1.2, y, b.cz + 9);
      if (rng.chance(0.3)) this.addProp("bench", b.cx, y, b.maxZ - 1.6, Math.PI);
      if (rng.chance(0.22)) this.addProp("bus_stop", b.cx - 6, y, b.minZ + 1.9, 0);
    }
  }

  private addProp(id: string, x: number, y: number, z: number, yaw: number): void {
    const bp = this.blueprints.props[id];
    if (!bp) return;
    const m = placement(x, y, z, yaw);
    for (const p of bp.parts) addPart(this.props, p, undefined, m);
    if (bp.collider) {
      const s = bp.collider.size;
      const c = bp.collider.pos;
      const cx = x + c[0] * Math.cos(yaw) + c[2] * Math.sin(yaw);
      const cz = z - c[0] * Math.sin(yaw) + c[2] * Math.cos(yaw);
      this.havok.createStaticBox(new Vector3(s[0], s[1], s[2]), new Vector3(cx, y + c[1], cz), yaw);
    }
  }

  /** Small dynamic prop that can be knocked over by cars. */
  private addBreakable(id: string, x: number, y: number, z: number): void {
    const bp = this.blueprints.props[id];
    const src = this.breakableMeshes.get(id);
    if (!bp || !src || !bp.collider) return;
    const inst = src.createInstance(`break-${id}`);
    inst.position.set(x, y, z);
    inst.rotation.y = this.rng.range(0, TAU);
    inst.isPickable = false;
    const s = bp.collider.size;
    const c = bp.collider.pos;
    const { body } = this.havok.createBoxBody(
      inst,
      new Vector3(s[0], s[1], s[2]),
      PhysicsMotionType.DYNAMIC,
      CG.PROP,
      CG.ALL,
      0.6,
      0.15,
      new Vector3(c[0], c[1], c[2]),
    );
    body.setMassProperties({ mass: bp.dynamic ?? 20, centerOfMass: new Vector3(0, c[1] - s[1] * 0.2, 0) });
    body.setAngularDamping(0.4);
    body.setLinearDamping(0.2);
    this.breakables.push({ mesh: inst, body });
  }

  private addTree(x: number, z: number, y: number, rng: RNG, type?: string): void {
    const id = type ?? (rng.chance(0.72) ? "tree_round" : "tree_pine");
    const src = this.treeMeshes.get(id);
    if (!src) return;
    const scale = rng.range(0.8, 1.35);
    const inst = src.createInstance("tree");
    inst.position.set(x, y, z);
    inst.scaling.set(scale, scale * rng.range(0.9, 1.15), scale);
    inst.rotation.y = rng.range(0, TAU);
    inst.isPickable = false;
    inst.freezeWorldMatrix();
    this.treeInstances.push(inst);
    this.havok.createStaticCylinder(0.5 * scale, 3 * scale, new Vector3(x, y + 1.5 * scale, z));
  }

  private buildPark(b: BlockInfo): void {
    const rng = this.rng;
    const y = CURB;
    const { minX, maxX, minZ, maxZ, cx, cz } = b;
    const path: RGB = [0.78, 0.72, 0.6];
    // crossing paths
    this.walk.addGround(cx - 1.5, minZ + SIDEWALK, cx + 1.5, maxZ - SIDEWALK, y + 0.012, path, 4);
    this.walk.addGround(minX + SIDEWALK, cz - 1.5, maxX - SIDEWALK, cz + 1.5, y + 0.012, path, 4);
    const centre = `${b.i},${b.j}` === "4,4" || `${b.i},${b.j}` === "5,5";
    if (centre) {
      // pond
      this.water.addCylinder(new Vector3(cx, y + 0.03, cz), 17, 0.05, 17, WHITE, 18);
    } else {
      this.addProp("statue", cx, y, cz, 0);
    }
    for (let k = 0; k < 24; k++) {
      const x = rng.range(minX + SIDEWALK + 2, maxX - SIDEWALK - 2);
      const z = rng.range(minZ + SIDEWALK + 2, maxZ - SIDEWALK - 2);
      if (Math.abs(x - cx) < 3 || Math.abs(z - cz) < 3) continue;
      if (centre && Math.hypot(x - cx, z - cz) < 10.5) continue;
      this.addTree(x, z, y, rng);
    }
    this.addProp("bench", cx + 4, y, cz - 2.2, Math.PI);
    this.addProp("bench", cx - 4, y, cz + 2.2, 0);
    this.addBreakable("bin", cx + 2.2, y, cz + 2.2);
  }

  private buildParkingLot(cx: number, cz: number, cw: number, cd: number, y: number, rng: RNG): void {
    const w = cw - 2.5;
    const d = cd - 2.5;
    this.road.addGround(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2, y + 0.015, [0.82, 0.82, 0.82], 8);
    const line: RGB = [0.92, 0.92, 0.9];
    const spots = Math.max(2, Math.floor(w / 3.4));
    const sw = w / spots;
    const alongX = w >= d;
    for (let s = 0; s < spots; s++) {
      const a = -w / 2 + s * sw;
      for (const side of [-1, 1]) {
        if (alongX) {
          this.marks.addGround(cx + a, cz + side * (d / 2 - 5.4), cx + a + 0.12, cz + side * (d / 2 - 0.3), y + 0.03, line);
          if (s < spots - 1) {
            this.parkingSpots.push({ x: cx + a + sw / 2, z: cz + side * (d / 2 - 2.9), yaw: side > 0 ? Math.PI : 0 });
          }
        } else {
          this.marks.addGround(cx + side * (w / 2 - 5.4), cz + a, cx + side * (w / 2 - 0.3), cz + a + 0.12, y + 0.03, line);
          if (s < spots - 1) {
            this.parkingSpots.push({ x: cx + side * (w / 2 - 2.9), z: cz + a + sw / 2, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
          }
        }
      }
    }
    void rng;
  }

  private addBuilding(bp: BuildingBlueprint, cx: number, cz: number, w: number, d: number, floors: number, y0: number, rng: RNG): void {
    const h = floors * FLOOR;
    const tint = hexToRgb(rng.pick(bp.tints));
    const batch = this.facadeBatch(bp.style);
    const u0 = rng.pick([0, 0.5]);
    const shopH = bp.shop && floors >= 2 ? FLOOR : 0;
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const v0 = shopH / TILE;
    const v1 = h / TILE;
    batch.addWall(x1, z1, x1, z0, y0 + shopH, y0 + h, 1, 0, tint, u0, v0, u0 + d / TILE, v1);
    batch.addWall(x0, z0, x0, z1, y0 + shopH, y0 + h, -1, 0, tint, u0, v0, u0 + d / TILE, v1);
    batch.addWall(x0, z1, x1, z1, y0 + shopH, y0 + h, 0, 1, tint, u0, v0, u0 + w / TILE, v1);
    batch.addWall(x1, z0, x0, z0, y0 + shopH, y0 + h, 0, -1, tint, u0, v0, u0 + w / TILE, v1);

    if (shopH > 0) {
      const sb = this.shops[rng.int(0, 1)];
      const e = 0.06;
      sb.addWall(x1 + e, z1, x1 + e, z0, y0, y0 + shopH, 1, 0, WHITE, 0, 0, d / TILE, 1);
      sb.addWall(x0 - e, z0, x0 - e, z1, y0, y0 + shopH, -1, 0, WHITE, 0, 0, d / TILE, 1);
      sb.addWall(x0, z1 + e, x1, z1 + e, y0, y0 + shopH, 0, 1, WHITE, 0, 0, w / TILE, 1);
      sb.addWall(x1, z0 - e, x0, z0 - e, y0, y0 + shopH, 0, -1, WHITE, 0, 0, w / TILE, 1);
    }

    // roof
    const top = y0 + h;
    const roofTint: RGB = rng.chance(0.5) ? [0.9, 0.9, 0.92] : [0.72, 0.72, 0.76];
    if (bp.roof === "gable") {
      const ridge = 2.6;
      const col: RGB = rng.pick([
        [1.5, 0.62, 0.45],
        [0.75, 0.8, 0.95],
        [1.1, 1.0, 0.85],
        [0.6, 0.62, 0.66],
      ]);
      const e = 0.5;
      if (w >= d) {
        const n1 = new Vector3(0, d / 2, ridge).normalize();
        const n2 = new Vector3(0, d / 2, -ridge).normalize();
        this.roof.addQuad(new Vector3(x0 - e, top, z1 + e), new Vector3(x1 + e, top, z1 + e), new Vector3(x1 + e, top + ridge, cz), new Vector3(x0 - e, top + ridge, cz), n1, col, 0, 0, 1, 1);
        this.roof.addQuad(new Vector3(x1 + e, top, z0 - e), new Vector3(x0 - e, top, z0 - e), new Vector3(x0 - e, top + ridge, cz), new Vector3(x1 + e, top + ridge, cz), n2, col, 0, 0, 1, 1);
        this.roof.addTriangle(new Vector3(x1, top, z0), new Vector3(x1, top, z1), new Vector3(x1, top + ridge, cz), new Vector3(1, 0, 0), tint);
        this.roof.addTriangle(new Vector3(x0, top, z1), new Vector3(x0, top, z0), new Vector3(x0, top + ridge, cz), new Vector3(-1, 0, 0), tint);
      } else {
        const n1 = new Vector3(w / 2, 0, ridge).normalize();
        const n2 = new Vector3(-w / 2, 0, ridge).normalize();
        this.roof.addQuad(new Vector3(x1 + e, top, z1 + e), new Vector3(x1 + e, top, z0 - e), new Vector3(cx, top + ridge, z0 - e), new Vector3(cx, top + ridge, z1 + e), n1, col, 0, 0, 1, 1);
        this.roof.addQuad(new Vector3(x0 - e, top, z0 - e), new Vector3(x0 - e, top, z1 + e), new Vector3(cx, top + ridge, z1 + e), new Vector3(cx, top + ridge, z0 - e), n2, col, 0, 0, 1, 1);
        this.roof.addTriangle(new Vector3(x0, top, z1), new Vector3(x1, top, z1), new Vector3(cx, top + ridge, z1), new Vector3(0, 0, 1), tint);
        this.roof.addTriangle(new Vector3(x1, top, z0), new Vector3(x0, top, z0), new Vector3(cx, top + ridge, z0), new Vector3(0, 0, -1), tint);
      }
    } else {
      this.roof.addGround(x0, z0, x1, z1, top, roofTint, 6);
      if (bp.roofDetails) {
        const n = rng.int(1, 3);
        for (let k = 0; k < n; k++) {
          const bw = rng.range(2, 5);
          const bd = rng.range(2, 5);
          const bh = rng.range(1.2, 3.2);
          const bx = rng.range(x0 + bw, x1 - bw);
          const bz = rng.range(z0 + bd, z1 - bd);
          if (bx - bw / 2 < x0 || bx + bw / 2 > x1 || bz - bd / 2 < z0 || bz + bd / 2 > z1) continue;
          this.roof.addBox(new Vector3(bx, top + bh / 2, bz), new Vector3(bw, bh, bd), [0.8, 0.82, 0.86], { skip: "y" });
        }
      }
    }

    this.havok.createStaticBox(new Vector3(w, h, d), new Vector3(cx, y0 + h / 2, cz));
    this.buildings.push({ x: cx, z: cz, w, d, h });
  }

  private specialOf(bi: number, bj: number): SpecialDef | undefined {
    return SPECIALS.find((s) => s.bi === bi && s.bj === bj);
  }

  private fillBlock(b: BlockInfo, kind: District): void {
    const rng = this.rng;
    const I = BLOCK - 2 * SIDEWALK;
    const x0 = b.minX + SIDEWALK;
    const z0 = b.minZ + SIDEWALK;
    const y = CURB;
    const special = this.specialOf(b.i, b.j);
    if (special) {
      this.buildSpecial(special, b);
      return;
    }

    if (kind === "downtown" || kind === "midtown") {
      const nx = rng.pick([2, 3]);
      const nz = rng.pick([2, 2, 3]);
      const cw = I / nx;
      const cd = I / nz;
      const options = this.blueprints.buildings.filter((bp) => bp.districts.includes(kind));
      const weights = options.map((o) => o.weight);
      const boost = kind === "downtown" ? Math.max(0, 3.6 - Math.hypot(b.i - 4.5, b.j - 4.5)) * 1.6 : 0;
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          const cx = x0 + (ix + 0.5) * cw;
          const cz = z0 + (iz + 0.5) * cd;
          if (rng.chance(0.11)) {
            this.buildParkingLot(cx, cz, cw, cd, y, rng);
            continue;
          }
          const bp = rng.weighted(options, weights);
          const w = Math.floor((cw - 2.4) / FLOOR) * FLOOR;
          const d = Math.floor((cd - 2.4) / FLOOR) * FLOOR;
          const floors = Math.max(bp.minFloors, Math.round(rng.range(bp.minFloors, bp.maxFloors) + boost * rng.range(0.3, 1)));
          this.addBuilding(bp, cx, cz, w, d, floors, y, rng);
        }
      }
      return;
    }

    if (kind === "residential" || kind === "suburb") {
      const n = 3;
      const cs = I / n;
      const options = this.blueprints.buildings.filter((bp) => bp.districts.includes(kind));
      const weights = options.map((o) => o.weight);
      for (let iz = 0; iz < n; iz++) {
        for (let ix = 0; ix < n; ix++) {
          const cx = x0 + (ix + 0.5) * cs;
          const cz = z0 + (iz + 0.5) * cs;
          if (rng.chance(0.14)) {
            this.addTree(cx - 3, cz + 2, y, rng);
            this.addTree(cx + 3.5, cz - 3, y, rng);
            continue;
          }
          const bp = rng.weighted(options, weights);
          const size = bp.roof === "gable" ? 10.5 : 14;
          const floors = rng.int(bp.minFloors, bp.maxFloors);
          const jx = bp.roof === "gable" ? rng.range(-1.6, 1.6) : 0;
          const jz = bp.roof === "gable" ? rng.range(-1.6, 1.6) : 0;
          this.addBuilding(bp, cx + jx, cz + jz, size, size, floors, y, rng);
          if (bp.roof === "gable" && rng.chance(0.7)) {
            const sx = rng.chance(0.5) ? -1 : 1;
            const sz = rng.chance(0.5) ? -1 : 1;
            this.addTree(cx + sx * 6.6, cz + sz * 6.6, y, rng);
          }
        }
      }
      return;
    }

    // industrial
    const n = 2;
    const cs = I / n;
    const bp = this.blueprints.buildings.find((b2) => b2.districts.includes("industrial")) ?? this.blueprints.buildings[0];
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const cx = x0 + (ix + 0.5) * cs;
        const cz = z0 + (iz + 0.5) * cs;
        if (rng.chance(0.18)) {
          this.buildParkingLot(cx, cz, cs, cs, y, rng);
          for (let k = 0; k < 4; k++) this.addBreakable("cone", cx + rng.range(-7, 7), y + 0.02, cz + rng.range(-7, 7));
          continue;
        }
        this.addBuilding(bp, cx, cz, 21, 21, rng.int(bp.minFloors, bp.maxFloors), y, rng);
      }
    }
  }

  private buildSpecial(s: SpecialDef, b: BlockInfo): void {
    const rng = this.rng;
    const y = CURB;
    const find = (id: string): BuildingBlueprint => this.blueprints.buildings.find((bp) => bp.id === id) ?? this.blueprints.buildings[0];
    const poi = (name: string, yaw: number, radius = 3.4): void => {
      const off = s.onRoad ? 2.6 : -2;
      let x = b.cx;
      let z = b.cz;
      if (s.side === "n") z = b.minZ - off;
      else if (s.side === "s") z = b.maxZ + off;
      else if (s.side === "e") x = b.maxX + off;
      else x = b.minX - off;
      this.pois[s.id] = { id: s.id, name, x, z, yaw, radius };
    };
    const sign = (text: string, bg: string, fg: string, x: number, yy: number, z: number, fx: number, fz: number, w: number, h: number): void => {
      this.makeSign(text, bg, fg, x, yy, z, Math.atan2(-fx, -fz), w, h);
    };

    switch (s.id) {
      case "bank": {
        const bp = find("office_block");
        const cx = b.cx - 3;
        this.addBuilding(bp, cx, b.cz, 31.5, 35, 5, y, rng);
        const fx = cx + 15.75 + 2.4;
        for (let k = 0; k < 6; k++) {
          const pz = b.cz - 15 + k * 6;
          this.props.addCylinder(new Vector3(fx, y + 7, pz), 1.3, 14, 1.3, [0.92, 0.9, 0.86], 10, { capBottom: true });
        }
        this.props.addBox(new Vector3(fx, y + 14.6, b.cz), new Vector3(2.4, 1.2, 33), [0.9, 0.88, 0.84]);
        this.props.addBox(new Vector3(fx + 0.4, y + 0.3, b.cz), new Vector3(4.4, 0.6, 33), [0.8, 0.8, 0.78]);
        sign("BANK", "#16324f", "#f4d58d", fx + 1.3, y + 16.6, b.cz, 1, 0, 14, 2.8);
        poi("Turrini Bank", 0, 4);
        break;
      }
      case "police": {
        const bp = find("dark_tower");
        const cz = b.cz + 2;
        this.addBuilding(bp, b.cx, cz, 28, 28, 4, y, rng);
        this.props.addBox(new Vector3(b.cx, y + 3.2, cz + 14.1), new Vector3(28.2, 0.8, 0.2), [0.15, 0.3, 0.75]);
        sign("POLICE", "#0f2a5c", "#ffffff", b.cx, y + 11.5, cz + 14.3, 0, 1, 12, 2.4);
        poi("Police Station", 0, 3.2);
        break;
      }
      case "depot": {
        const bp = find("warehouse");
        this.addBuilding(bp, b.cx - 2, b.cz, 31.5, 35, 3, y, rng);
        sign("TURRINI EXPRESS", "#f2b01e", "#1b1b1b", b.cx - 2 + 15.75 + 0.25, y + 8.5, b.cz, 1, 0, 18, 2.6);
        poi("Courier Depot", 0, 4);
        break;
      }
      case "garage1":
      case "garage2": {
        const bp = find("brick_apartment");
        this.addBuilding(bp, b.cx, b.cz, 21, 21, 2, y, rng);
        const dir = s.side === "s" ? 1 : -1;
        const zf = b.cz + dir * 10.6;
        this.props.addBox(new Vector3(b.cx, y + 2.3, zf), new Vector3(9, 4.6, 0.3), [0.08, 0.09, 0.1]);
        this.props.addBox(new Vector3(b.cx, y + 4.9, zf + dir * 0.4), new Vector3(10.5, 0.5, 1.2), [0.95, 0.55, 0.1]);
        sign("GARAGE", "#e2571c", "#ffffff", b.cx, y + 6.4, zf + dir * 0.3, 0, dir, 9, 1.9);
        poi("Garage", s.side === "s" ? 0 : Math.PI, 4);
        break;
      }
      case "taxi": {
        const bp = find("shop_row");
        this.addBuilding(bp, b.cx + 2, b.cz, 21, 28, 3, y, rng);
        sign("TAXI", "#f2c200", "#111111", b.cx + 2 - 10.6, y + 8, b.cz, -1, 0, 8, 2.2);
        poi("Taxi Stand", Math.PI, 4);
        break;
      }
    }
  }

  private makeSign(text: string, bg: string, fg: string, x: number, y: number, z: number, yaw: number, w: number, h: number): void {
    const tw = 512;
    const th = Math.max(32, Math.round((512 * h) / w));
    const tex = new DynamicTexture(`sign-${text}`, { width: tw, height: th }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, tw, th);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, tw - 12, th - 12);
    ctx.fillStyle = fg;
    ctx.font = `bold ${Math.round(th * 0.62)}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, tw / 2, th / 2 + 2, tw - 30);
    tex.update();
    const mat = new StandardMaterial(`sign-mat-${text}`, this.scene);
    mat.diffuseTexture = tex;
    mat.emissiveColor = new Color3(0.45, 0.45, 0.45);
    mat.specularColor = new Color3(0, 0, 0);
    const plane = MeshBuilder.CreatePlane(`sign-${text}`, { width: w, height: h }, this.scene);
    plane.material = mat;
    plane.position.set(x, y, z);
    plane.rotation.y = yaw;
    plane.isPickable = false;
    plane.freezeWorldMatrix();
    this.meshes.push(plane);
  }

  private buildSignals(): void {
    const g = this.graph;
    const bp = this.blueprints.props["traffic_light"];
    const hw = ROAD / 2;
    const pole = 0.75;
    const y = CURB;
    const lampAt = (x: number, yy: number, z: number, yaw: number): InstancedMesh => {
      const inst = this.lampMesh.createInstance("signal");
      inst.position.set(x, yy, z);
      inst.rotation.y = yaw;
      inst.isPickable = false;
      inst.instancedBuffers.color = new Color4(0.12, 0.12, 0.12, 1);
      inst.freezeWorldMatrix();
      return inst;
    };
    for (const node of g.nodes) {
      for (const id of node.links) {
        const n = g.nodes[id];
        const dx = Math.sign(node.x - n.x);
        const dz = Math.sign(node.z - n.z);
        const rx = dz;
        const rz = -dx;
        const px = node.x + dx * (hw + pole) + rx * (hw + pole);
        const pz = node.z + dz * (hw + pole) + rz * (hw + pole);
        const yaw = Math.atan2(dx, dz);
        if (bp) {
          const m = placement(px, y, pz, yaw);
          for (const p of bp.parts) addPart(this.props, p, undefined, m);
        }
        const cs = Math.cos(yaw);
        const sn = Math.sin(yaw);
        const lamps: SignalLamp = { red: lampAt(0, 0, 0, yaw), yellow: lampAt(0, 0, 0, yaw), green: lampAt(0, 0, 0, yaw) };
        const defs: [keyof SignalLamp, number][] = [
          ["red", 5.82],
          ["yellow", 5.4],
          ["green", 4.98],
        ];
        for (const [key, ly] of defs) {
          const lz = -0.2;
          lamps[key].position.set(px + lz * sn, y + ly, pz + lz * cs);
          lamps[key].freezeWorldMatrix();
        }
        (Math.abs(dz) > 0.5 ? this.signalLamps.ns : this.signalLamps.ew).push(lamps);
      }
    }
  }

  private buildOutskirts(): void {
    const rng = this.rng;
    const H = this.graph.half;
    for (let k = 0; k < 190; k++) {
      const side = rng.int(0, 3);
      const t = rng.range(-H - OUTSKIRT + 6, H + OUTSKIRT - 6);
      const d = H + rng.range(6, OUTSKIRT - 8);
      const x = side === 0 ? t : side === 1 ? t : side === 2 ? -d : d;
      const z = side === 0 ? -d : side === 1 ? d : t;
      this.addTree(x, z, 0, rng);
    }
  }

  private buildPois(): void {
    // race start on the west perimeter road
    const g = this.graph;
    const b = this.blockAt(0, 4);
    const x = g.roadCoord(0);
    const z = b.cz;
    this.pois["race"] = { id: "race", name: "Race Start", x: x + 2, z, yaw: 0, radius: 4.5 };
    const post: RGB = [0.2, 0.2, 0.22];
    for (const s of [-1, 1]) {
      this.props.addBox(new Vector3(x + s * 9.4, 3.4, z), new Vector3(0.5, 6.8, 0.5), post);
      this.havok.createStaticBox(new Vector3(0.5, 6.8, 0.5), new Vector3(x + s * 9.4, 3.4, z));
    }
    this.props.addBox(new Vector3(x, 6.9, z), new Vector3(19.3, 0.3, 0.4), post);
    this.makeSign("START", "#111111", "#ffffff", x, 5.7, z - 0.25, Math.PI, 17, 1.9);
    this.makeSign("START", "#111111", "#ffffff", x, 5.7, z + 0.25, 0, 17, 1.9);

    // player start: north sidewalk of the block south-east of the central park
    const sb = this.blockAt(5, 6);
    this.pois["spawn"] = { id: "spawn", name: "Start", x: sb.cx + 9, z: sb.minZ + 2, yaw: Math.PI / 2, radius: 2 };
    this.pois["spawnCar"] = { id: "spawnCar", name: "Start Car", x: sb.cx + 14, z: sb.minZ - 2.6, yaw: -Math.PI / 2, radius: 2 };
  }

  /** X coordinate of the road centre line for grid index i. */
  roadX(i: number): number {
    return this.graph.roadCoord(i);
  }
}
