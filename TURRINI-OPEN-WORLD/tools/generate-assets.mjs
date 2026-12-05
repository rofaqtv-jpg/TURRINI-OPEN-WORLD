#!/usr/bin/env node
/**
 * TURRINI-OPEN-WORLD asset generator.
 *
 * Produces every binary asset shipped with the game (no external art/audio
 * files are required to build or play):
 *   game/assets/textures/*.png   tileable surfaces + building facades (+ night "lit" maps)
 *   game/assets/sounds/*.wav     16-bit PCM mono sound effects (loopable where needed)
 *
 * Run with:  npm run assets
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEX_DIR = path.join(ROOT, "game/assets/textures");
const SND_DIR = path.join(ROOT, "game/assets/sounds");
fs.mkdirSync(TEX_DIR, { recursive: true });
fs.mkdirSync(SND_DIR, { recursive: true });

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c0, c1, t) => [lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t)];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Tileable value noise with the given lattice period. */
function tileNoise(seed, period) {
  const r = rng(seed);
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (u, v) => {
    const x = u * period;
    const y = v * period;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const xa = ((x0 % period) + period) % period;
    const xb = (xa + 1) % period;
    const ya = ((y0 % period) + period) % period;
    const yb = (ya + 1) % period;
    const a = g[ya * period + xa];
    const b = g[ya * period + xb];
    const c = g[yb * period + xa];
    const d = g[yb * period + xb];
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
  };
}
function fbm(seed, basePeriod, octaves) {
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push(tileNoise(seed + o * 17, basePeriod << o));
  return (u, v) => {
    let amp = 0.5;
    let sum = 0;
    let tot = 0;
    for (const n of layers) {
      sum += n(u, v) * amp;
      tot += amp;
      amp *= 0.5;
    }
    return sum / tot;
  };
}

/* ------------------------------------------------------------------ */
/* tiny PNG encoder                                                    */
/* ------------------------------------------------------------------ */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(img) {
  const { w, h, d } = img;
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < w * 4; x++) raw[y * stride + 1 + x] = d[y * w * 4 + x];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

class Img {
  constructor(w, h = w) {
    this.w = w;
    this.h = h;
    this.d = new Uint8ClampedArray(w * h * 4);
    for (let i = 3; i < this.d.length; i += 4) this.d[i] = 255;
  }
  set(x, y, c, a = 1) {
    x = ((x % this.w) + this.w) % this.w;
    y = ((y % this.h) + this.h) % this.h;
    const i = (y * this.w + x) * 4;
    const d = this.d;
    d[i] = d[i] * (1 - a) + c[0] * a;
    d[i + 1] = d[i + 1] * (1 - a) + c[1] * a;
    d[i + 2] = d[i + 2] * (1 - a) + c[2] * a;
  }
  get(x, y) {
    x = ((x % this.w) + this.w) % this.w;
    y = ((y % this.h) + this.h) % this.h;
    const i = (y * this.w + x) * 4;
    return [this.d[i], this.d[i + 1], this.d[i + 2]];
  }
  rect(x, y, w, h, c, a = 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c, a);
  }
  save(name) {
    fs.writeFileSync(path.join(TEX_DIR, name), encodePNG(this));
    console.log("  texture", name, `${this.w}x${this.h}`);
  }
}

/* ------------------------------------------------------------------ */
/* ground textures                                                     */
/* ------------------------------------------------------------------ */
function asphalt() {
  const S = 512;
  const img = new Img(S);
  const n1 = fbm(11, 8, 4);
  const n2 = fbm(23, 64, 2);
  const r = rng(5);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      let g = 60 + (n1(u, v) - 0.5) * 24 + (n2(u, v) - 0.5) * 20 + (r() - 0.5) * 16;
      const s = r();
      if (s < 0.012) g += 42;
      else if (s < 0.02) g -= 24;
      img.set(x, y, [g, g + 1, g + 4]);
    }
  }
  for (let k = 0; k < 16; k++) {
    const cx = r() * S;
    const cy = r() * S;
    const rad = 10 + r() * 34;
    for (let yy = -rad; yy <= rad; yy++) {
      for (let xx = -rad; xx <= rad; xx++) {
        const d = Math.hypot(xx, yy);
        if (d < rad) img.set(cx + xx, cy + yy, [30, 31, 35], 0.2 * (1 - d / rad));
      }
    }
  }
  img.save("asphalt.png");
}

