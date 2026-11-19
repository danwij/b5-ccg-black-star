import { WORLD_FIELDS, FACTION_SCALARS, exportPublicWorld, restorePublicWorld, publicWorldProblem } from "./public-world-state";
import { getBehavior } from "@b5/card-behaviors";
import {exportMonitoredPublicSnapshot,hydrateMonitoredPublicSnapshot} from "./monitored-public-state";
import type { CardDefinition, PublicCard, SeatObservation, PublicHealingExport } from "@b5/rules-api";
import { Engine } from "./engine";
import { createMatchState, type CardInstance } from "./model";

export type { PublicHealingExport } from "@b5/rules-api";

/** Trusted exporter: reads authority, but returns only an explicitly enumerated public payload. */
export function exportPublicHealing(engine: Engine, recipient: string, catalog: Map<string, CardDefinition>, issues?: string[]): PublicHealingExport | undefined {
  const reject=(reason:string)=>{issues?.push(reason);return undefined;};
  const state = engine.state, view = engine.project(recipient);
  // A committed event target/role plan is an operative private continuation,
  // including when its source card is outside the public in-play card list.
  if(Object.values(state.instances).some(card=>card.directedEventPlan!==undefined))return reject("Active private directed-event continuation.");
  if(state.sponsoredCardHistory?.some(h=>!["character","fleet"].includes(catalog.get(h.definitionId)?.primaryType??"")))return reject("Unsupported sponsorship history visibility.");
  const worldProblem=publicWorldProblem(state);
  if(worldProblem)return reject(`Unreconstructed public section: ${worldProblem}.`);
  // Drawing from an unknown deck is outside this action-only simulation boundary.
  if (state.turnRules?.some(rule=>rule.kind==="catchup-draw")) return reject("Unknown draw transition: catchup-draw.");
  if (state.phase !== "action" || state.pending?.chooserSeat !== recipient || state.pending.resume.flow !== "action" ||
      state.attackContext) return reject("Unsupported public state or dependency.");
  const baseline = createMatchState(state.matchId, state.manifest, state.factions.map(f => ({ seatId: f.seatId, factionId: f.factionId, race: f.race, displayName: f.displayName, designations: [...f.designations] })), 1);
  // Taunts-only sponsorship receipts are irrelevant here: this sandbox certifies
  // plain recruitment/recovery/participation and never exports event-play commands.
  const publicOrUnused = new Set(["matchId", "manifest", "version", "status", "turn", "phase", "substep", "initiative", "activeSeat", "cursor", "nextSerial", "triggerSerial", "sequence", "readyRounds", "instances", "conflicts", "factions", "pending", "events", "receipts", "randomState", "randomLog", "deckOrder", "acknowledged", "submittedDeckLists", "decksSubmitted", "openingsSelected", "configFrozen", "preferences", "usedUnique", "everEnteredNames", "changeLog", "lastChanceSequence", "actionOrdinal", "actionChances", "discardOrder", "discardUnknown", "currentArgs", "observedMarkedPlays", "sourceActions", "ongoingSponsorships", ...WORLD_FIELDS]);
  for (const key of Object.keys(state)) {
    if (publicOrUnused.has(key)) continue;
    // These exact provenance sections are checked against certified public
    // sources below. They are never included in the reconstruction payload.
    if (["nativeCharacterActions", "nativeCharacterRotations", "paymentReceipts", "monitoredDeals", "monitoredNegotiationRevision", "monitoredOpening", "monitoredPenaltyEffects", "monitoredBreach", "monitoredFulfillment", "monitoredSeen", "monitoredPsi"].includes(key)) continue;
    // Completed response cursors are overwritten when the next response window opens.
    if (["responseIndex","responseQueue"].includes(key) && state.responseIndex >= state.responseQueue.length) continue;
    if (JSON.stringify(state[key as keyof typeof state]) !== JSON.stringify(baseline[key as keyof typeof baseline])) return reject(`Unreconstructed match field: ${key}.`);
  }
  const factionFields = new Set(["seatId", "factionId", "race", "displayName", "influenceRating", "appliedInfluence", "temporaryInfluence", "ambassadorInstanceId", "conflictDeclared", "printedConflictDeclinedTurn", "openDeclarationsDeclinedTurn", "recaptureDeclinedTurn", "healRotations", "assistantDiscounts", "beginningTurnRating", "designations", ...FACTION_SCALARS]);
  for (const faction of state.factions) {
    const defaults = baseline.factions.find(f => f.seatId === faction.seatId)!;
    const missing=Object.entries(faction).find(([key,value]) => !factionFields.has(key) && !(key==="continuityApplication"&&faction.continuityApplication?.limit===undefined) && !(key === "directRatingBonusApplied" && value === 0) && JSON.stringify(value) !== JSON.stringify(defaults[key as keyof typeof defaults]));
    if (missing) return reject(`Unreconstructed faction field: ${missing[0]}.`);
  }
  // Only a plain target is certified. No effect or continuation is reconstructed by guessing.
  const cards: PublicHealingExport["cards"] = [];
  for (const card of Object.values(state.instances)) {
    const ownRecruit = card.zone === "hand" && card.ownerSeat === recipient && ["character", "fleet"].includes(catalog.get(card.definitionId)?.primaryType ?? "") && !getBehavior(catalog.get(card.definitionId)?.behaviorRefsByRuleset[state.manifest.rulesetId]);
    if (!["support", "innerCircle", "agenda"].includes(card.zone) && !ownRecruit) continue;
    const definition = catalog.get(card.definitionId);
    if (!definition || card.faceDown && !ownRecruit || (card.zone === "agenda" && !plainAgenda(definition, state.manifest.rulesetId)) || getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId]) && !plainConflictSource(definition, state.manifest.rulesetId, card.id, state.conflicts) && !plainAttachment(definition, state.manifest.rulesetId) && !plainAgenda(definition, state.manifest.rulesetId) ||
        (card.attachedTo && !plainAttachment(definition, state.manifest.rulesetId)) || !plainModifiers(card, state.instances) ||
         card.medicalTreatment || card.combatRestrictions?.length) return reject("Unsupported public state or dependency.");
    const allowedCardFields = new Set(["id", "definitionId", "ownerSeat", "controllerSeat", "zone", "rotated", "normalDamage", "severeDamage", "entryGeneration", "secretKey", "lastEntryMethod", "sponsoredAtTurn", "sponsoredBySeat", "rotationPurpose", "faceDown", "printedDelta", "continuous", "attachedTo", "leaderOf", "additionalLeaderOf", "sustainLeadership", "rotationSequence", "marks", "neutralized", "neutralizedAtTurn", "neutralizedAtGeneration", "suppressed", "zeroed", "suppressedUntilTurn", "suppressionClearedUntilEot", "cannotHealUntilTurn", "normalDamageRemovedThisTurn", "suppressedBoldTraits", "sustainedAbility"]);
    const missing=Object.entries(card).find(([key, value]) => !allowedCardFields.has(key) && value !== null && value !== undefined && value !== false && value !== 0 && value !== "" && !(typeof value === "object" && Object.keys(value).length === 0));
    if (missing) return reject(`Unreconstructed public card field: ${missing[0]}.`);
    if(!validBoost(card.sustainedAbility))return reject("Unsupported sustained ability record.");
    cards.push({ ref: card.id, definitionId: card.definitionId, owner: card.ownerSeat, controller: card.controllerSeat,
      zone: card.zone as "support" | "innerCircle" | "hand" | "agenda", rotated: card.rotated, lastEntryMethod:card.lastEntryMethod,sponsoredAtTurn:card.sponsoredAtTurn,sponsoredBySeat:card.sponsoredBySeat, rotationPurpose:card.rotationPurpose?{turn:card.rotationPurpose.turn,action:card.rotationPurpose.action}:undefined, normalDamage: card.normalDamage, severeDamage: card.severeDamage, generation:card.entryGeneration, marks:{...card.marks},neutralized:card.neutralized,neutralizedAtTurn:card.neutralizedAtTurn,neutralizedAtGeneration:card.neutralizedAtGeneration, rotationSequence:card.rotationSequence, leaderOf:card.leaderOf, additionalLeaderOf:card.additionalLeaderOf, sustainLeadership:card.sustainLeadership,
      sustainedAbility:cloneBoost(card.sustainedAbility),
      status:{suppressed:card.suppressed,zeroed:card.zeroed,suppressedUntilTurn:card.suppressedUntilTurn,suppressionClearedUntilEot:card.suppressionClearedUntilEot,cannotHealUntilTurn:card.cannotHealUntilTurn,normalDamageRemovedThisTurn:card.normalDamageRemovedThisTurn,suppressedBoldTraits:[...card.suppressedBoldTraits]},
      attachment: card.attachedTo ? {hostRef:card.attachedTo,hostGeneration:state.instances[card.attachedTo]?.entryGeneration} : undefined,
      printedDelta: Object.fromEntries(Object.entries(card.printedDelta)),
      modifiers: card.continuous.map(mod => ({ sourceRef:mod.sourceId, sourceGeneration:mod.sourceGeneration,cardActionId:mod.cardActionId,sustainActionId:mod.sustainActionId,perMark:mod.perMark,perMarkAmount:mod.perMarkAmount,family:mod.family,assistantPrintedExtra:mod.assistantPrintedExtra,
        ability:mod.ability, amount:mod.amount, until:mod.until, createsPsi:mod.createsPsi,
        afterModifiers:mod.afterModifiers, requiresExistingPsi:mod.requiresExistingPsi })) });
  }
  if (cards.some(card => !validAttachment(card, cards, catalog, state.manifest.rulesetId))) return reject("Unsupported public state or dependency.");
  if (cards.some(card => card.modifiers.some(mod => !cards.some(source => source.ref === mod.sourceRef && source.zone !== "hand")))) return reject("Unsupported public state or dependency.");
  const actions: PublicHealingExport["actions"] = [];
  const actionFields=new Set(["id","sourceId","generation","turn","rotationSequence","boostUntilTurn","key","canceled","preserved","stopped","dispositionRevision","leadingFleetId","leadingFleetGeneration","assistance","boost"]);
  for (const action of state.sourceActions ?? []) {
    if (Object.entries(action).some(([key,value])=>!actionFields.has(key) && value !== undefined)) return reject("Unsupported public state or dependency.");
    if(action.assistance && Object.keys(action.assistance).some(key=>!["ambassadorId","generation","seatId","mode"].includes(key)))return reject("Unsupported assistance record.");
    if(!validBoost(action.boost))return reject("Unsupported sustained action record.");
    actions.push({id:action.id,sourceId:action.sourceId,generation:action.generation,turn:action.turn,rotationSequence:action.rotationSequence,boostUntilTurn:action.boostUntilTurn,
      key:action.key,canceled:action.canceled,preserved:action.preserved,stopped:action.stopped,dispositionRevision:action.dispositionRevision,
      leadingFleetId:action.leadingFleetId,leadingFleetGeneration:action.leadingFleetGeneration,assistance:action.assistance?{ambassadorId:action.assistance.ambassadorId,generation:action.assistance.generation,seatId:action.assistance.seatId,mode:action.assistance.mode}:undefined,boost:cloneBoost(action.boost)});
  }
  if (!validActionGraph(cards,actions,catalog)) return reject("Unsupported public state or dependency.");
  // Ordinary source-action/rotation provenance is immaterial to this plain-card
  // sandbox: its history consumers require card behavior that admission rejects.
  // Certify exact public source entries and structure before omitting it. In
  // particular, foreign grants and unknown history fields remain unsupported.
  const historySource = (id: string, generation: number) => cards.find(card =>
    card.ref === id && card.generation === generation && card.zone !== "hand");
  const actionHistoryFields = new Set(["actor", "id", "generation", "kind", "conflictId", "paymentKey", "turn", "actionId", "rotationSequence"]);
  const actionHistory = state.nativeCharacterActions === undefined ? [] : state.nativeCharacterActions;
  if (!Array.isArray(actionHistory) || actionHistory.some(entry => {
    if (!entry || typeof entry !== "object" || Object.keys(entry).some(key => !actionHistoryFields.has(key))) return true;
    const source = historySource(entry.id, entry.generation);
    const action = actions.find(action => action.id === entry.actionId);
    return !source || source.controller !== entry.actor || !action ||
      action.sourceId !== entry.id || action.generation !== entry.generation ||
      action.turn !== entry.turn || action.rotationSequence !== entry.rotationSequence ||
      !["sponsor", "promote", "build", "effect", "lead", "participate", "attack", "heal"].includes(entry.kind) ||
      (entry.paymentKey !== undefined && typeof entry.paymentKey !== "string") ||
      (entry.conflictId !== undefined && !state.conflicts.some(conflict => conflict.id === entry.conflictId));
  })) return reject("Unsupported native character action history.");
  const rotationHistory = state.nativeCharacterRotations === undefined ? [] : state.nativeCharacterRotations;
  if (!Array.isArray(rotationHistory) || rotationHistory.some(entry => {
    if (!entry || typeof entry !== "object" || Object.keys(entry).some(key => !["id", "generation", "turn", "sequence"].includes(key))) return true;
    const source = historySource(entry.id, entry.generation);
    return !source || !Number.isInteger(entry.turn) || entry.turn < state.turn - 1 || entry.turn > state.turn ||
      !Number.isInteger(entry.sequence) || entry.sequence < 1 || entry.sequence > (source.rotationSequence ?? 0);
  })) return reject("Unsupported native character rotation history.");
  const paymentFields = new Set(["id", "actor", "payer", "amount", "ordinary", "temporary", "restricted", "turn", "sequence", "characterId", "characterGeneration", "actionKey", "refunded"]);
  const payments = state.paymentReceipts === undefined ? [] : state.paymentReceipts;
  if (!Array.isArray(payments) || payments.some(payment => {
    if (!payment || typeof payment !== "object" || Object.keys(payment).some(key => !paymentFields.has(key))) return true;
    const character = payment.characterId === undefined ? undefined : historySource(payment.characterId, payment.characterGeneration!);
    return typeof payment.id !== "string" || !payment.id || payment.actor !== payment.payer ||
      !state.factions.some(faction => faction.seatId === payment.actor) || payment.refunded !== false ||
      ![payment.amount, payment.ordinary, payment.temporary].every(amount => Number.isFinite(amount) && amount >= 0) ||
      payment.amount !== payment.ordinary + payment.temporary || !Array.isArray(payment.restricted) || payment.restricted.length !== 0 ||
      !Number.isInteger(payment.turn) || payment.turn < 1 || payment.turn > state.turn ||
      !Number.isInteger(payment.sequence) || payment.sequence < 0 || payment.sequence > state.sequence ||
      (payment.characterId !== undefined && (!character || character.controller !== payment.actor)) ||
      (payment.characterGeneration !== undefined && payment.characterId === undefined) ||
      (payment.actionKey !== undefined && (typeof payment.actionKey !== "string" || !character));
  })) return reject("Unsupported ordinary payment history.");
  const conflicts: NonNullable<PublicHealingExport["conflicts"]> = [];
  const validMonitoredCause=(value:unknown):boolean=>{
    if(value===undefined)return true;
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    const receipt=value as Record<string,unknown>;
    return Object.keys(receipt).length===2&&Object.keys(receipt).every(key=>["actor","origin"].includes(key))&&
      typeof receipt.actor==="string"&&state.factions.some(faction=>faction.seatId===receipt.actor)&&typeof receipt.origin==="string"&&["voluntary","mandatory","reversal"].includes(receipt.origin);
  };
  const harmless = new Set(["id", "origin", "initiatorSeat", "type", "behaviorId", "status", "rewardMargin", "commitments", "declarationOrder", "cardInstanceId", "declarationSourceGeneration", "declaredTurn", "initiatedTurn", "initiatedType", "initiatedPhase", "reactionPresidentSeat", "politicsInitiated", "agendaRoundSeparateReveal", "agendaRoundInitiationDone", "isaDeclarationChecked", "warDefenderSeat", "targetFactionSeat", "initiatingCardTraits"]);
  for (const c of state.conflicts) {
    if(!validMonitoredCause(c.monitoredInitiator)||c.commitments.some(entry=>!validMonitoredCause(entry.monitoredCause)))return reject("Invalid private monitored action provenance.");
    if(!validConflictHistory(c,state.factions.map(f=>f.seatId)))return reject("Invalid public conflict history.");
    if (!["diplomacy", "intrigue", "military", "psi", "leadership"].includes(c.type) || c.faceDown || c.status !== "initiated" || c.multiSide || c.war ||
        Object.entries(c).some(([key,value]) => !harmless.has(key) && key!=="monitoredInitiator" && value !== null && value !== undefined && value !== false && value !== 0 && !(typeof value === "object" && Object.keys(value).length === 0))) return reject("Unsupported public state or dependency.");
    const source = c.cardInstanceId ? state.instances[c.cardInstanceId] : undefined;
    if (c.cardInstanceId && (c.origin !== "card" || !source || source.zone !== "support" || source.faceDown || source.controllerSeat !== c.initiatorSeat ||
        !cards.some(card => card.ref === source.id) || c.declarationSourceGeneration !== source.entryGeneration ||
        !plainConflictSource(catalog.get(source.definitionId)!, state.manifest.rulesetId, source.id, [c]))) return reject("Unsupported public state or dependency.");
    const behavior = getBehavior(c.behaviorId)?.conflict;
    if (behavior && Object.entries(behavior).some(([key,value]) => !["conflictType", "onWin", "onLose", "rewardMargin"].includes(key) && value !== null && value !== undefined && value !== false && value !== 0)) return reject("Unsupported public state or dependency.");
    if (c.commitments.some(e => !["support", "oppose", "leader"].includes(e.role) || (e.entryGeneration !== undefined && e.entryGeneration !== state.instances[e.instanceId]?.entryGeneration) || Object.entries(e).some(([key,value]) => !["instanceId","seatId","sideSeat","role","sourceAbility","asAbility","entryGeneration","cardActionId","leadingFleetId","halfContribution","usedOwnPsi","monitoredCause"].includes(key) && value !== undefined && value !== false && value !== null && !(Array.isArray(value) && value.length === 0)) || (e.cardActionId && !actions.some(a=>a.id===e.cardActionId && a.sourceId===e.instanceId)) || !cards.some(card => card.ref === e.instanceId))) return reject("Unsupported public state or dependency.");
    conflicts.push({ id:c.id, type:c.type as import("@b5/rules-api").AbilityName, initiator:c.initiatorSeat, behaviorId:c.behaviorId, requiredMargin:c.rewardMargin, source: source ? { ref:source.id, generation:source.entryGeneration } : undefined, declaredTurn:c.declaredTurn, initiatedTurn:c.initiatedTurn, initiatedType:c.initiatedType, initiatedPhase:c.initiatedPhase, reactionPresidentSeat:c.reactionPresidentSeat, politicsInitiated:c.politicsInitiated, agendaRoundSeparateReveal:c.agendaRoundSeparateReveal, agendaRoundInitiationDone:c.agendaRoundInitiationDone, isaDeclarationChecked:c.isaDeclarationChecked, warDefenderSeat:c.warDefenderSeat, targetFactionSeat:c.targetFactionSeat, initiatingCardTraits:c.initiatingCardTraits,
      commitments:c.commitments.map(e=>({ref:e.instanceId,seat:e.seatId,role:e.role as "support"|"oppose"|"leader",ability:e.asAbility,sourceAbility:e.sourceAbility,sideSeat:e.sideSeat,halfContribution:e.halfContribution,usedOwnPsi:e.usedOwnPsi,cardActionId:e.cardActionId,leadingFleetId:e.leadingFleetId,...(e.entryGeneration!==undefined?{entryGeneration:e.entryGeneration}:{})})) });
  }
  const options = view.pending?.decision?.options.filter(o => (o.id.startsWith("sponsor:") && cards.some(c=>c.ref===o.id.slice(8) && c.zone==="hand") && o.sponsorshipQuotes?.length || o.id.startsWith("assist:") || o.id.startsWith("lead:") || o.id.startsWith("support:") || o.id.startsWith("oppose:") || o.id.startsWith("heal:") || o.id.startsWith("repair:") && state.instances[o.id.slice(7)].normalDamage <= view.factions.find(f => f.seatId === recipient)!.availableInfluence)).map(o => o.id) ?? [];
  if (!options.length) return reject("No supported legal root action.");
  const monitored=exportMonitoredPublicSnapshot(state.monitoredDeals,state.monitoredDeals?.contracts.length?engine.monitoredPublicCommitmentSequences():undefined);
  return structuredClone({ ...(monitored?{monitored}:{}),schema: "b5.public-actions.v6", binding: { recipient, version: view.version, decisionId: view.pending!.decisionId, manifestHash: view.manifest.manifestHash },
    manifest: view.manifest, turn: view.turn, world:exportPublicWorld(state,cards.filter(c=>["character","fleet"].includes(catalog.get(c.definitionId)!.primaryType)).map(c=>catalog.get(c.definitionId)!.identityKey)), factions: view.factions.map(f => ({ seatId: f.seatId, factionId: f.factionId, race: f.race, displayName: f.displayName, designations:[...f.designations],
      influenceRating: f.influenceRating, appliedInfluence: f.appliedInfluence, temporaryInfluence: f.temporaryInfluence, ambassadorInstanceId: state.factions.find(s=>s.seatId===f.seatId)!.ambassadorInstanceId })), cards, actions, conflicts, options,
    unknown: { hands: view.opponentHandCounts, decks: view.deckCounts } });
}

