#!/usr/bin/env node
/**
 * TURRINI-OPEN-WORLD build script.
 *
 *   node tools/build.mjs            bundle src/ -> game/game.js (+ copy runtime assets)
 *   node tools/build.mjs --debug    unminified bundle with inline source map
 *   node tools/build.mjs --android  also copy game/ into android/app/src/main/assets/game/
 *   node tools/build.mjs --serve    build, then serve game/ on http://localhost:8080
 */
import esbuild from "esbuild";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAME_DIR = path.join(ROOT, "game");
const ANDROID_ASSETS = path.join(ROOT, "android/app/src/main/assets/game");
const args = new Set(process.argv.slice(2));
const debug = args.has("--debug");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
};

function copyRuntimeAssets() {
  // Havok WASM binary (the JS glue is bundled from @babylonjs/havok)
  const wasm = path.join(ROOT, "node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm");
  fs.mkdirSync(path.join(GAME_DIR, "assets"), { recursive: true });
  fs.copyFileSync(wasm, path.join(GAME_DIR, "assets/HavokPhysics.wasm"));

  // UI font (Rajdhani, SIL Open Font License)
  const fontSrc = path.join(ROOT, "node_modules/@fontsource/rajdhani/files");
  const fontDst = path.join(GAME_DIR, "assets/fonts");
  fs.mkdirSync(fontDst, { recursive: true });
  for (const f of ["rajdhani-latin-500-normal.woff2", "rajdhani-latin-600-normal.woff2", "rajdhani-latin-700-normal.woff2"]) {
    if (fs.existsSync(path.join(fontSrc, f))) fs.copyFileSync(path.join(fontSrc, f), path.join(fontDst, f));
  }
}

async function bundle() {
  const t0 = Date.now();
  await esbuild.build({
    entryPoints: [path.join(ROOT, "src/main.ts")],
    bundle: true,
    format: "iife",
    target: ["es2020"],
    outfile: path.join(GAME_DIR, "game.js"),
    minify: !debug,
    sourcemap: debug ? "inline" : false,
    legalComments: "none",
    logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  copyRuntimeAssets();
  const size = fs.statSync(path.join(GAME_DIR, "game.js")).size;
  console.log(`bundle  game/game.js  ${(size / 1024 / 1024).toFixed(2)} MB  (${Date.now() - t0} ms)`);
}

function syncAndroid() {
  fs.rmSync(ANDROID_ASSETS, { recursive: true, force: true });
  fs.mkdirSync(ANDROID_ASSETS, { recursive: true });
  fs.cpSync(GAME_DIR, ANDROID_ASSETS, { recursive: true });
  let bytes = 0;
  const count = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) count(p);
      else bytes += fs.statSync(p).size;
    }
  };
  count(ANDROID_ASSETS);
  console.log(`android android/app/src/main/assets/game  ${(bytes / 1024 / 1024).toFixed(2)} MB`);
}

function serve(port = 8080) {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    let file = path.normalize(path.join(GAME_DIR, urlPath === "/" ? "index.html" : urlPath));
    if (!file.startsWith(GAME_DIR)) {
      res.writeHead(403).end();
      return;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, () => console.log(`serving game/ on http://localhost:${port}`));
}

await bundle();
if (args.has("--android")) syncAndroid();
if (args.has("--serve")) serve(Number(process.env.PORT) || 8080);
