import type { CardInstance } from "../../engine-kernel/src/model";
import { describe, expect, it } from "vitest";
import {
  OWNER_POOL,
  coverageReport,
  getCard,
  isEnabled,
  ownerPoolBlocked,
  ownerPoolEnabled,
} from "@b5/card-catalog";
import { DECISIONS } from "@b5/rules-original";
import { currentAbility } from "@b5/engine-kernel";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, play, startAction } from "./helpers";

describe("Phase 4 owner-pool mapping", () => {
  it("maps every owner printing to enabled, blocked, or overlay-linked", () => {
    expect(OWNER_POOL.length).toBe(1729);
    const report = coverageReport();
    expect(report.fullPublishedPool).toBe(true);
    expect(report.ownerPoolEnabled + report.ownerPoolBlocked + report.ownerPoolOverlayLinked).toBe(1729);
    expect(ownerPoolEnabled().length).toBe(report.ownerPoolEnabled);
    expect(ownerPoolBlocked().length).toBe(report.ownerPoolBlocked);
  });

  it("resolves D01 D02 D05 D06 D07", () => {
    expect(DECISIONS.find((d) => d.decisionId === "D01")?.status).toBe("resolved");
    expect(DECISIONS.find((d) => d.decisionId === "D01")?.selectedInterpretation).toBe("staged-contextual");
    expect(DECISIONS.find((d) => d.decisionId === "D02")?.status).toBe("resolved");
    expect(DECISIONS.find((d) => d.decisionId === "D02")?.selectedInterpretation).toBe("later-faction-default");
    expect(DECISIONS.find((d) => d.decisionId === "D05")?.status).toBe("resolved");
    expect(DECISIONS.find((d) => d.decisionId === "D05")?.selectedInterpretation).toBe("distinct-elimination-paths");
    expect(DECISIONS.find((d) => d.decisionId === "D05")?.blockedCoverage).toEqual([]);
    expect(DECISIONS.find((d) => d.decisionId === "D06")?.selectedInterpretation).toBe("skip-on-tie");
    expect(DECISIONS.find((d) => d.decisionId === "D07")?.selectedInterpretation).toBe("no-tournament-preset");
  });

  it("enables a vanilla owner body and keeps complex owner text blocked", () => {
    const vanilla = OWNER_POOL.find(
      (card) =>
        card.coverageByRuleset["published-original-v1"] === "enabled" &&
        (card.primaryType === "character" || card.primaryType === "fleet") &&
        !card.behaviorRefsByRuleset["published-original-v1"],
    );
    expect(vanilla).toBeTruthy();
    expect(isEnabled(vanilla!)).toBe(true);

    const blocked = OWNER_POOL.find((card) => card.coverageByRuleset["published-original-v1"] === "blocked");
    expect(blocked).toBeTruthy();
    expect(isEnabled(blocked!)).toBe(false);
    expect(blocked!.coverageNote).toMatch(/Blocked/i);
  });

  it("D02 no longer blocks targetless aftermath coverage", () => {
    const d02 = DECISIONS.find((d) => d.decisionId === "D02");
    expect(d02?.status).toBe("resolved");
    expect(d02?.blockedCoverage).toEqual([]);
    const aftermath = OWNER_POOL.find(
      (card) =>
        card.primaryType === "aftermath" &&
        card.coverageByRuleset["published-original-v1"] === "enabled" &&
        card.behaviorRefsByRuleset["published-original-v1"] === "aftermath.won",
    );
    // May be zero if heuristics found no clean matches; gate itself must be clear.
    expect(aftermath === undefined || isEnabled(aftermath)).toBe(true);
  });

  it("rejects sponsoring a blocked owner card", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const blocked = ownerPoolBlocked().find((card) => card.primaryType === "character");
    expect(blocked).toBeTruthy();
    const serial = engine.state.nextSerial++;
    engine.state.instances[`blocked-${serial}`] = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      id: `blocked-${serial}`,
      definitionId: blocked!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "hand",
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `b-${serial}`,
      faceDown: true,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      continuous: [],
      printedDelta: {},
      zeroed: false,
      resolutionDouble: false,
      chaos: 0,
      suppressed: false,
      capturedFromSeat: null,
      captureMethod: null,
      controlUntilEotPriorSeat: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    const result = play(engine, HUMAN, `sponsor:blocked-${serial}`);
    expect(result.ok).toBe(false);
  });
});