/** Up to two native recovery, recruitment or participation actions. Intervening passes are explicit hypothetical opponent choices. */
export function simulatePublicHealing(packet: PublicHealingExport, option: string, expected: PublicHealingExport["binding"], definitions: Iterable<CardDefinition>, secondOption?: string): { boundary: "after-own-action"; cards: PublicCard[]; factions: SeatObservation["factions"]; conflicts: SeatObservation["conflicts"]; actions: string[]; assumptions: string[] } {
  if (packet.schema !== "b5.public-actions.v6" || Object.keys(expected).some(key => packet.binding[key as keyof typeof expected] !== expected[key as keyof typeof expected])) throw new Error("Stale or incompatible public simulation export.");
  if (!packet.options.includes(option) || !supportedAction(option)) throw new Error("Unsupported simulation action.");
  const catalog = new Map([...definitions].map(d => [d.id, structuredClone(d)]));
  for (const conflict of packet.conflicts ?? []) {
    if(!validConflictHistory(conflict,packet.factions.map(f=>f.seatId)))throw new Error("Invalid public conflict history.");
    if (!conflict.source) continue;
    const source = packet.cards.find(card => card.ref === conflict.source!.ref);
    if (!source || source.zone !== "support" || source.generation !== conflict.source.generation || source.controller !== conflict.initiator ||
        !catalog.has(source.definitionId) || !plainConflictSource(catalog.get(source.definitionId)!, packet.manifest.rulesetId, source.ref, [{cardInstanceId:source.ref,behaviorId:conflict.behaviorId}]))
      throw new Error("Invalid public conflict source.");
  }
  for (const card of packet.cards) {
    if (!validAttachment(card, packet.cards, catalog, packet.manifest.rulesetId)) throw new Error("Invalid public attachment.");
    if (!validAbilityDeltas(card.printedDelta) || card.modifiers.some(mod => {
      const source=packet.cards.find(c=>c.ref===mod.sourceRef);
      return !source || source.zone === "hand" || (mod.sourceGeneration !== undefined && source.generation !== mod.sourceGeneration) ||
        !ABILITIES.includes(mod.ability) || !Number.isFinite(mod.amount) || !["endOfTurn","permanent","whileSourceInPlay","whileSourceRotated"].includes(mod.until);
    })) throw new Error("Unsupported public ability modifier.");
  }
  if (!validActionGraph(packet.cards,packet.actions,catalog)) throw new Error("Invalid public action or leadership dependency.");
  const engine = new Engine("public-simulation", structuredClone(packet.manifest), packet.factions.map(f => ({ ...f, designations: [...f.designations] })), 1, { catalog });
  engine.state.sourceActions=structuredClone(packet.actions);
  engine.state.sequence=Math.max(0,...packet.cards.map(c=>c.rotationSequence ?? 0));
  engine.state.nextSerial=1+Math.max(0,...[...packet.cards.map(c=>c.ref),...packet.actions.map(a=>a.id),...(packet.conflicts??[]).map(c=>c.id)].map(id=>Number(id.match(/(\d+)$/)?.[1] ?? 0)));
  engine.state.turn = packet.turn; engine.state.phase = "action"; engine.state.status = "playing";
  engine.state.activeSeat = packet.binding.recipient; engine.state.initiative = packet.factions.map(f => f.seatId);
  for (const f of packet.factions) Object.assign(engine.state.factions.find(entry => entry.seatId === f.seatId)!, { influenceRating: f.influenceRating, appliedInfluence: f.appliedInfluence, temporaryInfluence: f.temporaryInfluence, ambassadorInstanceId: f.ambassadorInstanceId });
  for (const card of packet.cards) {
    const definition = catalog.get(card.definitionId);
    if (!definition || getBehavior(definition.behaviorRefsByRuleset[packet.manifest.rulesetId]) && !plainConflictSource(definition, packet.manifest.rulesetId, card.ref, (packet.conflicts ?? []).map(c=>({cardInstanceId:c.source?.ref ?? null,behaviorId:c.behaviorId}))) && !plainAttachment(definition, packet.manifest.rulesetId) && !plainAgenda(definition, packet.manifest.rulesetId)) throw new Error("Unsupported simulated card.");
    const instance: CardInstance = { id: card.ref, definitionId: card.definitionId, ownerSeat: card.owner, controllerSeat: card.controller, zone: card.zone,
      rotated: card.rotated, sustainedAbility:cloneBoost(card.sustainedAbility), rotationSequence:card.rotationSequence, neutralized: card.neutralized, neutralizedAtTurn: card.neutralizedAtTurn,neutralizedAtGeneration:card.neutralizedAtGeneration, normalDamage: card.normalDamage, severeDamage: card.severeDamage,
      marks: {...card.marks}, entryGeneration: card.generation, secretKey: "simulation-only", faceDown: card.zone === "hand", attachedTo: card.attachment?.hostRef ?? null, linkedInstanceId: null,
      freeReplaceWithName: null, suppressedBoldTraits: [...card.status.suppressedBoldTraits], leaderOf: card.leaderOf, additionalLeaderOf:card.additionalLeaderOf ? [...card.additionalLeaderOf] : undefined, sustainLeadership: card.sustainLeadership,
      continuous: card.modifiers.map(mod => ({sourceId:mod.sourceRef,sourceGeneration:mod.sourceGeneration,cardActionId:mod.cardActionId,sustainActionId:mod.sustainActionId,perMark:mod.perMark,perMarkAmount:mod.perMarkAmount,family:mod.family,assistantPrintedExtra:mod.assistantPrintedExtra,ability:mod.ability,
        amount:mod.amount,until:mod.until,createsPsi:mod.createsPsi,afterModifiers:mod.afterModifiers,requiresExistingPsi:mod.requiresExistingPsi})),
      printedDelta: {...card.printedDelta}, zeroed: card.status.zeroed, cannotHealUntilTurn:card.status.cannotHealUntilTurn, normalDamageRemovedThisTurn:card.status.normalDamageRemovedThisTurn,
      resolutionDouble: false, chaos: 0, suppressed: card.status.suppressed, capturedFromSeat: null, captureMethod: null, controlUntilEotPriorSeat: null,
      suppressionClearedUntilEot: card.status.suppressionClearedUntilEot, suppressedUntilTurn: card.status.suppressedUntilTurn, temporaryUntilEndOfTurn: false, dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false, storedInstanceIds: [], storedOnInstanceId: null, lastEntryMethod: card.lastEntryMethod ?? null, sponsoredAtTurn:card.sponsoredAtTurn,sponsoredBySeat:card.sponsoredBySeat, rotationPurpose:card.rotationPurpose?{...card.rotationPurpose}:undefined };
    engine.state.instances[card.ref] = instance;
  }
  restorePublicWorld(engine.state,packet.world);
  engine.state.conflicts = (packet.conflicts ?? []).map(c => ({ id:c.id, origin:"card", initiatorSeat:c.initiator, type:c.type, behaviorId:c.behaviorId,
    cardInstanceId:c.source?.ref ?? null,declarationSourceGeneration:c.source?.generation,declarationBlankedAtReveal:c.source ? false : undefined,declaredTurn:c.declaredTurn,initiatedTurn:c.initiatedTurn, initiatedType:c.initiatedType, initiatedPhase:c.initiatedPhase, reactionPresidentSeat:c.reactionPresidentSeat, politicsInitiated:c.politicsInitiated, agendaRoundSeparateReveal:c.agendaRoundSeparateReveal, agendaRoundInitiationDone:c.agendaRoundInitiationDone, isaDeclarationChecked:c.isaDeclarationChecked, warDefenderSeat:c.warDefenderSeat, targetFactionSeat:c.targetFactionSeat, initiatingCardTraits:c.initiatingCardTraits,revealedCardId:null,faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:c.requiredMargin,multiSide:false,war:false,automaticOpposition:0,
    targetLocationId:null,targetCardId:null,alternateParticipationAbilities:[],participantHalfDamageSeats:[],
    commitments:c.commitments.map(e=>({instanceId:e.ref,seatId:e.seat,sideSeat:e.sideSeat,role:e.role,cardActionId:e.cardActionId,leadingFleetId:e.leadingFleetId,...(e.entryGeneration!==undefined?{entryGeneration:e.entryGeneration}:{}),sourceAbility:e.sourceAbility,asAbility:e.ability,halfContribution:e.halfContribution,usedOwnPsi:e.usedOwnPsi})),
    won:null,rewardThresholdMet:null,contested:null,support:0,opposition:0,sides:{},declarationOrder:0,immediateAftermaths:[],selectedFilter:null,locationsCapturedIds:[],locationsNeutralizedIds:[] }));
  const monitored=hydrateMonitoredPublicSnapshot(packet.monitored);
  if(monitored)engine.state.monitoredDeals=monitored;
  engine.primeMonitoredPublicState(packet.monitored?.commitmentSequences);
  const assumptions: string[] = [];
  const monitoredBoundary=()=>{
    if(engine.state.monitoredBreach)throw new Error("Monitored agreement requires explicit confirmation; simulation stops before committing the warned action.");
  };
  const finishSponsor = () => {
    monitoredBoundary();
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
    monitoredBoundary();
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
  return { boundary: "after-own-action", factions:structuredClone(engine.project(packet.binding.recipient).factions), cards: structuredClone(engine.project(packet.binding.recipient).cards), conflicts: structuredClone(engine.project(packet.binding.recipient).conflicts), actions: [option, ...(secondOption ? [secondOption] : [])], assumptions };
}

function supportedAction(id: string) { return ["heal:","repair:","sponsor:","support:","oppose:","lead:","assist:"].some(prefix=>id.startsWith(prefix)); }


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
  const fields = new Set(["sourceId", "sourceGeneration", "ability", "amount", "until", "createsPsi", "afterModifiers", "requiresExistingPsi", "cardActionId", "sustainActionId", "perMark", "perMarkAmount", "family", "assistantPrintedExtra"]);
  return card.continuous.every(mod => {
    const source=instances[mod.sourceId];
    return source && !source.faceDown && ["support","innerCircle"].includes(source.zone) &&
      (mod.sourceGeneration === undefined || mod.sourceGeneration === source.entryGeneration) &&
      ABILITIES.includes(mod.ability) && Number.isFinite(mod.amount) &&
      ["endOfTurn","permanent","whileSourceInPlay","whileSourceRotated"].includes(mod.until) &&
      Object.entries(mod).every(([key,value]) => fields.has(key) || value === undefined);
  });
}