function sidewalk() {
  const S = 256;
  const img = new Img(S);
  const n = fbm(41, 16, 3);
  const r = rng(8);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const slab = hash2(Math.floor(x / 128), Math.floor(y / 128));
      let g = 172 + (slab - 0.5) * 14 + (n(x / S, y / S) - 0.5) * 16 + (r() - 0.5) * 8;
      const joint = x % 128 < 2 || y % 128 < 2;
      if (joint) g *= 0.68;
      img.set(x, y, [g, g - 2, g - 7]);
    }
  }
  img.save("sidewalk.png");
}

function grass() {
  const S = 256;
  const img = new Img(S);
  const n1 = fbm(51, 8, 4);
  const n2 = fbm(57, 48, 2);
  const r = rng(9);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const t = n1(u, v);
      const s = (n2(u, v) - 0.5) * 30 + (r() - 0.5) * 22;
      const c = mix([58, 104, 40], [98, 138, 56], t);
      img.set(x, y, [c[0] + s, c[1] + s, c[2] + s * 0.5]);
    }
  }
  img.save("grass.png");
}

function roof() {
  const S = 256;
  const img = new Img(S);
  const n = fbm(61, 8, 3);
  const r = rng(10);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const g = 86 + (n(x / S, y / S) - 0.5) * 30 + (r() - 0.5) * 16;
      img.set(x, y, [g, g + 1, g + 3]);
    }
  }
  for (let k = 0; k < 6; k++) {
    const x0 = Math.floor(r() * S);
    const y0 = Math.floor(r() * S);
    img.rect(x0, y0, 20 + Math.floor(r() * 60), 2, [60, 62, 66], 0.7);
  }
  img.save("roof.png");
}

function sand() {
  const S = 256;
  const img = new Img(S);
  const n = fbm(71, 8, 3);
  const r = rng(12);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const s = (n(x / S, y / S) - 0.5) * 26 + (r() - 0.5) * 14;
      img.set(x, y, [216 + s, 198 + s, 152 + s]);
    }
  }
  img.save("sand.png");
}

function water() {
  const S = 256;
  const img = new Img(S);
  const n = fbm(81, 6, 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const t = n(x / S, y / S);
      let c = mix([20, 66, 112], [44, 118, 160], t);
      const ridge = 1 - Math.abs(t - 0.52) * 14;
      if (ridge > 0) c = mix(c, [150, 200, 225], clamp(ridge, 0, 1) * 0.5);
      img.set(x, y, c);
    }
  }
  img.save("water.png");
}

/* ------------------------------------------------------------------ */
/* building facades (256x256 = 7m x 7m = 2 bays x 2 floors)            */
/* ------------------------------------------------------------------ */
function drawWindow(img, lit, x, y, w, h, o) {
  const fr = o.frame || [70, 74, 80];
  img.rect(x - 2, y - 2, w + 4, h + 4, fr);
  for (let j = 0; j < h; j++) {
    const t = j / Math.max(1, h - 1);
    for (let i = 0; i < w; i++) {
      let c = mix(o.glassTop, o.glassBottom, t);
      const hl = i * 0.7 + j;
      if (hl > w * 0.4 && hl < w * 0.4 + w * 0.2) c = mix(c, o.glassTop, 0.4);
      img.set(x + i, y + j, c);
    }
  }
  if (o.mullion) img.rect(x + (w >> 1) - 1, y, 2, h, fr);
  if (o.sill) img.rect(x - 4, y + h + 2, w + 8, 3, o.sill);
  if (o.litColor) {
    const k = o.litStrength ?? 1;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const edge = i < 3 || j < 3 || i >= w - 3 || j >= h - 3;
        const shade = 0.72 + 0.28 * (1 - j / h) - (edge ? 0.25 : 0);
        lit.set(x + i, y + j, [o.litColor[0] * shade * k, o.litColor[1] * shade * k, o.litColor[2] * shade * k]);
      }
    }
    if (o.mullion) lit.rect(x + (w >> 1) - 1, y, 2, h, [0, 0, 0]);
  }
}

function facade(name, draw) {
  const S = 256;
  const img = new Img(S);
  const lit = new Img(S);
  lit.rect(0, 0, S, S, [0, 0, 0]);
  draw(img, lit, S);
  img.save(name + ".png");
  lit.save(name + "_lit.png");
}

