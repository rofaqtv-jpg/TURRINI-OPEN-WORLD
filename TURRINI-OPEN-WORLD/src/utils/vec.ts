import { Quaternion, Vector3 } from "@babylonjs/core";

/** Writes the rotated unit axes (x = right, y = up, z = forward) of a quaternion. */
export function basisFromQuat(q: Quaternion, right: Vector3, up: Vector3, fwd: Vector3): void {
  const x = q.x;
  const y = q.y;
  const z = q.z;
  const w = q.w;
  right.set(1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w));
  up.set(2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w));
  fwd.set(2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y));
}

/** Heading angle (rotation about +y) of a quaternion: forward = (sin yaw, 0, cos yaw). */
export function yawFromQuat(q: Quaternion): number {
  return Math.atan2(2 * (q.x * q.z + q.y * q.w), 1 - 2 * (q.x * q.x + q.y * q.y));
}

export function quatFromYaw(yaw: number, out: Quaternion): Quaternion {
  return Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, out);
}
