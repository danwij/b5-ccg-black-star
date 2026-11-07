import {expect, it, vi} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {startAction, HUMAN, NARN, factionOf, must, play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";

function setup(name = "Contact with Shadows") {
  const engine = startAction(), catalog = engine["deps"].catalog;
  factionOf(engine, HUMAN).influenceRating = 20;
  factionOf(engine, HUMAN).appliedInfluence = 0;
  const definition = [...catalog.values()].find(card => card.name === name)!;
  const source = injectCard(engine, HUMAN, definition, "hand");
  const targets = Array.from({length: 12}, () => injectCard(engine, HUMAN, catalog.get("fixture.human.diplomat")!, "support"));
  return {engine, catalog, source, targets};
}

it.each(["Contact with Shadows", "Contact with Vorlons"])("%s builds one complete mark-preview set for a large target menu and replays its choice", name => {
  const {engine, source, targets} = setup(name), mark = name.endsWith("Shadows") ? "shadow" : "vorlon";
  const initial = engine.snapshot();
  const expected = engine["markDevelopmentPreviewsUncached"](HUMAN, source)!;
  expect(engine["markDevelopmentPreviews"](HUMAN, source)).toEqual(expected);
  expect(engine.snapshot()).toEqual(initial);
  expect(expected.length).toBeGreaterThanOrEqual(targets.length);
  expect(expected.every(q => q.mark === mark && q.amount === 1)).toBe(true);
  // A full preview enumerates every target: repeating it per menu row is quadratic work.
  const scan = vi.spyOn(engine as any, "markDevelopmentPreviews");
  must(chooseAction(engine, HUMAN, `play:${source.id}`));
  expect(scan).toHaveBeenCalledTimes(1); scan.mockRestore();
  expect(engine.state.pending?.kind).toBe("target");
  for (const option of engine.state.pending!.options) {
    expect(option.markDevelopmentChoices).toEqual(expected.filter(q => q.targetRef === option.id));
  }
  const snapshot = engine.snapshot();
  const command = {matchId: engine.state.matchId, commandId: "mark-menu-replay", expectedVersion: engine.state.version,
    kind: "submitChoice", args: {decisionId: engine.state.pending!.decisionId, optionIds: [targets[0].id]}};
  must(engine.apply(HUMAN, command));
  expect(engine.state.instances[targets[0].id].marks[mark]).toBe(1);
  expect(targets.slice(1).every(t => (engine.state.instances[t.id].marks[mark] ?? 0) === 0)).toBe(true);
  const settled = engine.snapshot(), views = [engine.project(HUMAN), engine.project(NARN), engine.project("spectator")];
  engine.restore(snapshot); must(engine.apply(HUMAN, command));
  expect(engine.snapshot()).toEqual(settled);
  expect([engine.project(HUMAN), engine.project(NARN), engine.project("spectator")]).toEqual(views);
});

it("refreshes standalone mark previews when a prohibition is blanked, control changes, or a target leaves", () => {
  const {engine, catalog, source} = setup();
  const definition = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.character?.cannotGainMarks?.includes("shadow"))!;
  const target = injectCard(engine, HUMAN, definition, "support");
  const read = () => {
    const before = engine.snapshot(), result = engine["markDevelopmentPreviews"](HUMAN, source);
    expect(result).toEqual(engine["markDevelopmentPreviewsUncached"](HUMAN, source));
    expect(engine.snapshot()).toEqual(before);
    return result?.find(q => q.targetRef === target.id);
  };
  expect(read()?.amount).toBe(0);
  target.suppressed = true; expect(read()?.amount).toBe(1);
  target.suppressed = false; expect(read()?.amount).toBe(0);
  target.controllerSeat = NARN; expect(read()).toBeUndefined();
  target.controllerSeat = HUMAN; target.zone = "discard"; expect(read()).toBeUndefined();
});

it("still validates the chosen target after opening the menu", () => {
  const {engine, source, targets} = setup();
  must(chooseAction(engine, HUMAN, `play:${source.id}`));
  targets[0].controllerSeat = NARN;
  const before = engine.snapshot();
  expect(play(engine, HUMAN, targets[0].id).ok).toBe(false);
  expect({...engine.snapshot(), receipts: before.receipts}).toEqual(before);
});
