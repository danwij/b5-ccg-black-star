import { ShaderMaterial, type Scene } from "@babylonjs/core";

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 localPosition;
varying vec3 worldNormal;
varying vec2 panelUV;
void main() {
  localPosition = position;
  worldNormal = normalize(mat3(world) * normal);
  panelUV = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const surfaceFunctions = `
precision highp float;
varying vec3 localPosition;
varying vec3 worldNormal;
varying vec2 panelUV;
float grain(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float band(float x, float low, float high) {
  return step(low, x) * (1.0 - step(high, x));
}
vec3 lightMetal(vec3 color) {
  vec3 n = normalize(worldNormal);
  float light = max(0.0, dot(n, normalize(vec3(-0.35, 1.0, 0.25))));
  float sheen = pow(max(0.0, dot(n, normalize(vec3(-0.2, 0.8, 0.6)))), 24.0);
  return color * (0.33 + light * 0.77) + vec3(0.08) * sheen;
}`;

/** Paint and plate seams remain attached to the rotating geometry, not the camera. */
export function createStationHullMaterial(scene: Scene): ShaderMaterial {
  return new ShaderMaterial("station-hull-plating", scene, { vertexSource, fragmentSource: `${surfaceFunctions}
void main() {
  float axial = localPosition.x;
  float around = atan(localPosition.z, localPosition.y) / 6.283185 + 0.5;
  float stagger = (grain(vec2(floor(around * 28.0), 7.0)) - 0.5) * 0.10;
  float paint = max(band(axial + stagger, -0.63, -0.42),
                max(band(axial + stagger, -0.17, 0.07), band(axial + stagger, 0.44, 0.78)));
  paint = max(paint, band(axial, -0.40, 0.42) * step(0.73, fract(around * 8.0)));
  if (axial > 0.90) {
    paint = max(0.0, 1.0 - step(0.82, fract(around * 8.0)));
    if (axial > 1.44) paint *= 1.0 - band(axial, 1.72, 1.79)
      * step(0.5, fract(around * 24.0 + floor(axial * 36.0) * 0.5));
  }
  vec2 grid = vec2(axial * 26.0, around * 72.0);
  vec2 f = fract(grid);
  float seam = 1.0 - smoothstep(0.008, 0.035, min(min(f.x, 1.0-f.x), min(f.y, 1.0-f.y)));
  float wear = 0.88 + grain(floor(grid)) * 0.10 + grain(grid * 19.0) * 0.035;
  vec3 color = mix(vec3(0.46, 0.48, 0.49), vec3(0.27, 0.32, 0.51), paint);
  color *= wear * (1.0 - seam * 0.18);
  gl_FragColor = vec4(lightMetal(color), 1.0);
}` }, {
    attributes: ["position", "normal", "uv"], uniforms: ["world", "worldViewProjection"],
  });
}

export function createStationRadiatorMaterial(scene: Scene): ShaderMaterial {
  return new ShaderMaterial("station-radiator-panels", scene, { vertexSource, fragmentSource: `${surfaceFunctions}
void main() {
  vec2 cell = fract(panelUV * vec2(5.0, 34.0));
  float grid = 1.0 - smoothstep(0.025, 0.09, min(cell.x, cell.y));
  vec3 color = mix(vec3(0.055, 0.10, 0.15), vec3(0.18, 0.25, 0.31), grid * 0.65);
  color *= 0.86 + grain(floor(panelUV * vec2(5.0, 34.0))) * 0.18;
  gl_FragColor = vec4(lightMetal(color), 1.0);
}` }, {
    attributes: ["position", "normal", "uv"], uniforms: ["world", "worldViewProjection"],
  });
}
