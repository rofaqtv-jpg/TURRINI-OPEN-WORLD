import {
  Color3,
  Color4,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  type InstancedMesh,
  type Quaternion,
  type Scene,
} from "@babylonjs/core";
import { hexToRgb, lerp, saturate } from "../utils/math";
import type { CharacterBlueprint } from "../utils/Types";

export interface CharacterSources {
  box: Mesh;
  sphere: Mesh;
}

let shared: { scene: Scene; sources: CharacterSources } | null = null;

/** Unit box + sphere used by every character part (2 draw calls for all characters). */
export function characterSources(scene: Scene): CharacterSources {
  if (shared && shared.scene === scene) return shared.sources;
  const mat = new StandardMaterial("chr-mat", scene);
  mat.diffuseColor = new Color3(1, 1, 1);
  mat.specularColor = new Color3(0.08, 0.08, 0.08);
  const make = (mesh: Mesh): Mesh => {
    mesh.material = mat;
    mesh.isVisible = false;
    mesh.isPickable = false;
    mesh.registerInstancedBuffer("color", 4);
    mesh.instancedBuffers.color = new Color4(1, 1, 1, 1);
    return mesh;
  };
  const sources = {
    box: make(MeshBuilder.CreateBox("chr-box", { size: 1 }, scene)),
    sphere: make(MeshBuilder.CreateSphere("chr-sphere", { diameter: 1, segments: 6 }, scene)),
  };
  shared = { scene, sources };
  return sources;
}

type PartName = "torso" | "head" | "hair" | "armL" | "armR" | "legL" | "legR" | "shoeL" | "shoeR" | "badge";

/**
 * Procedural low-poly humanoid assembled from instanced primitives and
 * animated with sine-driven limb swings (walk / run / idle / airborne).
 */
export class CharacterRig {
  readonly root: TransformNode;
  readonly height: number;

  private readonly hips: TransformNode;
  private readonly head: TransformNode;
  private readonly armL: TransformNode;
  private readonly armR: TransformNode;
  private readonly legL: TransformNode;
  private readonly legR: TransformNode;
  private readonly meshes: InstancedMesh[] = [];
  private readonly parts = new Map<PartName, InstancedMesh>();
  private readonly bp: CharacterBlueprint;
  private readonly legLen: number;
  private phase = 0;
  private idle = Math.random() * 10;
  private visible = true;

  constructor(
    scene: Scene,
    bp: CharacterBlueprint,
    palette?: Partial<Record<"skin" | "hair" | "shirt" | "pants" | "shoes" | "accent", string>>,
  ) {
    this.bp = bp;
    const src = characterSources(scene);
    const b = bp.build;
    const scale = bp.height / 1.78;
    this.height = bp.height;
    this.legLen = b.legLen;
    const colors = { ...bp.colors, ...palette };
    const col = (hex: string): Color4 => {
      const c = hexToRgb(hex);
      return new Color4(c[0], c[1], c[2], 1);
    };

    this.root = new TransformNode(`rig-${bp.id}`, scene);
    this.root.scaling.setAll(scale);
    this.hips = new TransformNode("hips", scene);
    this.hips.parent = this.root;
    this.hips.position.y = b.legLen;

    const add = (name: PartName, parent: TransformNode, mesh: Mesh, size: Vector3, pos: Vector3, hex: string): void => {
      const inst = mesh.createInstance(`chr-${name}`);
      inst.parent = parent;
      inst.scaling.copyFrom(size);
      inst.position.copyFrom(pos);
      inst.isPickable = false;
      inst.instancedBuffers.color = col(hex);
      this.meshes.push(inst);
      this.parts.set(name, inst);
    };

    add("torso", this.hips, src.box, new Vector3(b.torsoW, b.torsoH, b.torsoD), new Vector3(0, b.torsoH / 2, 0), colors.shirt);
    add("badge", this.hips, src.box, new Vector3(b.torsoW * 0.5, b.torsoH * 0.16, 0.02), new Vector3(0, b.torsoH * 0.62, b.torsoD / 2 + 0.005), colors.accent);

    this.head = new TransformNode("head", scene);
    this.head.parent = this.hips;
    this.head.position.y = b.torsoH + 0.02;
    add("head", this.head, src.sphere, new Vector3(b.headSize, b.headSize * 1.08, b.headSize), new Vector3(0, b.headSize * 0.52, 0), colors.skin);
    add("hair", this.head, src.box, new Vector3(b.headSize * 1.02, b.headSize * 0.42, b.headSize * 1.04), new Vector3(0, b.headSize * 0.92, -b.headSize * 0.06), colors.hair);

    const armX = b.torsoW / 2 + b.armW / 2 + 0.005;
    this.armL = new TransformNode("armL", scene);
    this.armL.parent = this.hips;
    this.armL.position.set(-armX, b.torsoH - 0.05, 0);
    add("armL", this.armL, src.box, new Vector3(b.armW, b.armLen, b.armW), new Vector3(0, -b.armLen / 2, 0), colors.shirt);

    this.armR = new TransformNode("armR", scene);
    this.armR.parent = this.hips;
    this.armR.position.set(armX, b.torsoH - 0.05, 0);
    add("armR", this.armR, src.box, new Vector3(b.armW, b.armLen, b.armW), new Vector3(0, -b.armLen / 2, 0), colors.shirt);

    const legX = b.legW / 2 + 0.012;
    const shoe = new Vector3(b.legW * 1.08, 0.09, b.legW * 1.7);
    this.legL = new TransformNode("legL", scene);
    this.legL.parent = this.root;
    this.legL.position.set(-legX, b.legLen, 0);
    add("legL", this.legL, src.box, new Vector3(b.legW, b.legLen, b.legW * 1.08), new Vector3(0, -b.legLen / 2, 0), colors.pants);
    add("shoeL", this.legL, src.box, shoe, new Vector3(0, -b.legLen + 0.045, b.legW * 0.28), colors.shoes);

    this.legR = new TransformNode("legR", scene);
    this.legR.parent = this.root;
    this.legR.position.set(legX, b.legLen, 0);
    add("legR", this.legR, src.box, new Vector3(b.legW, b.legLen, b.legW * 1.08), new Vector3(0, -b.legLen / 2, 0), colors.pants);
    add("shoeR", this.legR, src.box, shoe, new Vector3(0, -b.legLen + 0.045, b.legW * 0.28), colors.shoes);
  }

