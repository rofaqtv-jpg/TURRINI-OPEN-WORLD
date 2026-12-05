import { clamp } from "../utils/math";
import type { Vehicle } from "../vehicles/VehiclePhysics";
import type { AudioManager } from "./AudioManager";

/**
 * Continuous engine + tyre audio for the car the player is driving.
 * The engine sample is pitch-shifted with a simple 5-gear RPM model.
 */
export class EngineSound {
  private readonly gears = 5;

  constructor(private readonly audio: AudioManager) {}

  update(vehicle: Vehicle | null, throttle: number): void {
    if (!vehicle || !vehicle.engineOn) {
      this.audio.loop("engine", "engine", 0, 1);
      this.audio.loop("skid", "skid", 0, 1);
      return;
    }
    const max = vehicle.bp.physics.maxSpeed;
    const s = Math.abs(vehicle.speed);
    const span = max / this.gears;
    const g = Math.min(this.gears - 1, Math.floor(s / span));
    const within = (s - g * span) / span;
    const rate = 0.62 + g * 0.11 + within * 0.5 + clamp(throttle, 0, 1) * 0.14;
    this.audio.loop("engine", "engine", 0.15 + clamp(throttle, 0, 1) * 0.2, rate);
    const skid = vehicle.grounded > 1 ? clamp(vehicle.slip - 0.35, 0, 1) * 0.45 : 0;
    this.audio.loop("skid", "skid", skid, 0.9 + s * 0.01);
  }
}
