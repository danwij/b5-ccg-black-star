import { MeshBuilder, ShaderMaterial, Vector2, type Scene } from "@babylonjs/core";

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
void main() {
  vUV = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const fragmentSource = `
precision highp float;
varying vec2 vUV;
uniform float time;
uniform float moving;
uniform vec2 resolution;

vec2 hash(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)),
                        dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}

float cloudNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell).x, hash(cell + vec2(1.0, 0.0)).x, f.x),
             mix(hash(cell + vec2(0.0, 1.0)).x, hash(cell + vec2(1.0)).x, f.x), f.y);
}

vec4 nebula(vec2 uv) {
  // A fixed cloud bank: layered wisps and dust lanes, without distracting motion.
  vec2 p = uv * vec2(4.0, 5.0) + vec2(7.2, 13.8);
  vec2 warp = vec2(cloudNoise(p), cloudNoise(p + vec2(8.3, 2.1)));
  p += (warp - 0.5) * 1.8;
  float cloud = cloudNoise(p) * 0.55
              + cloudNoise(p * 2.1 + 3.7) * 0.30
              + cloudNoise(p * 4.3 + 11.2) * 0.15;
  float lane = uv.y - (0.25 + uv.x * 0.35 + (warp.x - 0.5) * 0.24);
  float bank = exp(-lane * lane / 0.035);
  float dust = smoothstep(0.24, 0.67, cloud);
  vec3 color = mix(vec3(0.28, 0.18, 0.43), vec3(0.14, 0.38, 0.52), warp.y);
  return vec4(color, bank * dust * 0.19);
}

vec4 epsilonIII(vec2 pixel) {
  // Epsilon III's rocky tan-grey surface and shaded limb, based on the show:
  // https://cdn.vox-cdn.com/uploads/chorus_asset/file/22882605/b5_dvd_2.png
  // Screen coordinates keep the distant globe round at every table elevation.
  float radius = min(resolution.y * 0.22, resolution.x * 0.18);
  vec2 disc = (pixel - resolution * vec2(0.86, 0.52)) / max(radius, 1.0);
  float distance = length(disc);
  if (distance > 1.025) return vec4(0.0);
  float coverage = 1.0 - smoothstep(0.995, 1.005, distance);
  vec3 normal = vec3(disc, sqrt(max(0.0, 1.0 - dot(disc, disc))));
  vec3 sun = normalize(vec3(-0.70, 0.48, 0.55));
  vec2 map = vec2(atan(normal.x, max(normal.z, 0.001)), asin(clamp(normal.y, -1.0, 1.0))) * 3.5;
  // Slow surface rotation; the sun and day/night boundary stay fixed in space.
  // The shared clock freezes when reduced motion or ambience-off is selected.
  map.x += time * 0.072;
  vec2 warp = vec2(cloudNoise(map * 1.3 + 9.2), cloudNoise(map * 1.7 - 4.6));
  vec2 terrain = map + (warp - 0.5) * 0.35;
  float rock = cloudNoise(terrain * 1.6) * 0.50
             + cloudNoise(terrain * 6.0 + 3.2) * 0.25
             + cloudNoise(terrain * 18.0) * 0.17
             + cloudNoise(terrain * 55.0) * 0.08;
  vec3 surface = mix(vec3(0.30, 0.28, 0.23), vec3(0.66, 0.62, 0.51), smoothstep(0.25, 0.73, rock));
  float fissure = 1.0 - smoothstep(0.015, 0.06, abs(cloudNoise(terrain * 5.0) - 0.48));
  surface *= (1.0 - fissure * 0.09) * (0.85 + cloudNoise(map * 90.0) * 0.25);

  // Shallow impact bowls with weathered rims break up the dusty terrain.
  vec2 grid = map * 2.1;
  vec2 random = hash(floor(grid) + 71.0);
  vec2 crater = fract(grid) - (0.25 + random * 0.5);
  float craterRadius = 0.10 + random.x * 0.16;
  float craterDistance = length(crater) / craterRadius;
  float bowl = (1.0 - smoothstep(0.2, 0.9, craterDistance)) * 0.16;
  float rim = exp(-pow((craterDistance - 1.0) * 8.0, 2.0)) * 0.11;
  surface *= 1.0 - bowl + rim;

  // Easter egg: Draal's Great Machine glints from a crevice once per revolution
  // (2π longitude × the 3.5 map scale). It sits behind the planet at time 0, so a
  // frozen clock never shows it, and first faces the viewer after about 107 seconds.
  const float revolution = 21.99;
  vec2 machine = vec2(mod(map.x - 7.7 + revolution * 0.5, revolution) - revolution * 0.5, map.y + 0.9);
  float along = dot(machine, vec2(0.82, 0.57));
  float across = dot(machine, vec2(-0.57, 0.82)) + (cloudNoise(vec2(along * 12.0, 3.1)) - 0.5) * 0.05;
  float crevice = (1.0 - smoothstep(0.02, 0.06, abs(across))) * (1.0 - smoothstep(0.30, 0.45, abs(along)));
  surface *= 1.0 - crevice * 0.6;

  float daylight = pow(max(0.0, dot(normal, sun)), 0.85);
  vec3 color = surface * (0.035 + daylight * 0.62);
  float limb = pow(1.0 - normal.z, 4.0) * max(0.0, dot(normal, sun) + 0.15);
  color += vec3(0.38, 0.32, 0.23) * limb * 0.18;
  // The light shows only while the crevice faces us, for roughly 15 seconds.
  // Facing uses longitude alone, so the latitude of the crevice does not dim it.
  float machineDistance = dot(machine, machine);
  float facing = normal.z / max(length(normal.xz), 0.001);
  float glint = (exp(-machineDistance / 0.0015) * 1.8 + exp(-machineDistance / 0.025) * 0.35)
              * pow(max(facing, 0.0), 40.0) * (0.85 + 0.15 * sin(time * 9.0));
  color += vec3(0.85, 0.95, 1.0) * glint;
  float atmosphere = exp(-pow((distance - 1.0) * 100.0, 2.0)) * 0.06;
  color += vec3(0.32, 0.28, 0.20) * atmosphere;
  return vec4(color, max(coverage, atmosphere));
}

vec4 epsilonEridani(vec2 pixel) {
  // Warm K-type star, kept smaller and quieter than the foreground planet.
  // Pixel coordinates preserve a round disc at every camera elevation.
  float radius = min(resolution.y * 0.085, resolution.x * 0.065);
  vec2 disc = (pixel - resolution * vec2(0.24, 0.56)) / max(radius, 1.0);
  float distance = length(disc);
  if (distance > 2.2) return vec4(0.0);
  float angle = atan(disc.y, disc.x);
  float beyondLimb = max(0.0, distance - 1.0);
  // Sample a closed circle through noise so the corona has no angular seam
  // or evenly spaced spokes. A slight radial bend gives the wisps a soft curl.
  float bend = angle + beyondLimb * 0.16 + 0.015 * sin(time * 0.15);
  vec2 orbit = vec2(cos(bend), sin(bend));
  float stream = cloudNoise(orbit * 4.2 + vec2(time * 0.018, 7.3));
  float filaments = cloudNoise(orbit * 15.0 + beyondLimb * 2.0 - time * 0.025);
  float wisps = pow(smoothstep(0.35, 0.78, stream), 2.0) * (0.55 + filaments * 0.45);
  // Offset 9- and 13-second swells vary brightness and reach independently
  // around the limb. The shared clock also honours reduced motion and pause.
  float swell = 0.5 + 0.3 * sin(time * 0.72 + angle * 3.0)
                    + 0.2 * sin(time * 0.48 - angle * 5.0 + 0.8);
  float reach = beyondLimb / (0.82 + swell * 0.36);
  float strength = 0.78 + swell * 0.44;
  float corona = 0.30 * exp(-beyondLimb * 13.0) * (0.92 + swell * 0.16)
               + 0.13 * exp(-reach * 5.5) * strength
               + wisps * 0.20 * exp(-reach * 5.0) * strength;
  float halo = corona * 1.25 * (1.0 - smoothstep(1.5, 2.0, distance));
  vec3 haloColor = vec3(1.0, 0.61, 0.22);
  if (distance > 1.02) return vec4(haloColor, halo);

  vec3 normal = vec3(disc, sqrt(max(0.0, 1.0 - dot(disc, disc))));
  vec2 surface = vec2(atan(normal.x, max(normal.z, 0.001)),
                      asin(clamp(normal.y, -1.0, 1.0)));
  surface.x += time * 0.018;
  vec2 flow = vec2(cloudNoise(surface * 5.0 + time * 0.012),
                   cloudNoise(surface * 5.0 + vec2(9.0, -time * 0.015)));
  float cells = cloudNoise(surface * 42.0 + flow * 1.8);
  float patches = cloudNoise(surface * 9.0 + flow * 0.5);
  // A luminous golden photosphere with fine, low-contrast granulation.
  float warmth = 0.76 + cells * 0.16 + patches * 0.08;
  vec3 color = mix(vec3(0.86, 0.36, 0.08), vec3(1.0, 0.79, 0.43), warmth);
  color *= 0.82 + 0.18 * pow(normal.z, 0.45);
  float coverage = 1.0 - smoothstep(0.985, 1.02, distance);
  float opacity = coverage + halo * (1.0 - coverage);
  return vec4((color * coverage + haloColor * halo * (1.0 - coverage)) / max(opacity, 0.00001), opacity);
}

float stars(vec2 uv, float density, float seed) {
  vec2 grid = uv * density;
  vec2 cell = floor(grid);
  vec2 random = hash(cell + seed);
  vec2 offset = fract(grid) - (0.15 + random * 0.7);
  // Four tapered diffraction rays around a tiny bright center.
  vec2 rayOffset = abs(offset);
  float rayLength = 0.055 + random.y * 0.02;
  float horizontal = 1.0 - rayOffset.x / rayLength - rayOffset.y / 0.012;
  float vertical = 1.0 - rayOffset.y / (rayLength * 1.2) - rayOffset.x / 0.012;
  float rays = pow(max(0.0, max(horizontal, vertical)), 1.5);
  float core = 1.0 - smoothstep(0.006, 0.018, length(offset));
  float point = max(core, rays * 0.9);
  // Deep, unsynchronised 6–10 second fades, retaining the same peak opacity.
  float twinkle = 0.52 + 0.48 * sin(time * (0.65 + random.y * 0.325) + random.x * 6.283);
  return point * step(0.0662, random.x) * (0.45 + random.y * 0.55) * twinkle;
}

void main() {
  // Fully transparent rim pixels and opaque system bodies need no underlying
  // star, cloud or comet work. Keep the original composition at their soft edges.
  vec2 edge = smoothstep(vec2(0.02), vec2(0.09), vUV)
            * (1.0 - smoothstep(vec2(0.91), vec2(0.98), vUV));
  float edgeAlpha = edge.x * edge.y;
  // The board's edge fade applies to the starfield, never the sun's solid disc.
  vec4 sun = epsilonEridani(gl_FragCoord.xy);
  if (sun.a == 1.0) { gl_FragColor = vec4(sun.rgb, 1.0); return; }
  if (edgeAlpha == 0.0 && sun.a == 0.0) { gl_FragColor = vec4(0.0); return; }
  vec4 planet = epsilonIII(gl_FragCoord.xy);
  if (planet.a == 1.0) { gl_FragColor = vec4(planet.rgb, edgeAlpha); return; }

  vec2 uv = vUV * vec2(1.2, 1.0);
  vec2 drift = vec2(time * 0.00035, time * 0.00012);
  float starLight = stars(uv + drift, 24.0, 2.0) * 0.6325
                  + stars(uv + drift * 0.55, 39.0, 17.0) * 0.345;

  // One quiet, short trail per 78-second cycle, with a long empty interval.
  float cycle = floor(time / 78.0);
  vec2 random = hash(vec2(cycle, 43.0));
  float age = mod(time, 78.0) - (24.0 + random.x * 24.0);
  float envelope = smoothstep(0.0, 1.2, age) * (1.0 - smoothstep(3.5, 5.5, age));
  float cometLight = 0.0;
  if (envelope > 0.0 && moving > 0.0) {
    float progress = clamp(age / 5.5, 0.0, 1.0);
    vec2 direction = normalize(vec2(1.0, -0.32));
    vec2 head = vec2(0.18 + progress * 0.8, 0.35 + random.y * 0.45 - progress * 0.256);
    vec2 relative = uv - head;
    float along = dot(relative, direction);
    float across = abs(dot(relative, vec2(-direction.y, direction.x)));
    float tail = (1.0 - smoothstep(0.0, 0.11, -along))
               * smoothstep(-0.002, 0.0, -along)
               * exp(-across * across / 0.000002);
    float core = exp(-dot(relative, relative) / 0.000004);
    cometLight = (tail * 0.0675 + core * 0.12) * envelope * moving;
  }
  // Distant system bodies cover the starfield; game meshes stay in front.
  float background = (1.0 - planet.a) * (1.0 - sun.a);
  starLight *= background;
  cometLight *= background;
  // Composite stars over the cloud so their bright centers stay crisp.
  vec4 cloud = nebula(uv);
  float cloudLight = cloud.a * background * (1.0 - clamp(starLight + cometLight, 0.0, 1.0));
  float light = starLight + cometLight + cloudLight + planet.a + sun.a;
  vec3 color = (vec3(0.92, 0.96, 1.0) * starLight
              + vec3(0.62, 0.72, 0.86) * cometLight
              + cloud.rgb * cloudLight + planet.rgb * planet.a + sun.rgb * sun.a) / max(light, 0.00001);
  // Keep the corona's soft edge, while fading only the surrounding starfield.
  gl_FragColor = vec4(color, sun.a + (light - sun.a) * edgeAlpha);
}`;

/** One translucent draw on the table, below every card and divider. */
export class StarAmbience {
  private readonly mesh;
  private readonly material;
  private elapsed = 0;
  private readonly engine;
  private readonly resolution = new Vector2(1, 1);

  constructor(scene: Scene) {
    this.engine = scene.getEngine();
    this.mesh = MeshBuilder.CreateGround("star-ambience", { width: 24, height: 20 }, scene);
    this.mesh.position.y = -0.008;
    this.mesh.isPickable = false;
    this.material = new ShaderMaterial("star-ambience", scene, { vertexSource, fragmentSource }, {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "time", "moving", "resolution"],
      needAlphaBlending: true,
    });
    this.material.disableDepthWrite = true;
    this.mesh.material = this.material;
    this.update(0, true, false);
  }

  update(deltaMs: number, enabled: boolean, reducedMotion: boolean): void {
    this.mesh.setEnabled(enabled);
    if (!enabled) return;
    // Pause while hidden/disabled; never catch up with a burst on returning.
    if (!reducedMotion) this.elapsed += Math.max(0, Math.min(deltaMs, 64)) / 1000;
    this.material.setFloat("time", reducedMotion ? 0 : this.elapsed);
    this.material.setFloat("moving", reducedMotion ? 0 : 1);
    this.resolution.set(this.engine.getRenderWidth(), this.engine.getRenderHeight());
    this.material.setVector2("resolution", this.resolution);
  }
}
