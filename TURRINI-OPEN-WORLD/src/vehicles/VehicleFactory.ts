import {
  Color3,
  Color4,
  Matrix,
  Mesh,
  Quaternion,
  StandardMaterial,
  Vector3,
  type InstancedMesh,
  type Scene,
} from "@babylonjs/core";
import { BatchMesh, type RGB } from "../utils/BatchMesh";
import { hexToRgb } from "../utils/math";
import { addPart } from "../utils/ModelBuilder";
import type { VehicleBlueprint } from "../utils/Types";

const GLASS: RGB = [0.09, 0.12, 0.16];
const WHITE: RGB = [1, 1, 1];

/** Source meshes for one vehicle blueprint (shared by every instance of that model). */
export interface VehicleModel {
  bp: VehicleBlueprint;
  paint: Mesh;
  detail: Mesh;
  lights: Mesh;
  brake: Mesh;
  barRed: Mesh | null;
  barBlue: Mesh | null;
}

/** Per-vehicle instances. */
export interface VehicleVisual {
  paint: InstancedMesh;
  detail: InstancedMesh;
  lights: InstancedMesh;
  brake: InstancedMesh;
  barRed: InstancedMesh | null;
  barBlue: InstancedMesh | null;
  wheels: InstancedMesh[];
}

/**
 * Builds the low-poly vehicle models from the JSON blueprints in
 * game/assets/vehicles and hands out instances (a handful of draw calls for
 * the whole traffic fleet).
 */
export class VehicleFactory {
  private readonly models = new Map<string, VehicleModel>();
  private readonly wheel: Mesh;
  private readonly matPaint: StandardMaterial;
  private readonly matDetail: StandardMaterial;
  private readonly matGlow: StandardMaterial;

  constructor(private readonly scene: Scene) {
    this.matPaint = new StandardMaterial("veh-paint", scene);
    this.matPaint.diffuseColor = new Color3(1, 1, 1);
    this.matPaint.specularColor = new Color3(0.75, 0.75, 0.75);
    this.matPaint.specularPower = 56;

    this.matDetail = new StandardMaterial("veh-detail", scene);
    this.matDetail.diffuseColor = new Color3(1, 1, 1);
    this.matDetail.specularColor = new Color3(0.35, 0.35, 0.35);
    this.matDetail.specularPower = 28;

    this.matGlow = new StandardMaterial("veh-glow", scene);
    this.matGlow.diffuseColor = new Color3(0, 0, 0);
    this.matGlow.specularColor = new Color3(0, 0, 0);
    this.matGlow.emissiveColor = new Color3(1, 1, 1);
    this.matGlow.disableLighting = true;

    this.wheel = this.buildWheel();
  }

  get paintMaterial(): StandardMaterial {
    return this.matPaint;
  }

  private buildWheel(): Mesh {
    const b = new BatchMesh();
    // unit wheel: radius 1 in the y/z plane, 1 unit wide along x
    b.setTransform(Matrix.RotationZ(Math.PI / 2));
    b.addCylinder(Vector3.Zero(), 2, 1, 2, [0.07, 0.07, 0.08], 14, { capBottom: true });
    b.addCylinder(Vector3.Zero(), 1.15, 1.04, 1.15, [0.62, 0.64, 0.68], 10, { capBottom: true });
    b.addBox(new Vector3(0, 0, 0), new Vector3(1.08, 0.24, 0.95), [0.2, 0.21, 0.23]);
    b.addBox(new Vector3(0, 0, 0), new Vector3(1.08, 0.95, 0.24), [0.2, 0.21, 0.23]);
    b.setTransform(null);
    const mesh = b.build("veh-wheel", this.scene, this.matDetail);
    mesh.isVisible = false;
    return mesh;
  }

  getModel(bp: VehicleBlueprint): VehicleModel {
    let model = this.models.get(bp.id);
    if (!model) {
      model = this.build(bp);
      this.models.set(bp.id, model);
    }
    return model;
  }

  private finish(batch: BatchMesh, name: string, mat: StandardMaterial, instancedColor: boolean): Mesh {
    const mesh = batch.build(name, this.scene, mat);
    mesh.isVisible = false;
    if (instancedColor) {
      mesh.registerInstancedBuffer("color", 4);
      mesh.instancedBuffers.color = new Color4(1, 1, 1, 1);
    }
    return mesh;
  }

