import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import type { CardInstance, ConflictState, FactionState } from "../../engine-kernel/src/model";
import type { AbilityName } from "@b5/rules-api";
import { activeRangers, attachedCards, babylon5Fleet, controlled, faction, hasCharacterTrait, spendable, withProjectionStatCache } from "../../engine-kernel/src/stats";
import { participationSetup, enterParticipation } from "./participation-upgrade-fixtures";
import { injectCard } from "./card-matrix/inject";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";

// Pre-optimization scan implementations: retain an independent ordering/index oracle.
function referencepaidDrawCost(engine: Engine, actor: string): number {
    const seat = faction(engine["state"], actor); let cost = 3;
    for (const source of Object.values(engine["state"].instances)) {
      if (!engine["inPlay"](source) || engine["hostTextBlanked"](source)) continue;
      const effect = engine["behavior"](source)?.enhancement?.paidDrawCost;
      if (effect === "unrest-minus-one") cost += seat.unrest - 1;
      if (effect === "hand-groups-of-four" && engine["factionEnhancementTargets"](source).includes(actor)) cost += Math.floor(engine["hand"](actor).length / 4);
    }
    cost-=engine["activeTurnRules"]("catchup-draw").filter(e=>e.actorSeat===actor && !e.passedSeats.includes(actor) && engine["hand"](actor).length<engine["hand"](e.targetSeat!).length).length;
    return Math.max(0, cost);
  }

function referencefreeCharacterEntryActions(engine: Engine, actor:string):Array<{id:string;label:string;explanation:string}>{
    const seat=engine["state"].factions.find(seat=>seat.seatId===actor);
    if(!seat || engine["state"].status!=="playing" || seat.eliminated || engine["state"].damageCommandContinuation || engine["state"].discardCommandContinuation)return [];
    const actions:Array<{id:string;label:string;explanation:string}>=[];
    for(const source of controlled(engine["state"],actor)){
      const trait=engine["inPlay"](source) && !engine["hostTextBlanked"](source)?engine["behavior"](source)?.character?.freeSponsorPromoteTrait:undefined;
      if(!trait)continue;
      for(const card of controlled(engine["state"],actor)){
        if(!["hand","support"].includes(card.zone) || engine["def"](card).primaryType!=="character" || !hasCharacterTrait(card,engine["def"](card),trait,engine["state"],engine["deps"].catalog))continue;
        // A character already reserved by an announced entry cannot enter a second time.
        const pending=[engine["state"].pending,...(engine["state"].freeCharacterEntries??[]).map(frame=>frame.pending)];
        if(card.sponsorActionMode || card.alternatePrice || card.sponsorshipLocationUse || card.promotionFleetChoice || pending.some(choice=>choice && /^(sponsor|promotion)/.test(String(choice.resume.flow)) && [choice.resume.instanceId,choice.resume.sourceId,choice.resume.subjectId].includes(card.id)))continue;
        const mode=card.zone==="hand"?"sponsor":"promote",definition=engine["def"](card);
        if(mode==="sponsor"?!engine["canSponsor"](faction(engine["state"],actor),card,false,true):card.neutralized || card.rotated || card.neutralizedAtTurn===engine["state"].turn || definition.printedCost===null || definition.undefinedInfluenceCost || engine["promotionRestriction"](card) && !engine["promotionPermission"](card))continue;
        const cost=engine["unrestPlaySurcharge"](actor)+(mode==="sponsor"?engine["shadowCardSurcharge"](faction(engine["state"],actor),definition)+engine["sponsorTextApplication"](definition):0);
        if(spendable(faction(engine["state"],actor))<cost)continue;
        const label=`${mode==="sponsor"?"Sponsor":"Promote"} ${definition.name} for free via ${engine["def"](source).name}${cost?`; ${cost} additional required influence`:""}; no sponsor rotates`;
        actions.push({id:`anytime-free:${mode}:${source.id}:${source.entryGeneration}:${card.id}:${card.entryGeneration}`,label,explanation:label});
      }
    }
    for(const card of controlled(engine["state"],actor,"hand"))if(engine["behavior"](card)?.enhancement?.freeSponsorWithoutRotation && engine["canSponsor"](seat,card,false,true)){
      const cost=engine["unrestPlaySurcharge"](actor)+engine["shadowCardSurcharge"](seat,engine["def"](card))+engine["sponsorTextApplication"](engine["def"](card));if(spendable(seat)<cost)continue;
      if([engine["state"].pending,...(engine["state"].freeCharacterEntries??[]).map(frame=>frame.pending)].some(choice=>choice && /^(sponsor|promotion)/.test(String(choice.resume.flow)) && choice.resume.instanceId===card.id))continue;
      actions.push({id:`anytime-free:sponsor:${card.id}:${card.entryGeneration}:${card.id}:${card.entryGeneration}`,label:`Sponsor ${engine["def"](card).name} for free${cost?`; ${cost} additional required influence`:""}; no character rotates`,explanation:"Immediate optional free sponsorship; all other requirements still apply."});
    }
    return actions;
  }

