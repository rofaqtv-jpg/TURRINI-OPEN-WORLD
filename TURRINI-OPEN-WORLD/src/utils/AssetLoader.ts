import { DynamicTexture, Texture, type Scene } from "@babylonjs/core";

export interface TextureOptions {
  /** colour used when the file cannot be loaded */
  fallback?: [number, number, number];
  aniso?: number;
  noMip?: boolean;
}

/**
 * Fetches the JSON / texture assets. Every loader has a built-in fallback so the
 * game still boots if an asset is missing or corrupted.
 */
export class AssetLoader {
  public loaded = 0;
  public total = 0;
  public onProgress: ((loaded: number, total: number) => void) | null = null;

  constructor(
    public readonly scene: Scene,
    public readonly base = "assets/",
  ) {}

  url(path: string): string {
    return this.base + path;
  }

  track<T>(promise: Promise<T>): Promise<T> {
    this.total++;
    return promise.then((value) => {
      this.loaded++;
      this.onProgress?.(this.loaded, this.total);
      return value;
    });
  }

  async json<T>(path: string, fallback: T): Promise<T> {
    try {
      const res = await fetch(this.url(path));
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return (await res.json()) as T;
    } catch (err) {
      console.warn(`[assets] using fallback for ${path}:`, err);
      return fallback;
    }
  }

  texture(path: string, o: TextureOptions = {}): Promise<Texture> {
    return new Promise((resolve) => {
      let settled = false;
      const tex = new Texture(
        this.url(path),
        this.scene,
        o.noMip ?? false,
        true,
        Texture.TRILINEAR_SAMPLINGMODE,
        () => {
          if (settled) return;
          settled = true;
          tex.anisotropicFilteringLevel = o.aniso ?? 4;
          resolve(tex);
        },
        (message) => {
          if (settled) return;
          settled = true;
          console.warn(`[assets] texture failed (${path}): ${message ?? ""}`);
          tex.dispose();
          const c = o.fallback ?? [128, 128, 128];
          const dyn = new DynamicTexture(`${path}-fallback`, { width: 8, height: 8 }, this.scene, true);
          const ctx = dyn.getContext();
          ctx.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
          ctx.fillRect(0, 0, 8, 8);
          dyn.update();
          resolve(dyn as unknown as Texture);
        },
      );
    });
  }
}