function facadeGlass() {
  const r = rng(101);
  facade("facade_glass", (img, lit) => {
    for (let cy = 0; cy < 2; cy++) {
      for (let cx = 0; cx < 2; cx++) {
        for (let px = 0; px < 2; px++) {
          const x0 = cx * 128 + px * 64;
          const y0 = cy * 128;
          const tint = r();
          const top = mix([150, 192, 228], [104, 158, 200], tint);
          const bot = mix([70, 116, 162], [46, 86, 128], tint);
          const gh = 104;
          for (let j = 0; j < gh; j++) {
            const t = j / (gh - 1);
            for (let i = 0; i < 60; i++) {
              let c = mix(top, bot, t);
              if (i + j * 0.6 > 26 && i + j * 0.6 < 40) c = mix(c, [235, 245, 255], 0.35);
              img.set(x0 + 2 + i, y0 + 2 + j, c);
            }
          }
          for (let j = 0; j < 20; j++) for (let i = 0; i < 60; i++) img.set(x0 + 2 + i, y0 + 2 + gh + j, [36, 50, 66]);
          const s = r();
          if (s < 0.36) lit.rect(x0 + 4, y0 + 6, 56, gh - 8, mix([255, 226, 160], [212, 232, 255], r()), 0.92);
          else if (s < 0.52) lit.rect(x0 + 4, y0 + 6, 56, gh - 8, [70, 96, 130], 0.55);
        }
        img.rect(cx * 128, cy * 128, 128, 2, [26, 30, 36]);
        img.rect(cx * 128, cy * 128, 2, 128, [26, 30, 36]);
        img.rect(cx * 128 + 64, cy * 128, 1, 128, [40, 46, 54]);
      }
    }
  });
}

function facadeOffice() {
  const r = rng(102);
  facade("facade_office", (img, lit, S) => {
    const n = fbm(31, 16, 3);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const g = 206 + (n(x / S, y / S) - 0.5) * 20;
        img.set(x, y, [g, g - 2, g - 9]);
      }
    }
    for (let cy = 0; cy < 2; cy++) {
      img.rect(0, cy * 128 + 118, S, 5, [150, 146, 138]);
      for (let cx = 0; cx < 2; cx++) {
        const litOn = r() < 0.45;
        drawWindow(img, lit, cx * 128 + 16, cy * 128 + 30, 96, 62, {
          frame: [66, 70, 78],
          glassTop: [128, 168, 206],
          glassBottom: [50, 82, 118],
          mullion: true,
          sill: [160, 156, 148],
          litColor: litOn ? mix([255, 228, 170], [220, 236, 255], r()) : undefined,
        });
      }
    }
  });
}

function facadeBrick() {
  const r = rng(103);
  facade("facade_brick", (img, lit, S) => {
    const n = fbm(33, 32, 2);
    for (let y = 0; y < S; y++) {
      const row = Math.floor(y / 10);
      const off = (row % 2) * 12;
      for (let x = 0; x < S; x++) {
        const bx = Math.floor((x + off) / 24);
        const mortar = y % 10 === 9 || (x + off) % 24 === 23;
        const h = hash2(bx % 11, row % 26);
        let c = mix([152, 74, 54], [116, 54, 42], h);
        const v = (n(x / S, y / S) - 0.5) * 22;
        if (mortar) c = [178, 170, 158];
        img.set(x, y, [c[0] + v, c[1] + v, c[2] + v]);
      }
    }
    for (let cy = 0; cy < 2; cy++) {
      for (let cx = 0; cx < 2; cx++) {
        const litOn = r() < 0.44;
        drawWindow(img, lit, cx * 128 + 36, cy * 128 + 26, 56, 74, {
          frame: [234, 232, 226],
          glassTop: [112, 142, 172],
          glassBottom: [38, 58, 82],
          mullion: true,
          sill: [204, 200, 192],
          litColor: litOn ? mix([255, 214, 140], [255, 236, 190], r()) : undefined,
        });
      }
    }
  });
}