function referencevictoryCheckBlocked(engine: Engine, seat: FactionState): boolean {
    if(engine["activeTurnRules"]("no-victory-checks").length)return true;
    return Object.values(engine["state"].instances).some(source => engine["inPlay"](source) && !engine["hostTextBlanked"](source) && engine["factionEnhancementTargets"](source).includes(seat.seatId) && engine["behavior"](source)?.enhancement?.requiresConflictWinToCheckVictory) && !engine["state"].conflicts.some(conflict => conflict.status === "resolved" && conflict.initiatorSeat === seat.seatId && conflict.won === true);
  }

function referencestandardVictoryBlocked(engine: Engine, seat: FactionState): boolean {
    if(controlled(engine["state"],seat.seatId,"agenda").some(source=>!source.faceDown && engine["behavior"](source)?.agenda?.major))return true;
    if(controlled(engine["state"],seat.seatId).some(source=>engine["inPlay"](source) && !engine["hostTextBlanked"](source) && engine["behavior"](source)?.character?.blocksStandardVictory))return true;
    return Object.values(engine["state"].instances).some(source => engine["inPlay"](source) && engine["factionEnhancementTargets"](source).includes(seat.seatId) && !engine["hostTextBlanked"](source) &&
      engine["behavior"](source)?.enhancement?.blocksStandardVictoryAtUnrest !== undefined && seat.unrest >= engine["behavior"](source)!.enhancement!.blocksStandardVictoryAtUnrest!);
  }

function referencerangersTransferCandidate(engine: Engine){
    const rangers=activeRangers(engine["state"],engine["deps"].catalog),members=engine["activeIsaMembers"]();
    for(const fleet of Object.values(engine["state"].instances)){
      if(!engine["inPlay"](fleet) || engine["def"](fleet).primaryType!=="fleet" || members.includes(fleet.controllerSeat))continue;
      const discardIfNoRecipient=!engine["hostTextBlanked"](fleet) && Boolean(engine["behavior"](fleet)?.fleet?.requireIsaControllerOrTransferDiscard);
      if(!discardIfNoRecipient && !(rangers && babylon5Fleet(engine["def"](fleet))))continue;
      const targets=members.filter(member=>engine["flagshipControlAllowed"](fleet,member));
      if(targets.length || discardIfNoRecipient)return {fleet,targets};
    }
    return undefined;
  }

function referenceattachedParticipationAbilities(engine: Engine, card: CardInstance, conflict: ConflictState): AbilityName[] {
    return Object.values(engine["state"].instances).flatMap(source => {
      const spec=engine["behavior"](source)?.aftermath;
      const permission = spec?.learnedParticipation && source.aftermathControl?.hostGeneration===card.entryGeneration ? {conflictType:source.aftermathControl.conflictType,ability:source.aftermathControl.ability!} : spec?.hostParticipation;
      return permission && permission.conflictType === conflict.type && source.attachedTo === card.id && engine["inPlay"](source) && !source.neutralized && !engine["hostTextBlanked"](source) ? [permission.ability] : [];
    });
  }
