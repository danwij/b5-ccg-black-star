import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL, starterDeck } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN, NARN, factionOf, must, play, newEngine, command, cards } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterTimingIds, timingCard, timingSetup, enterTiming, activateTiming, timingRating, probeCharacterTiming } from "./character-timing-fixtures";
describe("Character timing, live Inner Circle text and sponsorship counts", () => {
  it.each(characterTimingIds)("%s full command behavior", id => { probeCharacterTiming(timingCard(id)); });
  it.each(characterTimingIds)("%s JSON snapshot reproduces the next action", id => {
    const s = probeCharacterTiming(timingCard(id)), snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const run = () => must(chooseAction(s.engine, NARN, "pass")); run(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); run(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
  });
  it.each(["owner:791", "owner:845", "owner:841", "owner:814"])("%s rejects unaffordable sponsorship", id => {
    const s = timingSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
  });
  it.each(["owner:731", "owner:791", "owner:845"])("%s refuses blanked, neutralized, departed or already-neutralized-this-turn sources", id => {
    for (const state of ["blank", "neutralized", "departed", "history"]) {
      const s = timingSetup(id); enterTiming(s); s.subject.leaderOf = s.fleet.id;
      if (state === "blank") s.subject.suppressed = true;
      if (state === "neutralized") s.subject.neutralized = true;
      if (state === "departed") s.subject.zone = "discard";
      if (state === "history") s.subject.neutralizedAtTurn = s.engine.state.turn;
      expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false);
    }
  });
  it("Jeffrey is a starting ambassador and cannot be sponsored", () => { const s = timingSetup("owner:731"); const card = injectCard(s.engine, HUMAN, s.definition, "hand"); expect(s.definition.startingAmbassador).toBe(true); expect(chooseAction(s.engine, HUMAN, "sponsor:" + card.id).ok).toBe(false); });
  it("Jeffrey protects only Minbari toward Human, including faction-id tension keys", () => {
    const s = timingSetup("owner:731"); activateTiming(s); factionOf(s.engine, NARN).race = "Minbari";
    const key = factionOf(s.engine, NARN).factionId + "->" + factionOf(s.engine, HUMAN).factionId;
    s.engine["setTension"](key, 5); expect(s.engine.state.tensions[key]).toBe(2);
    s.engine["setTension"]("Human->Minbari", 4); expect(s.engine.state.tensions["Human->Minbari"]).toBe(4);
    s.engine["setTension"]("Minbari->Human", 1); expect(s.engine.state.tensions["Minbari->Human"]).toBe(1);
    s.engine["setTension"]("Minbari->Human", 2); expect(s.engine.state.tensions["Minbari->Human"]).toBe(1);
  });
  it("Jeffrey's completed action survives source departure but expires at EOT and has no event reversal ledger", () => {
    const s = timingSetup("owner:731"); activateTiming(s); s.engine["removeInstance"](s.subject, "discard"); s.engine["setTension"]("Minbari->Human", 4); expect(s.engine.state.tensions["Minbari->Human"]).toBe(2); expect(s.engine.state.eventPlays).toHaveLength(0);
    s.engine["expireEndOfTurn"](); s.engine["setTension"]("Minbari->Human", 4); expect(s.engine.state.tensions["Minbari->Human"]).toBe(4);
  });
  it("Lennan must actually lead a live controlled non-neutralized fleet before any discard", () => {
    for (const state of ["none", "foreign", "gone", "neutralized"]) {
      const s = timingSetup("owner:791"); enterTiming(s); if (state !== "none") s.subject.leaderOf = s.fleet.id;
      if (state === "foreign") s.fleet.controllerSeat = NARN; if (state === "gone") s.fleet.zone = "discard"; if (state === "neutralized") s.fleet.neutralized = true;
      expect(s.engine["actionOptions"](HUMAN).some(option => option.id === "activate:" + s.subject.id)).toBe(false);
      expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
    }
  });
  it("Lennan uses current Leadership before discarding, repairs only normal damage and costs no rotation or influence", () => {
    const s = timingSetup("owner:791"); enterTiming(s); s.subject.rotated = true; s.subject.leaderOf = s.fleet.id; s.subject.printedDelta.leadership = 3; s.subject.normalDamage = 1; s.fleet.normalDamage = 12; s.fleet.severeDamage = 2;
    const paid = factionOf(s.engine, HUMAN).appliedInfluence; activateTiming(s); expect(s.fleet.normalDamage).toBe(4); expect(s.fleet.severeDamage).toBe(2); expect(s.fleet.normalDamageRemovedThisTurn).toBe(8); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid); expect(s.subject.zone).toBe("discard");
  });
  it("Lennan respects Severe Damage's shared per-turn repair allowance", () => {
    const s = timingSetup("owner:791"); enterTiming(s); s.subject.leaderOf = s.fleet.id; s.subject.rotated = true; s.fleet.normalDamage = 6;
    const def = OWNER_POOL.find(card => getBehavior(card.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostRepairMaxPerTurn === 1)!;
    const aftermath = injectCard(s.engine, HUMAN, def, "support"); aftermath.attachedTo = s.fleet.id; activateTiming(s); expect(s.fleet.normalDamage).toBe(5); expect(s.fleet.normalDamageRemovedThisTurn).toBe(1);
  });
  it("Lyndisty requires real earlier damage this turn; zero damage, old damage, own targets and neutralized history fail", () => {
    for (const state of ["zero", "old", "own", "neutralized", "history"]) {
      const s = timingSetup("owner:845"); enterTiming(s); s.engine["addNormalDamage"](s.peer, state === "zero" ? 0 : 1);
      if (state === "old") s.peer.lastNormalDamageTurn = s.engine.state.turn - 1;
      if (state === "own") s.peer.controllerSeat = HUMAN;
      if (state === "neutralized") s.peer.neutralized = true;
      if (state === "history") s.peer.neutralizedAtTurn = s.engine.state.turn;
      const b = getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])!.character!.activated!;
      expect(s.engine["activatedTargetLegal"](HUMAN, s.subject, b, s.peer)).toBe(false);
    }
  });
  it("Lyndisty does not treat damage to a Narn leader's fleet as damage to its leader", () => {
    const s = timingSetup("owner:845"); enterTiming(s); s.peer.leaderOf = s.fleet.id; s.engine["addNormalDamage"](s.fleet, 2);
    const b = getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])!.character!.activated!; expect(s.engine["activatedTargetLegal"](HUMAN, s.subject, b, s.peer)).toBe(false);
  });
  it("Lyndisty non-attack damage bypasses resistance and can neutralize normally", () => {
    const s = timingSetup("owner:845"); enterTiming(s); s.peerDef.behaviorRefsByRuleset = { "published-original-v1": "character.attack-resist-3" }; s.peer.normalDamage = 10; s.engine["addNormalDamage"](s.peer, 1); activateTiming(s, s.peer.id); expect(s.peer.neutralized).toBe(true); expect(s.peer.severeDamage).toBe(2); expect(s.subject.rotated).toBe(true);
  });
  it("Lyndisty retains the historical eligibility after healing but clears it on re-entry", () => {
    const s = timingSetup("owner:845"); enterTiming(s); s.engine["addNormalDamage"](s.peer, 1); s.peer.normalDamage = 0; activateTiming(s, s.peer.id); expect(s.peer.normalDamage).toBe(3);
    s.engine["removeInstance"](s.peer, "discard"); s.engine["enterPlay"](s.peer, "innerCircle", NARN, "returnToPlay"); expect(s.peer.lastNormalDamageTurn).toBeUndefined();
  });
  it("Lyndisty pending target rechecks damage history, ownership and entry on resume", () => {
    const s = timingSetup("owner:845"); enterTiming(s); s.engine["addNormalDamage"](s.peer, 1); const second = injectCard(s.engine, NARN, s.peerDef, "support"); s.engine["addNormalDamage"](second, 1); must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id));
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine["enterPlay"](s.peer, "innerCircle", NARN, "returnToPlay"); expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.peer.id)); expect(s.engine.state.instances[s.peer.id].normalDamage).toBe(4);
  });
  it("Luhf/Syhf affects only controlled Inner Circle non-Pak'ma'ra characters and keeps text when rotated or neutralized", () => {
    const s = timingSetup("owner:841"); enterTiming(s); s.subject.zone = "innerCircle"; expect(timingRating(s)).toBe(11);
    s.subject.rotated = true; s.subject.neutralized = true; expect(timingRating(s)).toBe(11);
    s.peer.zone = "support"; expect(timingRating(s)).toBe(12); s.peer.zone = "innerCircle"; s.peer.controllerSeat = NARN; expect(timingRating(s)).toBe(12);
    s.peer.controllerSeat = HUMAN; s.peerDef.boldTraits = ["Pak'ma'ra."]; expect(timingRating(s)).toBe(12); s.peerDef.boldTraits = ["Drazi."]; expect(timingRating(s)).toBe(11);
  });
  it.each(["blank", "support", "gone", "foreign"])("Luhf/Syhf teardown: %s", state => {
    const s = timingSetup("owner:841"); enterTiming(s); s.subject.zone = "innerCircle"; expect(timingRating(s)).toBe(11);
    if (state === "blank") s.subject.suppressed = true; if (state === "support") s.subject.zone = "support"; if (state === "gone") s.engine["removeInstance"](s.subject, "discard"); if (state === "foreign") s.subject.controllerSeat = NARN;
    expect(timingRating(s)).toBe(12);
  });
  it("Llort's count is a sponsorship-only minimum, does not stack, and keeps larger actual counts", () => {
    const s = timingSetup("owner:814"); enterTiming(s); injectCard(s.engine, HUMAN, s.definition, "support"); expect(s.engine["sponsorshipRaceFactionCount"](HUMAN, "Non-Aligned")).toBe(2); expect(s.engine.state.factions).toHaveLength(2);
    s.engine.state.factions.push({ ...factionOf(s.engine, NARN), seatId: "na2", factionId: "na2", race: "Non-Aligned" }, { ...factionOf(s.engine, NARN), seatId: "na3", factionId: "na3", race: "Non-Aligned" }); expect(s.engine["sponsorshipRaceFactionCount"](HUMAN, "Non-Aligned")).toBe(3); expect(s.engine["sponsorshipRaceFactionCount"](HUMAN, "Human")).toBe(0);
  });
  it.each(["blank", "gone", "foreign", "neutralized"])("Llort's live text: %s", state => {
    const s = timingSetup("owner:814"); enterTiming(s);
    if (state === "blank") s.subject.suppressed = true; if (state === "gone") s.engine["removeInstance"](s.subject, "discard"); if (state === "foreign") s.subject.controllerSeat = NARN; if (state === "neutralized") s.subject.neutralized = true;
    expect(s.engine["sponsorshipRaceFactionCount"](HUMAN, "Non-Aligned")).toBe(state === "neutralized" ? 2 : 1);
  });
  it("Jeffrey can be selected through ordinary deck submission and opening setup", () => {
    const engine = newEngine(), human = starterDeck("Human"); human.cards = human.cards.map(card => card.definitionId === "fixture.human.ambassador" ? { ...card, definitionId: "owner:731" } : card);
    for (const seat of [HUMAN, NARN]) { must(command(engine, seat, "acknowledge")); must(command(engine, seat, "submitDeck", { deck: seat === HUMAN ? human : starterDeck("Narn") })); }
    const ambassador = cards(engine.state, HUMAN, "owner:731")[0];
    must(command(engine, HUMAN, "selectOpening", { ambassadorId: ambassador.id, otherIds: ["fixture.human.diplomat", "fixture.human.cruiser", "fixture.event.gain-one"].map(id => cards(engine.state, HUMAN, id)[0].id) }));
    expect(factionOf(engine, HUMAN).ambassadorInstanceId).toBe(ambassador.id); expect(ambassador.zone).toBe("innerCircle");
  });
  it("Lyndisty rejects a saved choice even if a re-entered target takes new damage", () => {
    const s = timingSetup("owner:845"); enterTiming(s); s.engine["addNormalDamage"](s.peer, 1); const second = injectCard(s.engine, NARN, s.peerDef, "support"); s.engine["addNormalDamage"](second, 1);
    must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id)); s.engine["enterPlay"](s.peer, "innerCircle", NARN, "returnToPlay"); s.engine["addNormalDamage"](s.peer, 1);
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(s.engine.state.instances[s.peer.id].normalDamage).toBe(1);
  });

  it("Luhf/Syhf begins the passive after a paid promotion command", () => {
    const s = timingSetup("owner:841"); enterTiming(s); s.sponsor.rotated = false; expect(timingRating(s)).toBe(12);
    must(chooseAction(s.engine, HUMAN, "promote:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.subject.zone).toBe("innerCircle"); expect(timingRating(s)).toBe(11);
  });
  it("Llort changes a typed sponsorship gate through the command path without granting racial permission", () => {
    const s = timingSetup("owner:814"); enterTiming(s); s.sponsor.rotated = false;
    const gated = { ...s.fleetDef, id: "fixture.timing-na-gated", identityKey: "fixture.timing-na-gated", printedRace: "Non-Aligned", behaviorRefsByRuleset: { "published-original-v1": "fleet.security-centauri" } }; s.engine["deps"].catalog.set(gated.id, gated); const card = injectCard(s.engine, HUMAN, gated, "hand");
    s.subject.suppressed = true; expect(chooseAction(s.engine, HUMAN, "sponsor:" + card.id).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = false; must(chooseAction(s.engine, HUMAN, "sponsor:" + card.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.engine.state.instances[card.id].zone).toBe("support");
    factionOf(s.engine, HUMAN).race = "Human"; expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), gated)).toBe("illegal");
  });

});
