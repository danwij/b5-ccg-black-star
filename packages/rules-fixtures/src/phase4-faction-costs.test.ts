import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { costSetup, costCard, factionCostIds, defaultPurchase, sponsorCost, promotionCost, probeFactionCost, war } from "./faction-cost-fixtures";

describe("faction cost enhancements / R1 Enhancements, Fractions, Sponsoring and Promoting", () => {
  for (const id of factionCostIds) {
    it(`${id}: full command path and live cost`, () => { probeFactionCost(costCard(id)); });
    it(`${id}: rejects unaffordable purchase without rotation or payment`, () => {
      const s = costSetup(id); factionOf(s.engine, HUMAN).unrest = 3; war(s.engine);
      s.sponsor.rotated = false; const body = defaultPurchase(id); const card = injectCard(s.engine, HUMAN, body, "hand");
      const cost = sponsorCost(s.engine, HUMAN, body) as number;
      factionOf(s.engine, HUMAN).influenceRating = cost - 1; factionOf(s.engine, HUMAN).appliedInfluence = 0;
      expect(chooseAction(s.engine, HUMAN, `sponsor:${card.id}`).ok).toBe(false);
      expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);
      expect(s.engine.state.instances[card.id].zone).toBe("hand"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    });
    it(`${id}: source blanking/departure stop effect; rotation and neutralization do not blank text`, () => {
      const s = costSetup(id); const e = s.engine; factionOf(e, HUMAN).unrest = 3; war(e);
      e.state.instances[factionOf(e, HUMAN).ambassadorInstanceId!].marks = { shadow: 2 };
      const body = defaultPurchase(id); const active = sponsorCost(e, HUMAN, body);
      s.subject.rotated = true; s.subject.neutralized = true; expect(sponsorCost(e, HUMAN, body)).toBe(active);
      s.subject.suppressed = true; const base = sponsorCost(e, HUMAN, body); expect(base).not.toBe(active);
      s.subject.suppressed = false; s.subject.zone = "discard"; expect(sponsorCost(e, HUMAN, body)).toBe(base);
    });
    it(`${id}: snapshot preserves target and cost, and restores departed source`, () => {
      const s = costSetup(id); factionOf(s.engine, HUMAN).unrest = 3; war(s.engine);
      const body = defaultPurchase(id); const before = sponsorCost(s.engine, HUMAN, body); const snap = s.engine.snapshot();
      s.subject.zone = "discard"; s.engine.restore(snap); expect(sponsorCost(s.engine, HUMAN, body)).toBe(before);
      expect(s.engine.state.instances[s.subject.id].enhancedFactionSeat).toBe(id === "owner:1226" ? undefined : HUMAN);
    });
  }
  for (const id of factionCostIds.filter(id => id !== "owner:1226")) {
    it(`${id}: target selection survives snapshot, rejects eliminated seat, can enhance an opponent`, () => {
      const s = costSetup(id, NARN, false); expect(s.engine.state.pending?.resume.flow).toBe("enhance-faction");
      const snap = s.engine.snapshot(); factionOf(s.engine, NARN).eliminated = true;
      expect(play(s.engine, HUMAN, NARN).ok).toBe(false); s.engine.restore(snap); must(play(s.engine, HUMAN, NARN));
      expect(s.engine.state.instances[s.subject.id].enhancedFactionSeat).toBe(NARN);
      factionOf(s.engine, HUMAN).unrest = 3; factionOf(s.engine, NARN).unrest = 3; war(s.engine);
      const body = defaultPurchase(id); const human = sponsorCost(s.engine, HUMAN, body);
      s.engine.state.instances[s.subject.id].suppressed = true; expect(sponsorCost(s.engine, HUMAN, body)).toBe(human);
    });
    it(`${id}: no duplicate on same faction, different faction remains a legal choice`, () => {
      const s = costSetup(id); s.sponsor.rotated = false; const copy = injectCard(s.engine, HUMAN, costCard(id), "hand");
      must(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`));
      if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
      // The only remaining legal faction is selected automatically by the choice engine.
      expect(s.engine.state.instances[copy.id].enhancedFactionSeat).toBe(NARN);
      s.engine.state.instances[s.sponsor.id].rotated = false;
      const third = injectCard(s.engine, HUMAN, costCard(id), "hand");
      expect(chooseAction(s.engine, HUMAN, `sponsor:${third.id}`).ok).toBe(false);
    });
  }
  it("Reluctant Allies: global uniqueness includes blanked copy; another controller still pays its own marks", () => {
    const s = costSetup("owner:1226"); s.sponsor.rotated = false; s.subject.suppressed = true;
    const copy = injectCard(s.engine, HUMAN, costCard("owner:1226"), "hand");
    expect(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = false;
    const body = costCard("owner:937"); const base = sponsorCost(s.engine, NARN, body);
    s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!].marks = { vorlon: 3 };
    expect(sponsorCost(s.engine, NARN, body)).toBe((base as number) + 3);
    expect(sponsorCost(s.engine, HUMAN, body)).toBe(body.printedCost);
  });
  it("Reluctant Allies: printed marks count, purged printed marks and departed cards do not", () => {
    const s = costSetup("owner:1226"); const peer = injectCard(s.engine, HUMAN, costCard("owner:1693"), "support");
    peer.marks = {}; const body = costCard("owner:937");
    expect(sponsorCost(s.engine, HUMAN, body)).toBe((body.printedCost ?? 0) + 1);
    peer.purgedPrintedMarks = { shadow: 1 }; expect(sponsorCost(s.engine, HUMAN, body)).toBe(body.printedCost);
    peer.marks.shadow = 2; expect(sponsorCost(s.engine, HUMAN, body)).toBe((body.printedCost ?? 0) + 2);
    peer.zone = "discard"; expect(sponsorCost(s.engine, HUMAN, body)).toBe(body.printedCost);
  });
  it("Low Morale / Uncertain Followers: live threshold at 2 versus 3; only Uncertain Followers affects promotion", () => {
    for (const id of ["owner:838", "owner:1576"]) {
      const s = costSetup(id); const body = defaultPurchase(id); factionOf(s.engine, HUMAN).unrest = 2;
      const base = sponsorCost(s.engine, HUMAN, body) as number; factionOf(s.engine, HUMAN).unrest = 3;
      expect(sponsorCost(s.engine, HUMAN, body)).toBe(base + 1);
      const char = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
      const promoted = promotionCost(s.engine, HUMAN, char); s.subject.suppressed = true;
      expect(promoted - promotionCost(s.engine, HUMAN, char)).toBe(id === "owner:1576" ? 1 : 0);
    }
  });
  it("Uncertain Followers: actual promotion pays live surcharge and rejects stale affordability", () => {
    const s = costSetup("owner:1576"); const char = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    factionOf(s.engine, HUMAN).unrest = 3; s.sponsor.rotated = false; const cost = promotionCost(s.engine, HUMAN, char);
    const before = factionOf(s.engine, HUMAN).appliedInfluence; must(chooseAction(s.engine, HUMAN, `promote:${char.id}`));
    if (s.engine.state.pending?.resume.flow === "promote-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.instances[char.id].zone).toBe("innerCircle"); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(cost);
  });
  it("Draft: at war only, Leadership cutoff 1/2, racial multiplier before discount, no promotion discount", () => {
    const s = costSetup("owner:404"); const body = catalogMap().get("fixture.narn.diplomat")!;
    const base = sponsorCost(s.engine, HUMAN, body); war(s.engine);
    expect(sponsorCost(s.engine, HUMAN, body)).toBe((base as number) - ((body.printedAbilities.leadership ?? 0) >= 2 ? 1 : 0));
    const char = injectCard(s.engine, HUMAN, body, "support"); const cost = promotionCost(s.engine, HUMAN, char);
    s.subject.suppressed = true; expect(promotionCost(s.engine, HUMAN, char)).toBe(cost);
    const fleet = defaultPurchase("owner:404"); s.subject.suppressed = false; const discounted = sponsorCost(s.engine, HUMAN, fleet) as number;
    s.engine.state.relations = []; expect(sponsorCost(s.engine, HUMAN, fleet)).toBe(discounted + 1);
  });
  it("Growing Skepticism: own-race groups only; changes with unrest instead of snapshotting", () => {
    const s = costSetup("owner:607"); const own = costCard("owner:1382"); factionOf(s.engine, HUMAN).unrest = 1;
    expect(sponsorCost(s.engine, HUMAN, own)).toBe((own.printedCost ?? 0) + 1); factionOf(s.engine, HUMAN).unrest = 5;
    expect(sponsorCost(s.engine, HUMAN, own)).toBe((own.printedCost ?? 0) + 5);
    expect(sponsorCost(s.engine, HUMAN, costCard("owner:937"))).toBe(costCard("owner:937").printedCost);
  });
  it("Draft: Leadership one gets no discount; two does, after foreign-race doubling", () => {
    const s = costSetup("owner:404"); war(s.engine);
    expect(sponsorCost(s.engine, HUMAN, costCard("owner:840"))).toBe(4);
    expect(sponsorCost(s.engine, HUMAN, costCard("owner:661"))).toBe(2);
    expect(sponsorCost(s.engine, HUMAN, costCard("owner:215"))).toBe("illegal");
    expect(sponsorCost(s.engine, HUMAN, { ...costCard("owner:215"), raceRestricted: false })).toBe(5);
  });
  it("Draft and Low Morale: opposing modifiers combine before zero floor, and do not refund previous costs", () => {
    const s = costSetup("owner:404"); war(s.engine); factionOf(s.engine, HUMAN).unrest = 3;
    const low = injectCard(s.engine, NARN, costCard("owner:838"), "support"); low.enhancedFactionSeat = HUMAN;
    const body = defaultPurchase("owner:404"); expect(sponsorCost(s.engine, HUMAN, body)).toBe(body.printedCost);
    low.zone = "discard"; expect(sponsorCost(s.engine, HUMAN, body)).toBe((body.printedCost ?? 0) - 1);
    s.sponsor.rotated = false; const card = injectCard(s.engine, HUMAN, body, "hand");
    must(chooseAction(s.engine, HUMAN, `sponsor:${card.id}`)); const paid = factionOf(s.engine, HUMAN).appliedInfluence;
    s.subject.zone = "discard"; expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid);
  });
  it("Uncertain Followers: serialized sponsor selection rechecks unrest and affordability before payment", () => {
    const s = costSetup("owner:1576"); factionOf(s.engine, HUMAN).unrest = 2; s.sponsor.rotated = false;
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    const body = costCard("owner:661"); const card = injectCard(s.engine, HUMAN, body, "hand");
    factionOf(s.engine, HUMAN).influenceRating = body.printedCost!; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    must(chooseAction(s.engine, HUMAN, `sponsor:${card.id}`)); expect(s.engine.state.pending?.resume.flow).toBe("sponsor-pick");
    const snap = s.engine.snapshot(); factionOf(s.engine, HUMAN).unrest = 3;
    expect(play(s.engine, HUMAN, s.sponsor.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.engine.state.instances[card.id].zone).toBe("hand");
    s.engine.restore(snap); factionOf(s.engine, HUMAN).unrest = 3; factionOf(s.engine, HUMAN).influenceRating += 1;
    must(play(s.engine, HUMAN, s.sponsor.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(body.printedCost! + 1);
  });
  it("Uncertain Followers: promotion selection rechecks the live unrest surcharge", () => {
    const s = costSetup("owner:1576"); factionOf(s.engine, HUMAN).unrest = 2; s.sponsor.rotated = false;
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    const card = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    const cost = promotionCost(s.engine, HUMAN, card); factionOf(s.engine, HUMAN).influenceRating = cost; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    must(chooseAction(s.engine, HUMAN, `promote:${card.id}`)); expect(s.engine.state.pending?.resume.flow).toBe("sponsor-pick");
    factionOf(s.engine, HUMAN).unrest = 3; expect(play(s.engine, HUMAN, s.sponsor.id).ok).toBe(false);
    expect(s.engine.state.instances[card.id].zone).toBe("support"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Low Morale: temporary sponsorship discount offsets surcharge at payment, without altering base preview", () => {
    const s = costSetup("owner:838"); factionOf(s.engine, HUMAN).unrest = 3; s.sponsor.rotated = false;
    const body = defaultPurchase("owner:838"); const card = injectCard(s.engine, HUMAN, body, "hand");
    const cost = sponsorCost(s.engine, HUMAN, body) as number;
    factionOf(s.engine, HUMAN).sponsorDiscount = 2; const before = factionOf(s.engine, HUMAN).appliedInfluence;
    must(chooseAction(s.engine, HUMAN, `sponsor:${card.id}`)); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(Math.max(0, cost - 2));
  });
  it("Faction target is independent of controller and visible in opponent observations", () => {
    const s = costSetup("owner:838", NARN); factionOf(s.engine, HUMAN).unrest = 3; factionOf(s.engine, NARN).unrest = 3;
    const body = catalogMap().get("fixture.narn.cruiser")!; const active = sponsorCost(s.engine, NARN, body);
    s.subject.controllerSeat = NARN; expect(sponsorCost(s.engine, NARN, body)).toBe(active);
    const publicCard = s.engine.project(HUMAN).cards.find(c => c.viewRef === s.subject.id);
    expect(publicCard?.enhancedFactionSeat).toBe(NARN);
  });

  it("War College and Uncertain Followers: combine all additive costs before the zero floor", () => {
    const s = costSetup("owner:1576"); factionOf(s.engine, HUMAN).unrest = 3;
    injectCard(s.engine, HUMAN, costCard("owner:1651"), "support");
    const body = { ...costCard("owner:661"), printedCost: 1 };
    expect(sponsorCost(s.engine, HUMAN, body)).toBe(0); // 1 - 2 + 1, not floor(1 - 2) + 1
    expect(sponsorCost(s.engine, HUMAN, costCard("owner:661"))).toBe(2);
  });

});
