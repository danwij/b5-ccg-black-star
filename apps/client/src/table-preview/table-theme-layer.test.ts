import { afterEach, describe, expect, it, vi } from "vitest";
import { ArcRotateCamera, NullEngine, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { AdvancedDynamicTexture, Control } from "@babylonjs/gui";
import { tableThemeSpec } from "../table-theme";
import { TableThemeLayer } from "./table-theme-layer";
import type { TableStory } from "./table-story";

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); vi.unstubAllGlobals(); });
// The layer paints its glow on a canvas, which the test runner does not have: nothing here looks at what is painted.
const blankCanvas = class { constructor(public width: number, public height: number) {} getContext() { return new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true }); } };

describe("table theme layer", () => {
  it("hides a mark whose card is no longer on the table, and shows it on a card that is", () => {
    vi.stubGlobal("OffscreenCanvas", blankCanvas);
    const engine = new NullEngine({ renderWidth: 1280, renderHeight: 800, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
    const scene = new Scene(engine);
    const camera = new ArcRotateCamera("camera", -Math.PI / 2, 0.6, 14, Vector3.Zero(), scene);
    const onTable = new TransformNode("on-table", scene);
    const ui = { addControl() {}, getSize: () => ({ width: 1280, height: 800 }) } as unknown as AdvancedDynamicTexture;
    const layer = new TableThemeLayer(scene, ui, tableThemeSpec("Quiet table")!, { node: ref => ref === "on-table" ? onTable : null, camera: () => camera, power() {} });
    cleanups.push(() => { layer.dispose(); scene.dispose(); engine.dispose(); });
    const event = (ref: string) => ({ race: null, who: "A card", what: "took 4 damage", ref, mark: "−4", hurt: true });
    const story: TableStory = { turn: 2, phase: 4, yourMove: true, move: "", factions: [], counters: [], conflicts: [], events: [event("discarded"), event("on-table")],
      tension: { races: [], cells: [] } as unknown as TableStory["tension"] };
    layer.update(story, [], false);
    scene.render();
    layer.frame(16, true, null, false);
    const labels = Reflect.get(layer, "labels") as { control: Control; ref?: string }[];
    expect(labels.map(label => [label.ref, label.control.alpha])).toEqual([["discarded", 0], ["on-table", 1]]);
  });

  it("joins the lines of one faction's cards, and never those of two factions", () => {
    vi.stubGlobal("OffscreenCanvas", blankCanvas);
    const engine = new NullEngine({ renderWidth: 1280, renderHeight: 800, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
    const scene = new Scene(engine);
    const ui = { addControl() {}, getSize: () => ({ width: 1280, height: 800 }) } as unknown as AdvancedDynamicTexture;
    const layer = new TableThemeLayer(scene, ui, tableThemeSpec("Printed")!, { node: () => null, camera: () => null, power() {} });
    cleanups.push(() => { layer.dispose(); scene.dispose(); engine.dispose(); });
    const opposeParts = [{ ref: "theirs-1", amount: 3, seat: "them" }, { ref: "mine", amount: 2, seat: "you" }, { ref: "theirs-2", amount: 2, seat: "them" }];
    const conflict = { id: "c1", ref: "conflict", name: "Border Raid", seat: "you", owner: "You", race: "Minbari", yours: true, againstYou: false, target: "", support: 0, opposition: 7,
      sides: null, resolutionSupport: null, resolutionOpposition: null, supportParts: [], opposeParts, attackParts: [], attacks: [] };
    layer.update({ turn: 2, phase: 2, yourMove: true, move: "", factions: [], counters: [], conflicts: [conflict], events: [],
      tension: { races: [], cells: [] } as unknown as TableStory["tension"] }, [], false);
    expect((Reflect.get(layer, "bundles") as { refs: string[] }[]).map(bundle => bundle.refs)).toEqual([["theirs-1", "theirs-2"], ["mine"]]);
  });
});
