import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { powerOf, spendable } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { passiveEconomyIds, economyCard, economySetup, economyPrice, economyPromote, extraNightwatch, probePassiveEconomy } from "./passive-economy-fixtures";

function quote(s: ReturnType<typeof economySetup>) {
  if (s.definition.id === "owner:1202") { factionOf(s.engine, NARN).influenceRating = factionOf(s.engine, HUMAN).influenceRating + 5; s.engine["calculateInitiative"](); return s.engine.state.initiative[1] === HUMAN ? 10 : 0; }
  if (s.definition.id === "owner:984" || s.definition.id === "owner:1146") {
    const definition = economyCard(s.definition.id === "owner:984" ? "owner:1318" : "owner:1197"), target = injectCard(s.engine, HUMAN, definition, "support"); const result = s.engine["promotionCost"](factionOf(s.engine, HUMAN), target); target.zone = "discard"; return result;
  }
  return economyPrice(s);
}
describe("passive faction economy / R1 promotion and initiative; R2 Protectorate", () => {
  for (const id of passiveEconomyIds) {
    it(`${id}: full paid entry and distinguishing mechanism`, () => { probePassiveEconomy(economyCard(id)); });
    for (const mode of ["blanked", "departed", "neutralized", "foreign"]) it(`${id}: ${mode} source stops its effect`, () => {
      const s = economySetup(id); if (id === "owner:984") extraNightwatch(s); const active = quote(s);
      if (mode === "blanked") s.subject.suppressed = true; else if (mode === "departed") s.subject.zone = "discard"; else if (mode === "neutralized") s.subject.neutralized = true; else s.subject.controllerSeat = NARN;
      const inactive = quote(s); expect(inactive).not.toBe(active);
    });
    it(`${id}: passive cannot be activated as an action`, () => { const s = economySetup(id); expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false); });
    it(`${id}: snapshot reproduces a paid use or initiative calculation`, () => {
      const s = economySetup(id); if (id === "owner:984") extraNightwatch(s); const snap = s.engine.snapshot();
      const run = () => {
        s.subject = s.engine.state.instances[s.subject.id]; s.sponsor = s.engine.state.instances[s.sponsor.id];
        if (id === "owner:984" || id === "owner:1146") economyPromote(s);
        else if (id === "owner:1202") s.engine["calculateInitiative"]();
        else { const target = injectCard(s.engine, HUMAN, economyCard("owner:1197"), "hand"); s.sponsor.rotated = false; must(chooseAction(s.engine, HUMAN, `sponsor:${target.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); }
      };
      run(); const { receipts: a, ...first } = s.engine.snapshot(); s.engine.restore(snap); run(); const { receipts: b, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
    });
  }
  it("Melat retains its character discount after capture, under its new controller", () => {
    const s = economySetup("owner:896"); s.engine["transferControl"](s.subject, NARN, { asLocationCapture: true }); expect(s.subject.suppressed).toBe(true);
    expect(economyPrice(s)).toBe(6); expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), economyCard("owner:1197"))).toBe(5);
    const impairment = injectCard(s.engine, NARN, economyCard("owner:543"), "support"); impairment.attachedTo = s.subject.id;
    expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), economyCard("owner:1197"))).toBe(6); impairment.zone = "discard";
    expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), economyCard("owner:1197"))).toBe(5);
  });
  it("Proxima and Protectorate lose their inherent cost effects when captured", () => {
    for (const id of ["owner:1146", "owner:912"]) { const s = economySetup(id); s.engine["transferControl"](s.subject, NARN, { asLocationCapture: true });
      if (id === "owner:912") expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), economyCard("owner:1197"))).toBe(6);
      else { const target = injectCard(s.engine, NARN, economyCard("owner:1197"), "support"); expect(s.engine["promotionCost"](factionOf(s.engine, NARN), target)).toBe(7); }
    }
  });
  it("Protectorate discounts neutral and absent-ambassador races, not a neutralized ambassador still in play", () => {
    const s = economySetup("owner:912"), human = economyCard("owner:1318"); expect(economyPrice(s, human)).toBe(16);
    s.sponsor.neutralized = true; expect(economyPrice(s, human)).toBe(16); s.sponsor.zone = "discard"; expect(economyPrice(s, human)).toBe(14);
    expect(economyPrice(s, economyCard("owner:1573"))).toBe(4);
  });
  it("Nest ignores each other Nightwatch member once, including a neutralized or blanked member", () => {
    const s = economySetup("owner:984"); extraNightwatch(s); const target = injectCard(s.engine, HUMAN, economyCard("owner:1318"), "support");
    const members = Object.values(s.engine.state.instances).filter(c => c.definitionId.startsWith("fixture.nightwatch-")); members[0].neutralized = true; members[1].suppressed = true;
    expect(s.engine["promotionCost"](factionOf(s.engine, HUMAN), target)).toBe(9); injectCard(s.engine, HUMAN, economyCard("owner:984"), "support"); expect(s.engine["promotionCost"](factionOf(s.engine, HUMAN), target)).toBe(9);
    const ordinary = injectCard(s.engine, HUMAN, economyCard("owner:1197"), "support"); expect(s.engine["promotionCost"](factionOf(s.engine, HUMAN), ordinary)).toBe(9);
  });
  it("Proxima and Melat do not cross sponsor/promotion boundaries, and costs have a zero minimum", () => {
    const s = economySetup("owner:1146"); expect(economyPrice(s)).toBe(6); const free = { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.zero-promotion", identityKey: "fixture.zero-promotion", printedCost: 0 }; s.engine["deps"].catalog.set(free.id, free); expect(economyPromote(s, free).cost).toBe(0);
    const t = economySetup("owner:896"); const peer = injectCard(t.engine, HUMAN, economyCard("owner:1197"), "support"); expect(t.engine["promotionCost"](factionOf(t.engine, HUMAN), peer)).toBe(7);
  });
  it("Surveillance requires a faction Vorlon mark, never creates spendable influence or power, and does not require rotation", () => {
    const s = economySetup("owner:1202"), seat = factionOf(s.engine, HUMAN); const resources = [seat.influenceRating, spendable(seat), powerOf(seat, s.engine.state, catalogMap())]; s.subject.rotated = true; quote(s); expect([seat.influenceRating, spendable(seat), powerOf(seat, s.engine.state, catalogMap())]).toEqual(resources);
    s.subject.zone = "hand"; s.sponsor.rotated = false; s.sponsor.marks.vorlon = 0; expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
    s.engine.state.instances[s.sponsor.id].marks.vorlon = 1; must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
  });
  it("a faction with Shadow Marks cannot sponsor a Ranger, even with the required Vorlon mark", () => {
    const s = economySetup("owner:1202"); s.subject.zone = "hand"; s.sponsor.rotated = false; s.sponsor.marks.shadow = 1;
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
  });
  it("Protectorate: foreign characters actually pay doubled cost less two when their race has no ambassador", () => {
    const s = economySetup("owner:912"), definition = { ...catalogMap().get("fixture.human.ambassador")!, id: "fixture.minbari-economy-ambassador", identityKey: "fixture.minbari-economy-ambassador", printedRace: "Minbari" };
    s.engine["deps"].catalog.set(definition.id, definition); s.sponsor.zone = "support"; const ambassador = injectCard(s.engine, HUMAN, definition, "innerCircle"); factionOf(s.engine, HUMAN).ambassadorInstanceId = ambassador.id;
    const target = injectCard(s.engine, HUMAN, economyCard("owner:1318"), "hand"), before = factionOf(s.engine, HUMAN).appliedInfluence;
    must(chooseAction(s.engine, HUMAN, `sponsor:${target.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, ambassador.id)); expect(target.zone).toBe("support"); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(14);
    expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), catalogMap().get("fixture.narn.cruiser")!)).toBe("illegal");
  });

  it("initiative-only bonus preserves ordinary ability tie breaking at equal adjusted ratings", () => {
    const s = economySetup("owner:1202"); factionOf(s.engine, NARN).influenceRating = 110; s.sponsor.printedDelta.diplomacy = -100;
    s.engine["calculateInitiative"](); expect(s.engine.state.initiative).toEqual([HUMAN, NARN]);
  });
  it("Melat's capture exception does not bypass a separate timed text suppression", () => {
    const s = economySetup("owner:896"); s.engine["transferControl"](s.subject, NARN, { asLocationCapture: true }); s.subject.textSuppressions = [{ id: "fixture-separate-blank", sourceId: "fixture-source", turn: s.engine.state.turn, generation: s.subject.entryGeneration }];
    expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), economyCard("owner:1197"))).toBe(6);
  });

  it("a discount disappearing changes future quotes without refunding past sponsorship or promotion", () => {
    for (const id of ["owner:896", "owner:1146"]) { const s = probePassiveEconomy(economyCard(id)); const paid = factionOf(s.engine, HUMAN).appliedInfluence; s.subject.zone = "discard"; expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid); }
  });
  it("Surveillance's mark belongs to the faction; foreign marks do not qualify and sponsorship does not purge it", () => {
    const s = economySetup("owner:1202"); expect(s.sponsor.marks.vorlon).toBe(1); s.subject.zone = "hand"; s.sponsor.rotated = false; s.sponsor.marks.vorlon = 0;
    const foreign = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "support"); foreign.marks.vorlon = 1; expect(s.engine["canSponsor"](factionOf(s.engine, HUMAN), s.subject)).toBe(false);
    const own = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support"); own.marks.vorlon = 1; own.neutralized = true; expect(s.engine["canSponsor"](factionOf(s.engine, HUMAN), s.subject)).toBe(true);
  });

  it("a fresh sponsored location entry clears old capture suppression and restores its own passive", () => {
    const s = economySetup("owner:1146"); s.engine["transferControl"](s.subject, NARN, { asLocationCapture: true }); const generation = s.subject.entryGeneration;
    s.engine["removeInstance"](s.subject, "discard"); s.subject.zone = "hand"; s.subject.faceDown = true; s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    // Leaving and entering each advance the generation.
    expect(s.subject.entryGeneration).toBe(generation + 2); expect(s.subject.suppressed).toBe(false); expect(s.subject.capturedFromSeat).toBeNull(); expect(quote(s)).toBe(5);
  });
  it("Surveillance's bonus is applied by the actual Ready-round initiative boundary", () => {
    const s = economySetup("owner:1202"); factionOf(s.engine, NARN).influenceRating = 105; s.engine["beginReady"]();
    expect(s.engine.state.phase).toBe("conflict"); expect(s.engine.state.initiative).toEqual([NARN, HUMAN]); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(100);
  });

});