function facadeApartment() {
  const r = rng(104);
  facade("facade_apartment", (img, lit, S) => {
    const n = fbm(35, 16, 3);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const v = (n(x / S, y / S) - 0.5) * 18;
        img.set(x, y, [228 + v, 210 + v, 174 + v]);
      }
    }
    for (let cy = 0; cy < 2; cy++) {
      img.rect(0, cy * 128 + 124, S, 3, [190, 172, 140]);
      for (let cx = 0; cx < 2; cx++) {
        const litOn = r() < 0.5;
        drawWindow(img, lit, cx * 128 + 34, cy * 128 + 20, 60, 66, {
          frame: [250, 248, 244],
          glassTop: [118, 150, 182],
          glassBottom: [44, 66, 92],
          mullion: true,
          litColor: litOn ? mix([255, 206, 130], [255, 232, 184], r()) : undefined,
        });
        // balcony slab + railing
        img.rect(cx * 128 + 16, cy * 128 + 96, 96, 4, [120, 116, 110]);
        for (let i = 0; i < 96; i++) {
          const bar = i % 6 < 2;
          for (let j = 4; j < 22; j++) {
            if (bar || j < 6) img.set(cx * 128 + 16 + i, cy * 128 + 96 + j, [58, 60, 66]);
          }
        }
      }
    }
  });
}

function facadeDark() {
  const r = rng(105);
  facade("facade_dark", (img, lit, S) => {
    const n = fbm(37, 16, 3);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const v = (n(x / S, y / S) - 0.5) * 14;
        const seam = x % 32 === 0 ? -14 : 0;
        img.set(x, y, [54 + v + seam, 58 + v + seam, 68 + v + seam]);
      }
    }
    for (let cy = 0; cy < 2; cy++) {
      img.rect(0, cy * 128 + 124, S, 4, [34, 36, 42]);
      for (let cx = 0; cx < 2; cx++) {
        const litOn = r() < 0.42;
        drawWindow(img, lit, cx * 128 + 8, cy * 128 + 38, 112, 46, {
          frame: [22, 24, 28],
          glassTop: [134, 176, 214],
          glassBottom: [58, 94, 134],
          mullion: true,
          litColor: litOn ? mix([214, 232, 255], [255, 226, 170], r()) : undefined,
        });
      }
    }
  });
}

function facadeIndustrial() {
  const r = rng(106);
  facade("facade_industrial", (img, lit, S) => {
    const n = fbm(39, 16, 3);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const corr = Math.sin((x / 8) * Math.PI * 2) * 9;
        const seam = y % 64 < 2 ? -24 : 0;
        const v = (n(x / S, y / S) - 0.5) * 16 + corr + seam;
        img.set(x, y, [130 + v, 140 + v, 146 + v]);
      }
    }
    for (let cy = 0; cy < 2; cy++) {
      for (let cx = 0; cx < 2; cx++) {
        const litOn = r() < 0.3;
        drawWindow(img, lit, cx * 128 + 9, cy * 128 + 18, 110, 20, {
          frame: [70, 76, 82],
          glassTop: [120, 150, 170],
          glassBottom: [70, 96, 112],
          mullion: true,
          litColor: litOn ? [255, 240, 200] : undefined,
        });
      }
    }
  });
}

function shopfront(name, awning, wall) {
  const W = 256;
  const H = 128;
  const img = new Img(W, H);
  const lit = new Img(W, H);
  lit.rect(0, 0, W, H, [0, 0, 0]);
  const r = rng(name.length * 31 + 7);
  img.rect(0, 0, W, H, wall);
  // sign band
  img.rect(0, 0, W, 22, [34, 36, 42]);
  for (let k = 0; k < 2; k++) {
    const x0 = 14 + k * 124;
    const col = mix(awning, [250, 250, 250], r() * 0.3);
    img.rect(x0, 5, 96, 12, col);
    for (let i = 6; i < 90; i += 9) img.rect(x0 + i, 9, 5, 4, [250, 250, 250], 0.85);
  }
  // awning stripes
  for (let y = 22; y < 40; y++) {
    for (let x = 0; x < W; x++) {
      const stripe = Math.floor(x / 16) % 2 === 0;
      const shade = 1 - (y - 22) / 60;
      const c = stripe ? awning : [244, 244, 240];
      img.set(x, y, [c[0] * shade, c[1] * shade, c[2] * shade]);
    }
  }
  // glass panes + door
  const panes = [
    [8, 54],
    [66, 40],
    [150, 40],
    [194, 54],
  ];
  for (const [px, pw] of panes) {
    img.rect(px - 2, 42, pw + 4, 72, [40, 44, 50]);
    for (let j = 0; j < 68; j++) {
      const t = j / 67;
      for (let i = 0; i < pw; i++) {
        let c = mix([120, 156, 186], [44, 66, 90], t);
        if (i * 0.6 + j > pw * 0.3 && i * 0.6 + j < pw * 0.3 + 12) c = mix(c, [235, 245, 255], 0.4);
        img.set(px + i, 44 + j, c);
        lit.set(px + i, 44 + j, [255 * (0.8 - t * 0.2), 226 * (0.8 - t * 0.2), 160 * (0.8 - t * 0.2)]);
      }
    }
  }
  img.rect(112, 44, 32, 82, [36, 40, 46]);
  img.rect(116, 48, 24, 74, [70, 96, 120]);
  lit.rect(116, 48, 24, 74, [200, 180, 130], 0.8);
  img.rect(0, 114, W, 14, [48, 50, 56]);
  img.save(name + ".png");
  lit.save(name + "_lit.png");
  console.log("  texture", name + ".png", `${W}x${H}`);
}