/** Only existing passive attachments; sponsorship and activated effects are separate handlers. */
function plainAttachment(definition: CardDefinition, ruleset: string): boolean {
  const behavior=getBehavior(definition.behaviorRefsByRuleset[ruleset]), effect=behavior?.enhancement;
  if (definition.primaryType !== "enhancement" || !effect || !["character","fleet"].includes(effect.attachTo ?? "") ||
      !Object.keys(behavior!).every(key=>["id","enhancement"].includes(key))) return false;
  const allowed = new Set(["attachTo", "hostAbility", "hostAbilities", "hostAbilityRequiresReadySource", "hostAbilityRequirePrintedPsi",
    "hostControl", "allowNeutralizedHost", "uniquePerHost", "requireHostTrait", "requireHostRace", "requireSponsorRace",
    "requireHostPrintedPsi", "forbidAmbassador", "forbidHostRace"]);
  return !!(effect.hostAbility || effect.hostAbilities?.length) && Object.entries(effect).every(([key,value])=>allowed.has(key) || value === undefined);
}

function validAttachment(card: PublicHealingExport["cards"][number], cards: PublicHealingExport["cards"], catalog: Map<string, CardDefinition>, ruleset: string): boolean {
  const definition=catalog.get(card.definitionId);
  if (!definition) return false;
  const supported=plainAttachment(definition,ruleset);
  if (!card.attachment) return !supported;
  const host=cards.find(c=>c.ref===card.attachment!.hostRef);
  return supported && card.zone === "support" && !!host && host.ref !== card.ref && !host.attachment &&
    ["support","innerCircle"].includes(host.zone) && host.generation === card.attachment.hostGeneration &&
    catalog.get(host.definitionId)?.primaryType === getBehavior(definition.behaviorRefsByRuleset[ruleset])!.enhancement!.attachTo;
}


