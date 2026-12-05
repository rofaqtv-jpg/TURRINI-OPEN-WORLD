import { Matrix, Quaternion, Vector3 } from "@babylonjs/core";
import { BatchMesh, type RGB } from "./BatchMesh";
import { hexToRgb } from "./math";
import type { PartSpec } from "./Types";

const DEG = Math.PI / 180;
const ONE = new Vector3(1, 1, 1);

/**
 * Adds a single blueprint part to a batch. The part's own position / rotation
 * are applied first, then the optional `base` placement matrix.
 */
export function addPart(batch: BatchMesh, part: PartSpec, colorOverride?: RGB, base?: Matrix): void {
  const pos = part.pos ?? [0, 0, 0];
  const rot = part.rot ?? [0, 0, 0];
  const q = Quaternion.RotationYawPitchRoll(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
  const local = Matrix.Compose(ONE, q, new Vector3(pos[0], pos[1], pos[2]));
  batch.setTransform(base ? base.multiply(local) : local);
  const color: RGB = colorOverride ?? (part.color ? hexToRgb(part.color) : [1, 1, 1]);
  const size = part.size ?? [1, 1, 1];
  switch (part.shape) {
    case "box":
      batch.addBox(Vector3.Zero(), new Vector3(size[0], size[1], size[2]), color);
      break;
    case "cylinder":
      batch.addCylinder(Vector3.Zero(), size[0], size[1], size[2], color, part.sides ?? 8, { capBottom: true });
      break;
    case "cone":
      batch.addCylinder(Vector3.Zero(), size[0], size[1], size[2], color, part.sides ?? 8, { topScale: 0.04 });
      break;
    case "sphere":
      batch.addSphere(Vector3.Zero(), size[0], size[1], size[2], color, part.sides ?? 8, 5);
      break;
    case "extrude":
      batch.addExtrude(part.profile ?? [], part.width ?? 1, color);
      break;
  }
  batch.setTransform(null);
}

/** Placement matrix for a prop instance at (x, y, z) rotated by `yaw`. */
export function placement(x: number, y: number, z: number, yaw: number, scale = 1): Matrix {
  return Matrix.Compose(
    new Vector3(scale, scale, scale),
    Quaternion.RotationYawPitchRoll(yaw, 0, 0),
    new Vector3(x, y, z),
  );
}
