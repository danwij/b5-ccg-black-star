import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, PublicCard, SeatObservation, PublicHealingExport } from "@b5/rules-api";
import { Engine } from "./engine";
import { createMatchState, type CardInstance } from "./model";

export type { PublicHealingExport } from "@b5/rules-api";

/** Trusted exporter: reads authority, but returns only an explicitly enumerated public payload. */
export function exportPublicHealing(engine: Engine, recipient: string, catalog: Map<string, CardDefinition>): PublicHealingExport | undefined {
  const state = engine.state, view = engine.project(recipient);
  if (state.phase !== "action" || state.pending?.chooserSeat !== recipient || state.pending.resume.flow !== "action" ||
      state.attackContext || state.relations.length ||
      state.factions.some(f => f.eliminated || f.designations.length)) return;
  const baseline = createMatchState(state.matchId, state.manifest, state.factions.map(f => ({ seatId: f.seatId, factionId: f.factionId, race: f.race, displayName: f.displayName, designations: [] })), 1);
  const publicOrUnused = new Set(["matchId", "manifest", "version", "status", "turn", "phase", "substep", "initiative", "activeSeat", "cursor", "nextSerial", "sequence", "readyRounds", "instances", "conflicts", "factions", "pending", "events", "receipts", "randomState", "randomLog", "deckOrder", "acknowledged", "decksSubmitted", "openingsSelected", "configFrozen", "preferences", "usedUnique", "everEnteredNames", "changeLog", "lastChanceSequence", "actionOrdinal", "actionChances", "discardOrder", "discardUnknown", "currentArgs", "observedMarkedPlays"]);
  for (const key of Object.keys(state)) {
    if (publicOrUnused.has(key)) continue;
    if (JSON.stringify(state[key as keyof typeof state]) !== JSON.stringify(baseline[key as keyof typeof baseline])) return;
  }
  const factionFields = new Set(["seatId", "factionId", "race", "displayName", "influenceRating", "appliedInfluence", "temporaryInfluence", "ambassadorInstanceId", "conflictDeclared", "printedConflictDeclinedTurn", "openDeclarationsDeclinedTurn", "recaptureDeclinedTurn"]);
  for (const faction of state.factions) {
    const defaults = baseline.factions.find(f => f.seatId === faction.seatId)!;
    if (Object.entries(faction).some(([key,value]) => !factionFields.has(key) && !(key === "directRatingBonusApplied" && value === 0) && JSON.stringify(value) !== JSON.stringify(defaults[key as keyof typeof defaults]))) return;
  }
  // Only a plain target is certified. No effect or continuation is reconstructed by guessing.
  const cards: PublicHealingExport["cards"] = [];
  for (const card of Object.values(state.instances)) {
    const ownRecruit = card.zone === "hand" && card.ownerSeat === recipient && ["character", "fleet"].includes(catalog.get(card.definitionId)?.primaryType ?? "") && !getBehavior(catalog.get(card.definitionId)?.behaviorRefsByRuleset[state.manifest.rulesetId]);
    if (!["support", "innerCircle", "agenda"].includes(card.zone) && !ownRecruit) continue;
    const definition = catalog.get(card.definitionId);
    if (!definition || card.faceDown && !ownRecruit || card.zone === "agenda" || getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId]) && !plainConflictSource(definition, state.manifest.rulesetId, card.id, state.conflicts) ||
        card.neutralized || card.attachedTo || card.leaderOf || !plainModifiers(card, state.instances) ||
        Object.values(card.marks).some(Boolean) || card.suppressed || card.zeroed || card.medicalTreatment || card.combatRestrictions?.length ||
        card.cannotHealUntilTurn === state.turn || card.neutralizedAtTurn === state.turn) return;
    const allowedCardFields = new Set(["id", "definitionId", "ownerSeat", "controllerSeat", "zone", "rotated", "normalDamage", "severeDamage", "entryGeneration", "secretKey", "lastEntryMethod", "faceDown", "printedDelta", "continuous"]);
    if (Object.entries(card).some(([key, value]) => !allowedCardFields.has(key) && value !== null && value !== undefined && value !== false && value !== 0 && value !== "" && !(typeof value === "object" && Object.keys(value).length === 0))) return;
    cards.push({ ref: card.id, definitionId: card.definitionId, owner: card.ownerSeat, controller: card.controllerSeat,
      zone: card.zone as "support" | "innerCircle" | "hand", rotated: card.rotated, normalDamage: card.normalDamage, severeDamage: card.severeDamage, generation:card.entryGeneration,
      printedDelta: Object.fromEntries(Object.entries(card.printedDelta)),
      modifiers: card.continuous.map(mod => ({ sourceRef:mod.sourceId, sourceGeneration:mod.sourceGeneration,
        ability:mod.ability, amount:mod.amount, until:mod.until, createsPsi:mod.createsPsi,
        afterModifiers:mod.afterModifiers, requiresExistingPsi:mod.requiresExistingPsi })) });
  }
  if (cards.some(card => card.modifiers.some(mod => !cards.some(source => source.ref === mod.sourceRef && source.zone !== "hand")))) return;
  const conflicts: NonNullable<PublicHealingExport["conflicts"]> = [];
  const harmless = new Set(["id", "origin", "initiatorSeat", "type", "behaviorId", "status", "rewardMargin", "commitments", "declarationOrder", "cardInstanceId", "declarationSourceGeneration", "declaredTurn", "initiatedTurn", "initiatedType", "isaDeclarationChecked", "warDefenderSeat", "targetFactionSeat", "initiatingCardTraits"]);
  for (const c of state.conflicts) {
    if (!["diplomacy", "intrigue", "military", "psi", "leadership"].includes(c.type) || c.faceDown || c.status !== "initiated" || c.multiSide || c.war ||
        Object.entries(c).some(([key,value]) => !harmless.has(key) && value !== null && value !== undefined && value !== false && value !== 0 && !(typeof value === "object" && Object.keys(value).length === 0))) return;
    const source = c.cardInstanceId ? state.instances[c.cardInstanceId] : undefined;
    if (c.cardInstanceId && (c.origin !== "card" || !source || source.zone !== "support" || source.faceDown || source.controllerSeat !== c.initiatorSeat ||
        !cards.some(card => card.ref === source.id) || c.declarationSourceGeneration !== source.entryGeneration ||
        !plainConflictSource(catalog.get(source.definitionId)!, state.manifest.rulesetId, source.id, [c]))) return;
    const behavior = getBehavior(c.behaviorId)?.conflict;
    if (behavior && Object.entries(behavior).some(([key,value]) => !["conflictType", "onWin", "onLose", "rewardMargin"].includes(key) && value !== null && value !== undefined && value !== false && value !== 0)) return;
    if (c.commitments.some(e => !["support", "oppose"].includes(e.role) || e.sideSeat !== e.seatId || (e.entryGeneration !== undefined && e.entryGeneration !== state.instances[e.instanceId]?.entryGeneration) || Object.entries(e).some(([key,value]) => !["instanceId","seatId","sideSeat","role","sourceAbility","asAbility","entryGeneration"].includes(key) && value !== undefined && value !== false && value !== null && !(Array.isArray(value) && value.length === 0)) || e.sourceAbility !== e.asAbility || !cards.some(card => card.ref === e.instanceId))) return;
    conflicts.push({ id:c.id, type:c.type as import("@b5/rules-api").AbilityName, initiator:c.initiatorSeat, behaviorId:c.behaviorId, requiredMargin:c.rewardMargin, source: source ? { ref:source.id, generation:source.entryGeneration } : undefined, declaredTurn:c.declaredTurn, initiatedTurn:c.initiatedTurn, initiatedType:c.initiatedType, isaDeclarationChecked:c.isaDeclarationChecked, warDefenderSeat:c.warDefenderSeat, targetFactionSeat:c.targetFactionSeat, initiatingCardTraits:c.initiatingCardTraits,
      commitments:c.commitments.map(e=>({ref:e.instanceId,seat:e.seatId,role:e.role as "support"|"oppose",ability:e.asAbility})) });
  }
  const options = view.pending?.decision?.options.filter(o => (o.id.startsWith("sponsor:") && cards.some(c=>c.ref===o.id.slice(8) && c.zone==="hand") && o.sponsorshipQuotes?.length || o.id.startsWith("support:") || o.id.startsWith("oppose:") || o.id.startsWith("heal:") || o.id.startsWith("repair:") && state.instances[o.id.slice(7)].normalDamage <= view.factions.find(f => f.seatId === recipient)!.availableInfluence)).map(o => o.id) ?? [];
  if (!options.length) return;
  return structuredClone({ schema: "b5.public-actions.v4", binding: { recipient, version: view.version, decisionId: view.pending!.decisionId, manifestHash: view.manifest.manifestHash },
    manifest: view.manifest, turn: view.turn, factions: view.factions.map(f => ({ seatId: f.seatId, factionId: f.factionId, race: f.race, displayName: f.displayName,
      influenceRating: f.influenceRating, appliedInfluence: f.appliedInfluence, temporaryInfluence: f.temporaryInfluence, ambassadorInstanceId: state.factions.find(s=>s.seatId===f.seatId)!.ambassadorInstanceId })), cards, conflicts, options,
    unknown: { hands: view.opponentHandCounts, decks: view.deckCounts } });
}

