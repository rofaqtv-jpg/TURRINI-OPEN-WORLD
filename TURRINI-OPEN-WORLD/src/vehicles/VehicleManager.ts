import {
Color3,
MeshBuilder,
SpotLight,
Vector3,
type Mesh,
type Scene,
} from "@babylonjs/core";

import type { Game } from "../core/Game";
import type { Pedestrian } from "../ai/PedestrianSystem";
import { clamp, RNG } from "../utils/math";
import type { InputSnapshot } from "../utils/InputManager";
import type { VehicleBlueprint } from "../utils/Types";
import {
createGlowMaterial,
createGlowTexture,
} from "../world/SkyDome";

import { VehicleController } from "./VehicleController";
import { VehicleFactory } from "./VehicleFactory";
import { Vehicle, type VehicleMode } from "./VehiclePhysics";

const PARKED = [
"sedan",
"sedan",
"compact",
"compact",
"suv",
"suv",
"pickup",
"van",
"sport",
"taxi",
"truck",
];

/**

* Owns every vehicle in the world:
* spawning, player's current car, headlights,
* collision consequences and engine audio.
  */
  export class VehicleManager {
  readonly vehicles: Vehicle[] = [];
  readonly controller = new VehicleController();
  readonly factory: VehicleFactory;

current: Vehicle | null = null;

private readonly blueprints = new Map<string, VehicleBlueprint>();
private readonly rng = new RNG(31337);

private readonly headlight: SpotLight;
private readonly beam: Mesh;

private warnedWreck = false;
private lowQuality = false;

constructor(
private readonly game: Game,
bps: VehicleBlueprint[],
) {
const scene = game.scene;

this.factory = new VehicleFactory(scene);

for (const bp of bps) {
  this.blueprints.set(bp.id, bp);
}

// Create the real spotlight before using it.
this.headlight = new SpotLight(
  "player-headlight",
  new Vector3(0, -0.1, 1),
  new Vector3(0, -0.08, 1),
  Math.PI / 5,
  8,
  scene,
);

this.headlight.intensity = 0;
this.headlight.range = 70;
this.headlight.diffuse = new Color3(1, 0.96, 0.85);
this.headlight.specular = new Color3(1, 0.96, 0.85);
this.headlight.setEnabled(true);

const glow = createGlowTexture(scene, "beam-glow", 64);

this.beam = MeshBuilder.CreateGround(
  "headlight-beam",
  {
    width: 1,
    height: 1,
  },
  scene,
);

this.beam.material = createGlowMaterial(
  scene,
  "beam-mat",
  glow,
  new Color3(1, 0.95, 0.8),
);

this.beam.isPickable = false;
this.beam.isVisible = false;

}

spawn(
id: string,
x: number,
z: number,
yaw: number,
mode: VehicleMode,
colorIndex?: number,
): Vehicle | null {
const bp = this.blueprints.get(id);

if (!bp) return null;

const color =
  colorIndex ?? this.rng.int(0, bp.colors.length - 1);

const v = new Vehicle(
  this.game.scene,
  this.game.havok,
  this.game.collisions,
  bp,
  this.factory.createVisual(bp, color),
  color,
);

v.mode = mode;
v.place(x, z, yaw);

this.vehicles.push(v);

for (const m of [
  v.visual.paint,
  v.visual.detail,
  ...v.visual.wheels,
]) {
  this.game.world.addShadowCaster(m);
}

return v;

}

/**

* Low quality mode keeps the player's headlights enabled.
  */
  setLowQuality(low: boolean): void {
  this.lowQuality = low;
  this.headlight.setEnabled(true);
  }

setCurrent(v: Vehicle | null): void {
this.current = v;
this.warnedWreck = false;

if (v) {
  this.headlight.parent = v.root;
} else {
  this.headlight.parent = null;
  this.headlight.intensity = 0;
  this.beam.isVisible = false;
}

}

remove(v: Vehicle): void {
const i = this.vehicles.indexOf(v);

if (i >= 0) {
  this.vehicles.splice(i, 1);
}

if (this.current === v) {
  this.setCurrent(null);
}

const world = this.game.world;

for (const m of [
  v.visual.paint,
  v.visual.detail,
  ...v.visual.wheels,
]) {
  world.removeShadowCaster(m);
}

this.game.collisions.unregister(v.body);
v.dispose();

}

/**

* Places the player's starter car and parked cars.
  */
  spawnParked(): void {
  const city = this.game.world.city;
  const start = city.pois["spawnCar"];

this.spawn(
  "sport",
  start.x,
  start.z,
  start.yaw,
  "parked",
  0,
);

const spots = [...city.parkingSpots];

for (let i = spots.length - 1; i > 0; i--) {
  const j = this.rng.int(0, i);
  [spots[i], spots[j]] = [spots[j], spots[i]];
}

let count = 0;

for (const s of spots) {
  if (count >= 14) break;

  if (
    Math.hypot(
      s.x - start.x,
      s.z - start.z,
    ) < 30
  ) {
    continue;
  }

  if (
    this.spawn(
      this.rng.pick(PARKED),
      s.x,
      s.z,
      s.yaw,
      "parked",
    )
  ) {
    count++;
  }
}

}

nearest(pos: Vector3, maxDist: number): Vehicle | null {
let best: Vehicle | null = null;
let bestD = maxDist;

for (const v of this.vehicles) {
  if (v.occupied) continue;

  const p = v.position;

  const d =
    Math.hypot(p.x - pos.x, p.z - pos.z) +
    Math.abs(p.y - pos.y) * 0.5;

  if (d < bestD) {
    bestD = d;
    best = v;
  }
}

return best;

}

prePhysics(h: number): void {
for (const v of this.vehicles) {
v.prePhysics(h);
}
}

postPhysics(dt: number): void {
for (const v of this.vehicles) {
v.postPhysics(dt);
}
}

update(dt: number, input: InputSnapshot): void {
const game = this.game;
const night = game.world.night > 0.35;
const cur = this.current;

if (cur && cur.occupied) {
  this.controller.apply(cur, input, dt);

  if (cur.horn) {
    game.audio.play("horn", { volume: 0.45 });
  }

  if (!cur.alive && !this.warnedWreck) {
    this.warnedWreck = true;

    game.hud.toast(
      "Engine wrecked — find another car or visit a garage",
      "warn",
    );
  }
}

for (const v of this.vehicles) {
  if (v !== cur) {
    v.lightsOn =
      night &&
      (
        v.mode === "traffic" ||
        v.mode === "police" ||
        v.occupied
      );
  }

  if (v.impact) {
    this.handleImpact(
      v,
      v.impact.speed,
      v.impact.other?.kind,
      v.impact.other?.ref,
    );
  }

  v.impact = null;
}

// Player headlights.
const on =
  !!cur &&
  cur.occupied &&
  cur.lightsOn;

this.headlight.intensity = on
  ? (night ? 3.5 : 0.35)
  : 0;

this.headlight.range = night ? 85 : 35;

if (on && cur) {
  this.headlight.parent = cur.root;

  this.beam.isVisible = true;
  this.beam.parent = cur.root;

  this.beam.position.set(
    0,
    -cur.bp.box.y + 0.06,
    cur.bp.box.length / 2 + 7,
  );

  this.beam.scaling.set(9, 1, 16);
  this.beam.rotation.y = 0;
} else {
  this.beam.isVisible = false;
}

}

private handleImpact(
v: Vehicle,
speed: number,
kind: string | undefined,
ref: unknown,
): void {
if (speed < 1.6) return;

const game = this.game;
const isPlayer =
  v === this.current && v.occupied;

if (!v.kinematic) {
  const dmg =
    Math.max(0, speed - 4.5) *
    (kind === "static" ? 2.3 : 1.7);

  v.health = Math.max(0, v.health - dmg);
}

if (kind === "ped") {
  const ped = ref as Pedestrian;

  const vel = v.body
    .getLinearVelocity()
    .scale(0.75);

  vel.y += 2.5;

  game.world.peds.hit(ped, vel);

  if (isPlayer) {
    game.police.report("hitped");
  }
} else if (kind === "vehicle") {
  const other = ref as Vehicle;

  if (isPlayer) {
    if (game.world.traffic.isTraffic(other)) {
      const vel = other.body
        .getLinearVelocity()
        .scale(0.4)
        .add(
          v.body.getLinearVelocity().scale(0.6),
        );

      game.world.traffic.crash(other, vel);

      if (speed > 7) {
        game.police.report("hitcar");
      }
    } else if (other.mode === "police") {
      game.police.report("hitpolice");
    }
  }
}

if (isPlayer) {
  game.audio.play("crash", {
    volume: clamp(speed / 22, 0.15, 1),
    rate: 0.85 + Math.random() * 0.3,
  });

  game.camera.addShake(
    clamp(speed / 30, 0.05, 0.7),
  );

  if (speed > 6) {
    game.haptics(
      clamp(speed * 4, 20, 120),
    );
  }
}

}
}
