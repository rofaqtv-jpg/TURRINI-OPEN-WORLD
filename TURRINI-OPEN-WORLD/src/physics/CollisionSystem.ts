import { PhysicsEventType, type IPhysicsCollisionEvent, type PhysicsBody } from "@babylonjs/core";

export type CollidableKind = "static" | "player" | "vehicle" | "ped" | "prop";

export interface Collidable {
  kind: CollidableKind;
  /** free reference to the game object that owns the body */
  ref: unknown;
  onCollision?: (other: Collidable | undefined, otherBody: PhysicsBody, ev: IPhysicsCollisionEvent) => void;
}

/**
 * Maps Havok bodies to game objects and dispatches collision-started events.
 * Only bodies registered with `enableEvents` receive callbacks.
 */
export class CollisionSystem {
  private readonly bodies = new Map<PhysicsBody, Collidable>();
  private readonly observed = new Set<PhysicsBody>();

  register(body: PhysicsBody, entity: Collidable, enableEvents = true): void {
    this.bodies.set(body, entity);
    if (enableEvents) this.enable(body);
  }

  unregister(body: PhysicsBody): void {
    this.bodies.delete(body);
    this.observed.delete(body);
  }

  get(body: PhysicsBody): Collidable | undefined {
    return this.bodies.get(body);
  }

  enable(body: PhysicsBody): void {
    if (this.observed.has(body)) return;
    this.observed.add(body);
    body.setCollisionCallbackEnabled(true);
    body.getCollisionObservable().add((ev: IPhysicsCollisionEvent) => {
      if (ev.type !== PhysicsEventType.COLLISION_STARTED) return;
      const self = this.bodies.get(body);
      if (!self?.onCollision) return;
      const otherBody = ev.collider === body ? ev.collidedAgainst : ev.collider;
      self.onCollision(this.bodies.get(otherBody), otherBody, ev);
    });
  }

  get size(): number {
    return this.bodies.size;
  }
}