/* ------------------------------------------------------------------ */
/* WAV encoder + sound synthesis                                       */
/* ------------------------------------------------------------------ */
const SR = 22050;
function writeWav(name, samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const s = clamp(samples[i], -1, 1);
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  fs.writeFileSync(path.join(SND_DIR, name), buf);
  console.log("  sound  ", name, `${(n / SR).toFixed(2)}s`);
}
function synth(duration, fn) {
  const n = Math.floor(duration * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = fn(i / SR, i);
  return out;
}
function normalize(s, peak = 0.9) {
  let m = 0;
  for (const v of s) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < s.length; i++) s[i] = (s[i] / m) * peak;
  return s;
}
/** Cross-fades the tail into the head so the buffer loops without a click. */
function makeLoopable(s, fade = 0.06) {
  const f = Math.floor(fade * SR);
  const n = s.length - f;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = s[i];
  for (let i = 0; i < f; i++) {
    const t = i / f;
    out[i] = s[i] * t + s[n + i] * (1 - t);
  }
  return out;
}
function lowpass(s, alpha) {
  let y = 0;
  const out = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) {
    y += alpha * (s[i] - y);
    out[i] = y;
  }
  return out;
}

function sounds() {
  const r = rng(777);

  // engine: loopable 1 s tone at 50 Hz with harmonics + firing pulse
  {
    const f0 = 50;
    let s = synth(1.06, (t) => {
      let v = 0;
      for (let k = 1; k <= 10; k++) v += (Math.sin(2 * Math.PI * k * f0 * t + k * 1.3) / Math.pow(k, 0.75)) * (k % 2 ? 1 : 0.7);
      const pulse = 0.72 + 0.28 * Math.sin(2 * Math.PI * 25 * t);
      const grit = (r() - 0.5) * 0.25;
      return Math.tanh(v * 0.55 * pulse + grit);
    });
    writeWav("engine.wav", normalize(makeLoopable(s), 0.8));
  }

  // siren: wail sweeping 650..1250 Hz, loop
  {
    let phase = 0;
    let s = synth(1.76, (t) => {
      const f = 950 + 300 * Math.sin((2 * Math.PI * t) / 1.6);
      phase += (2 * Math.PI * f) / SR;
      return Math.sin(phase) + 0.35 * Math.sin(2 * phase) + 0.18 * Math.sin(3 * phase);
    });
    writeWav("siren.wav", normalize(makeLoopable(s, 0.12), 0.7));
  }

  // horn
  {
    const s = synth(0.5, (t) => {
      const env = Math.min(1, t / 0.015) * Math.min(1, (0.5 - t) / 0.06);
      const a = Math.sign(Math.sin(2 * Math.PI * 415 * t)) * 0.5 + Math.sin(2 * Math.PI * 415 * t) * 0.5;
      const b = Math.sign(Math.sin(2 * Math.PI * 523 * t)) * 0.5 + Math.sin(2 * Math.PI * 523 * t) * 0.5;
      return (a + b) * 0.5 * env;
    });
    writeWav("horn.wav", normalize(lowpass(s, 0.5), 0.75));
  }

  // crash
  {
    const s = synth(0.8, (t) => {
      const n = (r() - 0.5) * 2;
      const env = Math.exp(-t * 7);
      const thump = Math.sin(2 * Math.PI * (70 - 30 * t) * t) * Math.exp(-t * 5);
      const metal = (Math.sin(2 * Math.PI * 1730 * t) + Math.sin(2 * Math.PI * 2590 * t) + Math.sin(2 * Math.PI * 3310 * t)) * 0.12 * Math.exp(-t * 11);
      return n * env * 0.8 + thump * 0.9 + metal;
    });
    writeWav("crash.wav", normalize(s, 0.9));
  }

  // tyre skid loop
  {
    let s = synth(1.08, () => r() - 0.5);
    s = lowpass(s, 0.45);
    for (let i = 0; i < s.length; i++) s[i] *= 0.75 + 0.25 * Math.sin((2 * Math.PI * 9 * i) / SR);
    writeWav("skid.wav", normalize(makeLoopable(s, 0.08), 0.6));
  }

  // rain loop
  {
    let s = synth(2.1, () => r() - 0.5);
    const hp = new Float32Array(s.length);
    for (let i = 1; i < s.length; i++) hp[i] = s[i] - s[i - 1] * 0.82;
    for (let i = 0; i < hp.length; i++) hp[i] *= 0.8 + 0.2 * Math.sin((2 * Math.PI * 0.5 * i) / SR);
    writeWav("rain.wav", normalize(makeLoopable(hp, 0.1), 0.5));
  }

  // thunder
  {
    let s = synth(3.2, (t) => {
      const env = Math.min(1, t / 0.05) * Math.exp(-t * 1.3);
      const rumble = 0.6 + 0.4 * Math.sin(2 * Math.PI * 1.7 * t + Math.sin(t * 5));
      return (r() - 0.5) * env * rumble;
    });
    s = lowpass(lowpass(s, 0.06), 0.08);
    writeWav("thunder.wav", normalize(s, 0.9));
  }

  // ui blip
  {
    const s = synth(0.1, (t) => Math.sin(2 * Math.PI * (1250 - 4000 * t) * t) * Math.exp(-t * 30));
    writeWav("blip.wav", normalize(s, 0.6));
  }

  // pickup / checkpoint
  {
    const s = synth(0.28, (t) => {
      const f = t < 0.12 ? 660 : 990;
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-(t % 0.12) * 10) * Math.min(1, (0.28 - t) / 0.03);
    });
    writeWav("pickup.wav", normalize(s, 0.6));
  }

  // mission complete jingle
  {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const s = synth(1.3, (t) => {
      let v = 0;
      notes.forEach((f, i) => {
        const t0 = i * 0.13;
        if (t >= t0) {
          const dt = t - t0;
          v += (Math.sin(2 * Math.PI * f * dt) + 0.3 * Math.sin(4 * Math.PI * f * dt)) * Math.exp(-dt * (i === 3 ? 3 : 9));
        }
      });
      return v;
    });
    writeWav("jingle.wav", normalize(s, 0.7));
  }

  // mission failed
  {
    const notes = [392, 311.13, 261.63];
    const s = synth(0.9, (t) => {
      let v = 0;
      notes.forEach((f, i) => {
        const t0 = i * 0.22;
        if (t >= t0) {
          const dt = t - t0;
          v += (Math.sin(2 * Math.PI * f * dt) + 0.4 * Math.sin(2 * Math.PI * f * 2 * dt)) * Math.exp(-dt * 5);
        }
      });
      return v;
    });
    writeWav("fail.wav", normalize(s, 0.7));
  }

  // footstep
  {
    let s = synth(0.08, (t) => (r() - 0.5) * Math.exp(-t * 60));
    s = lowpass(s, 0.3);
    writeWav("step.wav", normalize(s, 0.5));
  }

  // car door
  {
    const s = synth(0.2, (t) => Math.sin(2 * Math.PI * (110 - 200 * t) * t) * Math.exp(-t * 22) + (r() - 0.5) * 0.4 * Math.exp(-t * 90));
    writeWav("door.wav", normalize(s, 0.8));
  }

  // city ambience loop (low rumble + faint hum)
  {
    let s = synth(4.2, (t) => {
      const hum = Math.sin(2 * Math.PI * 60 * t) * 0.05 + Math.sin(2 * Math.PI * 120 * t) * 0.025;
      return (r() - 0.5) * 0.5 + hum;
    });
    s = lowpass(lowpass(s, 0.03), 0.03);
    writeWav("ambient.wav", normalize(makeLoopable(s, 0.2), 0.5));
  }
}

/* ------------------------------------------------------------------ */
console.log("Generating textures...");
asphalt();
sidewalk();
grass();
roof();
sand();
water();
facadeGlass();
facadeOffice();
facadeBrick();
facadeApartment();
facadeDark();
facadeIndustrial();
shopfront("shop_a", [196, 52, 44], [198, 192, 182]);
shopfront("shop_b", [36, 112, 168], [186, 182, 176]);
console.log("Generating sounds...");
sounds();
console.log("Assets written to", path.relative(process.cwd(), path.join(ROOT, "game/assets")));
