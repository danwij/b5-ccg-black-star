import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { telepathGroupIds, telepathCard, telepathSetup, useTelepath, telepathRating, probeTelepathGroup } from "./telepath-group-fixtures";

describe("telepath groups and sustained locations / R1 Sustained Actions; R2 Military Telepaths, Secret Police", () => {
  for (const id of telepathGroupIds) {
    it(`${id}: real paid sponsorship and legal target activation`, () => { probeTelepathGroup(telepathCard(id)); });
    for (const state of ["rotated", "neutralized", "blanked", "departed"]) it(`${id}: ${state} source cannot activate`, () => {
      const s = telepathSetup(id); if (state === "blanked") s.subject.suppressed = true; else if (state === "departed") s.subject.zone = "discard"; else s.subject[state as "rotated" | "neutralized"] = true;
      expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    });
    it(`${id}: snapshot reproduces the activation outcome`, () => {
      const s = telepathSetup(id); const snap = s.engine.snapshot(); useTelepath(s); const { receipts: a, ...first } = s.engine.snapshot();
      s.engine.restore(snap); useTelepath(s); const { receipts: b, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
    });
    it(`${id}: sustain retains one fixed bonus, then readying removes it`, () => {
      const s = telepathSetup(id); useTelepath(s); const ability = id === "owner:905" ? "leadership" : id === "owner:1294" ? "intrigue" : "diplomacy", boosted = telepathRating(s, ability);
      s.engine["expireEndOfTurn"](); expect(telepathRating(s, ability)).toBe(boosted); s.engine["beginReady"]();
      must(play(s.engine, HUMAN, `sustain:${s.subject.id}`)); expect(telepathRating(s, ability)).toBe(boosted);
      s.engine["beginReady"](); must(play(s.engine, HUMAN, "sustain:none")); expect(telepathRating(s, ability)).toBeLessThan(boosted);
    });
    it(`${id}: interrupted source ends its while-rotated grant permanently`, () => {
      const s = telepathSetup(id); const ability = id === "owner:905" ? "leadership" : id === "owner:1294" ? "intrigue" : "diplomacy", before = telepathRating(s, ability);
      useTelepath(s); s.subject.neutralized = true; must(chooseAction(s.engine, HUMAN, "pass")); expect(telepathRating(s, ability)).toBe(before);
      s.engine.state.instances[s.subject.id].neutralized = false; expect(telepathRating(s, ability)).toBe(before);
    });
  }
  for (const id of ["owner:253", "owner:905", "owner:1294"]) {
    it(`${id}: half current Psi rounds up and remains fixed when Psi changes`, () => {
      const s = telepathSetup(id); s.peer.normalDamage = 2; const ability = id === "owner:905" ? "leadership" : id === "owner:1294" ? "intrigue" : "diplomacy";
      s.peer.printedDelta[ability] = 3; const before = telepathRating(s, ability); expect(telepathRating(s, "psi")).toBe(3); useTelepath(s); expect(telepathRating(s, ability)).toBe(before + 2);
      s.peer.printedDelta.psi = 4; expect(telepathRating(s, ability)).toBe(before + 2);
    });
    it(`${id}: a second copy of the same group, even foreign-controlled, cannot target the same character`, () => {
      const s = telepathSetup(id); useTelepath(s); const copy = injectCard(s.engine, NARN, telepathCard(id), "support");
      const result = chooseAction(s.engine, NARN, `activate:${copy.id}`); if (result.ok) expect(s.engine.state.pending?.options.some(o => o.id === s.peer.id)).toBe(false);
      else expect(s.engine.state.instances[copy.id].rotated).toBe(false);
    });
    it(`${id}: a zero-Psi target is legal and remains targeted with zero bonus`, () => {
      const s = telepathSetup(id, telepathCard("owner:1197")); useTelepath(s); expect(s.subject.sustainedAbility?.targets[0].id).toBe(s.peer.id);
      const copy = injectCard(s.engine, HUMAN, telepathCard(id), "support"); must(chooseAction(s.engine, HUMAN, `activate:${copy.id}`)); expect(s.engine.state.pending?.options.some(o => o.id === s.peer.id)).toBe(false);
    });
  }
  it("Mars Colony restricts to own characters; Anla'Shok may target another player's Ranger", () => {
    const s = telepathSetup("owner:869"); s.peer.controllerSeat = NARN; const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`); if (result.ok) expect(s.engine.state.pending?.options.some(o => o.id === s.peer.id)).toBe(false);
    const t = telepathSetup("owner:77"); t.peer.controllerSeat = NARN; useTelepath(t); expect(telepathRating(t, "diplomacy")).toBe(2); expect(telepathRating(t, "psi")).toBe(0); expect(telepathRating(t, "military")).toBe(0);
  });
  it("different telepath group families can boost the same character", () => {
    const s = telepathSetup("owner:253"); useTelepath(s); const military = injectCard(s.engine, HUMAN, telepathCard("owner:905"), "support");
    must(chooseAction(s.engine, HUMAN, `activate:${military.id}`)); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id)); expect(telepathRating(s, "leadership")).toBe(3);
  });
  it("Anla'Shok gives the full Ranger sponsorship discount through actual payment", () => {
    const s = telepathSetup("owner:77"); s.sponsor.rotated = false; const source = injectCard(s.engine, HUMAN, telepathCard("owner:1197"), "hand");
    const before = factionOf(s.engine, HUMAN).appliedInfluence; must(chooseAction(s.engine, HUMAN, `sponsor:${source.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(4); expect(source.zone).toBe("support");
  });
  for (const id of telepathGroupIds) {
    it(`${id}: stale target selection cannot rotate or pay after target departure`, () => {
      const s = telepathSetup(id); injectCard(s.engine, HUMAN, telepathCard(id === "owner:77" ? "owner:1197" : "owner:1228"), "support");
      must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`)); expect(s.engine.state.pending?.resume.flow).toBe("activate-target");
      s.peer.zone = "discard"; expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    });
    it(`${id}: departure/re-entry cannot restore a previous generation's bonus`, () => {
      const s = telepathSetup(id); const ability = id === "owner:905" ? "leadership" : id === "owner:1294" ? "intrigue" : "diplomacy", before = telepathRating(s, ability); useTelepath(s);
      s.subject.zone = "discard"; expect(telepathRating(s, ability)).toBe(before); s.subject.zone = "support"; s.subject.entryGeneration += 1; expect(telepathRating(s, ability)).toBe(before);
    });
  }
  it("a zero-Psi target can sustain the exclusive targeting relation without manufacturing a bonus", () => {
    const s = telepathSetup("owner:253", telepathCard("owner:1197")); useTelepath(s); const before = telepathRating(s, "diplomacy");
    s.engine["beginReady"](); expect(s.engine.state.pending?.options.some(o => o.id === `sustain:${s.subject.id}`)).toBe(true); must(play(s.engine, HUMAN, `sustain:${s.subject.id}`)); expect(telepathRating(s, "diplomacy")).toBe(before);
  });
  it("readying a telepath group releases its target for another copy", () => {
    const s = telepathSetup("owner:253"); useTelepath(s); s.engine["beginReady"](); must(play(s.engine, HUMAN, "sustain:none"));
    const copy = injectCard(s.engine, HUMAN, telepathCard("owner:253"), "support"); must(chooseAction(s.engine, HUMAN, `activate:${copy.id}`)); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id)); expect(telepathRating(s, "diplomacy")).toBe(5);
  });
  it("Mars Colony / Focus Your Efforts: converted Intrigue survives readying the colony", () => {
    const s = telepathSetup("owner:869"); useTelepath(s); expect(telepathRating(s, "diplomacy")).toBe(2);
    const c = conflictFor(s.engine, s.peer.id); c.status = "resolved"; c.won = true; c.commitments[0].role = "support"; c.commitments[0].sideSeat = HUMAN;
    s.engine.state.resolutionQueue = [c.id]; s.engine.state.cursor = 0; s.engine.state.phase = "resolution"; s.engine.state.substep = "aftermath"; s.engine.state.pending = null;
    const focus = injectCard(s.engine, HUMAN, [...catalogMap().values()].find(c => c.name === "Focus Your Efforts")!, "hand"); s.engine["openAftermath"](); must(play(s.engine, HUMAN, `aftermath:${focus.id}`));
    if (s.engine.snapshot().pending?.kind === "aftermath-target") must(play(s.engine, HUMAN, s.peer.id));
    if (s.engine.snapshot().pending?.kind === "focus-efforts-reduce") must(play(s.engine, HUMAN, "ability:diplomacy"));
    must(play(s.engine, HUMAN, "ability:intrigue")); expect(telepathRating(s, "intrigue")).toBe(4);
    s.engine.state.instances[s.subject.id].rotated = false; expect(telepathRating(s, "diplomacy")).toBe(0); expect(telepathRating(s, "intrigue")).toBe(4);
  });
  it("Anla'Shok discount stops with blanking, neutralization, departure, or change of controller", () => {
    for (const state of ["blanked", "neutralized", "departed", "foreign"]) {
      const s = telepathSetup("owner:77"); const price = () => s.engine["sponsorCost"](factionOf(s.engine, HUMAN), telepathCard("owner:1197")); expect(price()).toBe(4);
      if (state === "blanked") s.subject.suppressed = true; else if (state === "neutralized") s.subject.neutralized = true; else if (state === "departed") s.subject.zone = "discard"; else s.subject.controllerSeat = NARN;
      expect(price()).toBe(6);
    }
  });
  it("Mars Colony cannot be sponsored by another race", () => {
    const s = telepathSetup("owner:869"); s.subject.zone = "discard"; s.sponsor.rotated = false; factionOf(s.engine, HUMAN).race = "Narn";
    const copy = injectCard(s.engine, HUMAN, telepathCard("owner:869"), "hand"); expect(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`).ok).toBe(false);
  });

  it("Anla'Shok discounts special fleet sponsorship without discounting promotion", () => {
    const s = telepathSetup("owner:77"); const base = [...catalogMap().values()].find(c => c.name === "Ipsha Battleglobe")!;
    const ranger = { ...base, id: "fixture.ranger-battleglobe", identityKey: "fixture.ranger-battleglobe", boldTraits: ["Ranger Fleet."] }; s.engine["deps"].catalog.set(ranger.id, ranger);
    expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), ranger)).toBe(Math.max(0, ranger.printedCost! - 2));
    const promotion = () => s.engine["promotionCost"](factionOf(s.engine, HUMAN), s.peer); const discounted = promotion(); s.subject.suppressed = true; expect(promotion()).toBe(discounted);
  });

});