  setVisible(v: boolean): void {
    if (v === this.visible) return;
    this.visible = v;
    for (const m of this.meshes) m.isVisible = v;
  }

  /** Recolours a body part (used to randomise pedestrians). */
  recolor(part: PartName, hex: string): void {
    const m = this.parts.get(part);
    if (!m) return;
    const c = hexToRgb(hex);
    m.instancedBuffers.color = new Color4(c[0], c[1], c[2], 1);
  }

  get shadowCasters(): InstancedMesh[] {
    return this.meshes;
  }

  /** Follows a physics body orientation (ragdoll). */
  setRotation(q: Quaternion): void {
    if (!this.root.rotationQuaternion) this.root.rotationQuaternion = q.clone();
    else this.root.rotationQuaternion.copyFrom(q);
  }

  /**
   * @param speed   horizontal speed in m/s
   * @param airborne true while jumping / falling
   */
  update(dt: number, speed: number, airborne = false): void {
    const a = this.bp.animation;
    this.idle += dt;
    const run = saturate((speed - 2.8) / 2.4);
    const amp = saturate(speed / 1.1);
    const stride = lerp(a.stride, a.runStride, run);
    this.phase += ((dt * speed) / stride) * Math.PI;
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);
    const legA = lerp(a.legSwing, a.runLegSwing, run) * amp;
    const armA = lerp(a.armSwing, a.runArmSwing, run) * amp;

    if (airborne) {
      this.legL.rotation.x = 0.55;
      this.legR.rotation.x = -0.35;
      this.armL.rotation.x = -0.5;
      this.armR.rotation.x = -0.5;
      this.armL.rotation.z = -0.9;
      this.armR.rotation.z = 0.9;
      this.hips.rotation.x = 0.08;
      return;
    }

    this.legL.rotation.x = s * legA;
    this.legR.rotation.x = -s * legA;
    this.armL.rotation.x = -s * armA + Math.sin(this.idle * 1.4) * 0.04 * (1 - amp);
    this.armR.rotation.x = s * armA - Math.sin(this.idle * 1.4) * 0.04 * (1 - amp);
    this.armL.rotation.z = -0.06 - run * 0.08;
    this.armR.rotation.z = 0.06 + run * 0.08;
    this.hips.position.y = this.legLen + Math.abs(c) * a.bob * amp - 0.02 * amp;
    this.hips.rotation.x = a.runLean * run * amp + Math.sin(this.idle * 1.1) * 0.012 * (1 - amp);
    this.hips.rotation.y = s * 0.08 * amp;
    this.head.rotation.y = -s * 0.06 * amp;
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
    this.root.dispose();
  }
}
