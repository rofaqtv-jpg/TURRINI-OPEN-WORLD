import { PhysicsMotionType, Quaternion, TransformNode, Vector3, type PhysicsBody, type PhysicsShapeCapsule } from "@babylonjs/core";
import type { Game } from "../core/Game";
import { CG } from "../physics/HavokManager";
import { CharacterRig } from "../player/CharacterAnimation";
import { damp, dampAngle, RNG } from "../utils/math";
import type { CharacterBlueprint } from "../utils/Types";
import { CITY, type BlockInfo } from "../world/CityManager";

const { N } = CITY;
const HALF = 0.55;
const RADIUS = 0.3;
const CENTRE = HALF + RADIUS;

export interface Pedestrian {
  rig: CharacterRig;
  node: TransformNode;
  body: PhysicsBody;
  shape: PhysicsShapeCapsule;
  state: "walk" | "flee" | "ragdoll";
  block: BlockInfo;
  corner: number;
  dir: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  base: number;
  timer: number;
}

const SHIRTS = ["#3d6fb3", "#b84a7a", "#2f8f6b", "#d98a2b", "#6b4fb3", "#c0392b", "#e8e8e8", "#2c3e50", "#16a085", "#f1c40f"];
const PANTS = ["#3a3f47", "#2c3350", "#d8d2c4", "#5b4636", "#1f2328", "#4a5a7a"];
const SKIN = ["#e2b08a", "#d9a47c", "#eac09c", "#8d5a3b", "#c68642", "#f1c9a5"];
const HAIR = ["#1c1c1c", "#2a1a10", "#6b3f22", "#b08a4a", "#8a8a8a", "#3a2418"];

/**
 * Sidewalk pedestrians. They stroll around city blocks, run from danger and
 * turn into physics ragdolls when a car hits them.
 */
export class PedestrianSystem {
  readonly peds: Pedestrian[] = [];
  desired = 16;

  private readonly rng = new RNG(777);
  private readonly quat = new Quaternion();
  private readonly tmp = new Vector3();
  private spawnTimer = 0;

  constructor(
    private readonly game: Game,
    private readonly blueprints: CharacterBlueprint[],
  ) {}

  spawnInitial(): void {
    for (let i = 0; i < this.desired; i++) this.spawn(null);
  }

  private corners(b: BlockInfo): { x: number; z: number }[] {
    return [
      { x: b.minX + 2, z: b.minZ + 2 },
      { x: b.maxX - 2, z: b.minZ + 2 },
      { x: b.maxX - 2, z: b.maxZ - 2 },
      { x: b.minX + 2, z: b.maxZ - 2 },
    ];
  }

