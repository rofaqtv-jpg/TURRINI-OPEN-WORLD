/** Blueprint formats for the JSON files under game/assets/{vehicles,characters,buildings,models}. */

export type Vec3T = [number, number, number];

export interface PartSpec {
  shape: "box" | "cylinder" | "sphere" | "cone" | "extrude";
  /** centre position (metres) */
  pos?: Vec3T;
  /** [yaw, pitch, roll] in degrees */
  rot?: Vec3T;
  /** box: [w, h, d] - cylinder/cone/sphere: [diameterX, height, diameterZ] */
  size?: Vec3T;
  color?: string;
  /** vehicles: this part takes the per-instance paint colour */
  paint?: boolean;
  /** vehicles: route the part to a self-illuminated light mesh */
  emissive?: "head" | "tail" | "bar_red" | "bar_blue" | "sign";
  /** extrude: side profile as [z, y] points */
  profile?: number[][];
  /** extrude: width along x */
  width?: number;
  sides?: number;
  glass?: boolean;
}

export interface WheelSpec {
  x: number;
  z: number;
  radius: number;
  width: number;
}

export interface VehiclePhysicsSpec {
  mass: number;
  engineForce: number;
  maxSpeed: number;
  brakeForce: number;
  /** maximum steering angle in degrees */
  maxSteer: number;
  grip: number;
  drive: "fwd" | "rwd" | "awd";
  /** centre of mass height above the ground at rest */
  comY: number;
  suspension: { frequency: number; damping: number; rest: number; travel: number };
}

export interface VehicleBlueprint {
  id: string;
  name: string;
  kind: "car" | "taxi" | "police" | "truck";
  colors: string[];
  body: { width: number; profile: number[][] };
  cabin: { width: number; profile: number[][]; paintFaces?: number[]; capPaint?: boolean };
  wheels: WheelSpec[];
  /** collision box; y = height of the box centre above the ground at rest */
  box: { width: number; height: number; length: number; y: number };
  parts: PartSpec[];
  physics: VehiclePhysicsSpec;
}

export interface CharacterBlueprint {
  id: string;
  name: string;
  height: number;
  colors: Record<"skin" | "hair" | "shirt" | "pants" | "shoes" | "accent", string>;
  build: {
    torsoW: number;
    torsoD: number;
    torsoH: number;
    headSize: number;
    armW: number;
    armLen: number;
    legW: number;
    legLen: number;
  };
  animation: {
    stride: number;
    legSwing: number;
    armSwing: number;
    bob: number;
    runStride: number;
    runLegSwing: number;
    runArmSwing: number;
    runLean: number;
  };
}

export type District = "downtown" | "midtown" | "residential" | "suburb" | "industrial";

export interface BuildingBlueprint {
  id: string;
  name: string;
  districts: District[];
  /** facade texture base name (game/assets/textures/<style>.png) */
  style: string;
  shop: boolean;
  minFloors: number;
  maxFloors: number;
  tints: string[];
  roofDetails: boolean;
  roof?: "flat" | "gable";
  weight: number;
}

export interface PropBlueprint {
  id: string;
  name: string;
  parts: PartSpec[];
  collider: { shape: "box" | "cylinder"; size: Vec3T; pos: Vec3T } | null;
  /** when set the collider becomes a dynamic body with this mass (breakable prop) */
  dynamic?: number;
  light?: { pos: Vec3T; radius: number };
  lamps?: { pos: Vec3T; color: "red" | "yellow" | "green" }[];
}
