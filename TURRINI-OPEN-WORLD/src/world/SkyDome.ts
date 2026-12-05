import {
  Color3,
  DynamicTexture,
  Effect,
  Mesh,
  MeshBuilder,
  ShaderMaterial,
  StandardMaterial,
  Texture,
  Vector3,
  type Scene,
} from "@babylonjs/core";

const VERT = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main(void) {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec3 vDir;
uniform vec3 topColor;
uniform vec3 horizonColor;
uniform vec3 groundColor;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float night;
uniform float cloudiness;
uniform float time;
uniform float flash;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.0;
  float w = 0.5;
  for (int i = 0; i < 4; i++) { a += w * noise(p); p *= 2.03; w *= 0.5; }
  return a;
}

void main(void) {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(horizonColor, topColor, pow(h, 0.5));
  if (d.y < 0.0) col = mix(horizonColor, groundColor, clamp(-d.y * 5.0, 0.0, 1.0));

  float sd = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(sd, 420.0) * 3.0 + pow(sd, 14.0) * 0.22);

  if (night > 0.02 && d.y > 0.0) {
    vec2 sp = d.xz / (d.y + 0.35) * 46.0;
    float s = step(0.988, hash(floor(sp)));
    col += vec3(0.9, 0.95, 1.0) * s * night * smoothstep(0.02, 0.35, d.y);
  }

  if (cloudiness > 0.02 && d.y > 0.01) {
    vec2 cp = d.xz / (d.y + 0.18) * 1.5 + vec2(time * 0.012, time * 0.005);
    float c = fbm(cp);
    float cov = smoothstep(0.95 - cloudiness * 0.75, 1.15 - cloudiness * 0.45, c + 0.38);
    vec3 light = horizonColor * 1.05 + sunColor * 0.3;
    vec3 dark = mix(light, vec3(0.22, 0.24, 0.28), cloudiness * 0.7);
    vec3 cc = mix(dark, light, smoothstep(0.35, 0.9, c));
    col = mix(col, cc, cov * smoothstep(0.01, 0.22, d.y));
  }

  col += flash;
  gl_FragColor = vec4(col, 1.0);
}`;

/** Gradient sky dome with sun glow, stars at night and procedural clouds. */
export class SkyDome {
  public readonly mesh: Mesh;
  private readonly material: ShaderMaterial;

  constructor(scene: Scene) {
    Effect.ShadersStore["turriniSkyVertexShader"] = VERT;
    Effect.ShadersStore["turriniSkyFragmentShader"] = FRAG;
    this.material = new ShaderMaterial(
      "turrini-sky",
      scene,
      { vertex: "turriniSky", fragment: "turriniSky" },
      {
        attributes: ["position"],
        uniforms: ["worldViewProjection", "topColor", "horizonColor", "groundColor", "sunDir", "sunColor", "night", "cloudiness", "time", "flash"],
      },
    );
    this.material.backFaceCulling = false;
    this.material.disableDepthWrite = true;
    this.mesh = MeshBuilder.CreateSphere("sky", { diameter: 1800, segments: 12, sideOrientation: Mesh.BACKSIDE }, scene);
    this.mesh.material = this.material;
    this.mesh.infiniteDistance = true;
    this.mesh.isPickable = false;
    this.mesh.applyFog = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
  }

  update(
    top: Color3,
    horizon: Color3,
    ground: Color3,
    sunDir: Vector3,
    sunColor: Color3,
    night: number,
    cloudiness: number,
    time: number,
    flash: number,
  ): void {
    const m = this.material;
    m.setColor3("topColor", top);
    m.setColor3("horizonColor", horizon);
    m.setColor3("groundColor", ground);
    m.setVector3("sunDir", sunDir);
    m.setColor3("sunColor", sunColor);
    m.setFloat("night", night);
    m.setFloat("cloudiness", cloudiness);
    m.setFloat("time", time);
    m.setFloat("flash", flash);
  }
}

/** Soft radial gradient used for lamp light pools and headlight glows. */
export function createGlowTexture(scene: Scene, name: string, size = 128): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext();
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  tex.update();
  tex.hasAlpha = true;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  return tex;
}

/** Additive, unlit material for glow sprites / light pools. */
export function createGlowMaterial(scene: Scene, name: string, texture: Texture, color: Color3): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseTexture = texture;
  mat.opacityTexture = texture;
  mat.emissiveColor = color;
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.alphaMode = 1; // ALPHA_ADD
  mat.alpha = 0.999;
  mat.zOffset = -3;
  return mat;
}