  private spawn(near: Vector3 | null): void {
    const game = this.game;
    const city = game.world.city;
    const pp = game.player.position;
    for (let tries = 0; tries < 30; tries++) {
      const p = city.randomSidewalk(this.rng, near ?? pp, near ? 0 : 28);
      const bi = Math.max(0, Math.min(N - 1, Math.floor((p.x + city.graph.half) / city.graph.pitch)));
      const bj = Math.max(0, Math.min(N - 1, Math.floor((p.z + city.graph.half) / city.graph.pitch)));
      if (this.peds.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 4)) continue;
      const bp = this.rng.pick(this.blueprints);
      const rig = new CharacterRig(game.scene, bp, {
        shirt: this.rng.pick(SHIRTS),
        pants: this.rng.pick(PANTS),
        skin: this.rng.pick(SKIN),
        hair: this.rng.pick(HAIR),
        accent: this.rng.pick(SHIRTS),
      });
      const node = new TransformNode("ped", game.scene);
      node.rotationQuaternion = Quaternion.Identity();
      const { body, shape } = game.havok.createCapsuleBody(node, HALF, RADIUS, PhysicsMotionType.ANIMATED, CG.PED, CG.VEHICLE | CG.PLAYER | CG.PROP);
      const y = city.groundHeight(p.x, p.z);
      const ped: Pedestrian = {
        rig,
        node,
        body,
        shape,
        state: "walk",
        block: city.blockAt(bi, bj),
        corner: 0,
        dir: this.rng.chance(0.5) ? 1 : -1,
        x: p.x,
        y,
        z: p.z,
        yaw: this.rng.range(0, Math.PI * 2),
        speed: 0,
        base: this.rng.range(1.15, 1.7),
        timer: 0,
      };
      for (const m of rig.shadowCasters) game.world.addShadowCaster(m);
      this.peds.push(ped);
      return;
    }
  }

  update(dt: number): void {
    const game = this.game;
    const city = game.world.city;
    const pp = game.player.position;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 2;
      if (this.peds.length < this.desired) this.spawn(null);
    }

    for (const p of this.peds) {
      if (p.state === "ragdoll") {
        p.timer += dt;
        const pos = p.node.position;
        const q = p.node.rotationQuaternion!;
        p.rig.setRotation(q);
        this.tmp.set(0, -CENTRE, 0);
        this.tmp.applyRotationQuaternionInPlace(q);
        p.rig.root.position.set(pos.x + this.tmp.x, pos.y + this.tmp.y, pos.z + this.tmp.z);
        if (p.timer > 6 && Math.hypot(pos.x - pp.x, pos.z - pp.z) > 55) this.respawn(p);
        continue;
      }

      // danger check: a fast car heading towards us, or a siren nearby
      if (p.state === "walk") {
        for (const v of game.vehicles.vehicles) {
          const dx = p.x - v.position.x;
          const dz = p.z - v.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 32) continue;
          if (v.sirenOn || (d < 11 && Math.abs(v.speed) > 5)) {
            const f = v.forward;
            const closing = (dx * f.x + dz * f.z) / (d || 1);
            if (v.sirenOn || closing > 0.35) {
              p.state = "flee";
              p.timer = 2.4;
              break;
            }
          }
        }
      } else {
        p.timer -= dt;
        if (p.timer <= 0) p.state = "walk";
      }

      const target = this.corners(p.block)[(p.corner + p.dir + 4) % 4];
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.7) {
        this.atCorner(p);
        continue;
      }
      const want = p.base * (p.state === "flee" ? 2.9 : 1);
      p.speed = damp(p.speed, want, 5, dt);
      p.yaw = dampAngle(p.yaw, Math.atan2(dx, dz), 8, dt);
      const step = Math.min(d, p.speed * dt);
      p.x += (dx / d) * step;
      p.z += (dz / d) * step;
      p.y = damp(p.y, city.groundHeight(p.x, p.z), 14, dt);
      p.node.position.set(p.x, p.y + CENTRE, p.z);
      Quaternion.RotationYawPitchRollToRef(p.yaw, 0, 0, this.quat);
      p.node.rotationQuaternion!.copyFrom(this.quat);
      p.body.setTargetTransform(p.node.position, p.node.rotationQuaternion!);
      p.rig.root.position.set(p.x, p.y, p.z);
      p.rig.root.rotation.y = p.yaw;
      p.rig.update(dt, p.speed, false);
    }
  }

  private atCorner(p: Pedestrian): void {
    const city = this.game.world.city;
    const rng = this.rng;
    if (rng.chance(0.24)) {
      // cross the street to a neighbouring block
      const sx = p.corner === 1 || p.corner === 2 ? 1 : -1;
      const sz = p.corner >= 2 ? 1 : -1;
      const options: { block: BlockInfo; corner: number }[] = [];
      const bi = p.block.i + sx;
      const bj = p.block.j + sz;
      if (bi >= 0 && bi < N) options.push({ block: city.blockAt(bi, p.block.j), corner: sx > 0 ? 0 : 1 });
      if (bj >= 0 && bj < N) options.push({ block: city.blockAt(p.block.i, bj), corner: sz > 0 ? 3 : 2 });
      if (options.length) {
        const o = rng.pick(options);
        p.block = o.block;
        p.corner = o.corner;
        p.dir = rng.chance(0.5) ? 1 : -1;
        return;
      }
    }
    p.corner = (p.corner + p.dir + 4) % 4;
    if (rng.chance(0.12)) p.dir = -p.dir;
  }

  /** A vehicle ran over this pedestrian. */
  hit(p: Pedestrian, velocity: Vector3): void {
    if (p.state === "ragdoll") return;
    p.state = "ragdoll";
    p.timer = 0;
    p.body.setMotionType(PhysicsMotionType.DYNAMIC);
    const props = p.body.computeMassProperties();
    p.body.setMassProperties({ mass: 70, inertia: props.inertia, centerOfMass: props.centerOfMass });
    // impulse (J = m * v) both sets the launch velocity and wakes the body up
    p.body.applyImpulse(velocity.scale(70), p.node.position);
    p.body.setAngularVelocity(new Vector3(this.rng.range(-6, 6), this.rng.range(-3, 3), this.rng.range(-6, 6)));
  }

  private respawn(p: Pedestrian): void {
    const game = this.game;
    const spot = game.world.city.randomSidewalk(this.rng, game.player.position, 90);
    p.state = "walk";
    p.timer = 0;
    p.x = spot.x;
    p.z = spot.z;
    p.y = game.world.city.groundHeight(spot.x, spot.z);
    p.speed = 0;
    p.body.setMotionType(PhysicsMotionType.ANIMATED);
    p.node.position.set(p.x, p.y + CENTRE, p.z);
    p.node.rotationQuaternion!.copyFrom(Quaternion.Identity());
    p.body.setTargetTransform(p.node.position, p.node.rotationQuaternion!);
    if (p.rig.root.rotationQuaternion) p.rig.root.rotationQuaternion = null;
    p.rig.root.rotation.set(0, 0, 0);
    p.rig.root.position.set(p.x, p.y, p.z);
  }
}