/** Up to two native recovery, recruitment or participation actions. Intervening passes are explicit hypothetical opponent choices. */
export function simulatePublicHealing(packet: PublicHealingExport, option: string, expected: PublicHealingExport["binding"], definitions: Iterable<CardDefinition>, secondOption?: string): { boundary: "after-own-action"; cards: PublicCard[]; conflicts: SeatObservation["conflicts"]; actions: string[]; assumptions: string[] } {
  if (packet.schema !== "b5.public-actions.v4" || Object.keys(expected).some(key => packet.binding[key as keyof typeof expected] !== expected[key as keyof typeof expected])) throw new Error("Stale or incompatible public simulation export.");
  if (!packet.options.includes(option) || !supportedAction(option)) throw new Error("Unsupported simulation action.");
  const catalog = new Map([...definitions].map(d => [d.id, structuredClone(d)]));
  for (const conflict of packet.conflicts ?? []) {
    if (!conflict.source) continue;
    const source = packet.cards.find(card => card.ref === conflict.source!.ref);
    if (!source || source.zone !== "support" || source.generation !== conflict.source.generation || source.controller !== conflict.initiator ||
        !catalog.has(source.definitionId) || !plainConflictSource(catalog.get(source.definitionId)!, packet.manifest.rulesetId, source.ref, [{cardInstanceId:source.ref,behaviorId:conflict.behaviorId}]))
      throw new Error("Invalid public conflict source.");
  }
  for (const card of packet.cards) {
    if (!validAbilityDeltas(card.printedDelta) || card.modifiers.some(mod => {
      const source=packet.cards.find(c=>c.ref===mod.sourceRef);
      return !source || source.zone === "hand" || (mod.sourceGeneration !== undefined && source.generation !== mod.sourceGeneration) ||
        !ABILITIES.includes(mod.ability) || !Number.isFinite(mod.amount) || !["endOfTurn","permanent","whileSourceInPlay","whileSourceRotated"].includes(mod.until);
    })) throw new Error("Unsupported public ability modifier.");
  }
  const engine = new Engine("public-simulation", structuredClone(packet.manifest), packet.factions.map(f => ({ ...f, designations: [] })), 1, { catalog });
  engine.state.turn = packet.turn; engine.state.phase = "action"; engine.state.status = "playing";
  engine.state.activeSeat = packet.binding.recipient; engine.state.initiative = packet.factions.map(f => f.seatId);
  for (const f of packet.factions) Object.assign(engine.state.factions.find(entry => entry.seatId === f.seatId)!, { influenceRating: f.influenceRating, appliedInfluence: f.appliedInfluence, temporaryInfluence: f.temporaryInfluence, ambassadorInstanceId: f.ambassadorInstanceId });
  for (const card of packet.cards) {
    const definition = catalog.get(card.definitionId);
    if (!definition || getBehavior(definition.behaviorRefsByRuleset[packet.manifest.rulesetId]) && !plainConflictSource(definition, packet.manifest.rulesetId, card.ref, (packet.conflicts ?? []).map(c=>({cardInstanceId:c.source?.ref ?? null,behaviorId:c.behaviorId})))) throw new Error("Unsupported simulated card.");
    const instance: CardInstance = { id: card.ref, definitionId: card.definitionId, ownerSeat: card.owner, controllerSeat: card.controller, zone: card.zone,
      rotated: card.rotated, neutralized: false, neutralizedAtTurn: null, normalDamage: card.normalDamage, severeDamage: card.severeDamage,
      marks: {}, entryGeneration: card.generation, secretKey: "simulation-only", faceDown: card.zone === "hand", attachedTo: null, linkedInstanceId: null,
      freeReplaceWithName: null, suppressedBoldTraits: [], leaderOf: null, sustainLeadership: false,
      continuous: card.modifiers.map(mod => ({sourceId:mod.sourceRef,sourceGeneration:mod.sourceGeneration,ability:mod.ability,
        amount:mod.amount,until:mod.until,createsPsi:mod.createsPsi,afterModifiers:mod.afterModifiers,requiresExistingPsi:mod.requiresExistingPsi})),
      printedDelta: {...card.printedDelta}, zeroed: false,
      resolutionDouble: false, chaos: 0, suppressed: false, capturedFromSeat: null, captureMethod: null, controlUntilEotPriorSeat: null,
      suppressionClearedUntilEot: false, suppressedUntilTurn: null, temporaryUntilEndOfTurn: false, dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false, storedInstanceIds: [], storedOnInstanceId: null, lastEntryMethod: "putIntoPlay" };
    engine.state.instances[card.ref] = instance;
  }
  engine.state.conflicts = (packet.conflicts ?? []).map(c => ({ id:c.id, origin:"card", initiatorSeat:c.initiator, type:c.type, behaviorId:c.behaviorId,
    cardInstanceId:c.source?.ref ?? null,declarationSourceGeneration:c.source?.generation,declarationBlankedAtReveal:c.source ? false : undefined,declaredTurn:c.declaredTurn,initiatedTurn:c.initiatedTurn, initiatedType:c.initiatedType, isaDeclarationChecked:c.isaDeclarationChecked, warDefenderSeat:c.warDefenderSeat, targetFactionSeat:c.targetFactionSeat, initiatingCardTraits:c.initiatingCardTraits,revealedCardId:null,faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:c.requiredMargin,multiSide:false,war:false,automaticOpposition:0,
    targetLocationId:null,targetCardId:null,alternateParticipationAbilities:[],participantHalfDamageSeats:[],
    commitments:c.commitments.map(e=>({instanceId:e.ref,seatId:e.seat,sideSeat:e.seat,role:e.role,entryGeneration:engine.state.instances[e.ref].entryGeneration,sourceAbility:e.ability,asAbility:e.ability})),
    won:null,rewardThresholdMet:null,contested:null,support:0,opposition:0,sides:{},declarationOrder:0,immediateAftermaths:[],selectedFilter:null,locationsCapturedIds:[],locationsNeutralizedIds:[] }));
  const assumptions: string[] = [];
  const finishSponsor = () => {
    const pending=engine.state.pending;
    if (pending?.resume.flow === "sponsor-pick" && pending.chooserSeat === packet.binding.recipient) {
      const sponsor = [...(engine.project(packet.binding.recipient).pending?.decision?.options ?? [])].sort((a,b)=>(a.influenceCost ?? Infinity)-(b.influenceCost ?? Infinity) || a.id.localeCompare(b.id))[0];
      if (!sponsor || sponsor.influenceCost === undefined) throw new Error("Unsupported sponsor choice.");
      const r=engine.apply(packet.binding.recipient,{matchId:engine.state.matchId,commandId:"simulation-sponsor",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[sponsor.id]}});
      if(!r.ok) throw new Error("Unsupported sponsorship.");
    }
    for (let i=0; i<packet.factions.length*2; i++) {
      const response=engine.state.pending;
      if(response?.resume.flow !== "response" || !response.options.some(o=>o.id==="decline")) break;
      const result=engine.apply(response.chooserSeat,{matchId:engine.state.matchId,commandId:`simulation-decline-${engine.state.version}`,expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:response.decisionId,optionIds:["decline"]}});
      if(!result.ok) throw new Error("Unsupported response.");
      assumptions.push(`${response.chooserSeat} declines response`);
    }
    if(engine.state.pending?.resume.flow !== "action") throw new Error("Unsupported action continuation.");
  };
  engine.state.pending = { decisionId: "simulation-heal", chooserSeat: packet.binding.recipient, kind: "action", optional: false, visibility: "public",
    prompt: "Simulated healing", publicPrompt: "Simulated healing", options: [{ id: option, label: option }], min: 1, max: 1, resume: { flow: "action" } };
  const result = engine.apply(packet.binding.recipient, { matchId: engine.state.matchId, commandId: "simulate-1", expectedVersion: engine.state.version,
    kind: "submitChoice", args: { decisionId: "simulation-heal", optionIds: [option] } });
  if (!result.ok) throw new Error(result.error?.message ?? "Simulation rejected.");
  finishSponsor();
  if (secondOption) {
    if (!supportedAction(secondOption)) throw new Error("Unsupported second action.");
    for (let step = 0; step < packet.factions.length && engine.state.pending?.chooserSeat !== packet.binding.recipient; step++) {
      const pending = engine.state.pending;
      if (!pending || pending.resume.flow !== "action" || !pending.options.some(o => o.id === "pass")) throw new Error("Unknown opponent transition.");
      const result = engine.apply(pending.chooserSeat, { matchId: engine.state.matchId, commandId: `simulation-pass-${step}`, expectedVersion: engine.state.version,
        kind: "submitChoice", args: { decisionId: pending.decisionId, optionIds: ["pass"] } });
      if (!result.ok) throw new Error("Opponent pass unavailable.");
      assumptions.push(`${pending.chooserSeat} passes`);
    }
    const pending = engine.state.pending;
    if (engine.state.phase !== "action" || engine.state.turn !== packet.turn || !pending || pending.chooserSeat !== packet.binding.recipient || pending.resume.flow !== "action" || !pending.options.some(o => o.id === secondOption)) throw new Error("Second action is unavailable.");
    const result = engine.apply(packet.binding.recipient, { matchId: engine.state.matchId, commandId: "simulate-2", expectedVersion: engine.state.version,
      kind: "submitChoice", args: { decisionId: pending.decisionId, optionIds: [secondOption] } });
    finishSponsor();
    if (!result.ok || engine.state.pending?.resume.flow === "repair-amount" || secondOption.startsWith("repair:") && engine.state.instances[secondOption.slice(7)].normalDamage > 0) throw new Error("Unsupported second-action continuation.");
  }
  return { boundary: "after-own-action", cards: structuredClone(engine.project(packet.binding.recipient).cards), conflicts: structuredClone(engine.project(packet.binding.recipient).conflicts), actions: [option, ...(secondOption ? [secondOption] : [])], assumptions };
}

