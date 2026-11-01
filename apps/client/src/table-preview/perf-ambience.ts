// Development-only GPU experiment. Generate the baseline source as documented
// in docs/performance/table-preview-ambience.md; it is never bundled by main.ts.
import { ArcRotateCamera, Color4, Engine, Scene, ShaderMaterial, Vector2, Vector3 } from "@babylonjs/core";
import { StarAmbience } from "./star-ambience";
import { frameCamera, type CameraPreset } from "./poses";

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const report = document.querySelector<HTMLPreElement>("#report")!;
const button = document.querySelector<HTMLButtonElement>("#run")!;
const response = await fetch("/perf-ambience-baseline.txt");
if (!response.ok) throw new Error("Generate perf-ambience-baseline.txt using the documented git show command first.");
const source = await response.text();
const shader = (name: string) => {
  const match = source.match(new RegExp(String.raw`const ${name} = \x60([\s\S]*?)\x60;`));
  if (!match) throw new Error(`Baseline ${name} not found`);
  return match[1];
};
const engine = new Engine(canvas, true, { antialias: true });
engine.setSize(1280, 720);
const scene = new Scene(engine);
scene.clearColor = new Color4(.04, .06, .09, 1);
const camera = new ArcRotateCamera("camera", 0, 0, 10, Vector3.Zero(), scene);
camera.fov = .8;
camera.minZ = .05;
camera.maxZ = 200;
const ambience = new StarAmbience(scene);
const mesh = scene.getMeshByName("star-ambience")!;
const candidate = mesh.material as ShaderMaterial;
const baseline = new ShaderMaterial("baseline-ambience", scene,
  { vertexSource: shader("vertexSource"), fragmentSource: shader("fragmentSource") },
  { attributes: ["position", "uv"], uniforms: ["worldViewProjection", "time", "moving", "resolution"], needAlphaBlending: true });
baseline.disableDepthWrite = true;
const resolution = new Vector2();
function configure(material: ShaderMaterial, time: number, moving = 1) {
  mesh.material = material;
  material.setFloat("time", time);
  material.setFloat("moving", moving);
  resolution.set(engine.getRenderWidth(), engine.getRenderHeight());
  material.setVector2("resolution", resolution);
}
function view(preset: CameraPreset, width: number, height: number) {
  engine.setSize(width, height);
  const frame = frameCamera(preset, width / height, 292 / width);
  camera.alpha = frame.alpha; camera.beta = frame.beta; camera.radius = frame.radius;
  camera.target.copyFromFloats(frame.target.x, frame.target.y, frame.target.z);
}
const next = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
async function pixels(material: ShaderMaterial, time: number, moving: number) {
  configure(material, time, moving);
  scene.render();
  const data = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}
const distribution = (samples: number[]) => {
  const sorted = samples.slice().sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? null;
  return { count: sorted.length, p50: at(.5), p95: at(.95), p99: at(.99) };
};
async function measure(material: ShaderMaterial, name: string) {
  const samples: number[] = [];
  const cpu: number[] = [];
  for (let i = 0; i < 60; i++) {
    await next();
    configure(material, i / 10);
    const token = engine.getCaps().timerQuery ? engine.startTimeQuery() : null;
    const start = performance.now();
    // Batch eight identical real draws to make GPU differences measurable.
    for (let repeat = 0; repeat < 8; repeat++) scene.render();
    if (i >= 20) cpu.push((performance.now() - start) / 8);
    if (token) {
      let ns = engine.endTimeQuery(token);
      for (let poll = 0; ns < 0 && poll < 120; poll++) { await next(); ns = engine.endTimeQuery(token); }
      if (i >= 20 && ns >= 0) samples.push(ns / 1e6 / 8);
    }
  }
  return { name, gpuMsPerDraw: distribution(samples), cpuMsPerDraw: distribution(cpu) };
}
view("medium", 1280, 720);
await baseline.forceCompilationAsync(mesh);
await candidate.forceCompilationAsync(mesh);
button.disabled = false;
report.textContent = "Ready. Compares exact output at fixed times and measures background-only GPU work.";
button.onclick = async () => {
  button.disabled = true;
  const comparisons = [];
  for (const [width, height] of [[1280, 720], [720, 960]]) for (const preset of ["low", "medium", "high"] as const) {
    view(preset, width, height);
    // Four-second spacing spans the entire first comet window, guaranteeing
    // both visible-trail and inactive cases despite its hashed start time.
    for (const [time, moving] of [[0,1],[17,1],[28,1],[32,1],[36,1],[40,1],[44,1],[48,1],[52,1],[126,1],[0,0]]) {
      report.textContent = `Comparing ${width}×${height}, ${preset}, time ${time}, motion ${moving}…`;
      const before = await pixels(baseline, time, moving);
      const after = await pixels(candidate, time, moving);
      let changedChannels = 0, maximumDifference = 0;
      for (let i = 0; i < before.length; i++) {
        const difference = Math.abs(before[i] - after[i]);
        if (difference) changedChannels++;
        maximumDifference = Math.max(maximumDifference, difference);
      }
      comparisons.push({ width, height, preset, time, moving, changedChannels, maximumDifference });
    }
  }
  view("medium", 1280, 720);
  const measurements = [];
  for (const [material, name] of [[baseline,"baseline"],[candidate,"candidate"],[candidate,"candidate"],[baseline,"baseline"]] as const) {
    report.textContent = `Measuring ${name}, block ${measurements.length + 1}/4…`;
    measurements.push(await measure(material, name));
  }
  configure(candidate, 42);
  scene.render();
  report.textContent = JSON.stringify({ userAgent: navigator.userAgent, renderer: engine.getGlInfo(), dpr: devicePixelRatio,
    renderSize: [1280,720], warmupBatches:20, measuredBatches:40, drawsPerBatch:8, measurements, comparisons }, null, 2);
  button.disabled = false;
};
void ambience; // Scene owns the resources for this development-only page.