  private build(bp: VehicleBlueprint): VehicleModel {
    const paint = new BatchMesh();
    const detail = new BatchMesh();
    const lights = new BatchMesh();
    const brake = new BatchMesh();
    const barRed = new BatchMesh();
    const barBlue = new BatchMesh();

    // --- lower body (paint)
    {
      const p = bp.body.profile;
      const avgs = p.map((pt, i) => (pt[1] + p[(i + 1) % p.length][1]) / 2);
      const floor = avgs.indexOf(Math.min(...avgs));
      paint.addExtrude(p, bp.body.width, (face) => (face === floor ? null : WHITE));
    }

    // --- cabin / greenhouse
    {
      const p = bp.cabin.profile;
      const avgs = p.map((pt, i) => (pt[1] + p[(i + 1) % p.length][1]) / 2);
      const floor = avgs.indexOf(Math.min(...avgs));
      const roof = avgs.indexOf(Math.max(...avgs));
      const paintFaces = new Set(bp.cabin.paintFaces ?? []);
      const isPaint = (face: number): boolean => face === roof || paintFaces.has(face);
      paint.addExtrude(p, bp.cabin.width, (face, kind) => (kind === "side" && isPaint(face) ? WHITE : null));
      detail.addExtrude(p, bp.cabin.width, (face, kind) => {
        if (kind === "cap") return bp.cabin.capPaint ? null : GLASS;
        if (face === floor || isPaint(face)) return null;
        return GLASS;
      });
      if (bp.cabin.capPaint) paint.addExtrude(p, bp.cabin.width, (_face, kind) => (kind === "cap" ? WHITE : null));
    }

    // --- detail parts
    for (const part of bp.parts) {
      if (part.emissive === "bar_red") {
        addPart(barRed, part, [1, 0.14, 0.1]);
      } else if (part.emissive === "bar_blue") {
        addPart(barBlue, part, [0.16, 0.34, 1]);
      } else if (part.emissive === "tail") {
        addPart(lights, part, [0.7, 0.05, 0.04]);
        const s = part.size ?? [0.4, 0.14, 0.06];
        addPart(brake, { ...part, size: [s[0] * 1.12, s[1] * 1.25, s[2] * 1.4] }, [1, 0.2, 0.12]);
      } else if (part.emissive) {
        addPart(lights, part, hexToRgb(part.color ?? "#ffffff"));
      } else if (part.paint) {
        addPart(paint, part, WHITE);
      } else {
        addPart(detail, part, part.glass ? GLASS : undefined);
      }
    }

    const hasBar = barRed.vertexCount > 0;
    return {
      bp,
      paint: this.finish(paint, `veh-${bp.id}-paint`, this.matPaint, true),
      detail: this.finish(detail, `veh-${bp.id}-detail`, this.matDetail, false),
      lights: this.finish(lights, `veh-${bp.id}-lights`, this.matGlow, false),
      brake: this.finish(brake, `veh-${bp.id}-brake`, this.matGlow, false),
      barRed: hasBar ? this.finish(barRed, `veh-${bp.id}-barred`, this.matGlow, false) : null,
      barBlue: hasBar ? this.finish(barBlue, `veh-${bp.id}-barblue`, this.matGlow, false) : null,
    };
  }

  /** Creates the instance set for one vehicle (unparented; Vehicle parents them). */
  createVisual(bp: VehicleBlueprint, colorIndex: number): VehicleVisual {
    const model = this.getModel(bp);
    const y = -bp.box.y;
    const paint = model.paint.createInstance("veh-paint");
    paint.position.y = y;
    const c = hexToRgb(bp.colors[colorIndex % bp.colors.length]);
    paint.instancedBuffers.color = new Color4(c[0], c[1], c[2], 1);

    const detail = model.detail.createInstance("veh-detail");
    detail.position.y = y;

    const lights = model.lights.createInstance("veh-lights");
    lights.position.y = y;
    lights.isVisible = false;

    const brake = model.brake.createInstance("veh-brake");
    brake.position.y = y;
    brake.isVisible = false;

    const barRed = model.barRed ? model.barRed.createInstance("veh-barred") : null;
    const barBlue = model.barBlue ? model.barBlue.createInstance("veh-barblue") : null;
    for (const b of [barRed, barBlue]) {
      if (!b) continue;
      b.position.y = y;
      b.isVisible = false;
    }

    const wheels = bp.wheels.map((w) => {
      const inst = this.wheel.createInstance("veh-wheel");
      inst.scaling.set(w.width, w.radius, w.radius);
      inst.rotationQuaternion = Quaternion.Identity();
      inst.position.set(w.x, w.radius - bp.box.y, w.z);
      return inst;
    });

    for (const m of [paint, detail, lights, brake, ...wheels]) m.isPickable = false;
    return { paint, detail, lights, brake, barRed, barBlue, wheels };
  }

  /** Meshes that should cast shadows (source meshes cover their instances). */
  shadowCasters(): Mesh[] {
    const out: Mesh[] = [this.wheel];
    for (const m of this.models.values()) out.push(m.paint, m.detail);
    return out;
  }
}
