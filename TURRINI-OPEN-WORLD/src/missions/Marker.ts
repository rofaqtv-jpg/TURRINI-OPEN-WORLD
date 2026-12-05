import { Color3, Mesh, MeshBuilder, StandardMaterial, TransformNode, type Scene } from "@babylonjs/core";

export type MarkerColor = "yellow" | "blue" | "green" | "red";

const COLORS: Record<MarkerColor, Color3> = {
  yellow: new Color3(1, 0.72, 0.12),
  blue: new Color3(0.22, 0.62, 1),
  green: new Color3(0.25, 1, 0.5),
  red: new Color3(1, 0.26, 0.2),
};

/** Glowing beam + ground ring that marks mission start points and objectives. */
export class Marker {
  active = false;

  private readonly root: TransformNode;
  private readonly beam: Mesh;
  private readonly ring: Mesh;
  private readonly mat: StandardMaterial;
  private t = Math.random() * 6;
  private radius = 3;

  constructor(scene: Scene) {
    this.mat = new StandardMaterial("marker", scene);
    this.mat.disableLighting = true;
    this.mat.emissiveColor = COLORS.yellow.clone();
    this.mat.alpha = 0.42;
    this.mat.alphaMode = 1;
    this.mat.backFaceCulling = false;
    this.mat.disableDepthWrite = true;
    this.mat.zOffset = -4;

    this.root = new TransformNode("marker", scene);
    this.beam = MeshBuilder.CreateCylinder("marker-beam", { height: 18, diameter: 2, tessellation: 24, cap: Mesh.NO_CAP }, scene);
    this.beam.position.y = 9;
    this.beam.material = this.mat;
    this.beam.parent = this.root;
    this.beam.isPickable = false;

    this.ring = MeshBuilder.CreateTorus("marker-ring", { diameter: 2, thickness: 0.1, tessellation: 36 }, scene);
    this.ring.position.y = 0.14;
    this.ring.material = this.mat;
    this.ring.parent = this.root;
    this.ring.isPickable = false;
    this.root.setEnabled(false);
  }

  show(x: number, z: number, y: number, radius: number, color: MarkerColor): void {
    this.active = true;
    this.radius = radius;
    this.root.position.set(x, y, z);
    this.root.setEnabled(true);
    this.mat.emissiveColor.copyFrom(COLORS[color]);
  }

  hide(): void {
    if (!this.active) return;
    this.active = false;
    this.root.setEnabled(false);
  }

  update(dt: number): void {
    if (!this.active) return;
    this.t += dt;
    const p = this.radius * (1 + Math.sin(this.t * 3) * 0.05);
    this.ring.scaling.set(p, 1, p);
    this.beam.scaling.set(this.radius * 0.92, 1, this.radius * 0.92);
    this.beam.rotation.y += dt * 0.5;
  }
}
