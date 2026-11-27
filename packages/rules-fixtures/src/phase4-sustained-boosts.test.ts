import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, command, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { boostExpire, boostReady, boostSetup, probeSustainedBoost, rating, sustainedBoostIds, sustainCard, useBoost } from "./sustained-boost-fixtures";

describe("sustained ability actions / R1 Sustained Actions", () => {
  for (const id of sustainedBoostIds) {
    it(`${id}: full activation and distinguishing ability values`, () => { probeSustainedBoost(sustainCard(id)); });
    it(`${id}: rotated, neutralized, blanked and departed sources cannot activate`, () => {
      for (const condition of ["rotated", "neutralized", "suppressed", "zone"] as const) {
        const s = boostSetup(id); if (condition === "zone") s.subject.zone = "discard"; else s.subject[condition] = true;
        expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
      }
    });
    it(`${id}: sustain crosses EOT/Ready without adding a second bonus`, () => {
      const s = boostSetup(id); useBoost(s); const value = rating(s, id === "owner:1228" ? "psi" : "intrigue");
      boostExpire(s); expect(rating(s, id === "owner:1228" ? "psi" : "intrigue")).toBe(value);
      boostReady(s); expect(s.engine.state.pending?.options.some(o => o.id === `sustain:${s.subject.id}`)).toBe(true);
      must(play(s.engine, HUMAN, `sustain:${s.subject.id}`));
      expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); expect(rating(s, id === "owner:1228" ? "psi" : "intrigue")).toBe(value);
    });
    it(`${id}: declining sustain readies source and removes its own bonus`, () => {
      const s = boostSetup(id); const before = rating(s, id === "owner:1228" ? "psi" : "intrigue"); useBoost(s);
      boostReady(s); must(play(s.engine, HUMAN, "sustain:none"));
      expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(rating(s, id === "owner:1228" ? "psi" : "intrigue")).toBe(before);
    });
    it(`${id}: snapshot preserves pending sustain and source/recipient references`, () => {
      const s = boostSetup(id); useBoost(s); boostReady(s); const snap = s.engine.snapshot();
      s.engine.state.instances[s.subject.id].zone = "discard"; expect(play(s.engine, HUMAN, `sustain:${s.subject.id}`).ok).toBe(false);
      s.engine.restore(snap); must(play(s.engine, HUMAN, `sustain:${s.subject.id}`)); expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
    });
  }
  it("Renegade: own other teep only, amount uses current Psi fixed at activation", () => {
    const s = boostSetup("owner:1228"); s.subject.normalDamage = 2; const before = rating(s, "psi"); useBoost(s);
    expect(rating(s, "psi")).toBe(before + 3); s.subject.normalDamage = 0; expect(rating(s, "psi")).toBe(before + 3);
    boostReady(s); must(play(s.engine, HUMAN, `sustain:${s.subject.id}`)); expect(rating(s, "psi")).toBe(before + 3);
  });
  it("Gaim Merchant: other Gaim can belong to another faction; ordinary characters and self excluded", () => {
    const s = boostSetup("owner:570"); s.peer.controllerSeat = NARN;
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`)); expect(s.engine.state.pending?.options.some(o => o.id === s.subject.id) ?? false).toBe(false);
    if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id)); expect(rating(s, "diplomacy")).toBe((s.peerDef.printedAbilities.diplomacy ?? 0) + 1);
  });
  it("Narn Agitator: every in-play copy, across factions, excluding cards sponsored later", () => {
    const s = boostSetup("owner:969"); useBoost(s); expect(rating(s, "diplomacy")).toBe(3);
    const later = injectCard(s.engine, NARN, sustainCard("owner:969"), "support"); expect(later.continuous).toHaveLength(0);
    expect(s.subject.continuous.some(mod => mod.amount === 1)).toBe(true);
  });
  it("Ta'Lon: an actual Intrigue-conflict target is required, not merely a participant", () => {
    const s = boostSetup("owner:1441"); s.conflict.targetCardId = null;
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
  });
  it("Ta'Lon: resolved conflicts no longer satisfy the target condition for sustaining", () => {
    const s = boostSetup("owner:1441"); useBoost(s); s.conflict.status = "resolved"; boostExpire(s);
    expect(rating(s, "intrigue")).toBe(s.peerDef.printedAbilities.intrigue ?? 0); boostReady(s);
    expect(s.engine.state.pending?.options.some(o => o.id === `sustain:${s.subject.id}`) ?? false).toBe(false);
  });
  it("sustain decisions belong to each source controller, with multiple selections per controller", () => {
    const s = boostSetup("owner:969"); useBoost(s);
    const other = injectCard(s.engine, NARN, sustainCard("owner:969"), "support"); must(chooseAction(s.engine, NARN, `activate:${other.id}`));
    must(command(s.engine, NARN, "setPreference", { autoDeclineOptional: false }));
    boostReady(s); expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN); must(play(s.engine, HUMAN, `sustain:${s.subject.id}`));
    expect(s.engine.state.pending?.chooserSeat).toBe(NARN); must(play(s.engine, NARN, "sustain:none"));
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); expect(s.engine.state.instances[other.id].rotated).toBe(false);
  });
  it("Gaim sustain: no EOT/Ready gap neutralizes a damaged recipient; declining does", () => {
    const s = boostSetup("owner:570"); useBoost(s);
    s.peer.normalDamage = Math.max(...Object.values(s.peerDef.printedAbilities));
    boostExpire(s); expect(s.peer.neutralized).toBe(false); boostReady(s);
    must(play(s.engine, HUMAN, `sustain:${s.subject.id}`)); expect(s.engine.state.instances[s.peer.id].neutralized).toBe(false);
    boostReady(s); must(play(s.engine, HUMAN, "sustain:none")); expect(s.engine.state.instances[s.peer.id].neutralized).toBe(true);
  });
  it("multiple same-controller sources can sustain together without one source removing the other's grant", () => {
    const s = boostSetup("owner:969"); useBoost(s); const second = injectCard(s.engine, HUMAN, sustainCard("owner:969"), "support");
    must(chooseAction(s.engine, HUMAN, `activate:${second.id}`)); boostReady(s);
    must(command(s.engine, HUMAN, "submitChoice", { decisionId: s.engine.state.pending!.decisionId, optionIds: [`sustain:${s.subject.id}`, `sustain:${second.id}`] }));
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); expect(s.engine.state.instances[second.id].rotated).toBe(true);
    expect(rating(s, "diplomacy")).toBe(4);
  });
  it("offers Commercial Telepaths alongside fleet leadership at the next Ready Round", () => {
    const s = boostSetup("owner:253", sustainCard("owner:139"));
    const {engine, subject, peer} = s;
    const fleet = injectCard(engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    const pilot = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    pilot.printedDelta.leadership = 3;
    const before = rating(s, "diplomacy");
    useBoost(s);
    expect(rating(s, "diplomacy")).toBeGreaterThan(before);
    must(chooseAction(engine, HUMAN, `lead:${pilot.id}:${fleet.id}`));
    boostExpire(s);
    engine.state.turn++;
    boostReady(s);
    const pending = engine.state.pending!;
    const optionIds = [`sustain:${subject.id}`, `sustain:${pilot.id}`];
    expect(pending.options.map(option => option.id)).toEqual(expect.arrayContaining(optionIds));
    const options = engine.project(HUMAN).pending?.decision?.options ?? [];
    expect(options.find(option => option.id === optionIds[0])?.label).toContain(`Diplomacy for ${s.peerDef.name}`);
    expect(options.find(option => option.id === optionIds[1])?.label).toContain(`Lead ${engine["def"](fleet).name}`);
    must(command(engine, HUMAN, "submitChoice", { decisionId: pending.decisionId, optionIds }));
    expect(engine.state.instances[subject.id].rotated).toBe(true);
    expect(engine.state.instances[pilot.id].leaderOf).toBe(fleet.id);
    expect(engine.state.instances[peer.id].continuous.some(mod => mod.sourceId === subject.id)).toBe(true);
  });
  it("Network Support: interruption ends the while-rotated action, which does not resume after healing", () => {
    const s = boostSetup("owner:985"); const before = rating(s, "psi"); useBoost(s); expect(rating(s, "psi")).toBe(before + 3);
    s.subject.neutralized = true; must(chooseAction(s.engine, HUMAN, "pass"));
    expect(rating(s, "psi")).toBe(before); s.engine.state.instances[s.subject.id].neutralized = false;
    expect(rating(s, "psi")).toBe(before); expect(s.engine.state.instances[s.subject.id].sustainedAbility).toBeUndefined();
  });
  it("Hunted / R2 sustain: an eligible action automatically continues when the source cannot pay to ready", () => {
    const s = boostSetup("owner:1228"); useBoost(s); const before = rating(s, "psi");
    const hunted = injectCard(s.engine, NARN, sustainCard("owner:664"), "support"); hunted.attachedTo = s.subject.id;
    factionOf(s.engine, HUMAN).influenceRating = 1; boostReady(s);
    expect(s.engine.state.pending?.options.some(o => o.id === `sustain:${s.subject.id}`) ?? false).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); expect(rating(s, "psi")).toBe(before);
  });
  it("Disruption forbids choosing to sustain and removes turn bonuses at Ready", () => {
    const s = boostSetup("owner:1228"); const before = rating(s, "psi"); useBoost(s);
    s.engine.state.forbidSustainUntilTurn = s.engine.state.turn; boostReady(s);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(rating(s, "psi")).toBe(before);
  });
  it("a new recipient generation cannot inherit or renew a previous activation", () => {
    const s = boostSetup("owner:1228"); useBoost(s); s.peer.entryGeneration += 1; s.peer.continuous = [];
    boostReady(s); expect(s.engine.state.pending?.options.some(o => o.id === `sustain:${s.subject.id}`) ?? false).toBe(false);
  });
  it("activated ability bonuses create no reversible event play for Not Meant to Be", () => {
    const s = boostSetup("owner:1228"); useBoost(s); const before = rating(s, "psi");
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand");
    expect(chooseAction(s.engine, NARN, `play:${reversal.id}`).ok).toBe(false); expect(rating(s, "psi")).toBe(before);
  });

  it("turn-duration boosts survive source departure until EOT but cannot be renewed", () => {
    const s = boostSetup("owner:570"); const before = rating(s, "diplomacy"); useBoost(s); s.subject.zone = "discard";
    expect(rating(s, "diplomacy")).toBe(before + 1); boostExpire(s); expect(rating(s, "diplomacy")).toBe(before);
  });
  it("Nowhere But Down prevents an increase; a legal activation does not override that prohibition", () => {
    const s = boostSetup("owner:1228"); const before = rating(s, "psi");
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "aftermath.nowhere-but-down")!;
    const blocked = injectCard(s.engine, NARN, definition, "support"); blocked.attachedTo = s.peer.id;
    useBoost(s); expect(rating(s, "psi")).toBe(before); boostReady(s);
    expect(s.engine.state.pending?.options.some(o => o.id === `sustain:${s.subject.id}`) ?? false).toBe(false);
  });
  it("Renegade target choice rechecks control after serialization before any rotation", () => {
    const s = boostSetup("owner:1228"); injectCard(s.engine, HUMAN, sustainCard("owner:139"), "support");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`)); const snap = s.engine.snapshot();
    s.peer.controllerSeat = NARN; expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); s.engine.restore(snap);
    must(play(s.engine, HUMAN, s.peer.id)); expect(rating(s, "psi")).toBe((s.peerDef.printedAbilities.psi ?? 0) + 5);
  });

  it("declining one linked bonus can neutralize another source and interrupt its selected sustain", () => {
    const s = boostSetup("owner:969");
    const second = injectCard(s.engine, HUMAN, sustainCard("owner:969"), "support");
    useBoost(s); must(chooseAction(s.engine, HUMAN, `activate:${second.id}`));
    second.normalDamage = 3; // Capacity four with both grants; three after the first grant ends.
    boostReady(s); must(play(s.engine, HUMAN, `sustain:${second.id}`));
    expect(s.engine.state.instances[second.id].neutralized).toBe(true);
    expect(s.engine.state.instances[second.id].sustainedAbility).toBeUndefined();
    expect(s.engine.state.instances[s.peer.id].continuous.some(mod => mod.sourceId === second.id)).toBe(false);
  });

});