function supportedAction(id: string) { return ["heal:","repair:","sponsor:","support:","oppose:"].some(prefix=>id.startsWith(prefix)); }


/** Only conflict-only text whose effects run at resolution is safe before that boundary. */
function plainConflictSource(definition: CardDefinition, ruleset: string, ref: string, conflicts: readonly {cardInstanceId: string | null; behaviorId: string}[]): boolean {
  const behavior = getBehavior(definition.behaviorRefsByRuleset[ruleset]);
  return definition.primaryType === "conflict" && !!behavior?.conflict &&
    Object.keys(behavior).every(key => ["id", "conflict"].includes(key)) &&
    Object.entries(behavior.conflict).every(([key,value]) => ["conflictType", "onWin", "onLose", "rewardMargin"].includes(key) || value === null || value === undefined || value === false || value === 0) &&
    conflicts.some(c => c.cardInstanceId === ref && c.behaviorId === behavior.id);
}


const ABILITIES = ["diplomacy", "intrigue", "military", "leadership", "psi"];
function validAbilityDeltas(deltas: CardInstance["printedDelta"]): boolean {
  return Object.entries(deltas).every(([ability,amount]) => ABILITIES.includes(ability) && Number.isFinite(amount));
}

/** Action-backed lifetimes and hidden sources require separate reconstruction handlers. */
function plainModifiers(card: CardInstance, instances: Record<string, CardInstance>): boolean {
  if (!validAbilityDeltas(card.printedDelta)) return false;
  const fields = new Set(["sourceId", "sourceGeneration", "ability", "amount", "until", "createsPsi", "afterModifiers", "requiresExistingPsi"]);
  return card.continuous.every(mod => {
    const source=instances[mod.sourceId];
    return source && !source.faceDown && ["support","innerCircle"].includes(source.zone) &&
      (mod.sourceGeneration === undefined || mod.sourceGeneration === source.entryGeneration) &&
      ABILITIES.includes(mod.ability) && Number.isFinite(mod.amount) &&
      ["endOfTurn","permanent","whileSourceInPlay","whileSourceRotated"].includes(mod.until) &&
      Object.entries(mod).every(([key,value]) => fields.has(key) || value === undefined);
  });
}