function validActionGraph(cards: PublicHealingExport["cards"], actions: PublicHealingExport["actions"], catalog: Map<string,CardDefinition>): boolean {
  const visible=(ref:string)=>cards.find(c=>c.ref===ref && c.zone!=="hand");
  if (new Set(actions.map(a=>a.id)).size!==actions.length) return false;
  if (actions.some(a=>!visible(a.sourceId) || visible(a.sourceId)!.generation!==a.generation ||
      (a.leadingFleetId && (!visible(a.leadingFleetId) || catalog.get(visible(a.leadingFleetId)!.definitionId)?.primaryType!=="fleet" ||
        a.leadingFleetGeneration!==undefined && visible(a.leadingFleetId)!.generation!==a.leadingFleetGeneration)))) return false;
  return cards.every(card=>{
    const fleets=[...(card.leaderOf?[card.leaderOf]:[]),...(card.additionalLeaderOf??[])];
    if (fleets.length && (card.zone==="hand" || catalog.get(card.definitionId)?.primaryType!=="character" || fleets.some(id=>!visible(id) || catalog.get(visible(id)!.definitionId)?.primaryType!=="fleet"))) return false;
    const boosts=[...(card.sustainedAbility?[card.sustainedAbility]:[]),...actions.filter(a=>a.sourceId===card.ref && a.boost).map(a=>a.boost!)];
    if(boosts.some(boost=>!validBoost(boost) || boost.generation!==card.generation || boost.targets.some(t=>!visible(t.id) || visible(t.id)!.generation!==t.generation)))return false;
    if(actions.some(a=>a.assistance && (!visible(a.assistance.ambassadorId) || visible(a.assistance.ambassadorId)!.generation!==a.assistance.generation)))return false;
    return card.modifiers.every(mod=>(!mod.cardActionId || actions.some(a=>a.id===mod.cardActionId && a.sourceId===mod.sourceRef && (mod.sourceGeneration===undefined || a.generation===mod.sourceGeneration))) &&
      (!mod.sustainActionId || cards.find(c=>c.ref===mod.sourceRef)?.sustainedAbility?.id===mod.sustainActionId || actions.some(a=>a.sourceId===mod.sourceRef && a.boost?.id===mod.sustainActionId)));

  });
}


