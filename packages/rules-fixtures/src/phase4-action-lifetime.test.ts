import { describe, expect, it } from "vitest";
import { beginCardAction, latestCardAction, reverseActionDisposition, setActionDisposition } from "../../engine-kernel/src/action-lifetime";
import { HUMAN } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { boostSetup, rating, useBoost } from "./sustained-boost-fixtures";

function setup() {
  const s = boostSetup("owner:985");
  const before = rating(s, "diplomacy");
  useBoost(s);
  return { ...s, before };
}

describe("activated action provenance foundation / R1 sustained actions", () => {
  it("records a successful activated action and binds its modifiers to that action", () => {
    const s = setup(), action = latestCardAction(s.engine.state, s.subject)!;
    expect(action).toMatchObject({ sourceId: s.subject.id, generation: s.subject.entryGeneration, key: "activate:default", canceled: false, preserved: false, rotationSequence: s.subject.rotationSequence });
    expect(s.peer.continuous.filter(mod => mod.sustainActionId === s.subject.sustainedAbility!.id).every(mod => mod.cardActionId === action.id)).toBe(true);
    expect(rating(s, "diplomacy")).toBe(s.before + 3);
  });
  it("an illegal action leaves no action record or payment", () => {
    const s = boostSetup("owner:1441"); s.subject.rotated = true;
    const prior = s.engine.snapshot();
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.sourceActions).toEqual(prior.sourceActions);
    expect(s.engine.state.instances[s.subject.id].continuous).toEqual(prior.instances[s.subject.id].continuous);
  });
  it("a different rotation cannot revive the original while-rotated modifier", () => {
    const s = setup(); s.subject.rotationSequence = s.engine.state.nextSerial++;
    expect(rating(s, "diplomacy")).toBe(s.before);
  });
  it("readying normally ends a while-rotated modifier", () => {
    const s = setup(); s.subject.rotated = false;
    expect(rating(s, "diplomacy")).toBe(s.before);
  });
  it("preserving an action keeps its modifier active while the source is ready", () => {
    const s = setup(); setActionDisposition(s.engine.state, s.subject, true); s.subject.rotated = false;
    expect(rating(s, "diplomacy")).toBe(s.before + 3);
  });
  it("cancellation removes only that action's ongoing bonus", () => {
    const s = setup(); s.peer.continuous.push({ ability: "diplomacy", amount: 2, until: "endOfTurn", sourceId: s.peer.id, createsPsi: false });
    setActionDisposition(s.engine.state, s.subject, false);
    expect(rating(s, "diplomacy")).toBe(s.before + 2);
  });
  it("scoped reversal restores a bonus without restoring unrelated match state", () => {
    const s = setup(), receipt = setActionDisposition(s.engine.state, s.subject, false)!;
    s.peer.normalDamage = 1;
    expect(reverseActionDisposition(s.engine.state, receipt)).toBe(true);
    expect(s.peer.normalDamage).toBe(1);
    expect(rating(s, "diplomacy")).toBe(s.before + 2);
    expect(reverseActionDisposition(s.engine.state, receipt)).toBe(false);
  });
  it("a stale reversal cannot overwrite a later identical cancellation", () => {
    const s = setup(), receipt = setActionDisposition(s.engine.state, s.subject, false)!;
    setActionDisposition(s.engine.state, s.subject, false);
    expect(reverseActionDisposition(s.engine.state, receipt)).toBe(false);
    expect(rating(s, "diplomacy")).toBe(s.before);
  });
  it.each(["neutralized", "departed", "new entry"])("preservation does not bypass a %s source", kind => {
    const s = setup(); setActionDisposition(s.engine.state, s.subject, true);
    if (kind === "neutralized") s.subject.neutralized = true;
    if (kind === "departed") s.subject.zone = "discard";
    if (kind === "new entry") s.subject.entryGeneration++;
    expect(rating(s, "diplomacy")).toBe(s.before);
  });
  it("cancellation and reversal survive JSON snapshots identically", () => {
    const s = setup(), receipt = setActionDisposition(s.engine.state, s.subject, false)!;
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const run = () => {
      expect(reverseActionDisposition(s.engine.state, JSON.parse(JSON.stringify(receipt)))).toBe(true);
      return { state: s.engine.snapshot(), view: s.engine.project(HUMAN), rating: rating(s, "diplomacy") };
    };
    const expected = run(); s.engine.restore(snapshot); expect(run()).toEqual(expected);
  });
  it("a new entry never inherits the previous entry's action or reversal", () => {
    const s = setup(), receipt = setActionDisposition(s.engine.state, s.subject, false)!;
    s.subject.entryGeneration++;
    expect(latestCardAction(s.engine.state, s.subject)).toBeUndefined();
    expect(reverseActionDisposition(s.engine.state, receipt)).toBe(false);
  });
  it("latest means latest action, leaving an older preserved action intact", () => {
    const s = setup(), old = latestCardAction(s.engine.state, s.subject)!;
    setActionDisposition(s.engine.state, s.subject, true);
    const next = beginCardAction(s.engine.state, s.subject, "activate:other");
    setActionDisposition(s.engine.state, s.subject, false);
    expect(old.preserved).toBe(true); expect(old.canceled).toBe(false);
    expect(next.canceled).toBe(true);
  });
  it("completed permanent ability changes survive cancellation", () => {
    const s = setup(), action = latestCardAction(s.engine.state, s.subject)!;
    s.peer.continuous.push({ cardActionId: action.id, ability: "diplomacy", amount: 2, until: "permanent", sourceId: s.subject.id, createsPsi: false });
    setActionDisposition(s.engine.state, s.subject, false);
    expect(rating(s, "diplomacy")).toBe(s.before + 2);
  });
  it("dangling action references fail closed while old untagged saves still work", () => {
    const s = setup(); s.engine.state.sourceActions = undefined;
    expect(rating(s, "diplomacy")).toBe(s.before);
    for (const mod of s.peer.continuous) delete mod.cardActionId;
    expect(rating(s, "diplomacy")).toBe(s.before + 3);
  });
  it("an end-of-turn action bonus survives ordinary readying and source departure, but can be canceled", () => {
    const s = boostSetup("owner:1441"), before = rating(s, "intrigue"); useBoost(s);
    s.subject.rotated = false; s.subject.zone = "discard";
    expect(rating(s, "intrigue")).toBe(before + 4);
    setActionDisposition(s.engine.state, s.subject, false);
    expect(rating(s, "intrigue")).toBe(before);
  });
  it("a source in play dependency cannot attach to a new entry of its source", () => {
    const s = setup(), action = latestCardAction(s.engine.state, s.subject)!;
    s.peer.continuous = [{ cardActionId: action.id, ability: "diplomacy", amount: 2, until: "whileSourceInPlay", sourceId: s.subject.id, createsPsi: false }];
    expect(rating(s, "diplomacy")).toBe(s.before + 2);
    s.subject.entryGeneration++;
    expect(rating(s, "diplomacy")).toBe(s.before);
  });

});
