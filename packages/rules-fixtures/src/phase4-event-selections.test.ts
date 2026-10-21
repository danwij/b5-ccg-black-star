import { describe, it, expect } from "vitest";
import { eventSelectionIds, selectionSetup, beginSelection, completeSelection, probeEventSelection, select } from "./event-selection-fixtures";
import { HUMAN, NARN, factionOf, must } from "./helpers";
import { statPeer, statRating } from "./faction-stat-fixtures";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { catalogMap } from "@b5/card-catalog";
const wire = (value: unknown) => JSON.parse(JSON.stringify(value));
const gameplay = (value: unknown) => { const state = wire(value); delete state.receipts; return state; };

describe("R1 events / public selections, typed payment and scoped reversals", () => {
  for (const id of eventSelectionIds) {
    it(`${id}: actual Not Meant to Be command reverses the selected event`, () => {
      const s = probeEventSelection(id), record = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
      const reversal = injectCard(s.engine, NARN, [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.not-meant-to-be")!, "hand");
      factionOf(s.engine, NARN).influenceRating = 50;
      must(chooseAction(s.engine, NARN, `play:${reversal.id}`));
      if (s.engine.state.pending?.resume.flow === "target") must(select(s, [record.id]));
      expect(record.reversed).toBe(true);
      expect(s.engine.state.instances[reversal.id].zone).toBe("discard");
      expect(s.seat.appliedInfluence).toBe(id === "owner:106" ? 2 : id === "owner:1417" ? 9 : 0);
    });
    it(`${id}: full paid command path`, () => { probeEventSelection(id); });
    it(`${id}: source generation is checked before payment`, () => {
      const s = selectionSetup(id); must(beginSelection(s)); s.subject.entryGeneration++;
      const before = gameplay(s.engine.snapshot()); const p = s.engine.state.pending!;
      expect(select(s, p.resume.stage === "targets" ? (id === "owner:106" ? [s.first.id, s.second.id] : []) : ["1"]).ok).toBe(false);
      expect(gameplay(s.engine.snapshot())).toEqual(before);
    });
    it(`${id}: payment does not reduce influence rating`, () => { const s = probeEventSelection(id); expect(s.seat.influenceRating).toBe(50); });
    it(`${id}: a saved selection replays to identical state and all recipient views`, () => {
      const s = selectionSetup(id); must(beginSelection(s)); const saved = wire(s.engine.snapshot());
      const run = () => {
        if (id === "owner:1194") { must(select(s, ["3"])); must(select(s, [`${s.first.id}#1`, `${s.second.id}#1`, `${s.second.id}#2`])); }
        else if (id === "owner:1417") { for (let i = 0; i < 32 && s.engine.state.pending?.resume.flow === "event-selection"; i++) must(select(s, ["-1"])); }
        else must(select(s, [s.first.id, s.second.id]));
        return wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), other: s.engine.project(NARN), spectator: s.engine.project("spectator") });
      };
      const expected = run(); s.engine.restore(saved); expect(run()).toEqual(expected);
    });
    it(`${id}: event reversal preserves orange payment and restores effect-text application`, () => {
      const s = probeEventSelection(id), play = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
      s.engine["reverseEventPlay"](NARN, play.id);
      expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(id === "owner:106" ? 2 : id === "owner:1417" ? 9 : 0);
      if (id === "owner:106") expect(statRating(s, s.first, "military")).toBe(20);
      if (id === "owner:1052") { expect(s.first.rotated).toBe(false); expect(s.second.rotated).toBe(false); }
      if (id === "owner:1194") { expect(s.first.severeDamage).toBe(2); expect(s.second.severeDamage).toBe(3); }
      if (id === "owner:1301") { expect(s.first.zone).toBe("support"); expect(s.second.zone).toBe("support"); expect(s.first.attachedTo).not.toBeNull(); }
      if (id === "owner:1417") expect(s.seat.unrest).toBe(1);
    });
    it(`${id}: departing event source does not erase completed effects`, () => {
      const s = probeEventSelection(id); s.engine["removeInstance"](s.subject, "removed");
      if (id === "owner:106") expect(statRating(s, s.first, "military")).toBe(22);
      if (id === "owner:1052") expect(s.first.rotated).toBe(true);
      if (id === "owner:1194") expect(s.second.severeDamage).toBe(1);
      if (id === "owner:1301") expect(s.first.zone).toBe("discard");
      if (id === "owner:1417") expect(s.seat.unrest).toBe(2);
    });
  }
  for (const id of ["owner:106", "owner:1052", "owner:1194", "owner:1301"]) {
    it(`${id}: duplicate selections cannot multiply an effect or meet the minimum`, () => {
      const s = selectionSetup(id); must(beginSelection(s)); if (id === "owner:1194") must(select(s, ["2"]));
      const token = id === "owner:1194" ? `${s.first.id}#1` : s.first.id;
      const before = gameplay(s.engine.snapshot()); expect(select(s, [token, token]).ok).toBe(false); expect(gameplay(s.engine.snapshot())).toEqual(before);
    });
    it(`${id}: a selected new entry is rejected atomically`, () => {
      const s = selectionSetup(id); must(beginSelection(s)); if (id === "owner:1194") must(select(s, ["1"])); s.first.entryGeneration++;
      const paid = s.seat.appliedInfluence; expect(select(s, id === "owner:1194" ? [`${s.first.id}#1`] : [s.first.id, s.second.id]).ok).toBe(false);
      expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
    });
  }
  it("Attack Formation needs two fleets, not a single fleet or its leader", () => {
    const s = selectionSetup("owner:106"); s.conflict.commitments[1].role = "leader";
    expect(beginSelection(s).ok).toBe(false);
  });
  it("Attack Formation permits support and opposition in the same conflict", () => { const s = probeEventSelection("owner:106"); expect(s.conflict.commitments.map(c => c.role)).toEqual(["oppose", "support"]); });
  it("Attack Formation rejects fleets in separate conflicts", () => {
    const s = selectionSetup("owner:106"), original = s.conflict;
    const third = statPeer(s, "Human", "fleet", 20, HUMAN), other = conflictFor(s.engine, third.id, "military");
    s.engine.state.conflicts = [original, other]; must(beginSelection(s)); expect(select(s, [s.first.id, third.id]).ok).toBe(false);
  });
  it("Attack Formation cannot include an enemy fleet", () => {
    const s = selectionSetup("owner:106"), third = statPeer(s, "Narn", "fleet", 20, NARN);
    s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: third.id }); must(beginSelection(s));
    expect(s.engine.state.pending?.options.some(option => option.id === third.id)).toBe(false);
  });
  it("Attack Formation ends with the turn and cannot affect a returning fleet entry", () => {
    const s = probeEventSelection("owner:106"); s.engine["removeInstance"](s.first, "discard"); s.engine["enterPlay"](s.first, "support", HUMAN, "putIntoPlay");
    expect(statRating(s, s.first, "military")).toBe(20); s.engine["expireEndOfTurn"](); expect(statRating(s, s.second, "military")).toBe(20);
  });
  it("Out of the Loop distinguishes sponsorship, replacement and putting into play", () => {
    const s = selectionSetup("owner:1052");
    for (const method of ["sponsor", "putIntoPlay", "replace"] as const) {
      s.engine["enterPlay"](s.first, "support", HUMAN, method);
      expect(s.engine["eventSelectionCards"](HUMAN, s.subject).some(card => card.id === s.first.id)).toBe(method === "sponsor");
    }
  });
  it("Out of the Loop recognizes an actual paid sponsorship command", () => {
    const s = selectionSetup("owner:1052"); s.first.zone = "hand"; delete s.first.sponsoredAtTurn;
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.first.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(select(s, [s.sponsor.id]));
    expect(s.first.sponsoredAtTurn).toBe(s.engine.state.turn); expect(s.first.zone).toBe("support");
    must(beginSelection(s)); must(select(s, [s.first.id])); expect(s.first.rotated).toBe(true); expect(s.seat.appliedInfluence).toBe(7);
  });
  it("Out of the Loop sponsorship provenance expires next turn", () => {
    const s = selectionSetup("owner:1052"); s.engine.state.turn++; must(beginSelection(s)); expect(s.engine.state.pending?.options).toEqual([]); must(select(s, []));
  });
  it("Out of the Loop can rotate an opponent's newly sponsored card", () => {
    const s = selectionSetup("owner:1052"); s.first.controllerSeat = NARN; must(beginSelection(s)); must(select(s, [s.first.id])); expect(s.first.rotated).toBe(true); expect(s.seat.appliedInfluence).toBe(4);
  });
  it("Out of the Loop does not reveal a face-down sponsored agenda in public options", () => {
    const s = selectionSetup("owner:1052"), definition = s.engine["deps"].catalog.get(s.first.definitionId)!;
    s.engine["deps"].catalog.set(definition.id, { ...definition, primaryType: "agenda", name: "Hidden Agenda Identity" });
    s.first.zone = "agenda"; s.first.faceDown = true; s.first.controllerSeat = NARN;
    must(beginSelection(s));
    const option = s.engine.state.pending!.options.find(option => option.id === s.first.id)!;
    expect(option.label).toContain("Face-down card"); expect(JSON.stringify(s.engine.project("spectator"))).not.toContain("Hidden Agenda Identity");
  });
  it("Out of the Loop does not pay for targets the player declined", () => {
    const s = selectionSetup("owner:1052"); must(beginSelection(s)); must(select(s, [s.first.id])); expect(s.second.rotated).toBe(false); expect(s.seat.appliedInfluence).toBe(4);
  });
  it("Out of the Loop has no extra effect on an already rotated target", () => {
    const s = selectionSetup("owner:1052"); s.first.rotated = true; const sequence = s.first.rotationSequence;
    must(beginSelection(s)); must(select(s, [s.first.id])); expect(s.first.rotationSequence).toBe(sequence); expect(s.seat.appliedInfluence).toBe(4);
  });
  it("Out of the Loop cannot select more cards than it can pay for", () => {
    const s = selectionSetup("owner:1052"); s.seat.influenceRating = 4; must(beginSelection(s)); expect(select(s, [s.first.id, s.second.id]).ok).toBe(false); expect(s.seat.appliedInfluence).toBe(0);
  });
  it("Rally to the Cause leaves allocation to the player rather than choosing an arbitrary card", () => {
    const s = selectionSetup("owner:1194"); must(beginSelection(s)); must(select(s, ["2"])); must(select(s, [`${s.second.id}#1`, `${s.second.id}#2`])); expect(s.first.severeDamage).toBe(2); expect(s.second.severeDamage).toBe(1);
  });
  it("Rally to the Cause does not heal normal damage or enemy severe damage", () => {
    const s = selectionSetup("owner:1194"), enemy = statPeer(s, "Narn", "character", 20, NARN); enemy.severeDamage = 2; s.first.normalDamage = 1;
    completeSelection(s); expect(s.first.normalDamage).toBe(1); expect(enemy.severeDamage).toBe(2);
  });
  it("Rally to the Cause removes severe tokens without readying or unneutralizing the card", () => {
    const s = selectionSetup("owner:1194"); s.first.neutralized = true; s.first.rotated = true;
    must(beginSelection(s)); must(select(s, ["2"])); must(select(s, [`${s.first.id}#1`, `${s.first.id}#2`]));
    expect(s.first.severeDamage).toBe(0); expect(s.first.neutralized).toBe(true); expect(s.first.rotated).toBe(true);
  });
  it("Rally to the Cause permits a payment larger than the available severe damage", () => {
    const s = selectionSetup("owner:1194"); must(beginSelection(s)); must(select(s, ["9"])); const p = s.engine.state.pending!; must(select(s, p.options.map(option => option.id)));
    expect(s.first.severeDamage + s.second.severeDamage).toBe(0); expect(s.seat.appliedInfluence).toBe(9);
  });
  it("Rally to the Cause rejects a stale token without spending", () => {
    const s = selectionSetup("owner:1194"); must(beginSelection(s)); must(select(s, ["1"])); s.first.severeDamage = 0;
    expect(select(s, [`${s.first.id}#1`]).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Rally to the Cause cannot remove fewer available tokens than it paid for", () => {
    const s = selectionSetup("owner:1194"); must(beginSelection(s)); must(select(s, ["2"])); expect(select(s, [`${s.first.id}#1`]).ok).toBe(false);
  });
  it("Security Crackdown requires the Weapon trait, not Weapon in a name", () => {
    const s = selectionSetup("owner:1301"), def = s.engine["deps"].catalog.get(s.first.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, name: "Weapon-shaped Ornament", boldTraits: [] }); must(beginSelection(s));
    expect(s.engine.state.pending?.options.some(option => option.id === s.first.id)).toBe(false);
  });
  it("Security Crackdown distinguishes undefined influence cost from zero", () => {
    const s = selectionSetup("owner:1301"), def = s.engine["deps"].catalog.get(s.first.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, printedCost: null, undefinedInfluenceCost: true });
    expect(s.engine["eventSelectionCards"](HUMAN, s.subject).some(card => card.id === s.first.id)).toBe(false);
    s.engine["deps"].catalog.set(def.id, { ...def, printedCost: 0 }); must(beginSelection(s)); must(select(s, [s.first.id])); expect(s.seat.appliedInfluence).toBe(0); expect(s.first.zone).toBe("discard");
  });
  it("Security Crackdown sums all costs before discarding any enhancement", () => {
    const s = selectionSetup("owner:1301"); s.seat.influenceRating = 6; must(beginSelection(s));
    expect(select(s, [s.first.id, s.second.id]).ok).toBe(false); expect(s.engine.state.instances[s.first.id].zone).toBe("support"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Security Crackdown reversal does not reattach to a new host entry", () => {
    const s = probeEventSelection("owner:1301"), play = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
    const effect = s.engine.state.operations.find(op => op.targetInstanceId === s.first.id && op.discardedEnhancement);
    const hostId = effect?.discardedEnhancement?.attachedTo;
    if (!hostId) throw new Error("Expected saved attachment host"); s.engine.state.instances[hostId].entryGeneration++;
    s.engine["reverseEventPlay"](NARN, play.id); expect(s.first.zone).toBe("discard");
  });
  for (const id of ["owner:1052", "owner:1194", "owner:1301"]) it(`${id}: the printed optional zero selection is allowed`, () => {
    const s = selectionSetup(id); must(beginSelection(s)); if (id === "owner:1194") must(select(s, ["0"])); must(select(s, [])); expect(s.seat.appliedInfluence).toBe(0);
  });
  it("Subliminal Influence can independently raise, lower and leave ratings unchanged", () => {
    const s = selectionSetup("owner:1417"); s.seat.unrest = 3; s.engine.state.tensions["Human->Narn"] = 3; s.engine.state.tensions["Narn->Human"] = 3;
    must(beginSelection(s));
    while (s.engine.state.pending?.resume.flow === "event-selection") { const field = s.engine.state.pending.resume.field; must(select(s, [field === "unrest" ? "-1" : field === "Human->Narn" ? "1" : "0"])); }
    expect(s.seat.unrest).toBe(2); expect(s.engine.state.tensions["Human->Narn"]).toBe(4); expect(s.engine.state.tensions["Narn->Human"]).toBe(3);
  });
  it("Subliminal Influence uses bounded actual deltas for reversal", () => {
    const s = selectionSetup("owner:1417"); s.seat.unrest = 5; completeSelection(s); const play = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
    s.engine["reverseEventPlay"](NARN, play.id); expect(s.seat.unrest).toBe(5);
  });
  it("Subliminal Influence leaves payment untouched until all adjustments are chosen", () => {
    const s = selectionSetup("owner:1417"); must(beginSelection(s)); must(select(s, ["1"])); expect(s.seat.appliedInfluence).toBe(0); expect(s.seat.unrest).toBe(1);
  });
  it("Subliminal Influence requires its full printed payment", () => {
    const s = selectionSetup("owner:1417"); s.seat.influenceRating = 8; expect(beginSelection(s).ok).toBe(false); expect(s.seat.appliedInfluence).toBe(0);
  });
  it("Subliminal Influence does not undo a tension delta already reversed by ISN", () => {
    const s = selectionSetup("owner:1417"); s.engine.state.tensions["Human->Narn"] = 3;
    completeSelection(s);
    const record = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
    s.engine["applyOps"](NARN, s.sponsor, [{ op: "reverseLastTensionChange" }], []);
    expect(s.engine.state.tensions["Human->Narn"]).toBe(3);
    s.engine["reverseEventPlay"](NARN, record.id);
    expect(s.engine.state.tensions["Human->Narn"]).toBe(3);
  });
  it("Out of the Loop excludes older snapshots with no sponsorship turn rather than guessing from last entry method", () => {
    const s = selectionSetup("owner:1052"); delete s.first.sponsoredAtTurn; s.first.lastEntryMethod = "sponsor";
    must(beginSelection(s)); expect(s.engine.state.pending?.options.some(option => option.id === s.first.id)).toBe(false);
  });
  it("Out of the Loop reversal does not erase a later rotation", () => {
    const s = probeEventSelection("owner:1052"), record = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
    s.first.rotated = false; s.engine["markRotated"](s.first);
    s.engine["reverseEventPlay"](NARN, record.id); expect(s.first.rotated).toBe(true);
  });
  it("Rally to the Cause reversal cannot add damage to a replacement entry", () => {
    const s = probeEventSelection("owner:1194"), record = s.engine.state.eventPlays.find(play => play.sourceInstanceId === s.subject.id)!;
    s.engine["removeInstance"](s.first, "discard"); s.engine["enterPlay"](s.first, "support", HUMAN, "putIntoPlay");
    s.engine["reverseEventPlay"](NARN, record.id); expect(s.first.severeDamage).toBe(0);
  });
});