function plainAgenda(definition:CardDefinition,ruleset:string):boolean {
  const behavior=getBehavior(definition.behaviorRefsByRuleset[ruleset]),effect=behavior?.agenda;
  if(definition.primaryType!=="agenda" || !effect || !Object.keys(behavior!).every(key=>["id","agenda"].includes(key)))return false;
  const fields=new Set(["hidden","major","blocksStandardVictory","sponsorWithoutRotation","characterEntryWithoutRotation","fleetDiscountWhenNone",
    "characterDiscountAtMost","sponsorCharacterAbilityThreshold","powerPerReadyCharacterAbilityThreshold","controlledCharactersAbilityBonus",
    "powerPerBabylonInfluence","fleetMilitaryWhenControllerTargeted","powerPerReadyFleetUnmodifiedAbove","powerPerInnerCircleRace","characterDiscountPerAmbassadorMark","onReveal","requireMark","ambassadorAbilityBonus",
    "innerCircleAbilityBonus","powerPerCharacterWithMark","initiatedWinAmbassadorMark","powerPerFactionMark","powerFromFactionMarks",
    "powerPerReadyCharacterAbilityTotal","controlledFleetMilitary","powerPerAlliance","powerFromTensionToward","powerFromHighestOwnTension",
    "totalWar","powerFromSameRaceInfluenceGap","sameRaceForeignConflictOpposition","sponsorMinimumInfluence","sponsorMinimumPower",
    "ignoreInfluenceOnlyPower","victoryUniqueHighestPower","victoryAllFactionMarkAndHighestInfluence"]);
  return Object.entries(effect).every(([key,value])=>fields.has(key) || value===undefined);
}


