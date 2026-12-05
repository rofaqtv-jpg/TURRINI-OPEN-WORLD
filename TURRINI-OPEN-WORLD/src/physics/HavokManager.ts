import {
  HavokPlugin,
  PhysicsBody,
  PhysicsEngineV2,
  PhysicsMotionType,
  PhysicsPrestepType,
  PhysicsRaycastResult,
  PhysicsShapeBox,
  PhysicsShapeCapsule,
  PhysicsShapeCylinder,
  Quaternion,
  TransformNode,
  Vector3,
  type IRaycastQuery,
  type PhysicsShape,
  type Scene,
} from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";

/** Collision groups (membership / collide masks). */
export const CG = {
  STATIC: 1 << 0,
  PLAYER: 1 << 1,
  VEHICLE: 1 << 2,
  TRAFFIC: 1 << 3,
  PED: 1 << 4,
  PROP: 1 << 5,
  ALL: 0xffff,
} as const;

/** Fixed physics step (seconds). */
export const PHYSICS_STEP = 1 / 60;

const ZERO = Vector3.Zero();

/**
 * Owns the Havok plugin and the Babylon physics engine (v2).
 *
 * The scene's automatic stepping is switched off: the game loop calls `step()`
 * with a fixed timestep so the raycast vehicles stay stable at any frame rate.
 */
export class HavokManager {
  public readonly plugin: HavokPlugin;
  public readonly engine: PhysicsEngineV2;
  public readonly gravity = 9.81;

  private readonly ray = new PhysicsRaycastResult();
  private readonly query: IRaycastQuery = { collideWith: CG.ALL, membership: CG.ALL, shouldHitTriggers: false };
  private readonly teleported: PhysicsBody[] = [];
  private readonly statics: PhysicsBody[] = [];

  private constructor(
    public readonly scene: Scene,
    havok: unknown,
  ) {
    this.plugin = new HavokPlugin(true, havok);
    if (!scene.enablePhysics(new Vector3(0, -this.gravity, 0), this.plugin)) {
      throw new Error("Failed to enable the Havok physics engine");
    }
    const pe = scene.getPhysicsEngine();
    if (!pe) throw new Error("Physics engine missing after enablePhysics()");
    this.engine = pe as unknown as PhysicsEngineV2;
    // We drive the simulation ourselves (fixed timestep, capped sub-steps).
    scene.physicsEnabled = false;
  }

  static async create(scene: Scene, wasmUrl: string): Promise<HavokManager> {
    const res = await fetch(wasmUrl);
    if (!res.ok) throw new Error(`Unable to load Havok WASM (${res.status})`);
    const wasmBinary = await res.arrayBuffer();
    const havok = await HavokPhysics({ wasmBinary, locateFile: () => wasmUrl });
    return new HavokManager(scene, havok);
  }

  /** Advances the simulation by exactly `h` seconds. */
  step(h: number): void {
    const scene = this.scene;
    scene.onBeforePhysicsObservable.notifyObservers(scene);
    this.engine._step(h);
    scene.onAfterPhysicsObservable.notifyObservers(scene);
    if (this.teleported.length) {
      for (const b of this.teleported) {
        b.disablePreStep = true;
        b.setPrestepType(PhysicsPrestepType.DISABLED);
      }
      this.teleported.length = 0;
    }
  }

  raycast(from: Vector3, to: Vector3, collideWith: number, ignoreBody?: PhysicsBody): PhysicsRaycastResult | null {
    this.query.collideWith = collideWith;
    this.query.ignoreBody = ignoreBody;
    this.engine.raycastToRef(from, to, this.ray, this.query);
    return this.ray.hasHit ? this.ray : null;
  }

  filter(shape: PhysicsShape, membership: number, collideMask: number): void {
    shape.filterMembershipMask = membership;
    shape.filterCollideMask = collideMask;
  }

  private staticNode(pos: Vector3, rotY = 0): TransformNode {
    const node = new TransformNode("static", this.scene);
    node.position.copyFrom(pos);
    node.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), rotY);
    return node;
  }

  /** Static box collider. `size` is the full extent in x/y/z. */
  createStaticBox(size: Vector3, pos: Vector3, rotY = 0, membership: number = CG.STATIC): PhysicsBody {
    const node = this.staticNode(pos, rotY);
    const shape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), size, this.scene);
    this.filter(shape, membership, CG.ALL);
    shape.material = { friction: 0.7, restitution: 0.05 };
    const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, this.scene);
    body.shape = shape;
    this.statics.push(body);
    return body;
  }

  createStaticCylinder(diameter: number, height: number, pos: Vector3, membership: number = CG.STATIC): PhysicsBody {
    const node = this.staticNode(pos);
    const shape = new PhysicsShapeCylinder(new Vector3(0, -height / 2, 0), new Vector3(0, height / 2, 0), diameter / 2, this.scene);
    this.filter(shape, membership, CG.ALL);
    shape.material = { friction: 0.7, restitution: 0.05 };
    const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, this.scene);
    body.shape = shape;
    this.statics.push(body);
    return body;
  }

  /** Dynamic or kinematic box body. */
  createBoxBody(
    node: TransformNode,
    size: Vector3,
    motion: PhysicsMotionType,
    membership: number,
    collideMask: number,
    friction = 0.35,
    restitution = 0.1,
    center: Vector3 = Vector3.Zero(),
  ): { body: PhysicsBody; shape: PhysicsShapeBox } {
    const shape = new PhysicsShapeBox(center, Quaternion.Identity(), size, this.scene);
    this.filter(shape, membership, collideMask);
    shape.material = { friction, restitution };
    const body = new PhysicsBody(node, motion, false, this.scene);
    body.shape = shape;
    return { body, shape };
  }

  createCapsuleBody(
    node: TransformNode,
    halfSegment: number,
    radius: number,
    motion: PhysicsMotionType,
    membership: number,
    collideMask: number,
  ): { body: PhysicsBody; shape: PhysicsShapeCapsule } {
    const shape = new PhysicsShapeCapsule(new Vector3(0, -halfSegment, 0), new Vector3(0, halfSegment, 0), radius, this.scene);
    this.filter(shape, membership, collideMask);
    shape.material = { friction: 0.1, restitution: 0 };
    const body = new PhysicsBody(node, motion, false, this.scene);
    body.shape = shape;
    return { body, shape };
  }

  /** Moves a body instantly (teleport) and stops it. */
  teleport(body: PhysicsBody, node: TransformNode, pos: Vector3, rot?: Quaternion): void {
    node.position.copyFrom(pos);
    if (rot) {
      if (!node.rotationQuaternion) node.rotationQuaternion = rot.clone();
      else node.rotationQuaternion.copyFrom(rot);
    }
    body.setLinearVelocity(ZERO);
    body.setAngularVelocity(ZERO);
    body.disablePreStep = false;
    body.setPrestepType(PhysicsPrestepType.TELEPORT);
    this.teleported.push(body);
  }
}
