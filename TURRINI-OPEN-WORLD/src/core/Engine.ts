import { Color4, Engine, Scene } from "@babylonjs/core";

/**
 * Thin wrapper around the Babylon.js render engine and scene.
 * Owns renderer start-up options, resolution scaling and context info.
 */
export class GameEngine {
  public readonly engine: Engine;
  public readonly scene: Scene;

  constructor(canvas: HTMLCanvasElement) {
    this.engine = new Engine(
      canvas,
      true,
      {
        preserveDrawingBuffer: false,
        stencil: false,
        antialias: true,
        audioEngine: false, // the game uses its own WebAudio mixer
        doNotHandleContextLost: false,
      },
      false,
    );
    this.scene = new Scene(this.engine);
    // input is handled by the game itself (joystick, pedals, camera drag)
    this.scene.detachControl();
    this.scene.skipPointerMovePicking = true;
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.clearColor = new Color4(0.6, 0.75, 0.9, 1);
    window.addEventListener("resize", () => this.engine.resize());
  }

  /** True when WebGL runs on a software rasteriser (emulators, remote desktops). */
  isSoftwareRenderer(): boolean {
    const info = this.engine.getGlInfo();
    return /swiftshader|llvmpipe|software/i.test(info.renderer ?? "");
  }

  /** 1 = CSS resolution, 0.5 = half resolution. */
  setResolutionScale(scale: number): void {
    this.engine.setHardwareScalingLevel(1 / Math.max(0.25, scale));
  }

  get fps(): number {
    return this.engine.getFps();
  }
}