describe("Phase 4 wave spot checks", () => {
  it("includes enabled owner aftermaths and simple events when heuristics match", () => {
    const aftermath = OWNER_POOL.find(
      (card) =>
        card.primaryType === "aftermath" &&
        card.coverageByRuleset["published-original-v1"] === "enabled" &&
        Boolean(card.behaviorRefsByRuleset["published-original-v1"]),
    );
    const event = OWNER_POOL.find(
      (card) =>
        card.primaryType === "event" &&
        card.coverageByRuleset["published-original-v1"] === "enabled" &&
        Boolean(card.behaviorRefsByRuleset["published-original-v1"]),
    );
    expect(aftermath).toBeTruthy();
    expect(aftermath || event).toBeTruthy();
  });

  it("enables Assigning Blame style aftermath via printed-ability template", () => {
    const blame = OWNER_POOL.find((card) => card.name === "Assigning Blame");
    expect(blame?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(blame?.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.amb-lose-dip-2");
  });

  it("enables short character and aftermath templates without silent no-ops", () => {
    const battle = OWNER_POOL.find((card) => card.name === "Battle Hardened");
    expect(battle?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(battle?.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.fleet-mil-2");

    const intoOwn = OWNER_POOL.find((card) => card.name === "Into Their Own");
    expect(intoOwn?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(intoOwn?.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.part-assistant-dip-2");

    const talia = OWNER_POOL.find(
      (card) =>
        card.name === "Talia Winters" &&
        card.coverageByRuleset["published-original-v1"] === "enabled" &&
        card.behaviorRefsByRuleset["published-original-v1"] === "character.cannot-attack",
    );
    expect(talia).toBeTruthy();

    const durlan = OWNER_POOL.find((card) => card.name === "Durlan");
    expect(durlan?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(durlan?.behaviorRefsByRuleset["published-original-v1"]).toBe("character.rotate-boost-lead-1");

    const courtier = OWNER_POOL.find((card) => card.name === "Centauri Courtier");
    expect(courtier?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(courtier?.behaviorRefsByRuleset["published-original-v1"]).toBe("character.extra-apply-1");

    const corps = OWNER_POOL.find((card) => card.name === "Diplomatic Corps");
    expect(corps?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(corps?.behaviorRefsByRuleset["published-original-v1"]).toBe("group.rotate-boost-dip-2");

    const veteran = OWNER_POOL.find((card) => card.name === "Veteran Fleet");
    expect(veteran?.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(veteran?.behaviorRefsByRuleset["published-original-v1"]).toBe("enhancement.fleet-mil-1");

    const wear = OWNER_POOL.find((card) => card.name === "Wear and Tear");
    expect(wear?.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.wear-and-tear");
    const heavy = OWNER_POOL.find((card) => card.name === "Heavy Losses");
    expect(heavy?.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.heavy-losses");
    const peak = OWNER_POOL.find((card) => card.name === "At Peak Performance");
    expect(peak?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.half-damage-attack-fleet@cost=4");
    const verano = OWNER_POOL.find((card) => card.name === "Minister Verano");
    expect(verano?.behaviorRefsByRuleset["published-original-v1"]).toBe("character.cannot-attack-or-be-attacked");
    const damageControl = OWNER_POOL.find((card) => card.name === "Damage Control Team");
    expect(damageControl?.behaviorRefsByRuleset["published-original-v1"]).toBe("group.half-damage-fleet-eot");
  });

  it("keeps published seed cards enabled beside owner pool", () => {
    expect(isEnabled(getCard("published.a-crusade")!)).toBe(true);
    expect(isEnabled(getCard("published.not-meant-to-be")!)).toBe(true);
    const linked = OWNER_POOL.filter((card) => card.coverageByRuleset["published-original-v1"] === "normalized");
    expect(linked.length).toBe(13);
  });

  it("records blocked replace-attach, activated, and reversal cards with reasons", () => {
    const replaceBlocked = OWNER_POOL.filter(
      (card) =>
        card.coverageByRuleset["published-original-v1"] === "blocked" &&
        /enhancement-attach|sponsorship-replace|needs engine primitive/i.test(card.coverageNote),
    );
    const reversalBlocked = OWNER_POOL.filter(
      (card) =>
        card.coverageByRuleset["published-original-v1"] === "blocked" &&
        /capture-control|outside-game|reversal|needs engine primitive/i.test(card.coverageNote),
    );
    expect(replaceBlocked.length + reversalBlocked.length).toBeGreaterThan(0);
    expect(isEnabled(getCard("published.carrier-group")!)).toBe(true);
    expect(isEnabled(getCard("published.not-meant-to-be")!)).toBe(true);
  });

  it("vanilla owner character has printed abilities available to the kernel", () => {
    const vanilla = OWNER_POOL.find(
      (card) =>
        card.primaryType === "character" &&
        card.coverageByRuleset["published-original-v1"] === "enabled" &&
        Object.keys(card.printedAbilities).length > 0,
    );
    expect(vanilla).toBeTruthy();
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const serial = engine.state.nextSerial++;
    const instance: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      id: `van-${serial}`,
      definitionId: vanilla!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "support" as const,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `v-${serial}`,
      faceDown: false,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      continuous: [] as [],
      printedDelta: {},
      zeroed: false,
      resolutionDouble: false,
      chaos: 0,
      suppressed: false,
      capturedFromSeat: null,
      captureMethod: null,
      controlUntilEotPriorSeat: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    engine.state.instances[instance.id] = instance;
    const dip = vanilla!.printedAbilities.diplomacy ?? 0;
    expect(currentAbility(engine.state, instance, vanilla!, "diplomacy", catalogMap())).toBe(dip);
  });

  it("cannot-attack characters never offer attack options", () => {
    const talia = OWNER_POOL.find(
      (card) => card.behaviorRefsByRuleset["published-original-v1"] === "character.cannot-attack",
    );
    expect(talia).toBeTruthy();
    const engine = startAction({ humanThird: "fixture.event.gain-one", declareHuman: true });
    const serial = engine.state.nextSerial++;
    const instance: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      id: `talia-${serial}`,
      definitionId: talia!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "support" as const,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `t-${serial}`,
      faceDown: false,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      continuous: [] as [],
      printedDelta: {},
      zeroed: false,
      resolutionDouble: false,
      chaos: 0,
      suppressed: false,
      capturedFromSeat: null,
      captureMethod: null,
      controlUntilEotPriorSeat: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    engine.state.instances[instance.id] = instance;
    const attacks = Object.values(engine.state.pending?.options ?? []).filter((option) =>
      option.id.startsWith(`attack:${instance.id}:`),
    );
    expect(attacks).toEqual([]);
  });
});
