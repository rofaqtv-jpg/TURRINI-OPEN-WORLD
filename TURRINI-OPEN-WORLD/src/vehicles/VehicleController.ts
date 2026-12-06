import type { InputSnapshot } from "../utils/InputManager";
import { clamp } from "../utils/math";
import type { Vehicle } from "./VehiclePhysics";

export class VehicleController {
  private hornHeld = false;

  apply(vehicle: Vehicle, input: InputSnapshot, dt: number): void {
    const v = vehicle.input;

    v.throttle = clamp(input.throttle, 0, 1);
    v.brake = clamp(input.brake, 0, 1);

    // Steering input: keyboard and touchscreen
    v.steer = clamp(input.steer, -1, 1);

    v.handbrake = input.handbrake;
    vehicle.horn = input.horn;

    if (input.horn && !this.hornHeld) {
      this.hornHeld = true;
    }

    if (!input.horn) {
      this.hornHeld = false;
    }

    if (input.lights) {
      vehicle.lightsOn = !vehicle.lightsOn;
    }

    if (input.reset) {
      vehicle.resetUpright();
    }

    void dt;
  }

  release(vehicle: Vehicle): void {
    vehicle.input.throttle = 0;
    vehicle.input.brake = 0;
    vehicle.input.steer = 0;
    vehicle.input.handbrake = true;
    vehicle.horn = false;
  }
}
