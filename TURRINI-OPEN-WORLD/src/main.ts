import { Game } from "./core/Game";
import { HUD } from "./ui/HUD";

/** Entry point: creates the game and boots it on the full-screen canvas. */
function boot(): void {
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  try {
    const game = new Game(canvas);
    (window as unknown as { turrini: Game }).turrini = game;
    game.init().catch((err: unknown) => {
      console.error(err);
      HUD.showFatal(`TURRINI-OPEN-WORLD could not start: ${err instanceof Error ? err.message : String(err)}`);
    });
  } catch (err) {
    console.error(err);
    HUD.showFatal("This device does not support WebGL, which the game needs to render its 3D world.");
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
