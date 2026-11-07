import { describe, expect, it } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { catalogMap } from "@b5/card-catalog";
import type { CardInstance } from "@b5/engine-kernel";
import { printedAftermathBehavior, activeRangers, controlled, effectiveRace, characterMarkCount, leadersForFleet, attachedCards, cardTextBlanked, withProjectionStatCache, conditionalAttachedMarkTotal, currentAbility, greatestPreDamage, preDamageAbility, activeAgendaPolicies, tableEnhancements, effectiveTraits } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, startAction } from "./helpers";

describe("projection-scoped derived values", () => {
  it("shares attachment lookups only within nested read-only queries", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const cards = Object.values(state.instances), host = cards[0], source = cards[1], other = cards[2];
    source.attachedTo = host.id;
    withProjectionStatCache(state, catalog, () => {
      const first = attachedCards(state, host.id);
      expect(first).toContain(source);
      expect(withProjectionStatCache(state, catalog, () => attachedCards(state, host.id))).toBe(first);
      expect(withProjectionStatCache(state, new Map(catalog), () => attachedCards(state, host.id))).not.toBe(first);
      expect(attachedCards(state, host.id)).toBe(first);
    });
    source.attachedTo = other.id;
    expect(attachedCards(state, host.id)).not.toContain(source);
    withProjectionStatCache(state, catalog, () => expect(attachedCards(state, other.id)).toContain(source));
    delete state.instances[source.id];
    expect(attachedCards(state, other.id)).not.toContain(source);
  });

  it("does not include inherited instance properties in unscoped attachment lookups", () => {
    const engine = startAction(), cards = Object.values(engine.state.instances), host = cards[0];
    const inherited = {...cards[1], id: "inherited", attachedTo: host.id};
    engine.state.instances = Object.assign(Object.create({inherited}), engine.state.instances);
    expect(attachedCards(engine.state, host.id)).not.toContain(inherited);
  });

  it("preserves sparse attachment order and nullable lookup semantics", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const [host, attached, missing, nulled] = Object.values(state.instances);
    attached.attachedTo = host.id; Reflect.deleteProperty(missing, "attachedTo"); nulled.attachedTo = null;
    const inherited = {...attached, id: "inherited-attachment"};
    state.instances = Object.assign(Object.create({inherited}), state.instances);
    // The internal blanking lookup also accepts an absent ambassador id.
    const lookup = attachedCards as (state: typeof engine.state, id: string | null | undefined) => CardInstance[];
    const check = () => {
      for (const id of [host.id, "missing-host", undefined, null]) {
        expect(lookup(state, id)).toEqual(Object.values(state.instances).filter(card => card.attachedTo === id));
      }
    };
    check(); withProjectionStatCache(state, catalog, check);
    attached.attachedTo = null; missing.attachedTo = host.id; delete state.instances[nulled.id];
    check(); withProjectionStatCache(state, catalog, check);
  });

  it("keeps aftermath printing names separate and refreshes wrappers between scopes", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const definition = [...catalog.values()].find(card => getBehavior(card.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath)!;
    const original = structuredClone(getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])!);
    const read = (name: string) => printedAftermathBehavior(state, catalog, original, name);
    const before = structuredClone(original);
    withProjectionStatCache(state, catalog, () => {
      const first = read("First Printing");
      expect(first).toBe(read("First Printing"));
      expect(read("Second Printing").aftermath?.negationPrintingName).toBe("Second Printing");
      expect(first.aftermath?.negationPrintingName).toBe("First Printing");
    });
    expect(original).toEqual(before);
    original.aftermath!.hostCannotAct = true;
    withProjectionStatCache(state, catalog, () => expect(read("First Printing").aftermath?.hostCannotAct).toBe(true));
    const standalone = read("First Printing");
    standalone.aftermath!.hostCannotAct = false;
    expect(read("First Printing").aftermath?.hostCannotAct).toBe(true);
  });

  it("refreshes the Rangers policy between read-only scopes", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const host = Object.values(state.instances).find(card => card.zone === "innerCircle")!;
    const definition = [...catalog.values()].find(card => getBehavior(card.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.rangersIsaPolicy)!;
    expect(definition).toBeDefined();
    const source = {...structuredClone(host), id: "rangers-cache-source", definitionId: definition.id, zone: "hand" as CardInstance["zone"], faceDown: false, suppressed: false};
    state.instances[source.id] = source;
    const check = (expected: boolean) => {
      const before = engine.snapshot();
      expect(activeRangers(state, catalog)).toBe(expected);
      withProjectionStatCache(state, catalog, () => {
        expect(activeRangers(state, catalog)).toBe(expected);
        expect(activeRangers(state, catalog)).toBe(expected);
      });
      expect(engine.snapshot()).toEqual(before);
    };
    check(false); source.zone = "support"; check(true);
    source.suppressed = true; check(false);
    source.suppressed = false; source.faceDown = true; check(false);
    source.faceDown = false; check(true); source.zone = "discard"; check(false);
  });

  it("keeps race, marks and controlled queries consistent across read-only scopes", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const host = Object.values(state.instances).find(card => card.zone === "innerCircle" && card.controllerSeat === HUMAN)!;
    const definition = catalog.get(host.definitionId)!;
    const read = () => ({race: effectiveRace(host, definition, state, catalog), marks: characterMarkCount(state, host, "shadow", catalog),
      human: controlled(state, HUMAN).map(card => card.id), inner: controlled(state, HUMAN, "innerCircle").map(card => card.id), narn: controlled(state, NARN).map(card => card.id)});
    const check = () => {
      const before = engine.snapshot(), expected = read();
      withProjectionStatCache(state, catalog, () => {
        expect(read()).toEqual(expected); expect(read()).toEqual(expected);
        controlled(state, HUMAN).reverse().pop();
        controlled(state, HUMAN, "innerCircle").splice(0);
        expect(read()).toEqual(expected);
        const alternate = {...definition, printedRace: "Drakh"};
        expect(effectiveRace(host, alternate, state, catalog)).toBe("Drakh");
        expect(read()).toEqual(expected);
      });
      expect(engine.snapshot()).toEqual(before);
    };
    check();
    host.loyaltyRace = "Narn"; host.marks.shadow = 2; check();
    host.suppressed = true; check();
    host.controllerSeat = NARN; host.entryGeneration += 1; check();
    host.uncontrolledGlobal = true; check();
    host.zone = "hand"; check();
  });

  it("refreshes scoped promotion costs after attachment, suppression and pricing changes", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const host = Object.values(state.instances).find(card => card.zone === "innerCircle" && card.controllerSeat === HUMAN)!;
    const seat = state.factions.find(faction => faction.seatId === HUMAN)!;
    const definition = [...catalog.values()].find(card => getBehavior(card.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.hostPromoteDiscount)!;
    expect(definition).toBeDefined();
    const attachment: CardInstance = {...structuredClone(host), id: "promotion-cache-attachment", definitionId: definition.id, zone: "support", attachedTo: host.id};
    state.instances[attachment.id] = attachment;
    const check = () => {
      const before = engine.snapshot();
      const expected = engine["calculatePromotionCost"](seat, host);
      expect(engine["promotionCost"](seat, host)).toBe(expected);
      expect(engine["promotionCost"](seat, host)).toBe(expected);
      expect(engine.snapshot()).toEqual(before);
    };
    check();
    attachment.neutralized = true; check();
    attachment.neutralized = false; attachment.suppressed = true; check();
    attachment.attachedTo = null; check();
    host.controllerSeat = NARN; check();
    host.sponsorActionMode = "affirm-alliance"; check();
    attachment.zone = "discard"; check();
  });

  it("rebuilds relationship indexes after leadership, attachment and zone changes", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const host = Object.values(state.instances).find(card => card.zone === "innerCircle")!;
    const fleet: CardInstance = {...structuredClone(host), id: "indexed-fleet", zone: "support"};
    const leader: CardInstance = {...structuredClone(host), id: "indexed-leader", leaderOf: fleet.id, additionalLeaderOf: [fleet.id], attachedTo: fleet.id};
    state.instances[fleet.id] = fleet; state.instances[leader.id] = leader;
    const check = () => {
      const before = engine.snapshot();
      const expected = {leaders: leadersForFleet(state, fleet.id), attached: attachedCards(state, fleet.id)};
      withProjectionStatCache(state, catalog, () => {
        for (let i = 0; i < 2; i++) {
          expect(leadersForFleet(state, fleet.id)).toEqual(expected.leaders);
          expect(attachedCards(state, fleet.id)).toEqual(expected.attached);
        }
      });
      expect(engine.snapshot()).toEqual(before);
    };
    expect(leadersForFleet(state, fleet.id)).toEqual([leader]); check();
    leader.leaderOf = null; check();
    leader.additionalLeaderOf = []; leader.attachedTo = null; check();
    leader.additionalLeaderOf = [fleet.id]; check();
    fleet.zone = "discard"; check();
    delete state.instances[leader.id]; check();
  });

  it("matches uncached recipient views after suppression, control, removal and restore", () => {
    const engine = startAction();
    const original = engine.snapshot();
    const host = Object.values(engine.state.instances).find(card => card.zone === "innerCircle")!;
    const check = () => {
      const before = engine.snapshot();
      for (const seat of [HUMAN, NARN, "spectator"]) {
        expect(engine.project(seat)).toEqual(engine["projectView"](seat));
      }
      expect(engine.snapshot()).toEqual(before);
    };
    check();
    host.suppressed = true;
    check();
    host.suppressed = false;
    host.controllerSeat = NARN;
    host.entryGeneration += 1;
    check();
    host.zone = "discard";
    check();
    engine.restore(original);
    check();
  });

  it("refreshes indexed policies and traits after visibility, control, attachment and zone changes", () => {
    const engine = startAction(), catalog = catalogMap(), state = engine.state;
    const host = Object.values(state.instances).find(c => c.zone === "innerCircle")!;
    const agendaDef = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda)!;
    const enhancementDef = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostBoldTraits?.length)!;
    expect(agendaDef).toBeDefined(); expect(enhancementDef).toBeDefined();
    const agenda: CardInstance = {...structuredClone(host), id: "cache-agenda", definitionId: agendaDef.id, zone: "agenda", attachedTo: null};
    const enhancement: CardInstance = {...structuredClone(host), id: "cache-enhancement", definitionId: enhancementDef.id, zone: "support", attachedTo: host.id};
    state.instances[agenda.id] = agenda; state.instances[enhancement.id] = enhancement;
    const read = () => ({agendas: [HUMAN,NARN].map(seat => activeAgendaPolicies(state, seat, catalog)),
      enhancements: tableEnhancements(state, catalog), traits: effectiveTraits(state, host, catalog.get(host.definitionId)!, catalog)});
    const check = () => {
      const before = engine.snapshot(), expected = read();
      withProjectionStatCache(state, catalog, () => {expect(read()).toEqual(expected); expect(read()).toEqual(expected);});
      expect(engine.snapshot()).toEqual(before);
    };
    check();
    agenda.faceDown = true; enhancement.neutralized = true; check();
    agenda.faceDown = false; enhancement.neutralized = false; check();
    agenda.suppressed = true; enhancement.suppressed = true; check();
    agenda.suppressed = false; enhancement.suppressed = false;
    agenda.controllerSeat = NARN; enhancement.attachedTo = null; check();
    agenda.zone = "discard"; enhancement.zone = "discard"; check();
    delete state.instances[agenda.id]; delete state.instances[enhancement.id]; check();
  });

  it("refreshes ability-source indexes after rotation, suppression, controller and definition changes", () => {
    const engine = startAction(), catalog = catalogMap(), state = engine.state;
    const template = Object.values(state.instances).find(c => c.zone === "innerCircle")!;
    const sourceDef = [...catalog.values()].find(d => d.behaviorRefsByRuleset[state.manifest.rulesetId] === "character.minister-virini")!;
    const targetDef = {...catalog.get(template.definitionId)!, id: "cache-centauri-target", printedRace: "Centauri", printedAbilities: {intrigue: 5}, behaviorRefsByRuleset: {}};
    catalog.set(targetDef.id, targetDef);
    const host: CardInstance = {...structuredClone(template), id: "aura-target", definitionId: targetDef.id, zone: "support", continuous: [], normalDamage: 0};
    const source: CardInstance = {...structuredClone(template), id: "aura-source", definitionId: sourceDef.id, zone: "support", rotated: false};
    state.instances[host.id] = host; state.instances[source.id] = source;
    const read = () => withProjectionStatCache(state, catalog, () => {
      const first = currentAbility(state, host, targetDef, "intrigue", catalog);
      expect(currentAbility(state, host, targetDef, "intrigue", catalog)).toBe(first);
      return first;
    });
    expect(read()).toBe(4);
    source.rotated = true; expect(read()).toBe(5);
    source.rotated = false; source.suppressed = true; expect(read()).toBe(5);
    source.suppressed = false; source.controllerSeat = NARN; expect(read()).toBe(4);
    source.zone = "discard"; expect(read()).toBe(5);
    source.zone = "support"; expect(read()).toBe(4);
    source.definitionId = targetDef.id; source.entryGeneration++; expect(read()).toBe(5);
    source.definitionId = sourceDef.id; expect(read()).toBe(4);
    delete state.instances[source.id]; expect(read()).toBe(5);
  });

  it("greatest ability shares only a read scope and refreshes after modifiers and restore", () => {
    const engine = startAction(), catalog = catalogMap();
    const original = engine.snapshot();
    const host = Object.values(engine.state.instances).find(c => c.zone === "innerCircle")!;
    const id = host.id;
    const check = () => {
      const card = engine.state.instances[id], definition = catalog.get(card.definitionId)!;
      const before = engine.snapshot();
      const expected = Math.max(0, ...(["diplomacy","intrigue","psi","military","leadership"] as const).map(ability => preDamageAbility(engine.state, card, definition, ability, catalog)));
      expect(greatestPreDamage(engine.state, card, definition, catalog)).toBe(expected);
      expect(withProjectionStatCache(engine.state, catalog, () => greatestPreDamage(engine.state, card, definition, catalog))).toBe(expected);
      expect(engine.snapshot()).toEqual(before);
    };
    check();
    host.abilityZeroUntilTurn = {diplomacy: engine.state.turn}; check();
    host.normalDamage = 2; check();
    host.suppressed = true; check();
    engine.restore(original); check();
  });

  it("drops completed values between reads, including exceptional and nested scopes", () => {
    const engine = startAction(), catalog = catalogMap();
    const card = Object.values(engine.state.instances).find(card => card.zone === "innerCircle")!;
    const read = () => cardTextBlanked(engine.state, card, catalog);
    expect(withProjectionStatCache(engine.state, catalog, () => {
      expect(read()).toBe(false);
      return withProjectionStatCache(engine.state, catalog, read);
    })).toBe(false);
    card.suppressed = true;
    expect(withProjectionStatCache(engine.state, catalog, read)).toBe(true);
    expect(() => withProjectionStatCache(engine.state, catalog, () => {
      expect(read()).toBe(true);
      throw new Error("projection failed");
    })).toThrow("projection failed");
    card.suppressed = false;
    expect(read()).toBe(false);
    expect(withProjectionStatCache(engine.state, catalog, read)).toBe(false);
  });

  it("recomputes attached blanking when a source is neutralized or leaves play", () => {
    const engine = startAction(), catalog = catalogMap();
    const host = Object.values(engine.state.instances).find(card => card.zone === "innerCircle")!;
    const definition = [...catalog.values()].find(card => card.behaviorRefsByRuleset[engine.state.manifest.rulesetId] === "conflict.forced-impairment")!;
    expect(definition).toBeDefined();
    const source: CardInstance = { ...structuredClone(host), id: "blanking-source", definitionId: definition.id, attachedTo: host.id, zone: "support" };
    engine.state.instances[source.id] = source;
    const check = (expected: boolean) => {
      // Live engine checks use the uncached attachment lookup as well as projection scopes.
      expect(cardTextBlanked(engine.state, host, catalog)).toBe(expected);
      expect(withProjectionStatCache(engine.state, catalog, () => cardTextBlanked(engine.state, host, catalog))).toBe(expected);
      expect(engine.project(HUMAN)).toEqual(engine["projectView"](HUMAN));
    };
    check(true);
    source.neutralized = true;
    check(false);
    source.neutralized = false;
    check(true);
    source.zone = "discard";
    check(false);
    source.zone = "support";
    source.attachedTo = "another-host";
    check(false);
    source.attachedTo = host.id;
    check(true);
    source.suppressed = true;
    check(false);
    source.suppressed = false;
    check(true);
    delete engine.state.instances[source.id];
    check(false);
  });

  it("ends derived-stat scopes before leader suppression, damage, attachment and zone changes", () => {
    const engine=startAction(),catalog=catalogMap(),state=engine.state;
    const host=Object.values(state.instances).find(card=>card.zone==="innerCircle")!;
    const leaderDefinition=[...catalog.values()].find(card=>card.behaviorRefsByRuleset[state.manifest.rulesetId]==="character.natoth-strife")!;
    expect(leaderDefinition).toBeDefined();
    const leader:CardInstance={...structuredClone(host),id:"mark-leader",definitionId:leaderDefinition.id,leaderOf:host.id,zone:"support" as const};
    state.instances[leader.id]=leader;
    const marks=()=>conditionalAttachedMarkTotal(state,host,"strife",catalog);
    expect(marks()).toBe(1);
    leader.suppressed=true;expect(marks()).toBe(0);
    leader.suppressed=false;expect(marks()).toBe(1);
    leader.neutralized=true;expect(marks()).toBe(0);
    leader.neutralized=false;leader.leaderOf=null;expect(marks()).toBe(0);
    leader.leaderOf=host.id;expect(marks()).toBe(1);
    const definition=catalog.get(host.definitionId)!;
    const ability=()=>currentAbility(state,host,definition,"diplomacy",catalog);
    const before=ability();host.normalDamage=1;expect(ability()).toBe(Math.max(0,before-1));
    host.normalDamage=0;expect(ability()).toBe(before);
    host.zone="discard";expect(marks()).toBe(0);
  });
});
