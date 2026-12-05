/** Persistent settings + progress. */

export interface Settings {
  /** -1 = automatic, 0 = low, 1 = medium, 2 = high */
  quality: number;
  volume: number;
  sensitivity: number;
  invertY: boolean;
  showFps: boolean;
  mph: boolean;
}

export interface Stats {
  distance: number;
  topSpeed: number;
  missions: number;
  earned: number;
  busted: number;
}

export interface SaveData {
  version: number;
  money: number;
  clock: number;
  weather: string;
  stats: Stats;
  player: { x: number; z: number; yaw: number } | null;
  settings: Settings;
  savedAt: number;
}

interface NativeBridge {
  saveGame?(json: string): void;
  loadGame?(): string | null;
}

const KEY = "turrini-open-world-save-v1";

/**
 * Writes the save game to localStorage and mirrors it through the Android
 * bridge (window.TurriniNative) when the game runs inside the native shell.
 */
export class SaveManager {
  private bridge(): NativeBridge | undefined {
    return (window as unknown as { TurriniNative?: NativeBridge }).TurriniNative;
  }

  hasSave(): boolean {
    return this.load() !== null;
  }

  load(): SaveData | null {
    let raw: string | null = null;
    try {
      raw = this.bridge()?.loadGame?.() ?? null;
    } catch {
      raw = null;
    }
    if (!raw) {
      try {
        raw = window.localStorage.getItem(KEY);
      } catch {
        raw = null;
      }
    }
    if (!raw) return null;
    try {
      const data = JSON.parse(raw) as SaveData;
      if (!data || data.version !== 1) return null;
      return data;
    } catch {
      return null;
    }
  }

  save(data: SaveData): void {
    const raw = JSON.stringify(data);
    try {
      window.localStorage.setItem(KEY, raw);
    } catch {
      /* storage may be unavailable (private mode) */
    }
    try {
      this.bridge()?.saveGame?.(raw);
    } catch {
      /* bridge not present */
    }
  }

  clear(): void {
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    try {
      this.bridge()?.saveGame?.("");
    } catch {
      /* ignore */
    }
  }
}
