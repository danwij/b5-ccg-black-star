import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { scopedEventIds, scopedCard, scopedSetup, useScoped, reverseScoped, probeScopedEvent } from "./scoped-event-fixtures";

describe("scoped events / R1 influence; R2 Airlock 2000-05-02, Misdirected 1998-01-01, REV 1999-07-30", () => {
  for (const id of scopedEventIds) {
    it(`${id}: actual play and complete printed outcome`, () => { probeScopedEvent(scopedCard(id)); });
    it(`${id}: insufficient payment rejects before applying effects`, () => {
      const s = scopedSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0;
      let result = chooseAction(s.engine, HUMAN, `play:${s.subject.id}`);
      if (result.ok && s.engine.state.pending?.resume.flow === "target") result = play(s.engine, HUMAN, id === "owner:766" || id === "owner:1389" ? factionOf(s.engine, NARN).ambassadorInstanceId! : s.target.id);
      expect(result.ok).toBe(false);
      expect(s.engine.state.instances[s.subject.id].zone).toBe("hand"); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(0);
    });
    it(`${id}: departed event cannot be played`, () => {
      const s = scopedSetup(id); s.subject.zone = "discard"; expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
    });
    it(`${id}: snapshot replay reproduces the settled outcome`, () => {
      const s = scopedSetup(id); const snapshot = s.engine.snapshot();
      const outcome = () => { const { receipts, ...state } = s.engine.snapshot(); return state; };
      useScoped(s); const first = outcome(); s.engine.restore(snapshot);
      s.subject = s.engine.state.instances[s.subject.id]; s.target = s.engine.state.instances[s.target.id];
      useScoped(s); expect(outcome()).toEqual(first);
    });
    it(`${id}: Not Meant to Be reverses only effect text and retains the printed cost`, () => {
      const s = scopedSetup(id); const marks = { ...s.target.marks }; const before = factionOf(s.engine, NARN).appliedInfluence;
      useScoped(s); const paid = factionOf(s.engine, HUMAN).appliedInfluence;
      reverseScoped(s, HUMAN);
      expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid * 2);
      if (id === "owner:52") expect(s.target.normalDamage).toBe(0);
      if (id === "owner:590") expect(s.target.textSuppressions ?? []).toHaveLength(0);
      if (id === "owner:924") expect(s.target.marks).toEqual(marks);
      if (id === "owner:766" || id === "owner:1389") expect(factionOf(s.engine, NARN).appliedInfluence).toBe(before);
    });
  }
  for (const id of ["owner:590", "owner:924"]) it(`${id}: target leaving during a pending choice rejects without payment`, () => {
    const s = scopedSetup(id); if (id === "owner:590") injectCard(s.engine, NARN, scopedCard("owner:1528"), "support");
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    s.target.zone = "discard"; expect(play(s.engine, HUMAN, s.target.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  for (const id of ["owner:766", "owner:1389"]) {
    it(`${id}: payment is capped at ordinary plus temporary availability`, () => {
      const s = scopedSetup(id); const seat = factionOf(s.engine, NARN); seat.influenceRating = 5; seat.appliedInfluence = 4; seat.temporaryInfluence = 1;
      useScoped(s); expect(seat.influenceRating).toBe(5); expect(seat.appliedInfluence).toBe(5); expect(seat.temporaryInfluence).toBe(0);
      reverseScoped(s, HUMAN); expect(seat.appliedInfluence).toBe(4); expect(seat.temporaryInfluence).toBe(1);
    });
    it(`${id}: self-targeting is a real choice and includes the event's own payment first`, () => {
      const s = scopedSetup(id); must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
      expect(s.engine.state.pending?.options.some(o => o.id === factionOf(s.engine, HUMAN).ambassadorInstanceId)).toBe(true);
      must(play(s.engine, HUMAN, factionOf(s.engine, HUMAN).ambassadorInstanceId!)); expect(s.subject.zone).toBe("discard");
    });
  }
  it("Squandered Chances: uses completed groups of three, not rounding up", () => {
    const s = scopedSetup("owner:1389"); const hand = Object.values(s.engine.state.instances).filter(c => c.ownerSeat === NARN && c.zone === "hand");
    for (const card of hand.slice(2)) card.zone = "discard";
    useScoped(s); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(0);
  });
  it("Airlock: act-as assistant is excluded, actual Assistant takes damage even while rotated", () => {
    const s = scopedSetup("owner:52", scopedCard("owner:85")); const assistant = injectCard(s.engine, NARN, scopedCard("owner:1437"), "support"); assistant.printedDelta.leadership = 20; assistant.rotated = true;
    useScoped(s); expect(s.target.normalDamage).toBe(0); expect(assistant.normalDamage).toBe(2);
  });
  it("Airlock: below-ten influence gains one, ten influence gains none", () => {
    for (const rating of [9, 10]) { const s = scopedSetup("owner:52"); factionOf(s.engine, HUMAN).influenceRating = rating; useScoped(s); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(10); }
  });
  it("Airlock: reversal removes normal damage without undoing secondary neutralization", () => {
    const s = scopedSetup("owner:52"); s.target.printedDelta = { diplomacy: -2, intrigue: -1, leadership: -2 };
    useScoped(s); expect(s.target.neutralized).toBe(true); const severe = s.target.severeDamage;
    reverseScoped(s, HUMAN); expect(s.target.neutralized).toBe(true); expect(s.target.severeDamage).toBe(severe);
  });
  it("Misdirected Force: purges one of every repeated type and preserves single marks", () => {
    const s = scopedSetup("owner:924"); s.target.marks = { destiny: 2, doom: 1, vorlon: 4, strife: 3 };
    useScoped(s); expect(s.target.marks).toEqual({ destiny: 1, doom: 1, vorlon: 3, strife: 2 });
  });
  it("Misdirected Force: no mark source can be chosen; later loss still removes a mark", () => {
    const s = scopedSetup("owner:924"); s.target.marks = {};
    const first = injectCard(s.engine, NARN, scopedCard("owner:1059"), "support"); first.marks = {}; first.attachedTo = s.target.id;
    const second = injectCard(s.engine, NARN, catalogMap().get("fixture.enhancement.weapon") ?? scopedCard("owner:1059"), "support"); second.marks = {}; second.attachedTo = s.target.id;
    const total = () => (s.engine as unknown as { markTotal(card: typeof s.target, mark: "strife"): number }).markTotal(s.target, "strife");
    expect(total()).toBe(2); useScoped(s); expect(total()).toBe(1);
    (s.engine as unknown as { removeInstance(card: typeof first, zone: "discard"): void }).removeInstance(first, "discard"); expect(total()).toBe(0);
  });
  it("Misdirected Force: reversal restores an aggregate grant without creating a permanent mark", () => {
    const s = scopedSetup("owner:924"); s.target.marks = {};
    const first = injectCard(s.engine, NARN, scopedCard("owner:1059"), "support"); first.marks = {}; first.attachedTo = s.target.id;
    const second = injectCard(s.engine, NARN, scopedCard("owner:1059"), "support"); second.marks = {}; second.attachedTo = s.target.id;
    const total = () => (s.engine as unknown as { markTotal(card: typeof s.target, mark: "strife"): number }).markTotal(s.target, "strife");
    useScoped(s); reverseScoped(s, HUMAN); expect(total()).toBe(2);
    const remove = (card: typeof first) => (s.engine as unknown as { removeInstance(card: typeof first, zone: "discard"): void }).removeInstance(card, "discard");
    remove(first); expect(total()).toBe(1); remove(second); expect(total()).toBe(0);
    const fresh = injectCard(s.engine, NARN, scopedCard("owner:1059"), "support"); fresh.marks = {}; fresh.attachedTo = s.target.id; expect(total()).toBe(1);
  });
  it("Squandered Chances: a self-targeting event is no longer counted in its owner's hand", () => {
    const s = scopedSetup("owner:1389"); const hand = Object.values(s.engine.state.instances).filter(card => card.ownerSeat === HUMAN && card.zone === "hand" && card.id !== s.subject.id);
    for (const card of hand) card.zone = "discard";
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "hand"); injectCard(s.engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "hand");
    useScoped(s, factionOf(s.engine, HUMAN).ambassadorInstanceId!); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(1);
  });
  it("Airlock: blanking does not erase a boldface Assistant designation", () => {
    const s = scopedSetup("owner:52"); s.target.suppressed = true; useScoped(s); expect(s.target.normalDamage).toBe(2);
  });
  it("Glitch: Irrevocable enhancements are never offered or accepted", () => {
    const s = scopedSetup("owner:590"); const protectedCard = injectCard(s.engine, NARN, scopedCard("owner:671"), "support");
    expect(scopedCard("owner:671").irrevocable).toBe(true);
    const candidates = (s.engine as unknown as { targetsFor(actor: string, kind: string): typeof s.target[] }).targetsFor(HUMAN, "enhancement");
    expect(candidates.some(card => card.id === protectedCard.id)).toBe(false);
    expect(protectedCard.textSuppressions).toBeUndefined();
  });
  it("Glitch / Forced Impairment: a conflict remaining as an enhancement is a legal target", () => {
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "conflict.forced-impairment")!;
    expect(definition).toBeDefined(); const s = scopedSetup("owner:590", definition); useScoped(s); expect(s.target.textSuppressions).toHaveLength(1);
  });
  it("Glitch: saving during target choice resumes with identical effect state", () => {
    const s = scopedSetup("owner:590"); injectCard(s.engine, NARN, scopedCard("owner:1528"), "support");
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`)); const snapshot = s.engine.snapshot();
    expect(snapshot.pending?.resume.flow).toBe("target");
    must(play(s.engine, HUMAN, s.target.id)); const first = s.engine.state.instances[s.target.id].textSuppressions;
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.target.id)); expect(s.engine.state.instances[s.target.id].textSuppressions).toEqual(first);
  });
  it("Labor Strike: unrest is evaluated when the target choice resolves", () => {
    const s = scopedSetup("owner:766"); must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    factionOf(s.engine, NARN).unrest = 5; must(play(s.engine, HUMAN, factionOf(s.engine, NARN).ambassadorInstanceId!));
    expect(factionOf(s.engine, NARN).appliedInfluence).toBe(10);
  });
  it("Glitch: a reentered target does not inherit an older generation's suppression", () => {
    const s = scopedSetup("owner:590"); useScoped(s); s.target.entryGeneration += 1;
    const host = s.engine.state.instances[s.target.attachedTo!];
    expect(currentAbility(s.engine.state, host, catalogMap().get(host.definitionId)!, "military", catalogMap())).toBe((catalogMap().get(host.definitionId)!.printedAbilities.military ?? 0) + 1);
    reverseScoped(s, HUMAN); expect(s.target.textSuppressions).toHaveLength(1);
  });
  it("Airlock: attack resistance cannot prevent its nonattack damage", () => {
    const s = scopedSetup("owner:52"); s.target.attackDamageResistUntilEot = 100; useScoped(s); expect(s.target.normalDamage).toBe(2);
  });
  it("Glitch: suppression expires without discarding the enhancement or changing identity", () => {
    const s = scopedSetup("owner:590"); const host = s.engine.state.instances[s.target.attachedTo!];
    const rating = () => currentAbility(s.engine.state, host, catalogMap().get(host.definitionId)!, "military", catalogMap()); const before = rating();
    useScoped(s); expect(rating()).toBe(before - 1); expect(s.target.zone).toBe("support");
    (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn(); expect(rating()).toBe(before);
  });
  it("Glitch: overlapping suppressions reverse independently", () => {
    const s = scopedSetup("owner:590"); useScoped(s); s.subject = injectCard(s.engine, HUMAN, s.definition, "hand"); useScoped(s);
    expect(s.target.textSuppressions).toHaveLength(2); reverseScoped(s, HUMAN); expect(s.target.textSuppressions).toHaveLength(1);
  });
});

for(const blanked of [false,true])it(`Misdirected Force respects Ulkesh's Vorlon prohibition; blanked=${blanked} (R2:p128:e3/e7)`,()=>{
 const s=scopedSetup("owner:924",scopedCard("owner:1573"));s.target.suppressed=blanked;
 useScoped(s);expect(s.engine["markTotal"](s.target,"vorlon")).toBe(blanked?1:2);expect(s.engine["markTotal"](s.target,"destiny")).toBe(1);expect(s.engine["markTotal"](s.target,"doom")).toBe(1);expect(s.engine["markTotal"](s.target,"strife")).toBe(1);expect(s.engine["markTotal"](s.target,"conspiracy")).toBe(2);
});