describe("attachment query scope boundaries", () => {
  it("preserves ordered physical attachments across mutations and a rejected command", () => {
    const { engine, host, target, seat } = participationSetup("owner:932");
    const definition = engine["deps"].catalog.get(host.definitionId)!;
    const first = injectCard(engine, seat.seatId, definition);
    const second = injectCard(engine, seat.seatId, definition);
    const omitted = injectCard(engine, seat.seatId, definition);
    const lookup = (key: string | null | undefined) => withProjectionStatCache(engine.state, engine["deps"].catalog, () => {
      const expected = Object.values(engine.state.instances).filter(card => card.attachedTo === key).map(card => card.id);
      // Runtime callers of the shared structural lookup can have an absent host.
      const indexed = () => attachedCards(engine.state, key as string).map(card => card.id);
      expect(indexed()).toEqual(expected);
      expect(indexed()).toEqual(expected);
      return expected;
    });
    second.attachedTo = host.id;
    first.attachedTo = host.id;
    expect(lookup(host.id)).toEqual([first.id, second.id]);
    first.attachedTo = target.id;
    second.attachedTo = null;
    expect(lookup(host.id)).toEqual([]);
    expect(lookup(target.id)).toContain(first.id);
    expect(lookup(null)).toContain(second.id);
    // A removed attachedTo is outside the typed state (the Rust case expects it refused); restored after.
    Reflect.deleteProperty(omitted, "attachedTo");
    expect(lookup(undefined)).toContain(omitted.id);
    expect(lookup(undefined)).not.toContain(second.id);
    omitted.attachedTo = null;
    const prior = engine.state;
    expect(engine.apply(seat.seatId, { matchId: prior.matchId, commandId: "attachment-stale", expectedVersion: prior.version - 1,
      kind: "submitChoice", args: {} })).toMatchObject({ ok: false, error: { code: "stale-version" } });
    expect(engine.state).not.toBe(prior);
    expect(lookup(target.id)).toContain(first.id);
    delete engine.state.instances[first.id];
    expect(lookup(target.id)).not.toContain(first.id);
  });

  it("matches controller-specific and all-controller agenda queries after blanking and control changes", () => {
    const { engine, seat, target } = participationSetup("owner:932");
    const definition = OWNER_POOL.find(card => getBehavior(card.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.agenda?.agendaRoundPolicy === "chosen")!;
    const own = injectCard(engine, seat.seatId, definition, "agenda");
    const rival = injectCard(engine, target.controllerSeat, definition, "agenda");
    const query = (actor?: string) => engine["agendaRoundSources"]("chosen", actor).map(card => card.id);
    expect(query()).toEqual([own.id, rival.id]);
    expect(query(seat.seatId)).toEqual([own.id]);
    expect(query(rival.controllerSeat)).toEqual([rival.id]);
    rival.suppressed = true;
    expect(query()).toEqual([own.id]);
    expect(query(rival.controllerSeat)).toEqual([]);
    rival.suppressed = false;
    rival.controllerSeat = seat.seatId;
    expect(query(seat.seatId)).toEqual([own.id, rival.id]);
    own.zone = "discard";
    expect(query()).toEqual([rival.id]);
  });
  it.each(["paidDrawCost", "freeSponsorPromoteTrait", "requiresConflictWinToCheckVictory", "blocksStandardVictoryAtUnrest", "requireIsaControllerOrTransferDiscard", "learnedParticipation", "hostParticipation"])("preserves scan results after %s source changes", effect => {
    const s = participationSetup("owner:932"); enterParticipation(s);
    const definition = OWNER_POOL.find(def => {
      const behavior = getBehavior(def.behaviorRefsByRuleset[s.engine.state.manifest.rulesetId]);
      return [behavior?.character, behavior?.enhancement, behavior?.fleet, behavior?.aftermath].some(spec => spec && effect in spec);
    });
    expect(definition).toBeDefined();
    const source = injectCard(s.engine, s.seat.seatId, definition!, "support");
    source.attachedTo = s.host.id;
    const aftermath = getBehavior(definition!.behaviorRefsByRuleset[s.engine.state.manifest.rulesetId])?.aftermath;
    if (aftermath?.learnedParticipation) source.aftermathControl = {hostGeneration: s.host.entryGeneration, conflictType: s.conflict.type, ability: "intrigue"};
    if (aftermath?.hostParticipation) s.conflict.type = aftermath.hostParticipation.conflictType;
    if (aftermath?.learnedParticipation || aftermath?.hostParticipation) expect(s.engine["attachedParticipationAbilities"](s.host, s.conflict).length).toBeGreaterThan(0);
    const check = () => {
      const before = s.engine.snapshot();
      for (const seat of s.engine.state.factions) {
        expect(s.engine["paidDrawCost"](seat.seatId)).toEqual(referencepaidDrawCost(s.engine, seat.seatId));
        expect(s.engine["freeCharacterEntryActions"](seat.seatId)).toEqual(referencefreeCharacterEntryActions(s.engine, seat.seatId));
        expect(s.engine["victoryCheckBlocked"](seat)).toEqual(referencevictoryCheckBlocked(s.engine, seat));
        expect(s.engine["standardVictoryBlocked"](seat)).toEqual(referencestandardVictoryBlocked(s.engine, seat));
      }
      expect(s.engine["rangersTransferCandidate"]()).toEqual(referencerangersTransferCandidate(s.engine));
      expect(s.engine["attachedParticipationAbilities"](s.host, s.conflict)).toEqual(referenceattachedParticipationAbilities(s.engine, s.host, s.conflict));
      expect(s.engine.snapshot()).toEqual(before);
    };
    check(); source.suppressed = true; check(); source.suppressed = false;
    source.neutralized = true; check(); source.neutralized = false;
    source.attachedTo = s.target.id; check(); source.attachedTo = s.host.id; check();
    s.host.entryGeneration++; check(); source.controllerSeat = s.target.controllerSeat; check();
    s.seat.unrest = 5; check(); source.zone = "discard"; check(); source.zone = "support"; check();
  });
});