export function inspectPublicReconstruction(engine:Engine, recipient:string, catalog:Map<string,CardDefinition>) {
  const issues:string[]=[];
  const packet=exportPublicHealing(engine,recipient,catalog,issues);
  return {schema:"b5.public-actions.v6" as const, executable:!!packet, issues,
    legalActions:packet?.options ?? [],
    boundary:"same-turn ordinary actions" as const,
    unknownTransitions:["draw","concealed reveal","private continuation"]};
}


const BOOST_FIELDS=["pacification","kind","damageResist","assistant","assistantPrintedBonus","assistantPrintedExtra","abilityAmounts","actorAmbassador","ability",
  "targetHalfPsi","targetMarkAmount","sourceFactionMarkAmount","exclusiveTargetKey","amount","targetTrait","requireIntrigueTarget","allNamed","whileRotated","neutralizeSourceWithTarget"];
function validBoost(boost:CardInstance["sustainedAbility"]):boolean {
  return !boost || Object.keys(boost).every(key=>["id","generation","spec","targets"].includes(key)) &&
    Object.entries(boost.spec).every(([key,value])=>BOOST_FIELDS.includes(key) && (key==="pacification" ? value===undefined || validPacification(value) : key==="abilityAmounts" ? value===undefined || validAbilityDeltas(value as CardInstance["printedDelta"]) : value===undefined || ["string","number","boolean"].includes(typeof value))) &&
    (boost.spec.kind!=="pacification"||validPacification(boost.spec.pacification))&&boost.targets.every(t=>Object.keys(t).every(key=>["id","generation"].includes(key)));
}
function cloneBoost(boost:CardInstance["sustainedAbility"]):CardInstance["sustainedAbility"] {
  if(!boost)return undefined;
  return {id:boost.id,generation:boost.generation,targets:boost.targets.map(t=>({id:t.id,generation:t.generation})),
    spec:{...structuredClone(Object.fromEntries(BOOST_FIELDS.filter(key=>key in boost.spec).map(key=>[key,boost.spec[key as keyof typeof boost.spec]]))),kind:boost.spec.kind} as typeof boost.spec};
}

function validConflictHistory(value:{initiatedPhase?:unknown;reactionPresidentSeat?:unknown;politicsInitiated?:unknown;agendaRoundSeparateReveal?:unknown;agendaRoundInitiationDone?:unknown},seats:readonly string[]):boolean{return [value.politicsInitiated,value.agendaRoundSeparateReveal,value.agendaRoundInitiationDone].every(flag=>flag===undefined||typeof flag==="boolean")&&(value.initiatedPhase===undefined||["setup","ready","conflict","action","resolution","draw","finished"].includes(String(value.initiatedPhase))&&typeof value.initiatedPhase==="string")&&(value.reactionPresidentSeat===undefined||typeof value.reactionPresidentSeat==="string"&&seats.includes(value.reactionPresidentSeat));}

function validPacification(value:unknown):boolean{if(!value||typeof value!=="object"||Array.isArray(value))return false;const v=value as Record<string,unknown>;return Object.keys(v).every(key=>["race","conflictId","limit"].includes(key))&&typeof v.race==="string"&&v.race.length>0&&typeof v.conflictId==="string"&&v.conflictId.length>0&&Number.isInteger(v.limit)&&Number(v.limit)>0;}
