// Development-only benchmark entry; excluded from the normal application.
import { EngineInstrumentation, SceneInstrumentation } from "@babylonjs/core";
import { TablePreviewScreen } from "./table-preview-screen";
import { frameCamera } from "./poses";

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const report = document.querySelector<HTMLPreElement>("#report")!;
const button = document.querySelector<HTMLButtonElement>("#run")!;
const catalog = await fetch("/catalog").then(response => response.json());
// Fixed random input keeps the selected library decks and shuffle reproducible.
const screen = await TablePreviewScreen.create(canvas, catalog, { onExit() {}, onAccessibility() {}, onContextLost() {} }, () => 0);
// Keep the measured workload explicit, independent of the product default.
Reflect.set(screen, "influenceStyle", "models");
// Access the real scene and frame path without adding production profiling work.
const scene = Reflect.get(screen, "scene");
const engine = Reflect.get(screen, "engine");
const map = Reflect.get(screen, "shadowMap");
const state = Reflect.get(screen, "state");
const frame = () => {
  engine.beginFrame();
  Reflect.get(screen, "frame").call(screen);
  engine.endFrame();
};
const stats = new SceneInstrumentation(scene);
const gpu = new EngineInstrumentation(engine);
gpu.captureGPUFrameTime = true;
let shadowPasses = 0;
map.onBeforeRenderObservable.add(() => shadowPasses++);
const distribution = (samples: number[]) => {
  const sorted = samples.slice().sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? null;
  return { count: sorted.length, p50: at(.5), p95: at(.95), p99: at(.99) };
};
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const hover = state.cards.find((card: { seat: string; zone: string }) => card.seat === "opponent" && card.zone === "table");
const hoverMesh = Reflect.get(screen, "nodes").get(hover.instanceId).front;
async function sample(refreshRate: number, workload: string) {
  map.refreshRate = refreshRate;
  const cpu: number[] = [], intervals: number[] = [], gpuMs: number[] = [], draws: number[] = [];
  let previous = 0;
  let before = 0;
  for (let i = 0; i < 210; i++) {
    await nextFrame();
    if (workload === "hover" && i % 60 === 0) Reflect.get(screen, "hoverFromPointer").call(screen, hoverMesh);
    if (workload === "hover" && i % 60 === 30) Reflect.get(screen, "releaseHover").call(screen);
    if (i === 60) before = shadowPasses;
    const start = performance.now();
    frame();
    if (i >= 60) {
      cpu.push(performance.now() - start);
      intervals.push(start - previous);
      draws.push(stats.drawCallsCounter.current);
      if (engine.getCaps().timerQuery && gpu.gpuFrameTimeCounter.current > 0) gpuMs.push(gpu.gpuFrameTimeCounter.current / 1e6);
    }
    previous = start;
  }
  Reflect.get(screen, "releaseHover").call(screen);
  return { refreshRate, workload, cpuMs: distribution(cpu), frameIntervalMs: distribution(intervals), gpuMs: distribution(gpuMs), draws: distribution(draws), shadowPasses: shadowPasses - before };
}
button.disabled = false;
report.textContent = `Ready: ${state.cards.length}-card, two-seat table with all ambience and station animation enabled.`;
button.onclick = async () => {
  button.disabled = true;
  state.reducedMotion = false;
  state.camera = "medium";
  Reflect.set(screen, "cameraFrame", Reflect.get(screen, "framedCamera").call(screen, "medium"));
  Reflect.get(screen, "applyCamera").call(screen);
  Reflect.get(screen, "snapAll").call(screen);
  const results = [];
  for (const workload of ["idle", "hover"]) for (const rate of [1, 0, 0, 1]) {
    report.textContent = `Measuring ${workload}, ${rate ? "continuous shadows" : "cached shadows"}, run ${results.length + 1}/8…`;
    results.push(await sample(rate, workload));
  }
  // Check the cached output first after each mutation, then force a fresh map
  // in the identical frozen scene. This detects missed invalidation paths.
  state.reducedMotion = true;
  const pixelComparison = [];
  const cases: [string, () => void][] = [];
  for (const preset of ["low", "medium", "high"] as const) cases.push([`camera-${preset}`, () => {
    Reflect.set(screen, "cameraFrame", frameCamera(preset, 1280 / 720, 292 / 1280));
    Reflect.get(screen, "applyCamera").call(screen);
    Reflect.get(screen, "snapAll").call(screen);
  }]);
  cases.push(["hover-open", () => {
    Reflect.get(screen, "hoverFromPointer").call(screen, hoverMesh);
    Reflect.get(screen, "advanceHover").call(screen, 1000);
  }], ["hover-close", () => Reflect.get(screen, "releaseHover").call(screen)],
  ["inspect-open", () => { state.inspectingId = hover.instanceId; Reflect.get(screen, "snapAll").call(screen); }],
  ["inspect-close", () => { state.inspectingId = null; Reflect.get(screen, "snapAll").call(screen); }]);
  for (const [name, mutate] of cases) {
    map.refreshRate = 0;
    mutate();
    frame();
    const candidate = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
    map.refreshRate = 1;
    scene.render();
    const baseline = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
    let changedChannels = 0, maximumDifference = 0;
    for (let i = 0; i < baseline.length; i++) {
      const difference = Math.abs(baseline[i] - candidate[i]);
      if (difference) changedChannels++;
      maximumDifference = Math.max(maximumDifference, difference);
    }
    pixelComparison.push({ name, changedChannels, maximumDifference });
  }
  map.refreshRate = 0;
  report.textContent = JSON.stringify({ userAgent: navigator.userAgent, dpr: devicePixelRatio,
    renderer: engine.getGlInfo(), renderSize: [engine.getRenderWidth(), engine.getRenderHeight()],
    dependencies: { babylon: "9.32.0" }, content: "Two curated library decks; fixed random input 0",
    deckSources: Reflect.get(screen, "previewDeckTitles"),
    cards: state.cards.length, meshes: scene.meshes.length, textures: scene.textures.length,
    gpuTimerAvailable: Boolean(engine.getCaps().timerQuery), warmupFrames: 60, sampleFrames: 150,
    pixelComparison, results }, null, 2);
  button.disabled = false;
};
