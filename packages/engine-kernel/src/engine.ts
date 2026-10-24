import { addContextualMark, contextualMarkActive, contextualMarkTotal, purgeContextualMarks } from "./contextual-marks";
import {conflictCanRewardFaction,conflictCanRaiseTensions,conflictCanLowerTensions,conflictCanChangeBabylon} from "./conflict-outcomes";
import {activeRangers,babylon5Fleet,cardIrrevocable,declarationBlanks} from "./stats";
import { activeIsaAftermaths } from "./stats";
import { factionEnhancementSeats } from "./faction-enhancement-targets";
import {prepareDiscardRecovery,validateDiscardRecovery,type DiscardRecoveryPlan} from "./discard-recovery";
import { orderedDiscard, prepareDiscardOrder, finishDiscardOrder, removeDiscardOrderEntry, type DiscardOrderBatch } from "./discard-order";
import { beginCardAction, latestCardAction, ledFleetIds, actionActive, actionGrantAmount, setActionDisposition, reverseActionDisposition } from "./action-lifetime";
import { hasCharacterTrait } from "./stats";
import type {
  AbilityName,
  CardDefinition,
  CommandResult,
  DeckList,
  FactionSetup,
  MarkName,
  MatchCommand,
  PublicEvent,
  ReplayExport,
  SeatObservation,
} from "@b5/rules-api";
import {
  activatedOf,
  characterActivatedChoices,
  getBehavior,
  type AftermathBehavior,
  type ActivatedBehavior,
  type AbilityActionSpec,
  type DiscardRecoveryAction,
  type VariableInfluenceSpec,
  type TurnRuleKind,
  type ConflictPolicyKind,
  type Behavior,
  type ContingencyAttachTo,
  type ContingencyBehavior,
  type EffectOp,
  type ReadyActionSpec,
  type DeckSearchFilter,
  type CombatRestriction,
} from "@b5/card-behaviors";
import type {
  CardInstance,
  DamageCommandContinuation,
  CommandDecisionFrame,
  DiscardCommandContinuation,
  DamageProposal,
  AttackDamageStage,
  ConflictState,
  EventPlayRecord,
  FactionState,
  MatchState,
  OperationKind,
  OperationRecord,
  PendingChoice,
  ReadyActionReceipt,
} from "./model";
import { activeFactions, createMatchState, tensionKey } from "./model";
import {
  applyInfluence,
  ABILITIES,
  effectiveBabylonInfluence,
  effectiveInfluenceRating,
  activeFreeTrade,
  shadowWarThreshold,
  tableCharacterResistance,
  effectiveRace,
  elderFleetAssaultActive,
  effectiveTraits,
  availableOrdinary,
  baseAbility,
  clampTension,
  completedGroups,
  conflictSupporterCount,
  conditionalAttachedMarkTotal,
  controlled,
  currentAbility,
  markedSupporterOppositionBonus,
  cardTextBlanked,
  faction,
  factionMarkCount,
  gainInfluence,
  greatestPreDamage,
  loseInfluence,
  loseNonPlayer,
  makeRng,
  powerOf,
  preDamageAbility,
  roundUpFraction,
  spendable,
  transferInfluence,
  type Rng,
} from "./stats";
// powerOf(seat, state, catalog) includes Free Trade location rating bonuses when state is passed.

export interface EngineDeps {
  catalog: Map<string, CardDefinition>;
  /** When set on a new match, lab install is allowed once. */
  lab?: boolean;
}

export interface LabPlacement {
  key: string;
  definitionId: string;
  seatId: string;
  zone: "play" | "hand" | "discard";
  hostKey?: string;
}

export interface LabInstallRequest {
  extraInfluence: number;
  note: string;
  placements: readonly LabPlacement[];
}

const LAB_AMBASSADORS: Record<string, readonly string[]> = {
  Human: ["fixture.human.ambassador"],
  Narn: ["fixture.narn.ambassador"],
  Minbari: ["fixture.minbari.ambassador"],
  Centauri: ["fixture.centauri.ambassador"],
  Vorlon: ["fixture.vorlon.ambassador"],
  "Non-Aligned": ["fixture.na.drazi", "fixture.na.vree"],
};

function labAmbassadorIds(race: string): readonly string[] {
  const ids = LAB_AMBASSADORS[race];
  if (!ids) throw new Error(`No starting ambassador is registered for ${race}.`);
  return ids;
}

function labEnterPlayZone(definition: CardDefinition): "support" | "agenda" | null {
  if (
    definition.primaryType === "character" ||
    definition.primaryType === "fleet" ||
    definition.primaryType === "group" ||
    definition.primaryType === "location" ||
    definition.primaryType === "enhancement"
  ) {
    return "support";
  }
  if (definition.primaryType === "agenda") return "agenda";
  return null;
}

const COUNCIL = new Set(["Human", "Minbari", "Centauri", "Narn", "Vorlon"]);

interface EventSelectionPlan {
  sourceGeneration: number;
  ids: string[];
  generations: Record<string, number>;
  amount?: number;
  deltas?: Record<string, number>;
}

// These pause and resume a deterministic command at a rule decision, not game history.
class RuleCommandPaused {}
class RuleCommandSettled {}

export class Engine {
  state: MatchState;
  /** While applying conflict card onWin/onLose, tag influence gains to this conflict id. */
  private conflictRewardContextId: string | null = null;
  /** Card id being retrieved from discard (Lost Opportunities contingency context). */
  private retrievingCardId: string | null = null;
  private recordingEventEffects = false;
  private commandCheckpoint?: MatchState;
  private executingCommand?: {actor: string; command: MatchCommand};
  private replayingCommand?: CommandDecisionFrame;
  private discardAnswerCursor = 0;
  private discardBatchSerial = 0;
  private discardBatch?: string[];
  private damageAnswerCursor = 0;
  private damagePacketSerial = 0;
  private damageSourceId?: string;
  private damageSourceRefs?: Array<{id:string;generation:number}>;
  private bypassDamageProtection = false;

  private currentSourceActionId?: string;
  /** While applying aftermath ops, tag recorded benefits to this aftermath play id. */
  private aftermathPlayContextId: string | null = null;

  constructor(
    matchId: string,
    manifest: MatchState["manifest"],
    seats: FactionSetup[],
    seed: number,
    private deps: EngineDeps,
    existing?: MatchState,
  ) {
    this.state = existing ?? createMatchState(matchId, manifest, seats, seed);
    if (!existing && deps.lab) this.state.lab = true;
    if (existing && this.state.discardOrder === undefined) {
      this.state.discardOrder = {};
      this.state.discardUnknown = {};
      for (const card of Object.values(this.state.instances)) if (card.zone === "discard")
        (this.state.discardUnknown[card.ownerSeat] ??= []).push(card.id);
    }
  }

  snapshot(): MatchState {
    return structuredClone(this.state);
  }

  restore(snapshot: MatchState): void {
    this.state = structuredClone(snapshot);
  }

  /** Preserve missing historical order explicitly at import/legacy/manual-state boundaries. */
  private reconcileDiscardLedger():void {
    const waiting=new Set(this.state.discardCommandContinuation?.pendingIds??this.state.damageCommandContinuation?.unsettledDiscardIds??[]);
    for(const seat of this.state.factions){
      const actual=Object.values(this.state.instances).filter(card=>card.zone==="discard" && card.ownerSeat===seat.seatId).map(card=>card.id);
      const pile=(this.state.discardOrder?.[seat.seatId]??[]).filter(id=>actual.includes(id));
      if(new Set(pile).size!==pile.length)throw new Error("Duplicate discard-order entry.");
      const unknown=actual.filter(id=>!pile.includes(id) && !waiting.has(id));
      (this.state.discardOrder??={})[seat.seatId]=pile;
      (this.state.discardUnknown??={})[seat.seatId]=unknown;
    }
  }

  /** Every production zone write, including retrieval and reversal, crosses this boundary. */
  private moveZone(card:CardInstance,zone:CardInstance["zone"]):void {
    if(card.zone==="hand" && zone!=="hand")delete card.sponsorshipFactionDestination;
    if(["support","innerCircle","agenda"].includes(card.zone) && !["support","innerCircle","agenda"].includes(zone)){delete card.activeIsaAftermathPolicy;delete card.convertedCardType;}
    if(this.inPlay(card) && !["support","innerCircle","agenda"].includes(zone) && getBehavior(this.def(card).behaviorRefsByRuleset[this.state.manifest.rulesetId])?.enhancement?.chaosOnOtherLoyalSponsor)card.chaos=0;
    if(!this.commandCheckpoint && !this.discardBatch)this.reconcileDiscardLedger();
    if(card.zone===zone)return;
    if(card.zone==="discard")removeDiscardOrderEntry(this.state,card.id);
    card.zone=zone;
    if(zone==="discard"){
      card.faceDown=false;card.controllerSeat=card.ownerSeat;
      if(this.discardBatch)this.discardBatch.push(card.id);
      else this.settleDiscardBatch([card.id]);
    }
  }
  private withDiscardBatch<T>(operation:()=>T):T {
    if(this.discardBatch)return operation();
    if(!this.commandCheckpoint)this.reconcileDiscardLedger();
    const ids:string[]=[];this.discardBatch=ids;
    let result:T;
    try{result=operation();}finally{this.discardBatch=undefined;}
    this.settleDiscardBatch(ids);return result;
  }
  private settleDiscardBatch(ids:string[]):void {
    if(!ids.length)return;
    const batch=prepareDiscardOrder(this.state,ids);
    if(!this.commandCheckpoint || !this.executingCommand){
      // Administrative fixture/lab calls have no authenticated chooser. Preserve uncertainty,
      // rather than silently selecting an order on a player's behalf.
      for(const owner of batch.owners)if(owner.cards.length>1){
        const unknown=(this.state.discardUnknown??={})[owner.ownerSeat]??[];
        this.state.discardUnknown[owner.ownerSeat]=[...unknown,...owner.cards.map(card=>card.instanceId)];
      }else finishDiscardOrder(this.state,{owners:[owner]},{});
      return;
    }
    for(const owner of batch.owners){
      const single={owners:[owner]},cardIds=owner.cards.map(card=>card.instanceId);
      if(cardIds.length===1){finishDiscardOrder(this.state,single,{});continue;}
      const batchKey=JSON.stringify([this.discardBatchSerial++,owner]);
      const answer=this.replayingCommand?.discardAnswers?.[this.discardAnswerCursor];
      if(answer){
        if(answer.batchKey!==batchKey || answer.chooser!==owner.ownerSeat)throw new Error("The discard-order continuation diverged.");
        finishDiscardOrder(this.state,single,{[owner.ownerSeat]:answer.order});
        this.discardAnswerCursor++;this.state.nextSerial+=cardIds.length-1;this.state.activeSeat=owner.ownerSeat;continue;
      }
      if(!this.commandCheckpoint || !this.executingCommand)throw new Error("Simultaneous discards require an authoritative ordering decision.");
      const root=this.replayingCommand??{checkpoint:this.commandCheckpoint,actor:this.executingCommand.actor,command:this.executingCommand.command,answers:[]};
      const frame:DiscardCommandContinuation={...root,batch:single,batchKey,selected:[],pendingIds:ids};
      this.state.discardCommandContinuation=frame;this.promptDiscardOrder(frame);throw new RuleCommandPaused();
    }
  }
  private promptDiscardOrder(frame:DiscardCommandContinuation):void {
    const owner=frame.batch.owners[0],remaining=owner.cards.filter(card=>!frame.selected.includes(card.instanceId));
    this.prompt(this.choice({chooserSeat:owner.ownerSeat,kind:"list",optional:false,visibility:"public",
      prompt:`Choose discard position ${frame.selected.length+1} from the top.`,publicPrompt:`${this.name(owner.ownerSeat)} is ordering simultaneous discards.`,
      options:remaining.map(ref=>({id:ref.instanceId,label:this.def(this.state.instances[ref.instanceId]).name})),min:1,max:1,
      resume:{flow:"discard-command-order",batchKey:frame.batchKey}}));
  }
  private finishDiscardCommandOrder(actor:string,pending:PendingChoice,optionId:string):void {
    const frame=this.state.discardCommandContinuation,owner=frame?.batch.owners[0];
    if(!frame || !owner || pending.resume.batchKey!==frame.batchKey || owner.ownerSeat!==actor)throw new Error("That discard ordering decision changed.");
    const ids=owner.cards.map(card=>card.instanceId);
    finishDiscardOrder(structuredClone(this.state),frame.batch,{[actor]:ids});
    if(!ids.includes(optionId) || frame.selected.includes(optionId))throw new Error("Choose a remaining discarded card.");
    frame.selected.push(optionId);
    const remaining=ids.filter(id=>!frame.selected.includes(id));
    if(remaining.length>1){this.promptDiscardOrder(frame);return;}
    (frame.discardAnswers??=[]).push({batchKey:frame.batchKey,chooser:actor,order:[...frame.selected,...remaining]});
    this.replayRuleCommand(frame);
  }

  /**
   * Place a mechanic-lab board and open the Action round.
   * Refused unless this match was created as a lab, and refused again after the first install.
   * In-play cards use enterPlay as putIntoPlay so entry effects run and sponsorship effects do not.
   */
  installLab(request: LabInstallRequest): void {
    if (this.state.lab !== true) throw new Error("Lab install is only available in a mechanic lab.");
    if (this.state.labInstalled) throw new Error("This mechanic lab has already been installed.");
    const backup = structuredClone(this.state);
    try {
      this.placeLab(request);
    } catch (error) {
      this.state = backup;
      throw error;
    }
  }

  private placeLab(request: LabInstallRequest): void {
    if (!Number.isInteger(request.extraInfluence) || request.extraInfluence < 0 || request.extraInfluence > 60) {
      throw new Error("Extra influence must be a whole number from 0 to 60.");
    }
    if (request.placements.length > 24) throw new Error("A mechanic lab can place at most 24 cards.");
    const keys = new Set<string>();
    for (const placement of request.placements) {
      if (!placement.key || keys.has(placement.key)) throw new Error("Each lab placement needs a unique key.");
      keys.add(placement.key);
      if (!this.state.factions.some((seat) => seat.seatId === placement.seatId)) {
        throw new Error(`Unknown lab seat ${placement.seatId}.`);
      }
      if (placement.zone !== "play" && placement.zone !== "hand" && placement.zone !== "discard") {
        throw new Error(`Unknown lab zone ${placement.zone}.`);
      }
    }
    const resolved = request.placements.map((placement) => ({
      placement,
      definition: this.assertLabDefinition(placement.definitionId),
    }));
    for (const entry of resolved) {
      if (entry.placement.zone === "play" && !labEnterPlayZone(entry.definition)) {
        throw new Error(`${entry.definition.name} cannot be put into play. Place it in hand or discard.`);
      }
      if (entry.definition.primaryType === "enhancement" && entry.placement.zone === "play" && !entry.placement.hostKey) {
        throw new Error("Enhancements require a host that is already in play on that seat.");
      }
    }
    const inPlayIdentities = new Set<string>();
    const claimIdentity = (definition: CardDefinition): void => {
      if (definition.identityClass !== "limited" && definition.identityClass !== "unique") return;
      if (inPlayIdentities.has(definition.identityKey)) throw new Error(`${definition.name} is already in play.`);
      inPlayIdentities.add(definition.identityKey);
    };
    const byKey = new Map<string, CardInstance>();
    for (const seat of this.state.factions) {
      const ambassadorIds = labAmbassadorIds(seat.race);
      ambassadorIds.forEach((definitionId, index) => {
        const definition = this.assertLabDefinition(definitionId);
        claimIdentity(definition);
        const card = this.makeInstance(seat.seatId, definition.id, "innerCircle");
        card.faceDown = false;
        card.lastEntryMethod = null;
        if (index === 0) {
          seat.ambassadorInstanceId = card.id;
          byKey.set(`ambassador:${seat.seatId}`, card);
        } else {
          byKey.set(`ambassador:${seat.seatId}:secondary`, card);
        }
      });
    }
    const playBodies = resolved.filter((entry) => entry.placement.zone === "play" && entry.definition.primaryType !== "enhancement");
    const enhancements = resolved.filter((entry) => entry.placement.zone === "play" && entry.definition.primaryType === "enhancement");
    const stored = resolved.filter((entry) => entry.placement.zone !== "play");
    for (const entry of playBodies) {
      claimIdentity(entry.definition);
      const zone = labEnterPlayZone(entry.definition);
      if (!zone) throw new Error(`${entry.definition.name} cannot be put into play.`);
      const card = this.makeInstance(entry.placement.seatId, entry.definition.id, zone);
      this.enterPlay(card, zone, entry.placement.seatId, "putIntoPlay");
      byKey.set(entry.placement.key, card);
    }
    for (const entry of stored) {
      const zone = entry.placement.zone === "discard" ? "discard" : "hand";
      const card = this.makeInstance(entry.placement.seatId, entry.definition.id, zone);
      card.faceDown = zone === "hand";
      card.lastEntryMethod = null;
      byKey.set(entry.placement.key, card);
    }
    for (const entry of enhancements) {
      const hostKey = entry.placement.hostKey ?? "";
      const host = byKey.get(hostKey);
      if (!host) throw new Error("Enhancements require a host that is already in play on that seat.");
      if (host.zone !== "support" && host.zone !== "innerCircle") {
        throw new Error("Enhancements require a host that is already in play on that seat.");
      }
      if (host.controllerSeat !== entry.placement.seatId) {
        throw new Error("Enhancements require a host that is already in play on that seat.");
      }
      claimIdentity(entry.definition);
      const card = this.makeInstance(entry.placement.seatId, entry.definition.id, "support");
      this.enterPlay(card, "support", entry.placement.seatId, "putIntoPlay");
      this.applyAttachEnhancement(entry.placement.seatId, card.id, host.id, false);
      byKey.set(entry.placement.key, card);
    }
    const drawId = "fixture.event.gain-one";
    this.assertLabDefinition(drawId);
    for (const seat of this.state.factions) {
      const order: string[] = [];
      for (let copy = 0; copy < 8; copy += 1) {
        const card = this.makeInstance(seat.seatId, drawId, "deck");
        card.faceDown = true;
        order.push(card.id);
      }
      this.state.deckOrder[seat.seatId] = order;
    }
    for (const seat of this.state.factions) seat.temporaryInfluence += request.extraInfluence;
    this.state.labInstalled = true;
    this.state.labNote = request.note;
    this.state.labViewSeat = this.state.factions[0]?.seatId ?? null;
    this.state.turn = 1;
    this.state.status = "playing";
    this.state.phase = "action";
    this.state.substep = "actions";
    this.state.initiative = this.state.factions.map((seat) => seat.seatId);
    this.state.configFrozen = true;
    this.state.cursor = 0;
    this.state.passMarks = [];
    this.log("public", "Mechanic lab is ready.");
    if (!this.state.pending) {
      this.promptAction(false);
      this.state.labBooted = true;
    }
  }

  private assertLabDefinition(definitionId: string): CardDefinition {
    const definition = this.deps.catalog.get(definitionId);
    if (!definition) throw new Error(`Unknown card ${definitionId}.`);
    const ruleset = this.state.manifest.rulesetId;
    const coverage = definition.coverageByRuleset[ruleset];
    if (coverage !== "enabled") throw new Error(`${definition.name} is ${coverage ?? "not enabled"} and cannot be placed.`);
    const behaviorId = definition.behaviorRefsByRuleset[ruleset];
    if (behaviorId && !getBehavior(behaviorId)) throw new Error(`${definition.name} behavior ${behaviorId} does not resolve.`);
    return definition;
  }

  apply(actorSeatId: string, command: MatchCommand): CommandResult {
    const prior = this.state.receipts[command.commandId];
    if (prior) return prior;
    const backup = structuredClone(this.state);
    const fail = (code: string, message: string): CommandResult => {
      this.state = backup;
      const result: CommandResult = { ok: false, commandId: command.commandId, version: this.state.version, error: { code, message }, events: [] };
      this.state.receipts[command.commandId] = result;
      return result;
    };
    if (command.expectedVersion !== this.state.version) return fail("stale-version", "The match has moved on. Refresh and try again.");
    if (command.args.actorId && command.args.actorId !== actorSeatId) {
      // Session seat wins. A mismatched payload actor is ignored, not trusted.
    }
    const contexts = {retrieving:this.retrievingCardId,reward:this.conflictRewardContextId,aftermath:this.aftermathPlayContextId,sourceAction:this.currentSourceActionId,recording:this.recordingEventEffects,damageSource:this.damageSourceId,damageRefs:this.damageSourceRefs,bypass:this.bypassDamageProtection};
    this.commandCheckpoint=backup;this.executingCommand={actor:actorSeatId,command};this.damagePacketSerial=0;this.damageAnswerCursor=0;this.discardAnswerCursor=0;this.discardBatchSerial=0;
    const success = (): CommandResult => {
      this.state.version += 1;
      const result: CommandResult = {ok:true,commandId:command.commandId,version:this.state.version,events:this.state.events.slice(-8)};
      this.state.receipts[command.commandId]=result;return result;
    };
    try {
      if ((this.state.damageCommandContinuation || this.state.discardCommandContinuation) && command.kind === "setPreference") return fail("illegal","Finish the pending rule decision before changing preferences.");
      const error=this.executeCommandBody(actorSeatId,command);
      if(error)return fail(error.code,error.message);
      return success();
    } catch (error) {
      if(error instanceof RuleCommandPaused || error instanceof RuleCommandSettled)return success();
      return fail("illegal",error instanceof Error ? error.message : "Command failed.");
    } finally {
      this.commandCheckpoint=undefined;this.executingCommand=undefined;this.replayingCommand=undefined;this.discardBatch=undefined;
      this.retrievingCardId=contexts.retrieving;this.conflictRewardContextId=contexts.reward;this.aftermathPlayContextId=contexts.aftermath;this.currentSourceActionId=contexts.sourceAction;
      this.recordingEventEffects=contexts.recording;this.damageSourceId=contexts.damageSource;this.damageSourceRefs=contexts.damageRefs;this.bypassDamageProtection=contexts.bypass;
    }
  }

  private executeCommandBody(actor: string, command: MatchCommand): {code:string;message:string} | null {
    this.reconcileDiscardLedger();
    this.reconcileDirectRating();
    const error=this.dispatch(actor,command);if(error)return error;
    this.reconcileAttachedMarkPurges();this.checkShadowWarThreshold();this.pump();this.checkShadowWarThreshold();this.reconcileAttachedMarkPurges();
    return null;
  }

  private dispatch(actor: string, command: MatchCommand): { code: string; message: string } | null {
    const kind = command.kind;
    const args = command.args ?? {};
    this.state.currentArgs = args;
    if (kind === "acknowledge") return this.acknowledge(actor);
    if (kind === "submitDeck") return this.submitDeck(actor, args.deck as DeckList);
    if (kind === "selectOpening") return this.selectOpening(actor, args);
    if (kind === "setPreference") {
      this.state.preferences[actor] = { autoDeclineOptional: Boolean(args.autoDeclineOptional) };
      return null;
    }
    if (this.state.status === "setup") return { code: "illegal", message: "The match has not started." };
    if (this.state.status === "finished") return { code: "illegal", message: "The match is over." };
    if (kind === "discardPowerRestriction") { this.discardPowerRestriction(actor,String(args.sourceId),Number(args.generation)); return null; }
    if (kind === "submitChoice") return this.submitChoice(actor, args);
    const option = semanticOption(kind, args);
    if (!option || !this.state.pending) return { code: "illegal", message: "That command is not available." };
    if (this.state.pending.chooserSeat !== actor) return { code: "illegal", message: "It is not your decision." };
    if (!this.state.pending.options.some((entry) => entry.id === option)) {
      return { code: "hidden-reject", message: "That is not a legal choice." };
    }
    return this.submitChoice(actor, { decisionId: this.state.pending.decisionId, optionIds: [option] });
  }

  private acknowledge(actor: string): { code: string; message: string } | null {
    if (this.state.configFrozen) return { code: "illegal", message: "The rules manifest is already frozen." };
    this.state.acknowledged[actor] = true;
    this.log("public", `${this.name(actor)} acknowledged the rules manifest.`);
    return null;
  }

  private submitDeck(actor: string, deck: DeckList): { code: string; message: string } | null {
    if (this.state.configFrozen) return { code: "illegal", message: "Decks are locked." };
    if (!this.state.acknowledged[actor]) return { code: "illegal", message: "Acknowledge the manifest before submitting a deck." };
    const problem = this.validateDeck(actor, deck);
    if (problem) return { code: "illegal", message: problem };
    for (const card of Object.values(this.state.instances)) {
      if (card.ownerSeat === actor) delete this.state.instances[card.id];
    }
    for (const entry of deck.cards) {
      for (let i = 0; i < entry.count; i += 1) this.makeInstance(actor, entry.definitionId, "submitted");
    }
    this.state.decksSubmitted[actor] = true;
    this.state.openingsSelected[actor] = false;
    this.log("public", `${this.name(actor)} submitted a deck of ${deck.cards.reduce((sum, card) => sum + card.count, 0)} cards.`);
    return null;
  }

  validateDeck(actor: string, deck: DeckList): string | null {
    const seat = faction(this.state, actor);
    if (deck.factionRace !== seat.race) return "The deck race does not match the seat.";
    let total = 0;
    const counts = new Map<string, number>();
    for (const entry of deck.cards) {
      const definition = this.deps.catalog.get(entry.definitionId);
      if (!definition) return "The deck contains an unknown card.";
      const coverage = definition.coverageByRuleset[this.state.manifest.rulesetId];
      if (coverage !== "enabled") return `${definition.name} is not enabled for this ruleset.`;
      total += entry.count;
      counts.set(definition.identityKey, (counts.get(definition.identityKey) ?? 0) + entry.count);
    }
    if (total < this.state.manifest.deckMinimum) return `Original constructed requires at least ${this.state.manifest.deckMinimum} cards.`;
    for (const count of counts.values()) {
      if (count > 3) return "A deck can include at most three copies of a card identity.";
    }
    const ambassadors = deck.cards.filter((entry) => this.deps.catalog.get(entry.definitionId)?.startingAmbassador);
    const ambassadorCount = ambassadors.reduce((sum, entry) => sum + entry.count, 0);
    if (seat.race === "Non-Aligned") {
      if (ambassadorCount < 2) return "Non-Aligned needs two species ambassadors.";
    } else if (ambassadorCount !== 1) return "The deck needs one legal starting ambassador.";
    return null;
  }

  private selectOpening(actor: string, args: Record<string, unknown>): { code: string; message: string } | null {
    if (!this.state.decksSubmitted[actor]) return { code: "illegal", message: "Submit a deck first." };
    const seat = faction(this.state, actor);
    const ambassador = this.state.instances[String(args.ambassadorId)];
    const others = (args.otherIds as string[] | undefined) ?? [];
    if (!ambassador || ambassador.ownerSeat !== actor || ambassador.zone !== "submitted") {
      return { code: "illegal", message: "Choose a starting ambassador from the deck." };
    }
    const ambassadorDef = this.def(ambassador);
    if (!ambassadorDef.startingAmbassador || ambassadorDef.printedRace !== seat.race) {
      return { code: "illegal", message: "That card is not this faction's starting ambassador." };
    }
    if (others.length !== 3) return { code: "illegal", message: "Choose three opening cards besides the ambassador." };
    const types = new Set<string>();
    for (const id of others) {
      const card = this.state.instances[id];
      if (!card || card.ownerSeat !== actor || card.zone !== "submitted" || card.id === ambassador.id) {
        return { code: "illegal", message: "Opening cards must come from the remaining deck." };
      }
      const type = this.def(card).primaryType;
      if (types.has(type)) return { code: "illegal", message: "The three opening cards need distinct primary types." };
      types.add(type);
    }
    let secondary: CardInstance | undefined;
    if (seat.race === "Non-Aligned") {
      secondary = this.state.instances[String(args.secondaryAmbassadorId)];
      if (!secondary || secondary.ownerSeat !== actor) return { code: "illegal", message: "Choose a secondary species ambassador." };
      const secondaryDef = this.def(secondary);
      if (!secondaryDef.startingAmbassador || secondaryDef.species[0] === ambassadorDef.species[0]) {
        return { code: "illegal", message: "The secondary ambassador must be a different species." };
      }
    }
    const crusadeId = args.crusadeId ? String(args.crusadeId) : null;
    let crusade: CardInstance | undefined;
    let crusadeEligible: CardInstance[] = [];
    if (crusadeId) {
      crusade = this.state.instances[crusadeId];
      if (!crusade || crusade.ownerSeat !== actor || crusade.zone !== "submitted") {
        return { code: "illegal", message: "Choose A Crusade from the submitted deck." };
      }
      if (!this.behavior(crusade)?.crusade) {
        return { code: "illegal", message: "That card is not a Crusade setup enhancement." };
      }
      if (others.includes(crusade.id) || crusade.id === ambassador.id || (secondary && crusade.id === secondary.id)) {
        return { code: "illegal", message: "A Crusade is not one of the three opening-hand cards (D04)." };
      }
      const trait = this.behavior(crusade)!.crusade!.pileTrait;
      const reserved = new Set([ambassador.id, crusade.id, ...others, ...(secondary ? [secondary.id] : [])]);
      crusadeEligible = Object.values(this.state.instances).filter(
        (card) =>
          card.ownerSeat === actor &&
          card.zone === "submitted" &&
          !reserved.has(card.id) &&
          this.effectiveBoldTraits(card).some((entry) => entry.toLowerCase() === trait.toLowerCase()),
      );
      if (crusadeEligible.length < 20) {
        return { code: "illegal", message: "Crusade pile must contain at least 20 eligible cards after extraction (D04)." };
      }
      const remainingAfter =
        Object.values(this.state.instances).filter((card) => card.ownerSeat === actor && card.zone === "submitted").length -
        reserved.size -
        crusadeEligible.length;
      if (remainingAfter < 70) {
        return { code: "illegal", message: "After Crusade extraction, at least 70 cards must remain in the draw deck (D04)." };
      }
    }
    this.moveZone(ambassador, "innerCircle");
    ambassador.faceDown = false;
    seat.ambassadorInstanceId = ambassador.id;
    for (const id of others) {
      const card = this.state.instances[id];
      this.moveZone(card, "hand");
      card.faceDown = true;
    }
    if (secondary && !others.includes(secondary.id) && secondary.id !== ambassador.id) {
      this.moveZone(secondary, "hand");
      secondary.faceDown = true;
    }
    if (crusade) {
      // D04: play with ambassador; not a starting-hand card.
      this.moveZone(crusade, "support");
      crusade.faceDown = false;
      crusade.rotated = false;
      this.state.crusadeHostId[actor] = crusade.id;
      const pile = makeRng(this.state).shuffle(crusadeEligible, `crusade-pile:${actor}`);
      for (const card of pile) {
        this.moveZone(card, "crusade");
        card.faceDown = true;
        card.secretKey = `crusade-${this.state.nextSerial++}`;
      }
      this.state.crusadeOrder[actor] = pile.map((card) => card.id);
    }
    const rest = Object.values(this.state.instances).filter((card) => card.ownerSeat === actor && card.zone === "submitted");
    const shuffled = makeRng(this.state).shuffle(rest, `shuffle:${actor}`);
    this.state.deckOrder[actor] = shuffled.map((card) => card.id);
    for (const card of shuffled) {
      this.moveZone(card, "deck");
      card.faceDown = true;
      card.secretKey = `secret-${this.state.nextSerial++}`;
    }
    this.state.openingsSelected[actor] = true;
    this.log("public", `${this.name(actor)} selected an opening${crusade ? " with a Crusade pile" : ""}.`);
    if (this.state.factions.every((entry) => this.state.openingsSelected[entry.seatId])) this.freezeAndStart();
    return null;
  }

  private freezeAndStart(): void {
    this.state.configFrozen = true;
    this.state.status = "playing";
    this.state.turn = 1;
    this.calculateInitiative();
    this.state.phase = "conflict";
    this.state.substep = "declare";
    this.state.cursor = 0;
    this.log("public", "The first turn begins in the Conflict Round.");
    this.promptConflict();
  }

  private submitChoice(actor: string, args: Record<string, unknown>): { code: string; message: string } | null {
    const pending = this.state.pending;
    if (!pending) return { code: "illegal", message: "Nothing is waiting for a choice." };
    if (pending.chooserSeat !== actor) return { code: "illegal", message: "It is not your decision." };
    if (args.decisionId !== pending.decisionId) return { code: "stale-version", message: "That decision is no longer current." };
    const optionIds = (args.optionIds as string[] | undefined) ?? [];
    if (optionIds.length < pending.min || optionIds.length > pending.max) {
      return { code: "illegal", message: "Choose a legal number of options." };
    }
    if (optionIds.some((id) => !pending.options.some((option) => option.id === id))) {
      return { code: "hidden-reject", message: "That is not a legal choice." };
    }
    this.state.pending = null;
    this.resolveOption(actor, pending, optionIds);
    return null;
  }

  private resolveOption(actor: string, pending: PendingChoice, optionIds: string[]): void {
    if (pending.resume.flow === "discard-recovery-payment") {this.finishRecoveryAction(actor,pending,optionIds);return;}
    if (pending.resume.flow === "ordered-discard-target") {this.finishOrderedDiscardAction(actor, pending, optionIds[0]);return;}
    if (pending.resume.flow === "ordered-discard-ready") {
      const queue = pending.resume.queue as Array<{id:string;generation:number}>;
      if (optionIds[0] === "decline") this.promptOrderedDiscardEndReady(queue.slice(1));
      else this.beginOrderedDiscardAction(actor, this.state.instances[queue[0].id], queue);
      return;
    }
    if (pending.resume.flow === "discard-command-order") {this.finishDiscardCommandOrder(actor,pending,optionIds[0]);return;}
    if (pending.resume.flow === "damage-command-protection") {this.finishDamageCommandProtection(actor,pending,optionIds[0]);return;}
    if (pending.resume.flow === "damage-protection") { this.finishDamageProtection(actor, pending, optionIds[0]); return; }
    if (pending.resume.flow === "participation-ability") {
      const card = this.state.instances[String(pending.resume.instanceId)];
      if (!card || card.entryGeneration !== pending.resume.generation) throw new Error("That participant entry changed.");
      const [as, source, fraction] = optionIds[0].split(":") as [AbilityName, AbilityName, string];
      this.participate(actor, String(pending.resume.action), undefined, { source, as, ...(fraction === "half" ? { half: true } : {}) }); return;
    }
    if (pending.resume.flow === "special-attack-ability") {
      const attacker=this.state.instances[String(pending.resume.attackerId)],target=this.state.instances[String(pending.resume.targetId)];
      if(!attacker || !target || attacker.entryGeneration!==pending.resume.attackerGeneration || target.entryGeneration!==pending.resume.targetGeneration || target.controllerSeat!==actor)throw new Error("That special attack entry changed.");
      const ability=optionIds[0] as AbilityName;
      if(!this.specialAttackAbilities(attacker,target,String(pending.resume.action).endsWith(":granted")).includes(ability))throw new Error("That is not a highest target ability.");
      if(!this.abilityUseSources(attacker,ability).length){this.log("public",`${this.def(attacker).name} cannot use the selected ability; no influence is applied.`);this.state.cursor=this.turnOrder().indexOf(attacker.controllerSeat);this.promptAction(false);return;}
      this.attack(String(pending.resume.attackerSeat),String(pending.resume.action),undefined,ability);return;
    }
    if(pending.resume.flow==="activated-conflict-strength"){
      const source=this.state.instances[String(pending.resume.instanceId)];
      if(!source || source.entryGeneration!==pending.resume.generation)throw new Error("That activation source changed.");
      const parts=optionIds[0].split(":"),role=parts.shift() as "support"|"oppose",paid=Number(parts.pop());
      this.finishActivate(actor,source.id,String(pending.resume.conflictId),undefined,undefined,undefined,undefined,undefined,{paid,role,sideSeat:role==="support"?parts.join(":"):undefined});return;
    }
    if(pending.resume.flow==="event-target-conflict"){
      const source=this.state.instances[String(pending.resume.instanceId)],target=this.state.instances[String(pending.resume.targetId)],payer=this.state.instances[String(pending.resume.rotationCostId)];
      if(!source || source.entryGeneration!==pending.resume.sourceGeneration || !target || target.entryGeneration!==pending.resume.targetGeneration || (pending.resume.rotationCostId && (!payer || payer.entryGeneration!==pending.resume.rotationGeneration)))throw new Error("That event entry changed.");
      this.finishPlay(actor,source.id,target.id,undefined,undefined,undefined,payer?.id,undefined,undefined,undefined,undefined,undefined,undefined,optionIds[0]);return;
    }
    if(pending.resume.flow==="combat-return-ability"){
      const attacker=this.state.instances[String(pending.resume.attackerId)],target=this.state.instances[String(pending.resume.targetId)];
      if(!attacker || !target || target.controllerSeat!==actor || attacker.entryGeneration!==pending.resume.attackerGeneration || target.entryGeneration!==pending.resume.targetGeneration)throw new Error("That combat entry changed.");
      this.attack(String(pending.resume.attackerSeat),String(pending.resume.action),pending.resume.selectedSource as AbilityName,pending.resume.selectedEffective as AbilityName,optionIds[0] as AbilityName);return;
    }
    if (pending.resume.flow === "attack-ability") {
      const attacker = this.state.instances[String(pending.resume.attackerId)], target = this.state.instances[String(pending.resume.targetId)];
      if (!attacker || !target || attacker.entryGeneration !== pending.resume.attackerGeneration || target.entryGeneration !== pending.resume.targetGeneration) throw new Error("That attack entry changed.");
      const [effective, source] = optionIds[0].split(":") as [AbilityName, AbilityName];
      this.attack(actor, String(pending.resume.action), source, effective); return;
    }
    if (pending.resume.flow === "fleet-mode") {
      const card = this.state.instances[String(pending.resume.instanceId)], mode = optionIds[0];
      if (!card || !this.inPlay(card) || card.controllerSeat !== actor || card.entryGeneration !== pending.resume.generation ||
          !this.behavior(card)?.fleet?.sponsorModeChoice || !["pre-attack", "leadership", "opposition"].includes(mode)) throw new Error("That sponsored fleet entry changed.");
      card.fleetMode = mode as NonNullable<CardInstance["fleetMode"]>;
      this.log("public", `${this.def(card).name} selects ${mode}.`);
      if (pending.resume.openResponses) this.openResponses("characterSponsored");
      return;
    }
    if (pending.resume.flow === "event-selection") {
      const source = this.mustControlHand(actor, String(pending.resume.instanceId));
      const plan = pending.resume.plan as unknown as EventSelectionPlan;
      if (source.entryGeneration !== plan.sourceGeneration) throw new Error("That event entry changed.");
      if (new Set(optionIds).size !== optionIds.length) throw new Error("Choose each option only once.");
      if (pending.resume.stage === "payment") {
        plan.amount = Number(optionIds[0]);
        this.promptEventSelection(actor, source, plan);
      } else if (pending.resume.stage === "diplomacy") {
        const fields = this.eventDiplomaticFields(actor);
        const key = String(pending.resume.field);
        if (!fields.includes(key)) throw new Error("That tension rating changed.");
        plan.deltas = { ...plan.deltas, [key]: Number(optionIds[0]) };
        this.promptEventSelection(actor, source, plan);
      } else {
        plan.ids = optionIds;
        this.finishPlay(actor, source.id, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, plan);
      }
      return;
    }
    if (pending.resume.flow === "draw-bottom-exhaustion") {
      const card = this.state.instances[optionIds[0]];
      const generations = pending.resume.generations as Record<string, number>;
      if (!card || card.entryGeneration !== generations[card.id] || !this.bottomDrawSacrifices(actor).some(candidate => candidate.id === card.id)) throw new Error("That failed-draw discard changed.");
      this.removeInstance(card, "discard");
      this.promptBottomHand(actor, String(pending.resume.sourceId), Number(pending.resume.bottom));
      return;
    }
    if (pending.resume.flow === "bottom-hand-card") {
      const card = this.state.instances[optionIds[0]];
      const entries = pending.resume.entries as Array<{ id: string; key: string; generation: number }>;
      if (!card || card.ownerSeat !== actor || card.zone !== "hand" || !entries.some(entry => entry.id === card.id && entry.key === card.secretKey && entry.generation === card.entryGeneration)) throw new Error("That hand card changed.");
      this.concealInDeck(actor, [card.id]);
      this.log("public", `${this.name(actor)} places a hand card on the bottom of their deck.`);
      this.promptBottomHand(actor, String(pending.resume.sourceId), Number(pending.resume.remaining) - 1, Number(pending.resume.placed) + 1);
      return;
    }
    if(pending.resume.flow === "activate-led-fleet") {
      const source=this.state.instances[String(pending.resume.instanceId)], target=this.state.instances[optionIds[0]];
      if(!source || source.entryGeneration!==pending.resume.sourceGeneration || !target || target.entryGeneration!==(pending.resume.targetGenerations as Record<string,number>)[target.id] || !ledFleetIds(this.state,source).includes(target.id))throw new Error("That led fleet changed.");
      this.finishActivate(actor,source.id,target.id);return;
    }
    if (pending.resume.flow === "ready-action-cost") {
      const operation = this.state.operations.find(entry=>entry.id===pending.resume.operationId), receipt = operation?.readyReceipt;
      const target = receipt ? this.state.instances[receipt.targetId] : undefined;
      if (!receipt || !target || target.entryGeneration!==receipt.generation || target.controllerSeat!==actor || actor!==pending.resume.controller || !this.readyTargetLegal(actor,{...(pending.resume.spec as ReadyActionSpec),own:false,otherController:false},target)) throw new Error("That ready-cost choice changed.");
      if (optionIds[0] === "pay") {
        const cost = this.hostReadyInfluenceCost(target);
        if (cost!==pending.resume.cost) throw new Error("That ready cost changed.");
        const error = applyInfluence(faction(this.state,actor),cost); if(error)throw new Error(error);
        this.finishReadyAction(receipt,pending.resume.spec as ReadyActionSpec);
      }
      return;
    }
    if (pending.resume.flow === "cycle-hand-return") {
      const entries = pending.resume.entries as Array<{id:string;key:string;generation:number}>;
      if (new Set(optionIds).size !== Number(pending.resume.count) || optionIds.some(id => {const card=this.state.instances[id];return !card || card.ownerSeat!==actor || card.zone!=="hand" || !entries.some(entry=>entry.id===id&&entry.key===card.secretKey&&entry.generation===card.entryGeneration);})) throw new Error("Choose the required number of current hand cards.");
      this.concealInDeck(actor, optionIds); this.shuffleOwnedDeck(actor, "paid-cycle"); return;
    }
    if (pending.resume.flow === "shadow-refresh-offer") {
      const queue = pending.resume.queue as string[], sourceId=String(pending.resume.sourceId);
      if (optionIds[0] === "accept") {if (this.factionMarkTotal(faction(this.state,actor),"shadow")<1)throw new Error("No Shadow marks remain.");this.refreshShadowHand(actor,sourceId,queue);}
      else this.offerShadowRefresh(queue,sourceId); return;
    }
    if (pending.resume.flow === "shadow-refresh-exhaustion") {
      const card=this.state.instances[optionIds[0]];
      if(!card||card.controllerSeat!==actor||card.zone!=="innerCircle"||card.id===faction(this.state,actor).ambassadorInstanceId)throw new Error("Choose an Inner Circle character other than the ambassador.");
      this.removeInstance(card,"discard");delete this.state.instances[card.id];this.state.instances[card.id]=card;this.offerShadowRefresh(pending.resume.queue as string[],String(pending.resume.sourceId));return;
    }

    if(pending.resume.flow==="group-effect-race"){
      const option=optionIds[0];
      const source=this.state.instances[String(pending.resume.sourceId)];if(!source || source.entryGeneration!==pending.resume.generation || source.controllerSeat!==actor || !this.inPlay(source) || !this.effectRaceChoices().includes(option))throw new Error("That group entry changed.");source.chosenEffectRace=option;if(pending.resume.sponsored)this.openResponses("characterSponsored");return;
    }
    if(pending.resume.flow==="activate-named-rotation"){
      const option=optionIds[0];
      const source=this.state.instances[String(pending.resume.instanceId)],target=this.state.instances[option];if(!source || source.entryGeneration!==pending.resume.generation || !target || target.entryGeneration!==(pending.resume.entries as Record<string,number>)[option])throw new Error("That rotation source changed.");
      if(pending.resume.targetGeneration!==undefined && this.state.instances[String(pending.resume.targetId)]?.entryGeneration!==pending.resume.targetGeneration)throw new Error("That ability target changed.");
      const activated=characterActivatedChoices(this.behavior(source)).find(c=>c.choiceId===pending.resume.choiceId)??activatedOf(this.behavior(source));if(!activated)throw new Error("That ability changed.");this.finishActivate(actor,source.id,pending.resume.targetId?String(pending.resume.targetId):null,undefined,undefined,activated,undefined,undefined,undefined,{id:target.id,generation:target.entryGeneration});return;
    }
    if(pending.resume.flow==="activate-group-support-side"){
      const option=optionIds[0];
      const source=this.state.instances[String(pending.resume.instanceId)];if(!source||source.entryGeneration!==pending.resume.generation)throw new Error("That ability source changed.");
      const activated=characterActivatedChoices(this.behavior(source)).find(c=>c.choiceId===pending.resume.choiceId);if(!activated)throw new Error("That ability changed.");
      this.finishActivate(actor,source.id,String(pending.resume.targetId),undefined,undefined,activated,undefined,undefined,{paid:0,role:"support",sideSeat:option});return;
    }
    if(pending.resume.flow==="activate-own-tension-race"){
      const option=optionIds[0];
      const source=this.state.instances[String(pending.resume.instanceId)];if(!source || source.entryGeneration!==pending.resume.generation)throw new Error("That group entry changed.");this.finishActivate(actor,source.id,null,undefined,option);return;
    }
    if (pending.resume.flow === "discarded-conflict") { this.finishDiscardedConflict(actor, optionIds[0], pending); return; }
    if (pending.resume.flow === "typed-hand-discard") {
      const card = this.state.instances[optionIds[0]];
      if (!card || card.ownerSeat !== actor || card.zone !== "hand" || card.id === pending.resume.sourceId || this.def(card).primaryType !== pending.resume.cardType) throw new Error("Choose a matching card from your hand.");
      const sourceId = String(pending.resume.sourceId);
      const play = this.state.eventPlays.slice().reverse().find(entry => entry.sourceInstanceId === sourceId);
      if (!play) throw new Error("That event play is unavailable.");
      this.moveZone(card, "discard"); card.faceDown = false; card.controllerSeat = card.ownerSeat;
      const before = this.state.operations.length;
      this.recordingEventEffects = true;
      try { this.recordBenefit({ kind: "handDiscard", seatId: actor, targetInstanceId: card.id, targetEntryGeneration: card.entryGeneration, amount: 1, sourceInstanceId: sourceId }); }
      finally { this.recordingEventEffects = false; }
      play.operationIds.push(...this.state.operations.slice(before).map(entry => entry.id));
      this.log("public", this.name(actor) + " discards " + this.def(card).name + ".");
      this.beginTypedHandDiscard(String(pending.resume.effectActor), sourceId, actor, String(pending.resume.cardType), Number(pending.resume.remaining) - 1);
      return;
    }
    if (pending.resume.flow === "optional-hand-inspection") {
      if (optionIds[0] === "decline") return;
      const seatId = optionIds[0];
      if (!activeFactions(this.state).some(seat => seat.seatId === seatId && seatId !== actor)) throw new Error("Choose another active player.");
      const hand = this.hand(seatId);
      const picked = makeRng(this.state).shuffle(hand, "inspect-random:" + this.state.sequence).slice(0, Number(pending.resume.amount));
      this.beginCardInspection(actor, String(pending.resume.sourceId), picked, "hand"); return;
    }
    if (pending.resume.flow === "drawn-discard") {
      const card = this.state.instances[optionIds[0]], ids = pending.resume.ids as string[];
      if (!card || !ids.includes(card.id) || !(pending.resume.entries as Array<{ id: string; key: string; generation: number }>).some(entry => entry.id === card.id && entry.key === card.secretKey && entry.generation === card.entryGeneration) || card.ownerSeat !== actor || card.zone !== "hand") throw new Error("Choose one of the cards just drawn.");
      this.moveZone(card, "discard"); card.faceDown = false;
      this.log("public", this.name(actor) + " discards " + this.def(card).name + ".");
      this.promptDrawnDiscard(actor, String(pending.resume.sourceId), ids.filter(id => id !== card.id), Number(pending.resume.remaining) - 1, pending.resume.entries as Array<{ id: string; key: string; generation: number }>); return;
    }
    if (pending.resume.flow === "event-draw-exhaustion") {
      const card = this.state.instances[optionIds[0]];
      if (!card || card.controllerSeat !== actor || card.zone !== "innerCircle" || card.id === faction(this.state, actor).ambassadorInstanceId) throw new Error("Choose an Inner Circle character other than your ambassador.");
      this.removeInstance(card, "discard");
      this.promptDrawnDiscard(actor, String(pending.resume.sourceId), pending.resume.ids as string[], Number(pending.resume.remaining), pending.resume.entries as Array<{ id: string; key: string; generation: number }>); return;
    }
    if (pending.resume.flow === "enhancement-highest-ability") {
      const source = this.state.instances[String(pending.resume.instanceId)], host = this.state.instances[String(pending.resume.hostId)];
      if (!source || !host || source.entryGeneration !== pending.resume.sourceGeneration || host.entryGeneration !== pending.resume.hostGeneration) throw new Error("That enhancement or host has left play.");
      this.applyAttachEnhancement(actor, source.id, host.id, Boolean(pending.resume.openResponses), optionIds[0] as AbilityName); return;
    }
    if(pending.resume.flow==="declare-psi-inspection"){
      const source=this.state.instances[String(pending.resume.sourceId)],target=optionIds[0];if(!source||source.entryGeneration!==pending.resume.generation||!this.canDeclarePsiInspection(actor,source)||!activeFactions(this.state).some(seat=>seat.seatId===target&&target!==actor))throw new Error("That additional conflict changed.");
      this.payStandstillInitiateCost(actor);this.rotateCard(source,actor);beginCardAction(this.state,source,"declare-inspection");const conflict=this.addConflict({alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null,origin:"group",initiatorSeat:actor,type:"psi",cardInstanceId:null,behaviorId:"conflict.psi-corps-inspection",faceDown:false,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,deckInspectionReward:{sourceId:source.id,deckSeat:target,amount:4}});conflict.targetFactionSeat=target;this.promptConflict();return;
    }
    if(pending.resume.flow==="inspection-bottom"){
      const selected=optionIds[0];if(selected==="decline"){if(pending.resume.afterConflictId && pending.resume.afterConflictId===this.state.resolvingConflictId)this.continueResolvedConflict(this.currentResolving()!);return;}
      const entries=pending.resume.entries as Array<{id:string;key:string;generation:number}>,card=this.state.instances[selected],seatId=String(pending.resume.deckSeat);
      if(!card||!entries.some(e=>e.id===selected&&e.key===card.secretKey&&e.generation===card.entryGeneration)||card.zone!=="deck"||card.ownerSeat!==seatId||!(this.state.deckOrder[seatId]??[]).includes(selected))throw new Error("That inspected card changed.");
      this.state.deckOrder[seatId]=this.state.deckOrder[seatId].filter(id=>id!==selected).concat(selected);if(pending.resume.afterConflictId && pending.resume.afterConflictId===this.state.resolvingConflictId)this.continueResolvedConflict(this.currentResolving()!);return;
    }
    if(pending.resume.flow==="inspection-hand-target"){
      if(optionIds[0]==="decline")return;const seatId=optionIds[0].replace(/^seat:/,"");if(!activeFactions(this.state).some(f=>f.seatId===seatId))throw new Error("Choose an active player.");
      const cards=this.hand(seatId),remaining=Number(pending.resume.remaining)-1,sourceId=String(pending.resume.sourceId);
      if(!cards.length){this.promptPaidHandInspection(actor,sourceId,remaining);return;}
      this.beginCardInspection(actor,sourceId,cards,"hand");if(this.state.pending)this.state.pending.resume.inspectionNext={kind:"hands",remaining,sourceId};return;
    }
    if(pending.resume.flow==="inspection-rotation-costs"){
      const source=this.state.instances[String(pending.resume.sourceId)],entries=pending.resume.entries as Record<string,number>;
      if(!source||source.entryGeneration!==pending.resume.generation||!this.behavior(source)?.event?.rotationInspectionTrait)throw new Error("That event source changed.");
      source.inspectionRotationCosts=optionIds.map(id=>({id,generation:entries[id]}));this.finishPlay(actor,source.id,null);return;
    }
    if (pending.resume.flow === "hand-inspection") {
      const next=pending.resume.inspectionNext as Record<string,unknown>|undefined;
      if (optionIds[0] === "done") {if(next?.kind==="bottom")this.promptInspectedBottom(actor,String(pending.resume.sourceId),String(next.deckSeat),next.entries as Array<{id:string;key:string;generation:number}>,next.afterConflictId?String(next.afterConflictId):undefined);if(next?.kind==="hands")this.promptPaidHandInspection(actor,String(next.sourceId),Number(next.remaining));return;}
      if (!optionIds[0].startsWith("page:")) throw new Error("Finish reviewing the hand.");
      this.promptHandInspection(actor, String(pending.resume.sourceId), pending.resume.cards as Array<{ id: string; key: string; generation: number }>, Number(optionIds[0].slice(5)), pending.resume.zone === "deck" ? "deck" : "hand");
      if(next&&this.state.pending)this.state.pending.resume.inspectionNext=next;return;
    }
    if (pending.resume.flow === "variable-influence") {
      const source = this.state.instances[String(pending.resume.instanceId)];
      const target = this.state.instances[String(pending.resume.targetId)] ?? source;
      if (!source || source.entryGeneration !== pending.resume.sourceGeneration || !target || target.entryGeneration !== pending.resume.targetGeneration) throw new Error("That payment's source or target has left play.");
      const amount = Number(optionIds[0]);
      if (!Number.isInteger(amount) || amount < 0) throw new Error("Choose an influence amount.");
      if (pending.resume.mode === "event") this.finishPlay(actor, source.id, String(pending.resume.targetId) || null, undefined, undefined, undefined, undefined, undefined, amount);
      else this.finishActivate(actor, source.id, String(pending.resume.targetId) || null, undefined, undefined, undefined, undefined, amount);
      return;
    }
    if (pending.resume.flow === "event-participant-role") {
      this.finishPlay(actor, String(pending.resume.instanceId), String(pending.resume.targetId), undefined, undefined, undefined, undefined, optionIds[0] as "support" | "oppose"); return;
    }
    if (pending.resume.flow === "build-pick") { this.build(actor, optionIds[0]); return; }
    if (pending.resume.flow === "activate-purge-mark") {
      this.finishActivate(actor, String(pending.resume.instanceId), String(pending.resume.targetId), undefined, undefined, undefined, optionIds[0] as MarkName); return;
    }
    const option = optionIds[0] ?? "decline";
    const kind = String(pending.resume.flow ?? pending.kind);
    if (kind === "character-ability-use") {
      const card = this.state.instances[String(pending.resume.instanceId)];
      const target = this.state.instances[String(pending.resume.targetId)];
      if (!card || card.entryGeneration !== pending.resume.generation || card.controllerSeat !== actor ||
          (pending.resume.targetId && (!target || target.entryGeneration !== pending.resume.targetGeneration))) throw new Error("That ability choice refers to an earlier entry.");
      if (!ABILITIES.includes(option as AbilityName)) throw new Error("Choose a legal source ability.");
      return pending.resume.mode === "attack"
        ? this.attack(actor, String(pending.resume.action), option as AbilityName, pending.resume.selectedEffective as AbilityName | undefined)
        : this.participate(actor, String(pending.resume.action), option as AbilityName);
    }
    if (kind === "homeworld-bonus") return this.finishHomeworldBonus(actor, option, pending);
    if (kind === "declare") return this.resolveDeclare(actor, option);
    if (kind === "war-target") return this.resolveWarTarget(actor, option, pending);
    if (kind === "action" || kind === "mercenary-action") return this.resolveAction(actor, option, kind === "mercenary-action");
    if (kind === "event-mark-cost") return this.finishPlay(actor, String(pending.resume.instanceId), pending.resume.targetId ? String(pending.resume.targetId) : null, undefined, undefined, option);
    if (kind === "target") return this.resolveTarget(actor, option, pending);
    if (kind === "tension-destination") {
      if (pending.resume.mode === "activate") {
        const destSeat = option.startsWith("seat:") ? option.slice("seat:".length) : option;
        return this.finishActivate(
          actor,
          String(pending.resume.instanceId),
          String(pending.resume.targetId || "") || null,
          undefined,
          destSeat,
        );
      }
      const race = option.startsWith("race:") ? option.slice("race:".length) : option;
      return this.finishPlay(
        actor,
        String(pending.resume.instanceId),
        String(pending.resume.targetId || "") || null,
        undefined,
        race,
      );
    }
    if (kind === "signed-delta") {
      const match = option.match(/^delta:([+-]?\d+)$/);
      const amount = match ? Number(match[1]) : 0;
      if (pending.resume.mode === "activate") {
        if(pending.resume.sourceGeneration!==undefined && this.state.instances[String(pending.resume.instanceId)]?.entryGeneration!==pending.resume.sourceGeneration)throw new Error("That ability source changed.");
        return this.finishActivate(
          actor,
          String(pending.resume.instanceId),
          String(pending.resume.targetId || "") || null,
          amount,
          pending.resume.destinationFactionSeat
            ? String(pending.resume.destinationFactionSeat)
            : undefined,
        );
      }
      return this.finishPlay(
        actor,
        String(pending.resume.instanceId),
        String(pending.resume.targetId || "") || null,
        amount,
        pending.resume.destinationRace ? String(pending.resume.destinationRace) : undefined,
      );
    }
    if (kind === "sponsor-destination") {
      return this.beginSponsor(actor, String(pending.resume.instanceId), option);
    }
    if(pending.resume.flow === "generated-discard-type"){
      const source=this.state.instances[String(pending.resume.sourceId)];
      if(!ABILITIES.includes(option as AbilityName) || !source || source.entryGeneration!==pending.resume.sourceGeneration || !this.inPlay(source) || this.hostTextBlanked(source) || !this.behavior(source)?.enhancement?.generatedDiscardConflict || this.activeTurnRules("no-conflicts").length)throw new Error("That generated conflict is no longer legal.");
      this.addConflict({origin:"agenda",initiatorSeat:actor,type:option,cardInstanceId:null,behaviorId:"enhancement.generated-discard",alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null,faceDown:false,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardSourceOnWin:{id:source.id,generation:source.entryGeneration}});
      this.state.cursor++;this.promptConflict();return;
    }
    if(pending.resume.flow === "find-focus-agenda"){this.finishFindFocus(actor,pending,option);return;}
    if (pending.resume.flow === "filtered-deck-search") {
      const filter = pending.resume.filter as DeckSearchFilter;
      if (!(pending.resume.ids as string[]).includes(option) || !this.deck(actor).some((entry) => entry.id === option && this.matchesDeckSearch(entry, filter))) throw new Error("That card is not a legal search selection.");
      this.finishFilteredSearch(actor, [option]);
      return;
    }
    if (pending.resume.flow === "event-rotation-cost" || pending.resume.flow === "event-strength-choice") {
      const source = this.state.instances[String(pending.resume.instanceId)], targetId = String(pending.resume.targetId ?? "") || null;
      const generations = pending.resume.rotationGenerations as Record<string, number> | undefined;
      const rotationId = pending.resume.flow === "event-rotation-cost" ? option : String(pending.resume.rotationCostId);
      if (!source || (pending.resume.sourceGeneration !== undefined && source.entryGeneration !== pending.resume.sourceGeneration) ||
          (generations?.[rotationId] !== undefined && this.state.instances[rotationId]?.entryGeneration !== generations[rotationId]) ||
          (pending.resume.targetGeneration !== undefined && this.state.instances[targetId!]?.entryGeneration !== pending.resume.targetGeneration)) throw new Error("The event payment or target entry changed.");
      const strength = pending.resume.flow === "event-strength-choice" ? (option === "oppose" ? { role: "oppose" as const } : { role: "support" as const, sideSeat: option.slice(8) }) : undefined;
      return this.finishPlay(actor, source.id, targetId, undefined, undefined, undefined, rotationId, undefined, pending.resume.variableAmount as number | undefined, undefined, undefined, strength);
    }
    if(pending.resume.flow==="tension-fleet-support"){
      const source=this.state.instances[String(pending.resume.sourceId)],legal=source&&this.lowerTensionSupportOptions(actor,source),chosen=legal&&legal.find(entry=>entry.id===option);
      if(!source || source.entryGeneration!==pending.resume.generation || !chosen)throw new Error("That fleet support source, side or conflict changed.");
      this.rotateCard(source,actor);beginCardAction(this.state,source,"support");
      chosen.conflict.commitments.push({instanceId:source.id,entryGeneration:source.entryGeneration,seatId:source.controllerSeat,sideSeat:chosen.sideSeat,role:"support",sourceAbility:"military",asAbility:"military"});
      this.applyParticipationEntry(chosen.conflict,source,true);this.joinFleetLeaders(chosen.conflict,source);this.noteChance(actor,true);this.afterAction(actor,true);return;
    }
    if(pending.resume.flow==="mandatory-fleet-opposition"){
      const frame=this.state.mandatoryFleetOpposition,source=frame&&this.state.instances[frame.fleetId];
      if(!frame || !source || source.entryGeneration!==frame.generation || source.controllerSeat!==actor)throw new Error("That mandatory fleet entry changed.");
      const eligible=this.mandatoryOppositionConflicts(source);
      if(eligible.length){
        const conflict=eligible.find(c=>c.id===option);if(!conflict)throw new Error("That mandatory opposition is no longer legal.");
        this.rotateCard(source);beginCardAction(this.state,source,"oppose");
        conflict.commitments.push({instanceId:source.id,entryGeneration:source.entryGeneration,seatId:actor,sideSeat:actor,role:"oppose",sourceAbility:"military",asAbility:"military"});
        this.applyParticipationEntry(conflict,source,true);this.joinFleetLeaders(conflict,source);
      }
      this.state.pending=frame.priorPending;this.state.mandatoryFleetOpposition=undefined;return;
    }
    if(pending.resume.flow==="isa-ambassador-repair"){
      const source=this.state.instances[String(pending.resume.sourceId)],ambassador=this.ambassadorCard(faction(this.state,actor)),amount=Number(option);
      if(!source || source.entryGeneration!==pending.resume.generation || !ambassador || ambassador.id!==pending.resume.ambassadorId || ambassador.entryGeneration!==pending.resume.ambassadorGeneration || !this.canIsaAmbassadorRepair(actor,source) || !Number.isInteger(amount) || amount<1 || amount>this.isaRepairMaximum(source))throw new Error("That ISA repair payment or target changed.");
      this.rotateCard(ambassador,actor);beginCardAction(this.state,ambassador,"isa-repair");
      this.applyOps(actor,source,[{op:"removeDamage",kind:"normal",amount,repair:true}],[source.id]);this.noteChance(actor,true);this.afterAction(actor,true);return;
    }
    if(pending.resume.flow==="rangers-transfer"){
      const frame=this.state.isaFleetTransfer,fleet=frame&&this.state.instances[frame.fleetId],candidate=this.rangersTransferCandidate();
      if(!frame || !fleet || fleet.entryGeneration!==frame.generation || fleet.controllerSeat!==actor)throw new Error("That transfer source changed.");
      if(candidate?.fleet.id===fleet.id){if(!candidate.targets.includes(option))throw new Error("That ISA recipient is no longer legal.");this.transferControl(fleet,option,{});this.moveZone(fleet,"support");}
      this.state.pending=frame.priorPending;this.state.isaFleetTransfer=undefined;return;
    }
    if(pending.resume.flow==="faction-enhancement-destination"){
      const source=this.state.instances[String(pending.resume.sourceId)];
      if(!source || source.entryGeneration!==pending.resume.sourceGeneration || source.zone!=="hand" || source.ownerSeat!==actor)throw new Error("That faction enhancement source changed.");
      if(option.startsWith("relay:")){
        const host=this.legalIsaEnhancementHosts(source).find(host=>host.id===option.slice(6));
        if(!host || !(pending.resume.hosts as Array<{id:string;generation:number}>).some(ref=>ref.id===host.id && ref.generation===host.entryGeneration))throw new Error("That shared enhancement host changed.");
        source.sponsorshipFactionDestination={kind:"isa-relay",hostId:host.id,generation:host.entryGeneration};
      }else{
        const seatId=option.slice("faction:".length);if(!option.startsWith("faction:") || !this.legalFactionEnhancementTargets(source).includes(seatId))throw new Error("That faction target is no longer legal.");source.sponsorshipFactionDestination={kind:"faction",seatId};
      }
      this.beginSponsor(actor,source.id);return;
    }
    if (pending.resume.flow === "enhance-faction") {
      const source = this.state.instances[String(pending.resume.instanceId)];
      if (!source || source.controllerSeat !== actor || source.zone !== "support" || (pending.resume.sourceGeneration !== undefined && source.entryGeneration !== pending.resume.sourceGeneration) || !this.legalFactionEnhancementTargets(source).includes(option)) throw new Error("That faction enhancement target is not legal.");
      source.enhancedFactionSeat = option;
      this.openResponses("characterSponsored");
      return;
    }
    if (kind === "sponsor-enhancement-host") return this.beginSponsor(actor, String(pending.resume.instanceId), undefined, option);
    if(pending.resume.flow==="sponsorship-race"){
      const source=this.state.instances[String(pending.resume.instanceId)],host=this.state.instances[String(pending.resume.hostId)];
      if(source?.entryGeneration!==pending.resume.sourceGeneration || host?.entryGeneration!==pending.resume.hostGeneration)throw new Error("That race choice refers to an earlier card entry.");
      return this.applyAttachEnhancement(actor,source.id,host.id,Boolean(pending.resume.openResponses),undefined,option);
    }
    if (pending.resume.flow === "agenda-cycle-hand") return this.finishCycleHand(actor, option, pending);
    if (kind === "sponsor-pick") {
      if (pending.resume.mode === "promote") return this.finishPromote(actor, String(pending.resume.instanceId), option);
      const entering = this.state.instances[String(pending.resume.instanceId)];
      const generations = pending.resume.sponsorGenerations as Record<string, number> | undefined;
      if ((pending.resume.sourceGeneration !== undefined && entering?.entryGeneration !== pending.resume.sourceGeneration) || (generations?.[option] !== undefined && this.state.instances[option]?.entryGeneration !== generations[option])) throw new Error("The sponsorship choice changed.");

      return this.finishSponsor(
        actor,
        String(pending.resume.instanceId),
        option,
        pending.resume.destinationSeat ? String(pending.resume.destinationSeat) : actor,
      );
    }
    if (kind === "attach-linked-location") {
      return this.finishAttachLinkedLocation(actor, String(pending.resume.instanceId), option, pending);
    }
    if (kind === "psi-bid-sign") {
      return this.finishPsiInfluenceBid(actor, String(pending.resume.instanceId), Number(pending.resume.amount), option);
    }
    if (kind === "densha-reveal") {
      return this.finishDenshaReveal(actor, option, pending);
    }
    if (kind === "response") return this.resolveResponse(actor, option, String(pending.resume.trigger ?? ""));
    if (kind === "aftermath") return this.resolveAftermath(actor, option);
    if (kind === "fleet-conflict-target") return this.finishFleetConflictTarget(actor, option, pending);
    if (kind === "location-conflict-target") return this.finishLocationConflictTarget(actor, option, pending);
    if (kind === "character-conflict-target") return this.finishCharacterConflictTarget(actor, option, pending);
    if (kind === "faction-conflict-target") return this.finishFactionConflictTarget(actor, option, pending);
    if (kind === "agenda-conflict-target") return this.finishAgendaConflictTarget(actor, option, pending);
    if (kind === "discard-character-conflict-target") {
      return this.finishDiscardCharacterConflictTarget(actor, option, pending);
    }
    if (kind === "any-in-play-conflict-target") {
      return this.finishAnyInPlayConflictTarget(actor, option, pending);
    }
    if (kind === "news-of-defeat-ability") {
      const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
      const card = this.state.instances[String(pending.resume.instanceId)];
      const targetId = String(pending.resume.targetId ?? "");
      if (!conflict || !card || !targetId || !option.startsWith("ability:")) {
        throw new Error("That ability choice is not legal.");
      }
      this.finishAftermathPlay(
        actor,
        card,
        conflict,
        [targetId],
        undefined,
        option.slice("ability:".length) as AbilityName,
      );
      return;
    }
    if (kind === "council-vote-order") {
      const order=pending.resume.order as string[], index=Number(pending.resume.index);
      const rearranged=[...order.slice(0,index),option,...order.slice(index).filter(id=>id!==option)];
      this.askVote(rearranged,index,pending.resume.votes as Record<string,string>,Boolean(pending.resume.isa),Boolean(pending.resume.league),false,true); return;
    }
    if (kind === "council-discard") {
      const effect=this.state.councilVoteEffect, entries=pending.resume.entries as Record<string,number>;
      if (!effect || actor!==effect.actorSeat || !optionIds.every(id=>this.state.instances[id]?.zone==="hand" && this.state.instances[id].ownerSeat===actor && this.state.instances[id].entryGeneration===entries[id])) throw new Error("Those hand entries changed.");
      const start=this.state.operations.length;this.recordingEventEffects=true;
      try {this.withDiscardBatch(() => {
        for(const id of optionIds){const card=this.state.instances[id];this.moveZone(card, "discard");card.faceDown=false;this.recordBenefit({kind:"handDiscard",seatId:actor,amount:1,targetInstanceId:id,targetEntryGeneration:card.entryGeneration});}
      });}
      finally {this.recordingEventEffects=false;}
      this.linkCouncilVoteOperations(effect,start);this.state.councilVoteEffect=undefined;
      if(effect.aftermathPlayId)this.advanceAftermathRound();return;
    }
    if (kind === "activate-choice") {
      if (pending.resume.sourceGeneration !== undefined && this.state.instances[String(pending.resume.instanceId)]?.entryGeneration !== pending.resume.sourceGeneration) throw new Error("That ability source changed.");
      return this.beginActivateWithChoice(actor, String(pending.resume.instanceId), option);
    }
    if (kind === "shadow-assault-win") return this.finishShadowAssaultWin(actor, option, pending);
    if (kind === "return-conflict-hand") return this.finishReturnConflictToHand(actor, option, pending);
    if (kind === "casualty-reports-discard") return this.finishCasualtyReportsDiscard(actor, option, pending);
    if (kind === "well-publicized-media") return this.finishWellPublicized(actor, option, pending);
    if (kind === "purge-disloyal-discard") return this.finishPurgeDisloyalDiscard(actor, option, pending);
    if (kind === "discard-target-group") return this.finishDiscardTargetControlledGroup(actor, option, pending);
    if (kind === "discard-sv-mark-cards") return this.finishDiscardSvMarkCards(actor, optionIds, pending);
    if (kind === "aftermath-copies") {
      const source = this.state.instances[String(pending.resume.instanceId)], entries = pending.resume.generations as Record<string,number>;
      const ability = source ? this.behavior(source)?.aftermath?.activated : undefined;
      if (!source || !ability?.discardMatchingAftermaths || source.entryGeneration !== pending.resume.generation || source.controllerSeat !== actor || !this.inPlay(source) || this.hostTextBlanked(source) || source.neutralized || new Set(optionIds).size !== ability.discardMatchingAftermaths || !optionIds.every(id => this.aftermathCopyCandidates(actor,source).some(c => c.id === id && c.entryGeneration === entries[id])) || !optionIds.some(id => !this.hostTextBlanked(this.state.instances[id]))) throw new Error("Those aftermath copies changed.");
      if (source.neutralizedAtTurn === this.state.turn || this.actionBanned(source,"activate:default")) throw new Error("That aftermath cannot act.");
      const action = beginCardAction(this.state, source, "activate:default"), previousActionId = this.currentSourceActionId;
      this.currentSourceActionId = action.id;
      try { this.withDiscardBatch(() => {for (const id of optionIds) this.removeInstance(this.state.instances[id], "discard");}); this.applyOps(actor, source, ability.ops, []); }
      finally { this.currentSourceActionId = previousActionId; }
      this.noteChance(actor,true); if (this.state.pending) this.defer(actor,true); else this.afterAction(actor,true); return;
    }
    if (kind === "development-ability") {
      const source = this.state.instances[String(pending.resume.instanceId)], host = this.state.instances[String(pending.resume.targetId)];
      const conflict = this.state.conflicts.find(c => c.id === pending.resume.conflictId);
      if (!source || !host || !conflict || source.entryGeneration !== pending.resume.sourceGeneration || host.entryGeneration !== pending.resume.hostGeneration) throw new Error("That aftermath entry changed.");
      return this.finishAftermathPlay(actor, source, conflict, [host.id], undefined, undefined, undefined, option as AbilityName);
    }
    if(kind==="ability-permission-target"){
      const plan=this.abilityActionPlans(actor).find(p=>p.id===pending.resume.grantId && p.payer.id===pending.resume.payerId);
      if(!plan || plan.payer.entryGeneration!==pending.resume.payerGeneration || plan.source?.entryGeneration!==pending.resume.sourceGeneration || this.state.instances[option]?.entryGeneration!==(pending.resume.entries as Record<string,number>)[option])throw new Error("That action source or target entry changed.");
      this.finishAbilityAction(actor,plan,option);return;
    }
    if (kind === "aftermath-target") {
      const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
      const card = this.state.instances[String(pending.resume.instanceId)];
      if (!conflict || !card) throw new Error("That aftermath target is not legal.");
      if (pending.resume.sourceGeneration !== undefined && (card.entryGeneration !== pending.resume.sourceGeneration || this.state.instances[option]?.entryGeneration !== (pending.resume.targetGenerations as Record<string, number>)[option])) throw new Error("That aftermath entry changed.");
      this.finishAftermathPlay(actor, card, conflict, [option]);
      return;
    }
    if(kind==="aftermath-attack-mark"){
      const card=this.state.instances[String(pending.resume.instanceId)],host=this.state.instances[String(pending.resume.targetId)],conflict=this.state.conflicts.find(c=>c.id===pending.resume.conflictId);
      if(!card || !host || !conflict || card.entryGeneration!==pending.resume.sourceGeneration || host.entryGeneration!==pending.resume.hostGeneration)throw new Error("That aftermath entry changed.");
      const spec=this.behavior(card)?.aftermath?.attackMark,choices=spec?this.attackMarkChoices(actor,conflict,spec):[];
      if(!choices.some(c=>c.id===option && c.generation===(pending.resume.entries as Record<string,number|undefined>)[option]))throw new Error("That attack destination changed.");
      this.finishAftermathPlay(actor,card,conflict,[host.id],undefined,undefined,undefined,undefined,option);return;
    }
    if (kind === "purge-mark-aftermath") {
      const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
      const card = this.state.instances[String(pending.resume.instanceId)];
      const targetId = String(pending.resume.targetId ?? "");
      if (!conflict || !card || !targetId || !option.startsWith("mark:")) {
        throw new Error("That mark choice is not legal.");
      }
      this.finishAftermathPlay(actor, card, conflict, [targetId], option.slice("mark:".length) as MarkName);
      return;
    }
    if (kind === "focus-efforts-reduce" || kind === "focus-efforts-raise") {
      const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
      const card = this.state.instances[String(pending.resume.instanceId)];
      const targetId = String(pending.resume.targetId ?? "");
      if (!conflict || !card || !targetId || !option.startsWith("ability:")) {
        throw new Error("That ability choice is not legal.");
      }
      const ability = option.slice("ability:".length) as AbilityName;
      const reduceAbility =
        kind === "focus-efforts-reduce" ? ability : (pending.resume.reduceAbility as AbilityName | undefined);
      const raiseAbility = kind === "focus-efforts-raise" ? ability : undefined;
      this.finishAftermathPlay(actor, card, conflict, [targetId], undefined, reduceAbility, raiseAbility);
      return;
    }
    if (kind === "repair-amount") {
      const card=this.state.instances[String(pending.resume.instanceId)];
      if (!card || card.entryGeneration!==pending.resume.generation || card.controllerSeat!==actor) throw new Error("That repair target has changed.");
      this.repair(actor,card.id,Number(option));return;
    }
    if (kind === "flagship-transfer") return this.finishFlagshipTransfer(actor, option, pending);
    if (kind === "sustain") return this.finishSustain(actor, optionIds, pending);
    if (kind === "search") return this.finishSearch(actor, option, pending);
    if (kind === "vote") return this.finishVote(actor, option, pending);
    if (kind === "discard") return this.finishDiscard(actor, optionIds, pending);
    if (kind === "buy") return this.finishBuy(actor, option);
    if (kind === "forfeit-pick") return this.finishForfeitPick(actor, option);
    if (kind === "chaos") return this.finishChaos(actor, option);
    if (kind === "order") return this.finishOrder();
    if (kind === "filter") {
      const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
      if (conflict && option.startsWith("filter:")) {
        const [, type, won] = option.split(":");
        conflict.selectedFilter = { type, won: won === "won" };
      }
      this.openAftermath();
      return;
    }
    if (kind === "destined-filter") {
      const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
      if (conflict) {
        const [type, result] = option.split(":");
        conflict.selectedFilter = { type, won: result === "won" };
        this.log("public", `Destined to Be selects ${type}/${result}.`);
      }
      return;
    }
    if (kind === "tualakh-ability") {
      const card = this.state.instances[String(pending.resume.instanceId)];
      if (card) {
        const keep = option as AbilityName;
        for (const ability of ["diplomacy", "intrigue", "leadership"] as const) {
          const printed = this.def(card).printedAbilities[ability] ?? 0;
          if (ability === keep) card.printedDelta[ability] = 0;
          else card.printedDelta[ability] = -printed;
        }
        this.log("public", `${this.def(card).name} keeps printed ${keep}; other abilities become zero.`);
      }
      if (pending.resume.openResponses) this.openResponses("characterSponsored");
      return;
    }
    if (kind === "event-ambassador-conversion") {
      const source = this.state.instances[String(pending.resume.instanceId)], target = this.state.instances[String(pending.resume.targetId)];
      if (!source || !target || source.entryGeneration !== pending.resume.sourceGeneration || target.entryGeneration !== pending.resume.targetGeneration || faction(this.state, actor).ambassadorInstanceId !== target.id) throw new Error("That ambassador conversion refers to an earlier entry.");
      const [amount, to] = option.split(":");
      return this.finishPlay(actor, source.id, target.id, undefined, undefined, undefined, undefined, undefined, undefined, to as MarkName, Number(amount));
    }
    if (kind === "event-mark-conversion") {
      const source = this.state.instances[String(pending.resume.instanceId)], target = this.state.instances[String(pending.resume.targetId)];
      if (!source || !target || source.entryGeneration !== pending.resume.sourceGeneration || target.entryGeneration !== pending.resume.targetGeneration) throw new Error("That conversion refers to an earlier entry.");
      if (option !== "doom" && option !== "destiny") throw new Error("Choose Doom or Destiny.");
      return this.finishPlay(actor, source.id, target.id, undefined, undefined, undefined, undefined, undefined, undefined, option);
    }
    if (kind === "activate-target") {
      const choiceId = pending.resume.choiceId ? String(pending.resume.choiceId) : undefined;
      const card = this.state.instances[String(pending.resume.instanceId)];
      const generations = pending.resume.targetGenerations as Record<string, number> | undefined;
      if ((pending.resume.sourceGeneration !== undefined && card?.entryGeneration !== pending.resume.sourceGeneration) ||
          (generations?.[option] !== undefined && this.state.instances[option]?.entryGeneration !== generations[option])) throw new Error("That ability choice refers to an earlier card entry.");
      const choices = characterActivatedChoices(this.behavior(card));
      const selected = choiceId
        ? choices.find((choice, index) => (choice.choiceId ?? `choice:${index}`) === choiceId)
        : undefined;
      return this.finishActivate(actor, String(pending.resume.instanceId), option, undefined, undefined, selected);
    }
    if (kind === "event-chosen-influence") {
      const source = this.state.instances[String(pending.resume.instanceId)], targetId = String(pending.resume.targetId ?? "") || null;
      if (source?.entryGeneration !== pending.resume.sourceGeneration || (pending.resume.targetGeneration !== undefined && this.state.instances[targetId!]?.entryGeneration !== pending.resume.targetGeneration)) throw new Error("That payment choice refers to an earlier entry.");
      return this.finishPlay(actor, source.id, targetId, undefined, undefined, undefined, undefined, undefined, Number(option));
    }
    if (kind === "optional-half-fleet") return this.finishOptionalHalfFleet(actor, option, pending);
    if (kind === "attach-enhancement") return this.finishAttachEnhancement(actor, String(pending.resume.instanceId), option, pending);
    if (kind === "attach-contingency") return this.finishPlaceContingency(actor, String(pending.resume.instanceId), option);
    if (kind === "transfer-squadrons") return this.finishTransferSquadrons(actor, option, pending);
    if (kind === "initiate-conflict-extra") return this.finishInitiateConflictExtra(actor, String(pending.resume.instanceId), option);
    if (kind === "babylon4-offer") return this.finishBabylon4Offer(actor, option);
    if (kind === "babylon4-remove") return this.finishBabylon4Remove(actor, optionIds);
    if (kind === "babylon4-add") return this.finishBabylon4Add(actor, optionIds);
    if (kind === "babylon4-hand") return this.finishBabylon4Hand(actor, optionIds);
    throw new Error(`Unsupported decision ${kind}.`);
  }

  private prompt(choice: PendingChoice): void {
    this.state.pending = choice;
    this.state.activeSeat = choice.chooserSeat;
  }

  private autoOption(choice: PendingChoice): string | null {
    // An otherwise forced pass/draw must leave a real opportunity to use an anytime payment.
    if(this.powerRestrictionActions(choice.chooserSeat).length)return null;
    if (choice.resume.flow === "hand-inspection") return null;
    if (!choice.optional && choice.min === 1 && choice.options.length === 1) return choice.options[0].id;
    const prefs = this.state.preferences[choice.chooserSeat];
    if (prefs?.autoDeclineOptional && choice.resume.flow === "tualakh-ability") return choice.options[0]?.id ?? null;
    // Carrier Group transfer is a meaningful optional choice — never auto-decline it.
    if (choice.resume.flow === "transfer-squadrons") return null;
    // Damage protection changes the recipient or survival outcome; retain the explicit decline choice.
    if (choice.resume.flow === "damage-protection" || choice.resume.flow === "damage-command-protection") return null;
    // Babylon 4 rebuild prompts are multi-step and meaningful — never auto-decline.
    if (String(choice.resume.flow ?? "").startsWith("babylon4-")) return null;
    if (choice.optional && prefs?.autoDeclineOptional) {
      const decline = choice.options.find((option) => ["decline", "pass", "none", "keep", "sustain:none"].includes(option.id));
      if (decline && !choice.options.some((option) => option.id.startsWith("reveal:"))) return decline.id;
    }
    return null;
  }

  private choice(partial: Omit<PendingChoice, "decisionId">): PendingChoice {
    return { ...partial, decisionId: `dec-${this.state.sequence}-${this.state.nextSerial++}` };
  }

  private extraCardConflictAvailable(actor:string):boolean{
    const seat=faction(this.state,actor),used=seat.extraCardConflictsUsed??(seat.extraCardConflictUsed?1:0);
    const scheduled=this.activeTurnRules("extra-card-conflict").some(e=>e.actorSeat===actor)?1:0;
    const ongoing=Object.values(this.state.instances).filter(source=>this.inPlay(source) && !source.faceDown && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.extraCardConflict && this.factionEnhancementTargets(source).includes(actor)).length;
    return used<scheduled+ongoing;
  }

  private canDeclarePsiInspection(actor:string,source:CardInstance):boolean{
    if(this.state.onlyInitiatorMayDeclareUntilTurn!==null && this.state.turn<=this.state.onlyInitiatorMayDeclareUntilTurn && this.state.onlyInitiatorMayDeclareSeat!==actor)return false;
    return this.state.phase==="conflict" && source.controllerSeat===actor && this.inPlay(source) && !source.rotated && !source.neutralized && source.neutralizedAtTurn!==this.state.turn && !this.hostTextBlanked(source) && Boolean(this.behavior(source)?.group?.additionalPsiInspection) && !this.actionBanned(source,"declare-inspection") && !this.activeTurnRules("no-conflicts").length && this.isaDeclarationAllowed(actor,"psi","conflict.psi-corps-inspection") && spendable(faction(this.state,actor))>=this.hostRotateInfluenceCost(source) && activeFactions(this.state).some(seat=>seat.seatId!==actor);
  }

  private promptConflict(): void {
    for(const conflict of this.state.conflicts)if(conflict.declaredTurn===this.state.turn && !conflict.isaDeclarationChecked)this.finalizeIsaDeclaration(conflict);
    const seats = this.turnOrder();
    const previous=seats[this.state.cursor-1];
    if(previous && faction(this.state,previous).conflictDeclared && (this.extraCardConflictAvailable(previous) || (faction(this.state,previous).psiInspectionDeclinedTurn!==this.state.turn && controlled(this.state,previous).some(source=>this.canDeclarePsiInspection(previous,source)))) && this.state.conflicts.some(c=>c.initiatorSeat===previous && c.declaredTurn===this.state.turn))this.state.cursor--;
    if(this.state.cursor>=seats.length){this.revealConflicts();return;}
    const seatId = seats[this.state.cursor];
    const extra=faction(this.state,seatId).conflictDeclared && this.extraCardConflictAvailable(seatId);
    const options = [{ id: "decline", label: "Decline to declare a conflict" }];
    for (const card of this.hand(seatId)) {
      if(faction(this.state,seatId).conflictDeclared && !extra)continue;
      const behavior = this.behavior(card);
      if (behavior?.conflict?.validateTargetEntries && (behavior.conflict.targetCharacter || behavior.conflict.targetFleet || behavior.conflict.targetFaction)) {
        const targets=behavior.conflict.targetFaction ? activeFactions(this.state).map(seat=>seat.seatId) : Object.keys(this.state.instances);
        if (!targets.some(id=>this.reviewedConflictTargetLegal(seatId,behavior.conflict!,id))) continue;
      }
      if (behavior?.conflict?.requireFreeTradeBetweenIsaMembers && !this.isaTradeAdmission())continue;
      if(behavior?.conflict && !this.isaDeclarationAllowed(seatId,behavior.conflict.conflictType,behavior.id))continue;
      if (behavior?.conflict && !this.activeTurnRules("no-conflicts").length) options.push({ id: `declare:${card.id}`, label: `Declare ${this.def(card).name}` });
    }
    if(!faction(this.state,seatId).conflictDeclared && !extra && !this.activeTurnRules("no-conflicts").length)for(const source of Object.values(this.state.instances))if(this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.generatedDiscardConflict)options.push({id:`declare-discard:${source.id}:${source.entryGeneration}`,label:`Declare a conflict to discard ${this.def(source).name}`});
    if(!faction(this.state,seatId).conflictDeclared && !extra && !this.activeTurnRules("no-conflicts").length)for(const source of controlled(this.state,seatId,"agenda"))if(this.canDeclareAgainstFirstOnes(seatId,source))for(const target of ["shadow","vorlon"])options.push({id:`declare-first-one:${source.id}:${source.entryGeneration}:${target}`,label:`Declare a Military conflict against the ${target==="shadow"?"Shadows":"Vorlons"}`});
    for(const source of controlled(this.state,seatId))if(this.canDeclarePsiInspection(seatId,source))options.push({id:`declare-inspection:${source.id}:${source.entryGeneration}`,label:`Rotate ${this.def(source).name} to initiate an additional Psi conflict`});
    if (!faction(this.state,seatId).conflictDeclared && !extra && this.atWar(seatId) && spendable(faction(this.state,seatId))>=this.warInitiationPayment(seatId) && !this.activeTurnRules("no-conflicts").length) options.push({ id: "declare-war", label: "Declare a Military war conflict" });
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "declare",
      optional: false,
      visibility: "public",
      prompt: "Declare one conflict or decline.",
      publicPrompt: `${this.name(seatId)} is declaring a conflict.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "declare" },
    }));
  }

  private resolveDeclare(actor: string, option: string): void {
    if (option !== "decline" && this.activeTurnRules("no-conflicts").length) throw new Error("No conflicts may be initiated this turn.");
    const seat = faction(this.state, actor);
      if(option.startsWith("declare-inspection:")){
        const [,id,generation]=option.split(":"),source=this.state.instances[id];if(!source||source.entryGeneration!==Number(generation)||!this.canDeclarePsiInspection(actor,source))throw new Error("That additional Psi conflict is no longer legal.");
        this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose another player for the additional Psi conflict.",publicPrompt:`${this.name(actor)} is choosing a conflict target.`,options:activeFactions(this.state).filter(seat=>seat.seatId!==actor).map(seat=>({id:seat.seatId,label:this.name(seat.seatId)})),min:1,max:1,resume:{flow:"declare-psi-inspection",sourceId:id,generation:source.entryGeneration}}));return;
      }
    if(option==="decline" && seat.conflictDeclared && !this.extraCardConflictAvailable(actor)){seat.psiInspectionDeclinedTurn=this.state.turn;this.state.cursor++;this.promptConflict();return;}
    if(seat.conflictDeclared){
      if(!this.extraCardConflictAvailable(actor))throw new Error("You already used your conflict declaration.");
      if(option!=="decline" && !option.startsWith("declare:"))throw new Error("The second conflict must be from a conflict card.");
      seat.extraCardConflictsUsed=(seat.extraCardConflictsUsed??(seat.extraCardConflictUsed?1:0))+1;
      seat.extraCardConflictUsed=true;
    }
    if (
      option !== "decline" &&
      this.state.onlyInitiatorMayDeclareUntilTurn !== null &&
      this.state.turn <= this.state.onlyInitiatorMayDeclareUntilTurn &&
      this.state.onlyInitiatorMayDeclareSeat !== actor
    ) {
      throw new Error("Only the Shine in the Night initiator may declare conflicts this turn.");
    }
    seat.conflictDeclared = true;
    if (option !== "decline") {
      this.payStandstillInitiateCost(actor);
      if(option.startsWith("declare-first-one:")){
        const [,id,generation,target]=option.split(":"),source=this.state.instances[id];
        if(!source || source.entryGeneration!==Number(generation) || !this.canDeclareAgainstFirstOnes(actor,source) || (target!=="shadow"&&target!=="vorlon"))throw new Error("That First One declaration is not legal.");
        this.addConflict({origin:"agenda",initiatorSeat:actor,type:"military",cardInstanceId:null,behaviorId:"conflict.against-the-first-ones",elderTarget:target,alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null,faceDown:false,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0});
        this.state.cursor++;this.promptConflict();return;
      }
      if(option.startsWith("declare-discard:")){
        const [,id,generation]=option.split(":"),source=this.state.instances[id];
        if(!source || source.entryGeneration!==Number(generation) || !this.inPlay(source) || this.hostTextBlanked(source) || !this.behavior(source)?.enhancement?.generatedDiscardConflict)throw new Error("That generated conflict source changed.");
        this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose the generated conflict's ability type.",publicPrompt:`${this.name(actor)} is choosing a conflict type.`,options:ABILITIES.map(id=>({id,label:id})),min:1,max:1,resume:{flow:"generated-discard-type",sourceId:id,sourceGeneration:source.entryGeneration}}));return;
      }
      if (option === "declare-war") {
        if (!this.atWar(actor)) throw new Error("You are not at war.");
        this.promptWarTarget(actor, {
          origin: "war",
          initiatorSeat: actor,
          type: "military",
          cardInstanceId: null,
          behaviorId: "conflict.war",
          faceDown: false,
          resolveFirst: false,
          rewardMargin: null,
          multiSide: false,
          war: true,
          automaticOpposition: 0,
        });
        return;
      }
      const card = this.state.instances[option.slice("declare:".length)];
      if (!card || card.zone !== "hand" || card.ownerSeat !== actor) throw new Error("That conflict is not in your hand.");
      const behavior = this.behavior(card);
      if (!behavior?.conflict) throw new Error("That card does not declare a conflict.");
      if(behavior.conflict.requireFreeTradeBetweenIsaMembers && !this.isaTradeAdmission())throw new Error("Requires an active Free Trade state between ISA members.");
      this.payShadowCardSurcharge(actor, card);
      this.moveZone(card, "support");
      card.faceDown = true;
      const partial = {
        origin: "card" as const,
        initiatorSeat: actor,
        type: behavior.conflict.conflictType,
        cardInstanceId: card.id,
        behaviorId: behavior.id,
        faceDown: true,
        resolveFirst: behavior.conflict.resolveFirst,
        rewardMargin: behavior.conflict.rewardMargin,
        multiSide: behavior.conflict.multiSide,
        war: behavior.conflict.war,
        automaticOpposition: behavior.conflict.automaticOpposition,
      };
      if (this.def(card).identityClass === "unique" && !behavior.conflict.uniqueIfWon) {
        this.consumeUnique(card);
      }
      if(behavior.conflict.requireDrakhFaction && !faction(this.state,actor).drakh)throw new Error("Only a Drakh faction may initiate this conflict.");
      if (behavior.conflict.requireFactionMarks) {
        const need = behavior.conflict.requireFactionMarks;
        if (this.factionMarkTotal(faction(this.state, actor), need.mark) < need.amount) {
          throw new Error(`Requires ${need.amount} ${need.mark} marks.`);
        }
      }
      if (behavior.conflict.forbidOwnFactionMarks) {
        const forbid = behavior.conflict.forbidOwnFactionMarks;
        if (this.factionMarkTotal(faction(this.state, actor), forbid.mark) > 0) {
          throw new Error(`Cannot initiate while you have ${forbid.mark} marks.`);
        }
      }
      if (behavior.conflict.requireControlledTrait) {
        const trait = behavior.conflict.requireControlledTrait.toLowerCase();
        const has = controlled(this.state, actor).some((card) =>
          this.inPlay(card) && this.effectiveBoldTraits(card).some((entry) => entry.toLowerCase().includes(trait)),
        );
        if (!has) throw new Error(`Requires a controlled ${behavior.conflict.requireControlledTrait}.`);
      }
      if (behavior.conflict.requireNamedCardInPlay) {
        const need = behavior.conflict.requireNamedCardInPlay.toLowerCase();
        const present = Object.values(this.state.instances).some(
          (entry) =>
            (entry.zone === "support" || entry.zone === "innerCircle") &&
            this.def(entry).name.toLowerCase() === need,
        );
        if (!present) throw new Error(`${behavior.conflict.requireNamedCardInPlay} must be in play.`);
      }
      if (behavior.conflict.requireIsaInfluenceTwiceShadowVorlon) {
        if (!this.state.isa.exists || this.state.isa.members.length === 0) {
          throw new Error("Requires the ISA with members in play.");
        }
        const combined = this.state.isa.members.reduce(
          (sum, seatId) => sum + faction(this.state, seatId).influenceRating,
          0,
        );
        const threshold = 2 * (this.state.shadowInfluence + this.state.vorlonInfluence);
        if (combined < threshold) {
          throw new Error("ISA influence must be at least twice combined Shadow and Vorlon influence.");
        }
      }
      if (behavior.conflict.forbidNameIncludesInPlay?.length) {
        for (const needle of behavior.conflict.forbidNameIncludesInPlay) {
          const hit = Object.values(this.state.instances).some(
            (entry) =>
              (entry.zone === "support" || entry.zone === "innerCircle") &&
              this.def(entry).name.toLowerCase().includes(needle.toLowerCase()),
          );
          if (hit) throw new Error(`Cannot initiate while ${needle} is in play.`);
        }
      }
      if (behavior.conflict.forbidEverEnteredNames?.length) {
        for (const name of behavior.conflict.forbidEverEnteredNames) {
          if (this.state.everEnteredNames.some((entry) => entry.toLowerCase() === name.toLowerCase())) {
            throw new Error(`Cannot initiate after ${name} has entered play.`);
          }
        }
      }
      if (behavior.conflict.requireBoldTraitInPlay) {
        const trait = behavior.conflict.requireBoldTraitInPlay.toLowerCase();
        const present = Object.values(this.state.instances).some(
          (entry) =>
            (entry.zone === "support" || entry.zone === "innerCircle") &&
            this.effectiveBoldTraits(entry).some((entryTrait) => entryTrait.toLowerCase().includes(trait)),
        );
        if (!present) throw new Error(`Requires ${behavior.conflict.requireBoldTraitInPlay} in play.`);
      }
      if (behavior.conflict.requireRevealHandBoldTrait) {
        this.promptDenshaReveal(actor, partial, behavior.conflict.requireRevealHandBoldTrait);
        return;
      }
      if (behavior.conflict.automaticOppositionFrom === "shadowInfluence") {
        partial.automaticOpposition = this.state.shadowInfluence;
      } else if (behavior.conflict.automaticOppositionFrom === "maxShadowVorlon") {
        partial.automaticOpposition = Math.max(this.state.shadowInfluence, this.state.vorlonInfluence);
      }
      if (behavior.conflict.onInitiateAmbassadorMarks) {
        const ambassador = this.ambassadorCard(faction(this.state, actor));
        if (ambassador && this.markGainAllowed(ambassador, behavior.conflict.onInitiateAmbassadorMarks.mark)) {
          const mark = behavior.conflict.onInitiateAmbassadorMarks.mark;
          ambassador.marks[mark] = (ambassador.marks[mark] ?? 0) + behavior.conflict.onInitiateAmbassadorMarks.amount;
        }
      }
      if (behavior.conflict.onInitiateSetUnrest !== undefined) {
        const entry = faction(this.state, actor);
        const before = entry.unrest;
        entry.unrest = clampTension(behavior.conflict.onInitiateSetUnrest);
        this.recordUnrestChange(actor, entry.unrest - before);
        this.log("public", `${this.name(actor)}'s unrest is set to ${entry.unrest}.`);
      }
      if (behavior.conflict.targetFleet) {
        this.promptFleetConflictTarget(actor, partial, behavior.conflict.targetFleet);
        return;
      }
      if (behavior.conflict.targetLocation) {
        this.promptLocationConflictTarget(actor, partial, behavior.conflict.targetLocation);
        return;
      }
      if (behavior.conflict.targetCharacter) {
        this.promptCharacterConflictTarget(actor, partial, behavior.conflict);
        return;
      }
      if (behavior.conflict.targetAgenda) {
        this.promptAgendaConflictTarget(actor, partial, behavior.conflict.targetAgenda);
        return;
      }
      if (behavior.conflict.targetDiscardCharacter) {
        this.promptDiscardCharacterConflictTarget(actor, partial, behavior.conflict.targetDiscardCharacter);
        return;
      }
      if (behavior.conflict.targetAnyInPlay) {
        this.promptAnyInPlayConflictTarget(actor, partial);
        return;
      }
      if (behavior.conflict.targetFaction) {
        this.promptFactionConflictTarget(actor, partial, behavior.conflict.targetFaction);
        return;
      }
      if (behavior.conflict.allowAlternateParticipation?.length) {
        (partial as { alternateParticipationAbilities?: string[] }).alternateParticipationAbilities = [
          ...behavior.conflict.allowAlternateParticipation,
        ];
      }
      if (behavior.conflict.allowAlternateOpposition?.length) {
        (partial as { alternateOppositionAbilities?: string[] }).alternateOppositionAbilities = [
          ...behavior.conflict.allowAlternateOpposition,
        ];
      }
      if (behavior.conflict.war || behavior.conflict.conflictType === "military") {
        this.promptWarTarget(actor, partial);
        return;
      }
      this.addConflict(partial);
    }
    this.state.cursor += 1;
    this.promptConflict();
  }

  private reviewedConflictTargetLegal(actor: string, behavior: NonNullable<Behavior["conflict"]>, targetId: string): boolean {
    if (behavior.targetFaction) {
      const seat=activeFactions(this.state).find(seat=>seat.seatId===targetId);
      if (!seat || (behavior.targetFaction.otherFaction && targetId===actor)) return false;
      return !behavior.targetFaction.requireMajorAgenda || controlled(this.state,targetId,"agenda").some(card=>!card.faceDown && this.behavior(card)?.agenda?.major);
    }
    const target=this.state.instances[targetId];
    if (!target || !this.inPlay(target)) return false;
    const type=this.def(target).primaryType;
    if (behavior.targetCharacter) {
      const gate=behavior.targetCharacter;
      return type==="character" && (!gate.supporting || target.zone==="support") && (!gate.ownController || target.controllerSeat===actor) && (!gate.otherController || target.controllerSeat!==actor) && (!gate.requireNoMark || this.markTotal(target,gate.requireNoMark)===0);
    }
    if (behavior.targetFleet) {
      const gate=behavior.targetFleet;
      return type==="fleet" && (!gate.otherController || target.controllerSeat!==actor) && (!gate.ownRaceOtherController || (target.controllerSeat!==actor && this.race(target)===faction(this.state,actor).race));
    }
    return true;
  }

  private conflictTargetResume(partial: Parameters<Engine["addConflict"]>[0], options: Array<{id:string}>): Record<string,unknown> {
    const source=partial.cardInstanceId ? this.state.instances[partial.cardInstanceId] : undefined;
    if (!source || !this.behavior(source)?.conflict?.validateTargetEntries) return {};
    return {sourceGeneration:source.entryGeneration,targetGenerations:Object.fromEntries(options.map(option=>{const id=option.id.slice(option.id.indexOf(":")+1);return [id,this.state.instances[id]?.entryGeneration];}))};
  }

  private validateReviewedConflictTarget(actor: string, targetId: string, pending: PendingChoice): void {
    const partial=pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const source=partial.cardInstanceId ? this.state.instances[partial.cardInstanceId] : undefined;
    const behavior=this.behavior(source)?.conflict;
    if (!behavior?.validateTargetEntries) return;
    const generations=pending.resume.targetGenerations as Record<string,number>;
    if (!source || source.zone!=="support" || source.controllerSeat!==actor || source.entryGeneration!==pending.resume.sourceGeneration || (generations[targetId]!==undefined && this.state.instances[targetId]?.entryGeneration!==generations[targetId]) || !this.reviewedConflictTargetLegal(actor,behavior,targetId)) throw new Error("That conflict target or entry is no longer legal.");
  }

  private liveConflictCardTarget(conflict: ConflictState): CardInstance | undefined {
    const target=conflict.targetCardId ? this.state.instances[conflict.targetCardId] : undefined;
    return target && this.inPlay(target) && (conflict.targetCardGeneration===undefined || target.entryGeneration===conflict.targetCardGeneration) ? target : undefined;
  }

  private promptFleetConflictTarget(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    gate: NonNullable<NonNullable<Behavior["conflict"]>["targetFleet"]>,
  ): void {
    const actorRace = faction(this.state, actor).race;
    const options = Object.values(this.state.instances)
      .filter((card) => {
        if (this.def(card).primaryType !== "fleet") return false;
        if (card.zone !== "support" && card.zone !== "innerCircle") return false;
        if (gate.otherController && card.controllerSeat === actor) return false;
        if (gate.ownRaceOtherController) {
          if (this.race(card) !== actorRace) return false;
          if (card.controllerSeat === actor) return false;
        }
        if (gate.requireControllerUnrest) {
          const unrest = faction(this.state, card.controllerSeat).unrest;
          if (!gate.requireControllerUnrest.includes(unrest)) return false;
        }
        return true;
      })
      .map((card) => ({ id: `fleet-target:${card.id}`, label: this.def(card).name }));
    if (options.length === 0) throw new Error("There is no legal fleet target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "fleet-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose the target fleet.",
      publicPrompt: `${this.name(actor)} is choosing a fleet target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "fleet-conflict-target", partial, ...this.conflictTargetResume(partial,options) },
    }));
  }

  private finishFleetConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("fleet-target:")) throw new Error("Illegal fleet target.");
    const fleetId = option.slice("fleet-target:".length);
    const fleet = this.state.instances[fleetId];
    if (!fleet) throw new Error("That fleet is missing.");
    this.validateReviewedConflictTarget(actor,fleetId,pending);
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.targetCardId = fleet.id;
    conflict.targetCardGeneration = this.state.instances[fleetId].entryGeneration;
    this.log("public", `${this.name(actor)} targets ${this.def(fleet).name}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private promptLocationConflictTarget(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    gate: NonNullable<NonNullable<Behavior["conflict"]>["targetLocation"]>,
  ): void {
    const actorRace = faction(this.state, actor).race;
    const options = Object.values(this.state.instances)
      .filter((card) => {
        if (this.def(card).primaryType !== "location") return false;
        if (card.zone !== "support" && card.zone !== "innerCircle") return false;
        if (gate.otherController && card.controllerSeat === actor) return false;
        if (gate.otherRace && this.race(card) === actorRace) return false;
        if (gate.printedRaceMatchActor && this.race(card) !== actorRace) return false;
        if (gate.sameRaceController && faction(this.state, card.controllerSeat).race !== actorRace) return false;
        return true;
      })
      .map((card) => ({ id: `loc-target:${card.id}`, label: this.def(card).name }));
    if (options.length === 0) throw new Error("There is no legal location target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "location-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose the target location.",
      publicPrompt: `${this.name(actor)} is choosing a location target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "location-conflict-target", partial },
    }));
  }

  private promptAgendaConflictTarget(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    gate: NonNullable<NonNullable<Behavior["conflict"]>["targetAgenda"]>,
  ): void {
    const options = Object.values(this.state.instances)
      .filter((card) => {
        if (this.def(card).primaryType !== "agenda") return false;
        if (card.zone !== "agenda") return false;
        if (gate.otherController && card.controllerSeat === actor) return false;
        if (gate.requireNonMajor && this.behavior(card)?.agenda?.major) return false;
        return true;
      })
      .map((card) => ({ id: `agenda-target:${card.id}`, label: this.def(card).name }));
    if (options.length === 0) throw new Error("There is no legal agenda target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "agenda-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose the target agenda.",
      publicPrompt: `${this.name(actor)} is choosing an agenda target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "agenda-conflict-target", partial },
    }));
  }

  private finishAgendaConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("agenda-target:")) throw new Error("Illegal agenda target.");
    const agendaId = option.slice("agenda-target:".length);
    const agenda = this.state.instances[agendaId];
    if (!agenda) throw new Error("That agenda is missing.");
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.targetCardId = agenda.id;
    this.log("public", `${this.name(actor)} targets ${this.def(agenda).name}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private promptDiscardCharacterConflictTarget(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    gate: NonNullable<NonNullable<Behavior["conflict"]>["targetDiscardCharacter"]>,
  ): void {
    const options = Object.values(this.state.instances)
      .filter((card) => {
        if (this.def(card).primaryType !== "character") return false;
        if (card.zone !== "discard") return false;
        if (gate.otherOwner && card.ownerSeat === actor) return false;
        return true;
      })
      .map((card) => ({ id: `discard-char-target:${card.id}`, label: this.def(card).name }));
    if (options.length === 0) throw new Error("There is no legal discard character target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "discard-character-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose a character in discard.",
      publicPrompt: `${this.name(actor)} is choosing a discard character target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "discard-character-conflict-target", partial },
    }));
  }

  private finishDiscardCharacterConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("discard-char-target:")) throw new Error("Illegal discard character target.");
    const characterId = option.slice("discard-char-target:".length);
    const character = this.state.instances[characterId];
    if (!character || character.zone !== "discard") throw new Error("That character is missing.");
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.targetCardId = character.id;
    this.log("public", `${this.name(actor)} targets ${this.def(character).name} in discard.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private promptAnyInPlayConflictTarget(actor: string, partial: Parameters<Engine["addConflict"]>[0]): void {
    const options = Object.values(this.state.instances)
      .filter((card) => {
        if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") return false;
        return true;
      })
      .map((card) => ({ id: `any-play-target:${card.id}`, label: this.def(card).name }));
    if (options.length === 0) throw new Error("There is no legal in-play target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "any-in-play-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose a card in play.",
      publicPrompt: `${this.name(actor)} is choosing an in-play target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "any-in-play-conflict-target", partial },
    }));
  }

  private finishAnyInPlayConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("any-play-target:")) throw new Error("Illegal in-play target.");
    const targetId = option.slice("any-play-target:".length);
    const target = this.state.instances[targetId];
    if (!target || (target.zone !== "support" && target.zone !== "innerCircle" && target.zone !== "agenda")) {
      throw new Error("That card is missing.");
    }
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.targetCardId = target.id;
    this.log("public", `${this.name(actor)} targets ${this.def(target).name}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private finishLocationConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("loc-target:")) throw new Error("Illegal location target.");
    const locationId = option.slice("loc-target:".length);
    const location = this.state.instances[locationId];
    if (!location) throw new Error("That location is missing.");
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.targetLocationId = location.id;
    this.log("public", `${this.name(actor)} targets ${this.def(location).name}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private promptCharacterConflictTarget(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    conflictBehavior: NonNullable<Behavior["conflict"]>,
  ): void {
    const gate = conflictBehavior.targetCharacter;
    if (!gate) throw new Error("Character conflict target missing.");
    const options = Object.values(this.state.instances)
      .filter((card) => {
        if (this.def(card).primaryType !== "character") return false;
        if (gate.supporting && card.zone !== "support") return false;
        if (!gate.supporting && card.zone !== "support" && card.zone !== "innerCircle") return false;
        if (gate.ownController && card.controllerSeat !== actor) return false;
        if (gate.otherController && card.controllerSeat === actor) return false;
        if (gate.requireNoMark && this.markTotal(card, gate.requireNoMark) > 0) return false;
        return true;
      })
      .map((card) => ({ id: `char-target:${card.id}`, label: this.def(card).name }));
    if (options.length === 0) throw new Error("There is no legal character target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "character-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose the target character.",
      publicPrompt: `${this.name(actor)} is choosing a character target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "character-conflict-target", partial, ...this.conflictTargetResume(partial,options) },
    }));
  }

  private finishCharacterConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("char-target:")) throw new Error("Illegal character target.");
    const characterId = option.slice("char-target:".length);
    const character = this.state.instances[characterId];
    if (!character) throw new Error("That character is missing.");
    this.validateReviewedConflictTarget(actor,characterId,pending);
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflictCard = partial.cardInstanceId ? this.state.instances[partial.cardInstanceId] : undefined;
    const behavior = this.behavior(conflictCard)?.conflict;
    if (behavior?.automaticOppositionFromTargetFactionMarks) {
      const mark = behavior.automaticOppositionFromTargetFactionMarks.mark;
      const mult = behavior.automaticOppositionFromTargetFactionMarks.multiplier;
      partial.automaticOpposition = this.factionMarkTotal(faction(this.state, character.controllerSeat), mark) * mult;
    }
    if (behavior?.allowAlternateParticipation?.length) {
      (partial as { alternateParticipationAbilities?: string[] }).alternateParticipationAbilities = [
        ...behavior.allowAlternateParticipation,
      ];
    }
    if (behavior?.allowAlternateOpposition?.length) {
      (partial as { alternateOppositionAbilities?: string[] }).alternateOppositionAbilities = [
        ...behavior.allowAlternateOpposition,
      ];
    }
    const conflict = this.addConflict(partial);
    conflict.targetCardId = character.id;
    conflict.targetCardGeneration = this.state.instances[characterId].entryGeneration;
    this.log("public", `${this.name(actor)} targets ${this.def(character).name}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private promptFactionConflictTarget(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    gate: NonNullable<NonNullable<Behavior["conflict"]>["targetFaction"]>,
  ): void {
    const actorRace = faction(this.state, actor).race;
    const options = activeFactions(this.state)
      .filter((entry) => {
        if (gate.otherFaction && entry.seatId === actor) return false;
        if (gate.requireMajorAgenda && !controlled(this.state,entry.seatId,"agenda").some(card=>!card.faceDown && this.behavior(card)?.agenda?.major)) return false;
        if (gate.sameRace && entry.race !== actorRace) return false;
        if (gate.minUnrest !== undefined && entry.unrest < gate.minUnrest) return false;
        if (gate.requireFactionMarks) {
          if (this.factionMarkTotal(entry, gate.requireFactionMarks.mark) < gate.requireFactionMarks.amount) {
            return false;
          }
        }
        return true;
      })
      .map((entry) => ({ id: `faction-target:${entry.seatId}`, label: entry.displayName }));
    if (options.length === 0) throw new Error("There is no legal faction target for that conflict.");
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "faction-conflict-target",
      optional: false,
      visibility: "public",
      prompt: "Choose the target faction.",
      publicPrompt: `${this.name(actor)} is choosing a faction target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "faction-conflict-target", partial, ...this.conflictTargetResume(partial,options) },
    }));
  }

  private finishFactionConflictTarget(actor: string, option: string, pending: PendingChoice): void {
    if (!option.startsWith("faction-target:")) throw new Error("Illegal faction target.");
    const seatId = option.slice("faction-target:".length);
    if (!this.state.factions.some((entry) => entry.seatId === seatId)) throw new Error("That faction is missing.");
    this.validateReviewedConflictTarget(actor,seatId,pending);
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.targetFactionSeat = seatId;
    this.log("public", `${this.name(actor)} targets ${this.name(seatId)}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private applyInitiationSupport(conflict: ConflictState): void {
    if (conflict.initiationAutomaticSupport !== undefined) return;
    conflict.initiationAutomaticSupport = controlled(this.state, conflict.initiatorSeat)
      .filter((card) => (card.zone === "support" || card.zone === "innerCircle") && !this.hostTextBlanked(card))
      .reduce((sum, card) => {
        const bonus = this.behavior(card)?.character?.onInitiateAutomaticSupport;
        return sum + (bonus?.conflictType === conflict.type ? bonus.amount : 0);
      }, 0);
  }

  /** R2:p28:e7: Declaration determines conflict effects at reveal, not resolution. */
  private determineDeclarationConflict(conflict:ConflictState):void {
    const card=conflict.cardInstanceId && this.state.instances[conflict.cardInstanceId];
    if(!card)return;
    conflict.declarationSourceGeneration=card.entryGeneration;
    conflict.declarationBlankedAtReveal=declarationBlanks(this.state,card,this.deps.catalog);
    const effect=this.behavior(card)?.conflict;
    if(!effect)return;
    conflict.resolveFirst=effect.resolveFirst;
    conflict.rewardMargin=effect.rewardMargin;
    conflict.multiSide=effect.multiSide;
    conflict.automaticOpposition=effect.automaticOpposition;
  }

  private revealConflicts(): void {
    const declared = this.state.conflicts.filter((conflict) => conflict.status === "declared").sort((a, b) => a.declarationOrder - b.declarationOrder);
    for (const conflict of declared) {
      conflict.faceDown = false;
      conflict.status = "initiated";
      this.determineDeclarationConflict(conflict);
      this.applyInitiationSupport(conflict);
      if (conflict.cardInstanceId) {
        const card = this.state.instances[conflict.cardInstanceId];
        card.faceDown = false;
      }
      this.log("public", `${this.name(conflict.initiatorSeat)} reveals a ${conflict.type} conflict.`);
    }
    this.state.phase = "action";
    this.state.substep = "actions";
    this.state.passMarks = [];
    this.state.cursor = 0;
    if (this.state.skipActionRoundUntilTurn === this.state.turn) {
      this.state.skipActionRoundUntilTurn = null;
      this.log("public", "The Action round is skipped (Impasse).");
      this.endAction();
      return;
    }
    this.promptAction(false);
  }

  private activeStrengthAdjustments(conflict:ConflictState){
    return (conflict.strengthAdjustments??[]).filter(effect=>(effect.turn===undefined || effect.turn===this.state.turn) && actionActive(this.state,effect.cardActionId));
  }
  private gainFromSource(source:CardInstance,recipient:FactionState,amount:number):void{
    const start=this.state.operations.length;
    gainInfluence(this.state,recipient,amount,{conflictId:this.conflictRewardContextId??undefined});
    if(this.def(source).primaryType==="event")for(const operation of this.state.operations.slice(start))if(operation.kind==="gainInfluence"){operation.sourceInstanceId=source.id;operation.effectTurn=this.state.turn;}
  }
  private gainedInfluenceFromEvent(seatId:string):boolean{
    return this.state.operations.some(operation=>operation.kind==="gainInfluence" && operation.seatId===seatId && operation.amount>0 && !operation.reversed &&
      ((operation.effectTurn===this.state.turn && operation.sourceInstanceId && this.deps.catalog.get(this.state.instances[operation.sourceInstanceId]?.definitionId)?.primaryType==="event") || this.state.eventPlays.some(play=>play.turn===this.state.turn && !play.reversed && play.operationIds.includes(operation.id))));
  }

  private activeParticipationEffects(){
    return (this.state.participationEffects??[]).filter(effect=>effect.turn===this.state.turn && actionActive(this.state,effect.actionId));
  }
  private activateParticipationBans(actor:string):void{
    for(const effect of this.activeParticipationEffects())if(effect.kind==="ban-ability" && effect.sourceSeat===actor)effect.active=true;
  }
  private participationAbilityBanned(card:CardInstance,conflict:ConflictState|undefined,role:string,source:AbilityName,effective:AbilityName,prospective=false):boolean{
    return !!conflict && ["support","oppose"].includes(role) && this.activeParticipationEffects().some(effect=>effect.kind==="ban-ability" && effect.conflictId===conflict.id && (effect.active || (prospective && effect.sourceSeat===card.controllerSeat)) && (effect.ability===source || effect.ability===effective));
  }
  private targetConflicts(card:CardInstance){
    return this.state.conflicts.filter(conflict=>conflict.status==="initiated" && conflict.targetCardId===card.id && (conflict.targetCardGeneration===undefined || conflict.targetCardGeneration===card.entryGeneration));
  }

  private activeConflictPolicies(kind: ConflictPolicyKind) {
    return (this.state.conflictPolicies ?? []).filter(effect => effect.kind === kind && effect.startTurn <= this.state.turn && effect.endTurn >= this.state.turn);
  }

  private aftermathProtected(seatId: string): boolean { return this.activeConflictPolicies("protect-aftermath").some(effect => effect.seatId === seatId); }

  private activeTurnRules(kind: TurnRuleKind) {
    return (this.state.turnRules ?? []).filter(effect => effect.kind === kind && actionActive(this.state,effect.cardActionId) && effect.startTurn <= this.state.turn && effect.endTurn >= this.state.turn);
  }

  private boggedDown(seatId: string): boolean { return this.activeTurnRules("bogged-down").some(effect => effect.passedSeats.includes(seatId)); }

  private setTension(key: string, proposed: number): number {
    const before = this.state.tensions[key] ?? 2, [origin, target] = key.split("->");
    const fromRace = this.state.factions.find(seat => seat.factionId === origin)?.race ?? origin;
    const race = this.state.factions.find(seat => seat.factionId === target)?.race ?? target;
    const after = proposed > before && this.activeTurnRules("avert-tension").some(effect => effect.race === race && (!effect.fromRace || effect.fromRace === fromRace)) ? before : clampTension(proposed);
    const caps = Object.values(this.state.instances).filter(source => this.inPlay(source) && !this.hostTextBlanked(source)).map(source => this.behavior(source)?.enhancement?.tensionCap).filter(cap => cap && cap.from === fromRace && cap.toward === race);
    const capped = after > before ? Math.max(before, Math.min(after, ...caps.map(cap => cap!.max))) : after;
    this.state.tensions[key] = capped; return capped;
  }

  private promptAction(mercenary: boolean): void {
    const seats = this.turnOrder();
    if (seats.length === 0) return this.finishMatchNoPlayers();
    if (!mercenary && seats.every((seatId) => this.state.passMarks.includes(seatId)) && this.state.passMarks.length > 0) {
      this.endAction();
      return;
    }
    const seatId = seats[this.state.cursor % seats.length];
    this.state.activeSeat = seatId;
    const options = mercenary ? this.mercenaryOptions(seatId) : this.actionOptions(seatId);
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: mercenary ? "mercenary-action" : "action",
      optional: false,
      visibility: "public",
      prompt: mercenary ? "Take the mercenary action, or pass." : "Take an action or pass.",
      publicPrompt: `${this.name(seatId)} is acting.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: mercenary ? "mercenary-action" : "action" },
    }));
  }

  private actionOptions(seatId: string, mercenary = false): Array<{ id: string; label: string }> {
    const options = !mercenary && this.hasTensionOppositionDuty(seatId) ? [] : [{ id: "pass", label: "Pass" }];
    if (!mercenary && this.boggedDown(seatId)) return options.filter(option => !this.actionOptionBanned(option.id));
    for (const source of Object.values(this.state.instances)) {
      if(this.canTransferToBabylon(seatId,source))options.push({id:`babylon-transfer:${source.id}`,label:`Transfer 1 influence to Babylon 5 (${this.def(source).name}).`});
      if(this.lowerTensionSupportOptions(seatId,source).length)options.push({id:`tension-support:${source.id}`,label:`Rotate ${this.def(source).name} to support a tension-lowering conflict.`});
      if (this.canReturnHostEnhancement(seatId, source)) options.push({ id: `return-enhancement:${source.id}`, label: `Return ${this.def(source).name} to its owner's hand.` });
    }
    for(const plan of this.abilityActionPlans(seatId))if(this.abilityActionTargets(plan).length)options.push({id:`ability-permission:${plan.id}:${plan.payer.id}`,label:`Rotate ${this.def(plan.payer).name}: ${plan.spec.effect==="damage"?"deal 1 damage":"rotate a character"}${plan.target?` to ${this.def(this.state.instances[plan.target.id]).name}`:""}${plan.source?` (${this.def(plan.source).name})`:plan.spec.compare?.target==="highest"?" (lower highest ability)":""}.`});
    const seat = faction(this.state, seatId);
    for(const source of Object.values(this.state.instances))if(this.canIsaAmbassadorRepair(seatId,source))options.push({id:`isa-repair:${source.id}`,label:`Rotate your ambassador to repair up to ${this.isaRepairMaximum(source)} damage from ${this.def(source).name}.`});
    for (const source of Object.values(this.state.instances)) for (const action of this.behavior(source)?.discardRecoveryActions ?? []) {
      if (this.recoveryActionLegal(seatId,source,action)) options.push({id:`recovery:${source.id}:${action.id}`,label:`${this.def(source).name}: ${action.label}`});
    }
    for (const card of this.hand(seatId)) {
      const definition = this.def(card);
      const behavior = this.behavior(card);
      if (this.canSponsor(seat, card)) {
        const quotes = this.sponsorshipSponsors(seat, card).filter(source => this.enhancementSponsorLegal(card, source)).map(source => this.sponsorCost(seat, definition, card.sponsorshipHostId, source.id)).filter((cost): cost is number => typeof cost === "number");
        const cost = Math.min(...quotes, ...(this.factionMaySponsor(seat, card) ? [Number(this.sponsorCost(seat, definition, card.sponsorshipHostId, "faction"))] : []));
        options.push({ id: `sponsor:${card.id}`, label: `Sponsor ${definition.name} for ${cost} influence.${this.factionMaySponsor(seat, card) ? " No character rotates." : " Sponsor rotates."}` });
      }
      if (behavior?.event && this.eventPlayLegal(seatId, card)) {
        const quoted = this.targetsFor(seatId, behavior.event.target).filter(target => this.eventCharacterTargetLegal(behavior.event!, target)).map(target => this.eventInfluenceCost(seatId, card, target.id));
        const high = this.eventInfluenceCost(seatId, card, null);
        const low = Math.min(high, ...quoted);
        const price = low === high ? `${low}` : `${low}–${high}, depending on target`;
        const selectionPrice = behavior.event.selection === "newly-sponsored" ? "Apply 4 influence per selected card." :
          behavior.event.selection === "weapons" ? "Apply the cost of each selected Weapon." :
          behavior.event.selection === "severe-damage" ? "Choose influence and allocate severe damage removal." : "";
        options.push({ id: `play:${card.id}`, label: behavior.event.variableInfluence ? `Play ${definition.name}. Choose influence to apply.` : `Play ${definition.name}. Influence ${price}.${selectionPrice ? ` ${selectionPrice}` : ""}` });
      }
      if (behavior?.contingency) options.push({ id: `place:${card.id}`, label: `Place ${definition.name} face down.` });
      if (definition.subtypes.includes("Drakh") && definition.boldTraits.includes("Ambassador")) {
        options.push({ id: `drakh:${card.id}`, label: "Sponsor the Drakh ambassador by its special method." });
      }
    }
    if (this.canBuild(seat)) options.push({ id: "build", label: "Build influence. Apply 3, rating +1. The character rotates." });
    for (const card of controlled(this.state, seatId, "support")) {
      if (this.def(card).primaryType === "character" && this.canPromote(seat, card)) {
        options.push({ id: `promote:${card.id}`, label: `Promote ${this.def(card).name} for ${this.promotionCost(seat, card)} influence.` });
      }
    }
    for (const card of controlled(this.state, seatId)) {
      if (card.zone !== "innerCircle" && card.zone !== "support") continue;
      if (this.canHeal(card)) options.push({ id: `heal:${card.id}`, label: `Heal ${this.def(card).name}.` });
      for (const source of this.freeRepairSources(seat.seatId, card)) options.push({id: `free-repair:${card.id}:${source.id}`, label: `Rotate ${this.def(card).name} to repair up to 2 damage for free (${this.def(source).name}).`});
      if (this.canRepair(seat, card)) options.push({ id: `repair:${card.id}`, label: `Repair ${this.def(card).name}.` });
      if (
        this.def(card).primaryType === "character" &&
        !card.rotated &&
        !card.neutralized &&
        card.neutralizedAtTurn !== this.state.turn &&
        !this.hostCannotLeadFleets(card) &&
        !this.chainOfCommandBlocksLead(card)
      ) {
        for (const fleet of controlled(this.state, seatId, "support").filter((entry) => this.def(entry).primaryType === "fleet" && !entry.neutralized)) {
          if (this.fleetLeaderAllowed(card,fleet) && this.fleetLeaderAdmissionAllowed(card,fleet) && this.fleetHasLeaderSpace(fleet,card)) {
            options.push({ id: `lead:${card.id}:${fleet.id}`, label: `Lead ${this.def(fleet).name} with ${this.def(card).name}.` });
          }
        }
      }
    }
    for (const enhancement of controlled(this.state, seatId)) {
      if (enhancement.zone !== "support" && enhancement.zone !== "innerCircle") continue;
      if (enhancement.rotated || enhancement.neutralized || !enhancement.attachedTo || !enhancement.linkedInstanceId) continue;
      if (!this.behavior(enhancement)?.enhancement?.opposeConflictTargetingHostWithLinkedMilitary) continue;
      const host = this.state.instances[enhancement.attachedTo];
      const location = this.state.instances[enhancement.linkedInstanceId];
      if (!host || !location) continue;
      for (const conflict of this.state.conflicts.filter((entry) => entry.status === "initiated")) {
        if (conflict.targetCardId !== host.id) continue;
        const military = currentAbility(this.state, location, this.def(location), "military", this.deps.catalog);
        options.push({
          id: `seat-oppose:${enhancement.id}:${conflict.id}`,
          label: `Apply ${military} opposition from ${this.def(location).name} (${this.def(enhancement).name}).`,
        });
      }
    }
    for (const target of controlled(this.state, seatId)) {
      if (target.zone !== "support" && target.zone !== "innerCircle") continue;
      if (this.def(target).primaryType !== "character") continue;
      for (const replacement of this.hand(seatId)) {
        if (this.def(replacement).primaryType !== "character") continue;
        if (this.canFreeReplace(target, replacement)) {
          options.push({
            id: `replace-free:${target.id}:${replacement.id}`,
            label: `Replace ${this.def(target).name} with ${this.def(replacement).name} for free.`,
          });
        } else if (this.canNamedReplace(target, replacement)) {
          options.push({
            id: `replace:${target.id}:${replacement.id}`,
            label: `Replace ${this.def(target).name} with ${this.def(replacement).name}.`,
          });
        }
      }
    }
    for (const lyta of Object.values(this.state.instances)) {
      if (lyta.zone !== "support" && lyta.zone !== "innerCircle") continue;
      if (lyta.neutralized) continue;
      if (!this.behavior(lyta)?.character?.openPsiInfluenceBid) continue;
      const available = spendable(seat);
      for (let amount = 2; amount <= available; amount += 2) {
        options.push({
          id: `psi-bid:${lyta.id}:${amount}`,
          label: `Apply ${amount} influence to adjust ${this.def(lyta).name}'s Psi by ±${amount / 2}.`,
        });
      }
    }
    for(const attacker of controlled(this.state,seatId)){
      for(const target of this.outsideAttackTargets(attacker))options.push({id:`attack:${attacker.id}:${target.id}:outside`,label:`Attack ${this.def(target).name} with ${this.def(attacker).name} outside a conflict.`});
      for(const target of this.outsideAttackTargets(attacker,true))options.push({id:`attack:${attacker.id}:${target.id}:special`,label:`Special attack ${this.def(target).name} with ${this.def(attacker).name} (apply ${this.specialAttackSpec(attacker)?.cost??0} influence).`});
      if(!this.hostTextBlanked(attacker) && this.behavior(attacker)?.character?.specialAttack)for(const target of this.outsideAttackTargets(attacker,true,true))options.push({id:`attack:${attacker.id}:${target.id}:granted`,label:`Granted special attack ${this.def(target).name} with ${this.def(attacker).name} (discard after attack).`});
    }
    for (const assistant of Object.values(this.state.instances)) {
      if (!this.canAssist(seatId, assistant)) continue;
      for (const mode of ["abilities", "discount"]) options.push({ id: `assist:${assistant.id}:${mode}`, label: mode === "abilities" ? `Rotate ${this.def(assistant).name} to enhance your ambassador's abilities.` : `Rotate ${this.def(assistant).name} to reduce your ambassador's next sponsorship by ${this.assistantImprovement(assistant)}.` });
    }
    for (const conflict of this.state.conflicts.filter((entry) => entry.status === "initiated")) {
      for (const card of controlled(this.state, seatId).filter((entry) => entry.zone === "innerCircle" || entry.zone === "support")) {
        if (this.canParticipate(card, conflict, "support")) {
          options.push({ id: `support:${card.id}:${conflict.id}`, label: `Support conflict ${conflict.id} with ${this.def(card).name}.` });
        }
        if (!conflict.multiSide && this.canParticipate(card, conflict, "oppose")) {
          options.push({ id: `oppose:${card.id}:${conflict.id}`, label: `Oppose conflict ${conflict.id} with ${this.def(card).name}.` });
        }
      }
      for (const card of controlled(this.state, seatId).filter((entry) => entry.zone === "innerCircle" || entry.zone === "support")) {
        for (const target of this.attackTargets(card, conflict)) {
          options.push({ id: `attack:${card.id}:${target.id}:${conflict.id}`, label: `Attack ${this.def(target).name} with ${this.def(card).name}.` });
        }
      }
    }
    for (const card of Object.values(this.state.instances)) {
      if (!this.def(card).boldTraits.includes("Mercenary") || card.zone === "deck" || card.zone === "hand") continue;
      if (spendable(seat) >= 1) options.push({ id: `bid:${card.id}`, label: `Bid 1 influence on ${this.def(card).name}.` });
    }
    const agenda = controlled(this.state, seatId, "agenda")[0];
    if (agenda && this.canCycleHand(seatId, agenda)) options.push({ id: `activate:${agenda.id}`, label: "Rotate Managed Growth: put a hand card on the bottom of your deck, then draw." });
    if (agenda?.faceDown) options.push({ id: `reveal-agenda:${agenda.id}`, label: "Reveal your agenda." });
    for (const card of controlled(this.state, seatId)) {
      if (card.zone !== "innerCircle" && card.zone !== "support" && !(card.zone==="agenda" && !card.faceDown && this.behavior(card)?.agenda?.activated)) continue;
      const behavior = this.behavior(card);
      if ((card.rotated && !(activatedOf(behavior)?.allowRotated || characterActivatedChoices(behavior).some(choice=>choice.allowRotated))) || (card.neutralized && !activatedOf(behavior)?.allowNeutralized)) continue;
      if (activatedOf(behavior) || characterActivatedChoices(behavior).length > 0) {
        const check = activatedOf(behavior);
        if (check?.rotate && !this.canRotateCard(card, seatId)) continue;
        if (this.activeTurnRules("no-conflicts").length && characterActivatedChoices(behavior).length && characterActivatedChoices(behavior).every(choice => choice.ops.some(op => op.op === "generateConflict"))) continue;
        if (this.activeTurnRules("no-conflicts").length && check?.ops.some(op => op.op === "generateConflict")) continue;
        if (check?.requireRecentUnrestIncrease && (this.hostTextBlanked(card) || card.neutralizedAtTurn === this.state.turn || spendable(seat) < (check.influenceCost ?? 0) || !activeFactions(this.state).some((entry) => this.unrestIncreasedSinceAction(seatId, entry.seatId)))) continue;
        if (behavior?.fleet?.activated || activatedOf(behavior)?.validateTargets) {
          const activated = activatedOf(behavior)!;
          if ((card.neutralizedAtTurn === this.state.turn && !activated.allowNeutralized) || this.hostTextBlanked(card)) continue;
          if (spendable(seat) < (activated.influenceCost ?? 0)) continue;
          if (activated.target === "none" && !this.activatedTargetLegal(seatId, card, activated, undefined)) continue;
          if (activated.target !== "none" && !(activated.target === "conflict" ? this.state.conflicts.some(conflict => this.activatedTargetLegal(seatId, card, activated, undefined, conflict.id)) : Object.values(this.state.instances).some((target) => this.activatedTargetLegal(seatId, card, activated, target)))) continue;
        }
        if (characterActivatedChoices(behavior).length > 1 && characterActivatedChoices(behavior).every(choice => choice.validateTargets)) {
          if (card.neutralizedAtTurn === this.state.turn || this.hostTextBlanked(card) || !characterActivatedChoices(behavior).some(choice => (!card.rotated || choice.allowRotated) && spendable(seat) >= (choice.influenceCost ?? 0) && (!choice.requireCrusadePile || Boolean(this.state.crusadeHostId[seatId])) && (!(behavior?.group?.activatedChoices || choice.currentAbilityCost || choice.opsTargetSelf) || this.activatedChoiceHasTarget(seatId,card,choice)))) continue;
        }
        options.push({ id: `activate:${card.id}`, label: `Use ability on ${this.def(card).name}.` });
      }
    }
    for (const card of Object.values(this.state.instances)) {
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      if (card.neutralized) continue;
      const fleetBid = this.behavior(card)?.fleet?.openControlBid;
      if (fleetBid) {
        if ((this.state.controlBidUsedTurn[card.id] ?? -1) !== this.state.turn && spendable(seat) >= fleetBid.cost) {
          options.push({
            id: `control-bid:${card.id}`,
            label: `Pay ${fleetBid.cost} to take control of ${this.def(card).name}.`,
          });
        }
      }
      const charBid = this.behavior(card)?.character?.openControlBid;
      if (charBid && card.controllerSeat !== seatId) {
        if ((this.state.controlBidUsedTurn[card.id] ?? -1) !== this.state.turn) {
          if (charBid.influenceCost !== undefined && spendable(seat) >= charBid.influenceCost) {
            options.push({
              id: `char-control-bid:${card.id}:pay`,
              label: `Pay ${charBid.influenceCost} to control ${this.def(card).name} until end of turn.`,
            });
          }
          if (charBid.discardCopyFromHand) {
            const copy = this.hand(seatId).find((entry) => this.def(entry).name === this.def(card).name);
            if (copy) {
              options.push({
                id: `char-control-bid:${card.id}:discard:${copy.id}`,
                label: `Discard ${this.def(copy).name} to control ${this.def(card).name} until end of turn.`,
              });
            }
          }
        }
      }
      const purgeBid = this.behavior(card)?.enhancement?.openControlByPurgeMark;
      if (purgeBid && card.attachedTo) {
        const host = this.state.instances[card.attachedTo];
        if (host && host.controllerSeat !== seatId) {
          const marks = this.factionMarkTotal(seat, purgeBid.mark);
          if (marks >= purgeBid.amount) {
            options.push({
              id: `purge-control:${card.id}`,
              label: `Purge ${purgeBid.amount} ${purgeBid.mark} mark(s) to control ${this.def(host).name} until end of turn.`,
            });
          }
        }
      }
    }
    const consultants = controlled(this.state, seatId).find((card) => this.behavior(card)?.group?.consultants);
    if (consultants) {
      for (const card of this.hand(seatId)) {
        const definition = this.def(card);
        if (definition.primaryType === "character" && definition.identityClass === "limited") {
          options.push({ id: `consultants-store:${consultants.id}:${card.id}`, label: `Store ${definition.name} on Consultants.` });
        }
      }
      for (const storedId of consultants.storedInstanceIds) {
        const stored = this.state.instances[storedId];
        if (stored) options.push({ id: `consultants-deploy:${stored.id}`, label: `Deploy ${this.def(stored).name} via Consultants.` });
      }
    }
    const crusadeHostId = this.state.crusadeHostId[seatId];
    const crusadeHost = crusadeHostId ? this.state.instances[crusadeHostId] : undefined;
    if (crusadeHost && !crusadeHost.rotated && !crusadeHost.neutralized && (this.state.crusadeOrder[seatId]?.length ?? 0) > 0) {
      options.push({ id: `crusade-draw:${crusadeHost.id}`, label: "Rotate A Crusade to draw from the Crusade pile." });
    }
    return options.filter(option => !this.actionOptionBanned(option.id));
  }

  private mercenaryOptions(seatId: string): Array<{ id: string; label: string }> {
    return this.actionOptions(seatId, true).filter((option) => option.id !== "bid" && !option.id.startsWith("bid:"));
  }

  private resolveAction(actor: string, option: string, mercenary: boolean): void {
    if(option!=="pass")this.activateParticipationBans(actor);
    if (this.actionOptionBanned(option)) throw new Error("That canceled action cannot be repeated this turn.");
    if (!mercenary && option !== "pass" && this.boggedDown(actor)) throw new Error("You can only pass for the rest of this turn (Bogged Down).");
    if (option === "pass") {
      if(!mercenary && this.hasTensionOppositionDuty(actor))throw new Error("A ready character must oppose a tension-raising conflict before you can pass.");
      for (const effect of this.activeTurnRules("bogged-down")) if (!effect.passedSeats.includes(actor)) effect.passedSeats.push(actor);
      this.noteChance(actor, false);
      this.defer(actor, false, mercenary ? "after-mercenary" : "after-action");
      this.queueChaos(actor);
      return;
    }
    if (option.startsWith("return-enhancement:")) {
      const source = this.state.instances[option.slice("return-enhancement:".length)];
      if (!source || !this.canReturnHostEnhancement(actor, source)) throw new Error("That enhancement cannot be returned by you.");
      const host = this.state.instances[source.attachedTo!];
      this.removeInstance(source, "discard"); this.moveZone(source, "hand"); source.faceDown = true; source.controllerSeat = source.ownerSeat;
      this.checkNeutralization(host);
      this.noteChance(actor, true); this.afterAction(actor, true); return;
    }
    if (option.startsWith("sponsor:")) return this.beginSponsor(actor, option.slice(8));
    if (option.startsWith("play:")) return this.beginPlay(actor, option.slice(5));
    if (option.startsWith("place:")) return this.placeContingency(actor, option.slice(6));
    if (option.startsWith("promote:")) return this.beginPromote(actor, option.slice(8));
    if (option === "build") return this.build(actor);
    if(option.startsWith("babylon-transfer:")){
      const source=this.state.instances[option.slice(17)];if(!source || !this.canTransferToBabylon(actor,source))throw new Error("That Babylon transfer is not legal.");
      const amount=this.behavior(source)!.agenda!.transferInfluenceToBabylonPerTurn!;
      loseInfluence(faction(this.state,actor),amount,3);(this.state.babylonTransferUsage??=[]).push({seatId:actor,turn:this.state.turn,identityKey:this.def(source).identityKey});
      beginCardAction(this.state,source,"babylon-transfer");this.applyOps(actor,source,[{op:"gainBabylonInfluence",amount}],[]);this.noteChance(actor,true);this.afterAction(actor,true);return;
    }
    if(option.startsWith("tension-support:")){
      const source=this.state.instances[option.slice(16)],options=source&&this.lowerTensionSupportOptions(actor,source);
      if(!source || !options?.length)throw new Error("That fleet cannot support a tension-lowering conflict.");
      this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose a conflict and supported side.",publicPrompt:`${this.name(actor)} is choosing fleet support.`,options:options.map(entry=>({id:entry.id,label:`${entry.conflict.type} conflict ${entry.conflict.id}: support ${this.name(entry.sideSeat)}`})),min:1,max:1,resume:{flow:"tension-fleet-support",sourceId:source.id,generation:source.entryGeneration}}));return;
    }
    if(option.startsWith("isa-repair:")){
      const source=this.state.instances[option.slice(11)];if(!source || !this.canIsaAmbassadorRepair(actor,source))throw new Error("That ISA repair is not legal.");
      const ambassador=this.ambassadorCard(faction(this.state,actor))!;
      this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:`Choose damage to remove from ${this.def(source).name}.`,publicPrompt:`${this.name(actor)} is choosing repair damage.`,options:Array.from({length:this.isaRepairMaximum(source)},(_,i)=>({id:String(i+1),label:`Remove ${i+1} damage`})),min:1,max:1,resume:{flow:"isa-ambassador-repair",sourceId:source.id,generation:source.entryGeneration,ambassadorId:ambassador.id,ambassadorGeneration:ambassador.entryGeneration}}));return;
    }
    if (option.startsWith("heal:")) return this.heal(actor, option.slice(5));
    if (option.startsWith("free-repair:")) return this.freeRepair(actor, option);
    if (option.startsWith("repair:")) return this.repair(actor, option.slice(7));
    if (option.startsWith("lead:")) {
      const [, characterId, fleetId] = option.split(":");
      return this.lead(actor, characterId, fleetId);
    }
    if (option.startsWith("seat-oppose:")) {
      const [, enhancementId, conflictId] = option.split(":");
      return this.finishSeatOppose(actor, enhancementId, conflictId);
    }
    if(option.startsWith("ability-permission:")){
      const [,id,payerId]=option.split(":");this.beginAbilityAction(actor,id,payerId);return;
    }
    if (option.startsWith("replace-free:")) {
      const [, targetId, replacementId] = option.split(":");
      this.finishReplace(actor, targetId, replacementId, { free: true, transferMarks: true });
      this.noteChance(actor, true);
      this.afterAction(actor, true);
      return;
    }
    if (option.startsWith("replace:")) {
      const [, targetId, replacementId] = option.split(":");
      this.finishReplace(actor, targetId, replacementId, { free: false, transferMarks: false });
      this.noteChance(actor, true);
      this.afterAction(actor, true);
      return;
    }
    if (option.startsWith("psi-bid:")) {
      const [, lytaId, amountRaw] = option.split(":");
      return this.beginPsiInfluenceBid(actor, lytaId, Number(amountRaw));
    }
    if (option.startsWith("support:") || option.startsWith("oppose:")) return this.participate(actor, option);
    if (option.startsWith("assist:")) return this.assist(actor, option);
    if (option.startsWith("attack:")) return this.attack(actor, option);
    if (option.startsWith("bid:")) return this.bid(actor, option.slice(4));
    if (option.startsWith("drakh:")) return this.sponsorDrakh(actor, option.slice(6));
    if (option.startsWith("reveal-agenda:")) return this.revealAgenda(actor, option.slice(14));
    if (option.startsWith("recovery:")) {const [,sourceId,actionId]=option.split(":");this.beginRecoveryAction(actor,sourceId,actionId);return;}
    if (option.startsWith("activate:")) return this.beginActivate(actor, option.slice(9));
    if (option.startsWith("control-bid:")) return this.finishControlBid(actor, option.slice("control-bid:".length));
    if (option.startsWith("char-control-bid:")) return this.finishCharacterOpenControl(actor, option);
    if (option.startsWith("purge-control:")) return this.finishPurgeMarkControl(actor, option.slice("purge-control:".length));
    if (option.startsWith("consultants-store:")) {
      const [, groupId, cardId] = option.split(":");
      return this.consultantsStore(actor, groupId, cardId);
    }
    if (option.startsWith("consultants-deploy:")) return this.consultantsDeploy(actor, option.slice("consultants-deploy:".length));
    if (option.startsWith("crusade-draw:")) return this.crusadeDraw(actor, option.slice("crusade-draw:".length));
    throw new Error("That action is not implemented.");
  }

  private afterAction(actor: string, substantive: boolean): void {
    if (this.state.pending) return;
    if (this.state.responseQueue.length > 0) return;
    if (substantive) {
      this.queueChaos(actor);
      if (this.state.pending) return;
      this.state.passMarks = [];
    } else if (!this.state.passMarks.includes(actor)) this.state.passMarks.push(actor);
    const seats = this.turnOrder();
    if (seats.every((seatId) => this.state.passMarks.includes(seatId))) {
      this.endAction();
      return;
    }
    this.state.cursor = (this.state.cursor + 1) % seats.length;
    this.promptAction(false);
  }

  private endAction(): void {
    this.collectiveHeal();
    const bids = this.highestBid();
    if (bids.tie) {
      this.state.mercenaryTie = true;
      this.log("public", "Mercenary bids tied. D06 leaves the mercenary unused.");
    } else if (bids.seatId) {
      this.state.phase = "action";
      this.state.substep = "mercenary";
      this.state.cursor = this.turnOrder().indexOf(bids.seatId);
      this.promptAction(true);
      return;
    }
    this.beginResolution();
  }

  private afterMercenary(): void {
    if (this.state.pending || this.state.responseQueue.length > 0) return;
    this.beginResolution();
  }

  private beginResolution(): void {
    this.state.phase = "resolution";
    this.state.substep = "order";
    const conflicts = this.state.conflicts.filter((conflict) => conflict.status === "initiated" || conflict.status === "canceled");
    const first = conflicts.filter((conflict) => conflict.resolveFirst && conflict.status === "initiated");
    const rest = conflicts.filter((conflict) => !conflict.resolveFirst && conflict.status === "initiated");
    const canceled = conflicts.filter((conflict) => conflict.status === "canceled");
    const ordered = [...this.orderByInitiative(first), ...this.orderByInitiative(rest)];
    for (const conflict of canceled) this.cleanupConflict(conflict);
    this.state.resolutionQueue = ordered.map((conflict) => conflict.id);
    this.state.cursor = 0;
    this.resolveNextConflict();
  }

  private orderByInitiative(conflicts: ConflictState[]): ConflictState[] {
    return [...conflicts].sort((a, b) => this.turnOrder().indexOf(a.initiatorSeat) - this.turnOrder().indexOf(b.initiatorSeat) || a.declarationOrder - b.declarationOrder);
  }

  private resolveNextConflict(): void {
    if (this.state.cursor >= this.state.resolutionQueue.length) {
      this.state.resolvingConflictId=undefined;
      this.beginDraw();
      return;
    }
    const conflict = this.state.conflicts.find((entry) => entry.id === this.state.resolutionQueue[this.state.cursor]);
    if (!conflict || conflict.status === "canceled") {
      this.state.cursor += 1;
      this.resolveNextConflict();
      return;
    }
    this.state.resolvingConflictId=conflict.id;
    this.scoreConflict(conflict);
    conflict.status = "resolved";
    this.log("public", `${conflict.type} conflict ${conflict.won ? "succeeds" : "fails"}.`);
    // Shadow Assault (and similar) may open a reward choice during scoring.
    if (this.state.pending) return;
    this.continueResolvedConflict(conflict);
  }

  private continueResolvedConflict(conflict:ConflictState):void {
    const needsFilter = conflict.selectedFilter === null && this.someoneHolds("fixture.aftermath.destined");
    if (needsFilter) {
      this.prompt(this.choice({
        chooserSeat: conflict.initiatorSeat,
        kind: "filter",
        optional: false,
        visibility: "public",
        prompt: "Select the aftermath type and result.",
        publicPrompt: "An aftermath filter is being selected.",
        options: ["diplomacy", "intrigue", "psi", "military", "leadership"].flatMap((type) => [
          { id: `filter:${type}:won`, label: `Won ${type}` },
          { id: `filter:${type}:lost`, label: `Lost ${type}` },
        ]),
        min: 1,
        max: 1,
        resume: { flow: "filter", conflictId: conflict.id },
      }));
      return;
    }
    this.openAftermath();
  }

  private scoreConflict(conflict: ConflictState): void {
    conflict.supportingParticipantCount = conflictSupporterCount(this.state, conflict);
    if (conflict.multiSide) {
      const sides: Record<string, number> = {};
      for (const effect of this.activeStrengthAdjustments(conflict)) if (effect.role === "support" && effect.sideSeat) sides[effect.sideSeat] = (sides[effect.sideSeat] ?? 0) + effect.amount;
      if (conflict.initiationAutomaticSupport) sides[conflict.initiatorSeat] = (sides[conflict.initiatorSeat] ?? 0) + conflict.initiationAutomaticSupport;
      for (const commitment of conflict.commitments) {
        sides[commitment.sideSeat] = (sides[commitment.sideSeat] ?? 0) + this.contribution(commitment, conflict);
      }
      conflict.sides = sides;
      conflict.support = sides[conflict.initiatorSeat] ?? 0;
      conflict.opposition = (conflict.type === "intrigue" ? 5 * this.activeConflictPolicies("intrigue-opposition").length : 0) + this.unrestOpposition(conflict) + this.universalPolicemanOpposition(conflict);
      const best = Math.max(0, ...Object.values(sides));
      const leaders = Object.entries(sides).filter(([, value]) => value === best && best > 0);
      conflict.won =
        (sides[conflict.initiatorSeat] ?? 0) > 0 &&
        (sides[conflict.initiatorSeat] ?? 0) >= best &&
        leaders.length === 1 &&
        leaders[0][0] === conflict.initiatorSeat;
      conflict.contested = Object.keys(sides).filter(side =>
        conflict.commitments.some(entry => entry.sideSeat === side && this.commitmentContests(entry)) ||
        this.activeStrengthAdjustments(conflict).some(effect => effect.sideSeat === side) ||
        (side === conflict.initiatorSeat && conflict.initiationAutomaticSupport)).length > 1;
      conflict.rewardThresholdMet = conflict.won;
      const conflictCard = conflict.cardInstanceId ? this.state.instances[conflict.cardInstanceId] : undefined;
      const leadingReward = this.behavior(conflictCard)?.conflict?.rewardUniqueLeadingSideInfluence;
      if (leadingReward && leadingReward > 0 && leaders.length === 1) {
        const winnerSeat = leaders[0][0];
        gainInfluence(this.state, faction(this.state, winnerSeat), leadingReward, {
          conflictId: conflict.id,
        });
        this.log("public", `${this.name(winnerSeat)} gains ${leadingReward} influence (leading side).`);
        conflict.rewardThresholdMet = false;
      }
      const nonLeaderPenalty = this.behavior(conflictCard)?.conflict?.rewardNonLeadingSidesLoseInfluence;
      if (nonLeaderPenalty && nonLeaderPenalty > 0 && leaders.length === 1) {
        const winnerSeat = leaders[0][0];
        for (const entry of activeFactions(this.state)) {
          if (entry.seatId === winnerSeat) continue;
          loseInfluence(entry, nonLeaderPenalty, 3);
          this.log("public", `${this.name(entry.seatId)} loses ${nonLeaderPenalty} influence (Seeds of Anarchy).`);
        }
        conflict.rewardThresholdMet = false;
      }
      this.applyOutcomeUnrest(conflict);
      return;
    }
    let support = (conflict.initiationAutomaticSupport ?? 0) + this.activeStrengthAdjustments(conflict).filter(effect => effect.role === "support").reduce((sum, effect) => sum + effect.amount, 0);
    let opposition = this.activeStrengthAdjustments(conflict).filter(effect => effect.role === "oppose").reduce((sum, effect) => sum + effect.amount, 0) + conflict.automaticOpposition + (conflict.type === "intrigue" ? 5 * this.activeConflictPolicies("intrigue-opposition").length : 0);
    for (const source of Object.values(this.state.instances)) {
      const effect = this.behavior(source)?.group?.automaticOppositionWhenControllerTargeted;
      if (effect && effect.conflictType === conflict.type && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && this.conflictTargetsController(conflict, source.controllerSeat)) opposition += effect.amount;
    }
    opposition += this.unrestOpposition(conflict);
    const conflictCard = conflict.cardInstanceId ? this.state.instances[conflict.cardInstanceId] : undefined;
    const conflictBehavior = this.behavior(conflictCard)?.conflict;
    if (conflictBehavior?.automaticSupportFromTargetFactionMarks && conflict.targetFactionSeat) {
      const mark = conflictBehavior.automaticSupportFromTargetFactionMarks.mark;
      const mult = conflictBehavior.automaticSupportFromTargetFactionMarks.multiplier;
      support += this.factionMarkTotal(faction(this.state, conflict.targetFactionSeat), mark) * mult;
    }
    if (conflictBehavior?.automaticSupportMarks) {
      const marks=conflictBehavior.automaticSupportMarks;
      support += this.factionMarkTotal(faction(this.state,conflict.initiatorSeat),marks.actor);
      const target=this.liveConflictCardTarget(conflict);
      if (target) support += this.markTotal(target,marks.target);
    }
    if (conflictBehavior?.addTargetCurrentMilitaryToOpposition) {
      const target=this.liveConflictCardTarget(conflict);
      if (target) opposition += currentAbility(this.state,target,this.def(target),"military",this.deps.catalog);
    }
    if (conflictBehavior?.addTargetPrintedMilitaryToOpposition && conflict.targetLocationId) {
      const location = this.state.instances[conflict.targetLocationId];
      if (location) opposition += this.def(location).printedAbilities.military ?? 0;
    }
    if (conflict.targetCardId) {
      const host = this.state.instances[conflict.targetCardId];
      if (host) {
        for (const attached of Object.values(this.state.instances)) {
          if (attached.attachedTo !== host.id) continue;
          const bonus = this.behavior(attached)?.aftermath?.hostAutomaticOppositionWhenTargeted;
          if (bonus) opposition += bonus;
        }
      }
    }
    opposition += this.universalPolicemanOpposition(conflict);
    let opposingParticipants = 0;
    for (const commitment of conflict.commitments) {
      const amount = this.contribution(commitment, conflict);
      if (commitment.role === "oppose") {
        opposition += amount;
        const fleet=this.state.instances[commitment.instanceId],bonus=fleet && !fleet.neutralized && this.inPlay(fleet) && !this.hostTextBlanked(fleet) && (commitment.entryGeneration===undefined || commitment.entryGeneration===fleet.entryGeneration) && actionActive(this.state,commitment.cardActionId) ? this.behavior(fleet)?.fleet?.elderConflictOpposition??0 : 0;
        if(bonus && this.elderRestrictedConflict(conflict))opposition+=bonus;
        if (this.commitmentContests(commitment)) opposingParticipants += 1;
      } else if (commitment.role === "support" || commitment.role === "attack") {
        if (commitment.seatId === conflict.initiatorSeat || commitment.sideSeat === conflict.initiatorSeat) support += amount;
        else opposition += amount;
      }
    }
    conflict.support = support;
    conflict.opposition = opposition;
    conflict.contested =
      opposingParticipants > 0 ||
      conflict.commitments.some((commitment) => commitment.role === "attack" && commitment.seatId !== conflict.initiatorSeat && this.commitmentContests(commitment));
    // Uncontested war: initiator succeeds without requiring committed force (POL03/POL04).
    if (conflict.war && !conflict.contested) {
      conflict.won = true;
      conflict.rewardThresholdMet = true;
    } else {
      conflict.won = support > opposition;
      const margin = support - opposition;
      conflict.rewardThresholdMet = conflict.won && (conflict.rewardMargin === null || margin >= conflict.rewardMargin);
    }
    if (conflictBehavior?.failUnlessInitiatorSupportedWithPsi) {
      const hasPsiSupport = conflict.commitments.some((commitment) => {
        if (commitment.role !== "support") return false;
        if (commitment.seatId !== conflict.initiatorSeat && commitment.sideSeat !== conflict.initiatorSeat) {
          return false;
        }
        const card = this.state.instances[commitment.instanceId];
        if (!card || this.def(card).primaryType !== "character") return false;
        return currentAbility(this.state, card, this.def(card), "psi", this.deps.catalog) > 0;
      });
      if (!hasPsiSupport) {
        conflict.won = false;
        conflict.rewardThresholdMet = false;
        this.log("public", `${this.def(conflictCard!).name} fails (no Psi support).`);
      }
    }
    // R1 p. 25: location capture on any war win; race-as-whole influence only if uncontested.
    if (conflict.war && conflict.won) {
      if (conflict.targetLocationId) this.capture(conflict);
      else if (!conflict.contested && conflict.targetFactionSeat) this.applyWarFactionReward(conflict);
    }
    if (conflict.war) this.bumpWarTension(conflict);
    if (conflict.won) for (const source of controlled(this.state,conflict.initiatorSeat,"agenda")) {
      const mark=this.behavior(source)?.agenda?.initiatedWinAmbassadorMark;
      const ambassador=this.ambassadorCard(faction(this.state,conflict.initiatorSeat));
      const key=`${this.state.turn}:${conflict.id}:${source.id}:${source.entryGeneration}`;
      if (mark && !source.faceDown && !this.hostTextBlanked(source) && ambassador && !(this.state.agendaWinMarkTriggers ?? []).includes(key)) {
        (this.state.agendaWinMarkTriggers ??= []).push(key);
        this.applyOps(conflict.initiatorSeat,source,[{op:"addMark",mark,amount:1}],[ambassador.id]);
      }
    }
    if(conflict.won && conflict.discardSourceOnWin){const ref=conflict.discardSourceOnWin,source=this.state.instances[ref.id];if(source && source.entryGeneration===ref.generation && this.inPlay(source))this.removeInstance(source,"discard");}
    this.applyConflictCardRewards(conflict);
    this.discardAftermathsOnHostFactionWin(conflict);
    this.discardEnhancementsOnConflictLoss(conflict);
    this.applyOutcomeUnrest(conflict);
  }

  private fleetMilitaryParticipationPermission(card:CardInstance,conflict:ConflictState):boolean {
    return Boolean((!this.hostTextBlanked(card) && this.behavior(card)?.fleet?.participationUsingMilitary?.includes(conflict.type)) ||
      (this.def(card).primaryType==="fleet" && Object.values(this.state.instances).some(leader=>ledFleetIds(this.state,leader).includes(card.id) && leader.controllerSeat===card.controllerSeat && this.inPlay(leader) && !leader.neutralized && !this.hostTextBlanked(leader) && this.behavior(leader)?.character?.ledFleetParticipationUsingMilitary?.includes(conflict.type))));
  }
  private conflictPermitsMilitary(conflict:ConflictState):boolean {
    if(this.activeParticipationEffects().some(effect=>effect.kind==="ban-ability" && effect.active && effect.conflictId===conflict.id && effect.ability==="military"))return false;
    if([conflict.type,...conflict.alternateParticipationAbilities,...(conflict.alternateOppositionAbilities??[]),...(conflict.halfAlternateOppositionAbilities??[])].includes("military"))return true;
    return Object.values(this.state.instances).some(card=>{
      if(!this.inPlay(card) || card.neutralized || this.def(card).primaryType!=="fleet" || !this.participationTextAllows(card,conflict))return false;
      const direct=this.fleetMilitaryParticipationPermission(card,conflict) || this.attachedParticipationAbilities(card,conflict).includes("military");
      const fighters=!this.hostTextBlanked(card) && this.behavior(card)?.fleet?.anyPlayerSupportLowerTension && conflictCanLowerTensions(conflict);
      const converted=this.conversionSources(card,conflict.type as AbilityName).includes("military");
      return (["support","oppose"] as const).some(role=>((direct || role==="support"&&fighters) && this.abilityUseAllowed(card,"military",role,conflict)) || (converted && this.abilityUseAllowed(card,"military",role,conflict,conflict.type as AbilityName)));
    });
  }
  private elderRestrictedConflict(conflict:ConflictState):boolean{
    const behavior=getBehavior(conflict.behaviorId)?.conflict;
    if(behavior?.requireDrakhFaction)return true;
    if(behavior?.requireFactionMarks && ["shadow","vorlon"].includes(behavior.requireFactionMarks.mark) && behavior.requireFactionMarks.amount>0)return true;
    const instance=conflict.cardInstanceId && this.state.instances[conflict.cardInstanceId],definition=instance&&this.def(instance);
    return Boolean(definition && ((definition.printedVorlonRequirement??0)>0 || (definition.raceRestricted && definition.printedRace==="Drakh")));
  }
  private universalPolicemanOpposition(conflict:ConflictState):number{
    const sources=activeIsaAftermaths(this.state,this.deps.catalog,"universal-policeman");
    const members=this.activeIsaMembers();
    if(!sources.length || !members.length || conflict.declarationBlankedAtReveal || !this.conflictPermitsMilitary(conflict))return 0;
    if(!this.conflictCanLoseInfluence(conflict,members))return 0;

    return sources.length*Object.values(this.state.instances).filter(card=>this.inPlay(card) && !card.neutralized && this.def(card).primaryType==="fleet" && members.includes(card.controllerSeat)).length;
  }
  private conflictCanLoseInfluence(conflict:ConflictState,members:string[]):boolean{
    const targetCard=this.state.instances[conflict.targetCardId??conflict.targetLocationId??""],target=conflict.targetFactionSeat??(targetCard?.uncontrolledGlobal?undefined:targetCard?.controllerSeat),actor=conflict.initiatorSeat;
    const behavior=getBehavior(conflict.behaviorId)?.conflict;
    let possible=Boolean(conflict.war && !conflict.targetLocationId && conflict.targetFactionSeat && members.includes(conflict.targetFactionSeat));
    if(behavior?.rewardNonLeadingSidesLoseInfluence)possible=true;
    const operations=[...(behavior?.onWin??[]),...(behavior?.onLose??[]),...(behavior?.winMarginOps?.ops??[])];
    for(const op of operations){
      if(op.op==="loseInfluence" && op.amount>0)possible ||= members.includes(target??actor);
      else if(op.op==="transferInfluence" && op.amount>0)possible ||= members.includes(actor);
      else if(op.op==="transferInfluenceFromTarget" && op.amount>0)possible ||= Boolean(target && members.includes(target));
      else if(op.op==="loseInfluenceExceptActor" && op.amount>0)possible ||= members.some(member=>member!==actor);
      else if((op.op==="initiatorLoseInfluence" || op.op==="initiatorLoseInfluenceIfSupportZero") && op.amount>0)possible ||= members.includes(actor);
      else if(op.op==="loseInfluencePerFactionMarks" || op.op==="loseInfluencePerFactionDoomMarks")possible ||= members.includes(op.who==="actor"?actor:target??this.turnOrder().find(seat=>seat!==actor)??actor);
    }
    return possible;
  }
  private unrestOpposition(conflict: ConflictState): number {
    return Object.values(this.state.instances).filter(source => this.inPlay(source) && !this.hostTextBlanked(source) && this.factionEnhancementTargets(source).includes(conflict.initiatorSeat) && this.behavior(source)?.enhancement?.oppositionPerTargetUnrest).length * faction(this.state, conflict.initiatorSeat).unrest;
  }

  private applyOutcomeUnrest(conflict: ConflictState): void {
    if (conflict.unrestOutcomeApplied || conflict.status === "canceled" || conflict.won === null) return;
    conflict.unrestOutcomeApplied = true;
    const target = faction(this.state, conflict.initiatorSeat);
    for (const source of Object.values(this.state.instances)) {
      const effect = this.behavior(source)?.enhancement?.unrestOnTargetConflictOutcome;
      if (!effect || !this.inPlay(source) || this.hostTextBlanked(source) || !this.factionEnhancementTargets(source).includes(target.seatId)) continue;
      const before = target.unrest;
      target.unrest = clampTension(before + (conflict.won ? effect.win : effect.loss));
      this.recordUnrestChange(target.seatId, target.unrest - before);
    }
  }

  private otherLoyalCardSponsored(actor:string,card:CardInstance):void{
    if(!["character","fleet"].includes(this.def(card).primaryType) || this.race(card)!==faction(this.state,actor).race)return;
    for(const source of Object.values(this.state.instances)){
      const amount=this.behavior(source)?.enhancement?.chaosOnOtherLoyalSponsor;
      if(amount && this.inPlay(source) && !source.faceDown && !this.hostTextBlanked(source) && !this.factionEnhancementTargets(source).includes(actor))source.chaos+=amount;
    }
  }
  private reconcileDrakhEnhancementCustody():void{
    for(const source of Object.values(this.state.instances))if(this.inPlay(source) && getBehavior(this.def(source).behaviorRefsByRuleset[this.state.manifest.rulesetId])?.enhancement?.drakhSponsorshipOnly && !faction(this.state,source.controllerSeat).drakh)this.removeInstance(source,"discard");
  }
  private foreignCharacterSponsored(actor: string, card: CardInstance): void {
    const definition = this.def(card);
    const seat = faction(this.state, actor);
    if (definition.primaryType !== "character" || !this.race(card) || this.race(card) === "Neutral" || this.race(card) === seat.race) return;
    for (const source of Object.values(this.state.instances)) {
      const amount = this.behavior(source)?.enhancement?.unrestOnTargetForeignCharacterSponsor;
      if (!amount || !this.inPlay(source) || this.hostTextBlanked(source) || !this.factionEnhancementTargets(source).includes(actor)) continue;
      const before = seat.unrest;
      seat.unrest = clampTension(before + amount);
      this.recordUnrestChange(actor, seat.unrest - before);
    }
  }

  private canRotateCard(card: CardInstance, actor = card.controllerSeat): boolean {
    if (this.def(card).primaryType !== "location" || card.controllerSeat !== actor) return true;
    return !Object.values(this.state.instances).some(source => {
      const threshold = this.behavior(source)?.enhancement?.forbidOwnLocationRotationAtUnrest;
      return threshold !== undefined && this.inPlay(source) && !this.hostTextBlanked(source) && faction(this.state, actor).unrest >= threshold;
    });
  }

  /** Under Pressure: discard attached aftermaths when the host's faction wins the matching conflict type. */
  private discardEnhancementsOnConflictLoss(conflict:ConflictState):void{
    if(conflict.won!==false || conflict.status==="canceled")return;
    for(const source of Object.values(this.state.instances))if(this.inPlay(source) && !source.faceDown && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.discardWhenTargetLosesConflict && this.factionEnhancementTargets(source).includes(conflict.initiatorSeat))this.removeInstance(source,"discard");
  }
  private discardAftermathsOnHostFactionWin(conflict: ConflictState): void {
    if (conflict.won === null || !conflict.type) return;
    for (const card of Object.values(this.state.instances)) {
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      const aftermath = this.behavior(card)?.aftermath;
      const discardType = conflict.won ? aftermath?.discardWhenHostFactionWinsConflictType : (!this.hostTextBlanked(card) ? aftermath?.discardWhenHostFactionLosesConflictType : undefined);
      if (!discardType || discardType !== conflict.type) continue;
      const host = card.attachedTo ? this.state.instances[card.attachedTo] : undefined;
      if (!host || host.controllerSeat !== conflict.initiatorSeat) continue;
      this.removeInstance(card, "discard");
      card.faceDown = false;
      this.log("public", `${this.def(card).name} is discarded (${this.name(conflict.initiatorSeat)} ${conflict.won ? "won" : "lost"} ${conflict.type}).`);
    }
  }

  private applyConflictCardRewards(conflict: ConflictState): void {
    const inspection=conflict.deckInspectionReward;
    if(inspection && conflict.won && conflict.status!=="canceled" && !inspection.applied){inspection.applied=true;this.beginDeckBottomInspection(conflict.initiatorSeat,inspection.sourceId,inspection.deckSeat,inspection.amount,this.state.phase==="resolution"&&this.state.resolvingConflictId===conflict.id?conflict.id:undefined);}
    const elderReward=getBehavior(conflict.behaviorId)?.conflict?.elderTargetReward;
    if(elderReward && conflict.elderTarget && conflict.rewardThresholdMet && conflict.status!=="canceled" && !conflict.elderRewardApplied){
      conflict.elderRewardApplied=true;gainInfluence(this.state,faction(this.state,conflict.initiatorSeat),elderReward.gain,{conflictId:conflict.id});
      const elderKey=conflict.elderTarget==="shadow"?"shadowInfluence":"vorlonInfluence";
      const before=this.state[elderKey];
      this.state[elderKey]=Math.max(0,before-elderReward.loss);
      this.recordBenefit({kind:elderKey,seatId:conflict.initiatorSeat,amount:this.state[elderKey]-before,conflictId:conflict.id});
    }

    if (!conflict.cardInstanceId || conflict.status === "canceled" || conflict.declarationBlankedAtReveal) return;
    const card = this.state.instances[conflict.cardInstanceId];
    const behavior = getBehavior(this.def(card).behaviorRefsByRuleset[this.state.manifest.rulesetId])?.conflict;
    if (!card || !behavior) return;
    const actor = conflict.initiatorSeat;
    this.conflictRewardContextId = conflict.id;
    try {
      const rewardTargets =
        conflict.targetFactionSeat
          ? [`seat:${conflict.targetFactionSeat}`]
          : conflict.targetCardId
            ? [conflict.targetCardId]
            : conflict.targetLocationId
              ? [conflict.targetLocationId]
              : [];
      if (conflict.won && behavior.skipActionRoundIfWon) {
        this.state.skipActionRoundUntilTurn = this.state.turn + 1;
        this.log("public", `The Action round will be skipped next turn (${this.def(card).name}).`);
      }
      if (conflict.won && behavior.forbidSustainIfWon) {
        this.state.forbidSustainUntilTurn = this.state.turn + 1;
        this.log("public", `Sustain is forbidden until the end of next turn (${this.def(card).name}).`);
      }
      const margin = (conflict.support ?? 0) - (conflict.opposition ?? 0);
      if (conflict.won && behavior.forbidEventsIfWonBy !== undefined && margin >= behavior.forbidEventsIfWonBy) {
        this.state.forbidEventsUntilTurn = this.state.turn + 1;
        this.log("public", `Events cannot be played next turn (${this.def(card).name}).`);
      }
      if (
        conflict.won &&
        behavior.forbidCharacterSponsorIfWonBy !== undefined &&
        margin >= behavior.forbidCharacterSponsorIfWonBy
      ) {
        this.state.forbidCharacterSponsorUntilTurn = this.state.turn + 1;
        this.log("public", `Characters cannot be sponsored next turn (${this.def(card).name}).`);
      }
      if (conflict.won && behavior.cannotAttackTurnsPerMargin) {
        const turns = Math.floor(margin / behavior.cannotAttackTurnsPerMargin);
        if (turns > 0) {
          this.state.cannotAttackUntilTurn = this.state.turn + turns;
          this.log("public", `Characters and fleets cannot attack for ${turns} turn(s) (${this.def(card).name}).`);
        }
      }
      if (conflict.won && behavior.forbidOthersInitiateIfWon) {
        this.state.onlyInitiatorMayDeclareSeat = actor;
        this.state.onlyInitiatorMayDeclareUntilTurn = this.state.turn + 1;
        this.log("public", `Only ${this.name(actor)} may initiate conflicts next turn (${this.def(card).name}).`);
      }
      if (
        conflict.won &&
        behavior.bonusGainInfluenceIfWonBy !== undefined &&
        margin >= behavior.bonusGainInfluenceIfWonBy
      ) {
        gainInfluence(this.state, faction(this.state, actor), 1, { conflictId: conflict.id });
        this.log("public", `${this.name(actor)} gains 1 influence (${this.def(card).name}).`);
      }
      if (
        conflict.won &&
        behavior.loseBabylonInfluencePerWinMargin !== undefined &&
        behavior.loseBabylonInfluencePerWinMargin > 0
      ) {
        const amount = Math.floor(margin / behavior.loseBabylonInfluencePerWinMargin);
        if (amount > 0) {
          this.state.babylon5Influence = Math.max(0, this.state.babylon5Influence - amount);
          this.log("public", `Babylon 5 loses ${amount} influence (${this.def(card).name}).`);
        }
      }
      if (
        conflict.won &&
        behavior.gainShadowInfluencePerWinMargin !== undefined &&
        behavior.gainShadowInfluencePerWinMargin > 0 &&
        !this.state.shadowVorlonInfluenceLocked
      ) {
        const amount = Math.floor(margin / behavior.gainShadowInfluencePerWinMargin);
        if (amount > 0) {
          this.state.shadowInfluence += amount;
          this.log("public", `The Shadows gain ${amount} influence (${this.def(card).name}).`);
        }
      }
      if (
        conflict.won &&
        behavior.discardConflictTargetIfWonBy !== undefined &&
        margin >= behavior.discardConflictTargetIfWonBy &&
        conflict.targetCardId
      ) {
        const target = this.state.instances[conflict.targetCardId];
        if (target && (target.zone === "support" || target.zone === "innerCircle")) {
          this.removeInstance(target, "discard");
          this.log("public", `${this.def(target).name} is discarded (${this.def(card).name}).`);
        }
      }
      if (
        conflict.won &&
        behavior.reduceUnrestPerWinMargin !== undefined &&
        behavior.reduceUnrestPerWinMargin > 0
      ) {
        const steps = Math.floor(margin / behavior.reduceUnrestPerWinMargin);
        if (steps > 0) {
          const entry = faction(this.state, actor);
          const before = entry.unrest;
          entry.unrest = clampTension(entry.unrest - steps);
          this.recordUnrestChange(actor, entry.unrest - before);
          this.log("public", `${this.name(actor)}'s unrest drops by ${before - entry.unrest} (${this.def(card).name}).`);
        }
      }
      const liveTarget = !behavior.validateTargetEntries || !conflict.targetCardId || Boolean(this.liveConflictCardTarget(conflict));
      if (conflict.won && liveTarget && behavior.winMarginOps && margin >= behavior.winMarginOps.atLeast) this.applyOps(actor,card,behavior.winMarginOps.ops,rewardTargets);
      if (liveTarget && conflict.rewardThresholdMet && behavior.onWin?.length) {
        if (behavior.uniqueIfWon) this.consumeUnique(card);
        this.applyOps(actor, card, behavior.onWin, rewardTargets);
        this.log("public", `${this.name(actor)} receives the conflict reward from ${this.def(card).name}.`);
      } else if (liveTarget && conflict.won === false && behavior.onLose?.length) {
        this.applyOps(actor, card, behavior.onLose, rewardTargets);
        this.log("public", `${this.name(actor)} suffers the conflict penalty from ${this.def(card).name}.`);
      }
      if (
        conflict.won &&
        behavior.offerReturnConflictToHandIfMargin !== undefined &&
        margin >= behavior.offerReturnConflictToHandIfMargin
      ) {
        this.prompt(
          this.choice({
            chooserSeat: actor,
            kind: "return-conflict-hand",
            optional: true,
            visibility: "public",
            prompt: `Return ${this.def(card).name} to your hand?`,
            publicPrompt: `${this.name(actor)} may return ${this.def(card).name} to hand.`,
            options: [
              { id: "return", label: "Return to hand" },
              { id: "decline", label: "Leave it" },
            ],
            min: 1,
            max: 1,
            resume: { flow: "return-conflict-hand", conflictId: conflict.id, instanceId: card.id },
          }),
        );
      }
    } finally {
      this.conflictRewardContextId = null;
    }
  }

  private contribution(commitment: ConflictState["commitments"][number], conflict: ConflictState): number {
    if (!actionActive(this.state,commitment.cardActionId)) return 0;
    const card = this.state.instances[commitment.instanceId];
    if (!card || card.neutralized || !this.inPlay(card) || (commitment.entryGeneration !== undefined && commitment.entryGeneration !== card.entryGeneration)) return 0;
    if(this.participationAbilityBanned(card,conflict,commitment.role,commitment.sourceAbility,commitment.asAbility))return 0;
    if(this.state.phase==="resolution" && commitment.role==="oppose" && this.activeParticipationEffects().some(effect=>effect.kind==="suppress-opposition" && effect.targetId===card.id && effect.generation===card.entryGeneration))return 0;
    let value = currentAbility(this.state, card, this.def(card), commitment.sourceAbility, this.deps.catalog);
    if (commitment.halfContribution) value = Math.ceil(value / 2);
    if(commitment.sourceAbility!==commitment.asAbility && !this.hostBlocksAbilityIncreases(card))value+=markedSupporterOppositionBonus(this.state,card,commitment.asAbility,this.deps.catalog);
    if (card.resolutionDouble && this.state.phase === "resolution") value *= 2;
    const trait = !this.hostTextBlanked(card) && this.behavior(card)?.character?.doubleContributionWhileSupportingTraitAtResolution;
    if (trait && this.state.phase === "resolution" && this.inPlay(card) && commitment.role === "support" &&
      (commitment.entryGeneration === undefined || commitment.entryGeneration === card.entryGeneration) &&
      (conflict.initiatingCardTraits ?? (conflict.cardInstanceId && this.state.instances[conflict.cardInstanceId] ? this.def(this.state.instances[conflict.cardInstanceId]).boldTraits : [])).some(entry => entry.toLowerCase().includes(trait.toLowerCase()))) value *= 2;
    if (conflict.status === "canceled") return 0;
    if (this.state.phase === "resolution" && commitment.role === "oppose" && card.fleetMode === "opposition" &&
      (commitment.entryGeneration === undefined || commitment.entryGeneration === card.entryGeneration) && this.inPlay(card) &&
      !this.hostTextBlanked(card) && this.behavior(card)?.fleet?.sponsorModeChoice && this.conflictTargetsController(conflict, card.controllerSeat)) value += 4;
    if (commitment.role === "support" && commitment.sourceAbility === "diplomacy") for (const source of Object.values(this.state.instances)) {
      if (source.attachedTo === card.id && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source)) value += this.behavior(source)?.aftermath?.hostDiplomacySupport ?? 0;
    }
    if(commitment.role==="oppose")value+=this.dangerousGameBonus(card,conflict);
    return value;
  }

  private commitmentContests(commitment: ConflictState["commitments"][number]): boolean {
    const card = this.state.instances[commitment.instanceId];
    return !card || this.hostTextBlanked(card) || !this.behavior(card)?.fleet?.doesNotContest;
  }

  private homeworldBonusLegal(card: CardInstance, actor: string): boolean {
    return this.inPlay(card) && card.controllerSeat === actor && !card.rotated && !card.neutralized && this.canRotateCard(card, actor) &&
      !this.hostTextBlanked(card) && (this.behavior(card)?.location?.rotateForConflictInfluenceBonus ?? 0) > 0;
  }

  /** R1 Resolution step 1 / Triggered Effects: offer before any aftermath. */
  private promptHomeworldBonus(): boolean {
    const conflict = this.currentResolving();
    if (!conflict || conflict.status !== "resolved") return false;
    for (const seat of this.turnOrder()) {
      for (const gain of this.state.operations) {
        if (gain.kind !== "gainInfluence" || gain.conflictId !== conflict.id || gain.seatId !== seat ||
            gain.amount <= 0 || gain.reversed || gain.homeworldBonus || gain.aftermathPlayId) continue;
        gain.homeworldCandidates ??= Object.values(this.state.instances)
          .filter(card => this.homeworldBonusLegal(card, seat))
          .map(card => ({ instanceId: card.id, generation: card.entryGeneration }));
        for (const candidate of gain.homeworldCandidates) {
          const card = this.state.instances[candidate.instanceId];
          const key = `${candidate.instanceId}@${candidate.generation}`;
          if (!card || card.entryGeneration !== candidate.generation || !this.homeworldBonusLegal(card, seat) || gain.homeworldOffers?.includes(key)) continue;
          this.prompt(this.choice({ chooserSeat: seat, kind: "homeworld-bonus", optional: true, visibility: "public",
            prompt: `Rotate ${this.def(card).name} to gain additional influence?`,
            publicPrompt: `${this.name(seat)} may rotate ${this.def(card).name}.`,
            options: [{ id: "decline", label: "Decline" }, { id: card.id, label: `Rotate ${this.def(card).name}: gain ${this.behavior(card)!.location!.rotateForConflictInfluenceBonus} influence` }],
            min: 1, max: 1, resume: { flow: "homeworld-bonus", operationId: gain.id, instanceId: card.id, generation: card.entryGeneration, conflictId: conflict.id } }));
          return true;
        }
      }
    }
    return false;
  }

  private finishHomeworldBonus(actor: string, option: string, pending: PendingChoice): void {
    const gain = this.state.operations.find(op => op.id === pending.resume.operationId);
    const card = this.state.instances[String(pending.resume.instanceId)];
    const key = `${pending.resume.instanceId}@${pending.resume.generation}`;
    if (!gain || gain.reversed || gain.seatId !== actor || gain.conflictId !== pending.resume.conflictId || gain.homeworldOffers?.includes(key)) throw new Error("That conflict gain is no longer available.");
    if (option !== "decline") {
      if (!card || option !== card.id || card.entryGeneration !== pending.resume.generation || !this.homeworldBonusLegal(card, actor)) throw new Error("That homeworld cannot rotate.");
      this.rotateCard(card);
      gainInfluence(this.state, faction(this.state, actor), this.behavior(card)!.location!.rotateForConflictInfluenceBonus!);
      const bonus = this.state.operations.at(-1)!;
      bonus.homeworldBonus = true; bonus.sourceInstanceId = card.id;
      this.log("public", `${this.name(actor)} gains ${bonus.amount} additional influence (${this.def(card).name}).`);
    }
    (gain.homeworldOffers ??= []).push(key);
    this.openAftermath();
  }

  private openAftermath(): void {
    if (this.promptHomeworldBonus()) return;
    this.discardAftermathsFlaggedForNextRound();
    this.state.substep = "aftermath";
    this.state.aftermathMarks = [];
    this.state.cursor = 0;
    this.promptAftermath();
  }

  /** Lamentations: discard aftermaths stamped to leave at the start of the next aftermath round. */
  private discardAftermathsFlaggedForNextRound(): void {
    this.withDiscardBatch(() => {
      for (const card of Object.values(this.state.instances)) {
        if (!card.discardAtNextAftermathOpen) continue;
        if (card.zone !== "support" && card.zone !== "innerCircle") {
          card.discardAtNextAftermathOpen = false;
          continue;
        }
        this.removeInstance(card, "discard");
        card.faceDown = false;
        card.discardAtNextAftermathOpen = false;
        this.log("public", `${this.def(card).name} is discarded (next aftermath round).`);
      }
    });
  }

  private promptAftermath(): void {
    const seats = this.turnOrder();
    if (seats.every((seatId) => this.state.aftermathMarks.includes(seatId)) && this.state.aftermathMarks.length === seats.length) {
      this.cleanupCurrent();
      return;
    }
    const seatId = seats[this.state.cursor % seats.length];
    const conflict = this.currentResolving();
    const options = [{ id: "pass", label: "Pass aftermath" }];
    if (conflict) {
      for (const card of this.hand(seatId)) {
        if (this.aftermathLegal(seatId, card, conflict)) options.push({ id: `aftermath:${card.id}`, label: `Play ${this.def(card).name}` });
      }
    }
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play an aftermath or pass.",
      publicPrompt: `${this.name(seatId)} may play an aftermath.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    }));
  }

  private resolveAftermath(actor: string, option: string): void {
    const conflict = this.currentResolving();
    if (option === "pass") {
      if (!this.state.aftermathMarks.includes(actor)) this.state.aftermathMarks.push(actor);
      this.advanceAftermathRound();
      return;
    }
    if (!conflict) {
      this.advanceAftermathRound();
      return;
    }
    const card = this.state.instances[option.slice("aftermath:".length)];
    if (!this.aftermathLegal(actor, card, conflict)) throw new Error("That aftermath is not legal.");
    const behavior = this.behavior(card);
    const aftermath = behavior?.aftermath;
    const targets = this.aftermathTargets(
      actor,
      conflict,
      aftermath?.target ?? "none",
      aftermath?.requireBoldTrait,
      aftermath,
    );
    if (
      (aftermath?.target === "character" ||
        aftermath?.target === "participant" ||
        aftermath?.target === "any-participant" ||
        aftermath?.target === "damaged-fleet" ||
        aftermath?.target === "participant-fleet" ||
        aftermath?.target === "other-faction" ||
        aftermath?.target === "any-faction" ||
        aftermath?.target === "own-supporting-with-mark" ||
        aftermath?.target === "aftermath-on-controlled" ||
        aftermath?.target === "aftermath-on-other" ||
        aftermath?.target === "any-ambassador" ||
        aftermath?.target === "any-inner-circle") &&
      targets.length === 0
    ) {
      throw new Error("That aftermath has no legal target.");
    }
    if (
      (aftermath?.requireTargetInLocationVictimFaction || aftermath?.requireAssistedParticipatingAmbassador ||
        aftermath?.target === "other-faction" ||
        aftermath?.target === "any-faction" ||
        aftermath?.target === "own-supporting-with-mark" ||
        aftermath?.target === "any-participant" ||
        aftermath?.target === "participant-fleet" ||
        aftermath?.target === "damaged-fleet" ||
        aftermath?.target === "aftermath-on-controlled" ||
        aftermath?.target === "aftermath-on-other" ||
        aftermath?.target === "any-ambassador" ||
        aftermath?.target === "any-inner-circle") &&
      targets.length > 1
    ) {
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "aftermath-target",
        optional: false,
        visibility: "public",
        prompt: "Choose an aftermath target.",
        publicPrompt: `${this.name(actor)} is choosing an aftermath target.`,
        options: targets.map((id) => ({
          id,
          label: id.startsWith("seat:")
            ? this.name(id.slice("seat:".length))
            : this.def(this.state.instances[id]!).name,
        })),
        min: 1,
        max: 1,
        resume: { flow: "aftermath-target", instanceId: card.id, conflictId: conflict.id, ...(aftermath?.validateTargetEntries ? { sourceGeneration: card.entryGeneration, targetGenerations: Object.fromEntries(targets.map(id => [id, this.state.instances[id]?.entryGeneration])) } : {}) },
      }));
      return;
    }
    this.finishAftermathPlay(actor, card, conflict, targets);
  }

  private finishDiscardedConflict(actor: string, option: string, pending: PendingChoice): void {
    if (option === "decline") { this.advanceAftermathRound(); return; }
    const source = this.state.instances[String(pending.resume.sourceId)], target = this.state.instances[option];
    if (!source || source.entryGeneration !== pending.resume.sourceGeneration || !target || target.entryGeneration !== (pending.resume.entries as Record<string, number>)[option] || target.zone !== "discard" || this.def(target).primaryType !== "conflict" || this.def(target).identityClass === "unique") throw new Error("That discarded conflict entry changed.");
    this.moveZone(target, "hand"); target.controllerSeat = target.ownerSeat; target.faceDown = true; target.secretKey = `hand-${target.id}-${this.state.nextSerial++}`;
    this.aftermathPlayContextId = pending.resume.aftermathPlayId ? String(pending.resume.aftermathPlayId) : null;
    const start = this.state.operations.length;
    this.recordBenefit({ kind: "discardRetrieval", seatId: target.ownerSeat, amount: 1, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, retrievalHandKey: target.secretKey });
    const record = this.state.aftermathPlays.find(play => play.id === this.aftermathPlayContextId); if (record) record.operationIds.push(...this.state.operations.slice(start).map(op => op.id));
    this.aftermathPlayContextId = null; this.advanceAftermathRound(); void actor;
  }

  private finishAftermathPlay(
    actor: string,
    card: CardInstance,
    conflict: ConflictState,
    targets: string[],
    chosenMark?: MarkName,
    reduceAbility?: AbilityName,
    raiseAbility?: AbilityName,
    developmentAbility?: AbilityName,
    attackMarkChoice?: string,
  ): void {
    const aftermath = this.behavior(card)?.aftermath;
    if ((targets.length ? targets.some(id => this.aftermathProtected(this.targetSeat([id], actor))) : this.aftermathProtected(actor) && !aftermath?.ops.some(op => op.op === "offerDiscardedConflict"))) throw new Error("Status Quo protects that aftermath target.");
    if (aftermath?.validateTargetEntries && (!this.aftermathLegal(actor, card, conflict) || targets.some(id => !this.aftermathTargets(actor, conflict, aftermath.target ?? "none", aftermath.requireBoldTrait, aftermath).includes(id)))) throw new Error("That aftermath target is no longer legal.");
    let attackChoice:ReturnType<Engine["attackMarkChoices"]>[number]|undefined;
    if(aftermath?.attackMark){
      const choices=this.attackMarkChoices(actor,conflict,aftermath.attackMark),host=this.state.instances[targets[0]];
      if(!host || !choices.length)throw new Error("No legal attack-mark destination.");
      if(!attackMarkChoice){
        this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose who this character gains Strife against.",publicPrompt:`${this.name(actor)} is choosing an attack-mark destination.`,options:choices.map(c=>({id:c.id,label:c.label})),min:1,max:1,resume:{flow:"aftermath-attack-mark",instanceId:card.id,sourceGeneration:card.entryGeneration,targetId:host.id,hostGeneration:host.entryGeneration,conflictId:conflict.id,entries:Object.fromEntries(choices.map(c=>[c.id,c.generation]))}}));return;
      }
      attackChoice=choices.find(c=>c.id===attackMarkChoice);
      if(!attackChoice)throw new Error("That attack-mark destination is no longer legal.");
    }
    const playId = `aftermath-play-${this.state.nextSerial++}`;
    const opStart = this.state.operations.length;
    let ops = [...(aftermath?.ops ?? [])];
    if(aftermath?.attackMark && attackChoice){
      card.entryGeneration++;
      ops.push({op:"contextualAttackMark",attacking:aftermath.attackMark==="opposing-player"?{kind:"seat",seatId:attackChoice.id.slice(5),characterOnly:true}:{kind:"card",entry:{id:attackChoice.targetId!,generation:attackChoice.generation!}}});
    }

    let effectTargets = [...targets];
    if (ops.some((op) => op.op === "purgeChosenMarkFromTarget")) {
      const target = this.state.instances[targets[0] ?? ""];
      if (!target) throw new Error("Choose a character.");
      const marks = (["conspiracy", "destiny", "doom", "strife", "shadow", "vorlon"] as const).filter(
        (mark) => this.markTotal(target, mark) > 0,
      );
      if (marks.length === 0) throw new Error("That character has no marks to purge.");
      const mark = chosenMark ?? (marks.length === 1 ? marks[0] : undefined);
      if (!mark) {
        this.prompt(
          this.choice({
            chooserSeat: actor,
            kind: "purge-mark-aftermath",
            optional: false,
            visibility: "public",
            prompt: `Choose a mark to purge from ${this.def(target).name}.`,
            publicPrompt: `${this.name(actor)} is choosing a mark to purge.`,
            options: marks.map((entry) => ({ id: `mark:${entry}`, label: entry })),
            min: 1,
            max: 1,
            resume: {
              flow: "purge-mark-aftermath",
              instanceId: card.id,
              conflictId: conflict.id,
              targetId: target.id,
            },
          }),
        );
        return;
      }
      if (!marks.includes(mark)) throw new Error("That mark is not on the target.");
      ops = ops.map((op) =>
        op.op === "purgeChosenMarkFromTarget" ? { op: "purgeMark" as const, mark, amount: 1 } : op,
      );
    }
    if (ops.some((op) => op.op === "reduceAmbassadorPrintedAbilityChosen")) {
      const seatToken = effectTargets[0] ?? "";
      const seatId = seatToken.startsWith("seat:") ? seatToken.slice("seat:".length) : seatToken;
      const ambassador = this.ambassadorCard(faction(this.state, seatId));
      if (!ambassador) throw new Error("That faction has no ambassador.");
      const penalty = ops.find((op) => op.op === "reduceAmbassadorPrintedAbilityChosen");
      const amount = penalty && penalty.op === "reduceAmbassadorPrintedAbilityChosen" ? -Math.abs(penalty.amount) : -1;
      const ability = reduceAbility;
      if (!ability) {
        this.prompt(
          this.choice({
            chooserSeat: actor,
            kind: "news-of-defeat-ability",
            optional: false,
            visibility: "public",
            prompt: `Choose an ability of ${this.def(ambassador).name} to reduce.`,
            publicPrompt: `${this.name(actor)} is choosing an ability to reduce.`,
            options: ABILITIES.map((entry) => ({ id: `ability:${entry}`, label: entry })),
            min: 1,
            max: 1,
            resume: {
              flow: "news-of-defeat-ability",
              instanceId: card.id,
              conflictId: conflict.id,
              targetId: seatToken.startsWith("seat:") ? seatToken : `seat:${seatId}`,
            },
          }),
        );
        return;
      }
      ops = ops.map((op) =>
        op.op === "reduceAmbassadorPrintedAbilityChosen"
          ? { op: "printedAbility" as const, ability, amount, floor: 0 }
          : op,
      );
      effectTargets = [ambassador.id];
    }
    if (ops.some((op) => op.op === "swapAbilitiesFocusEfforts")) {
      const target = this.state.instances[effectTargets[0] ?? ""];
      if (!target) throw new Error("Choose a character.");
      const reducible = ABILITIES.filter(
        (ability) => currentAbility(this.state, target, this.def(target), ability, this.deps.catalog) >= 2,
      );
      if (reducible.length === 0) throw new Error("That character has no ability of 2 or more.");
      const reduce =
        reduceAbility ?? (reducible.length === 1 ? reducible[0] : undefined);
      if (!reduce) {
        this.prompt(
          this.choice({
            chooserSeat: actor,
            kind: "focus-efforts-reduce",
            optional: false,
            visibility: "public",
            prompt: `Choose an ability of ${this.def(target).name} to reduce by 2.`,
            publicPrompt: `${this.name(actor)} is focusing efforts (reduce).`,
            options: reducible.map((ability) => ({ id: `ability:${ability}`, label: ability })),
            min: 1,
            max: 1,
            resume: {
              flow: "focus-efforts-reduce",
              instanceId: card.id,
              conflictId: conflict.id,
              targetId: target.id,
            },
          }),
        );
        return;
      }
      if (!reducible.includes(reduce)) throw new Error("That ability cannot be reduced.");
      const raisable = ABILITIES.filter((ability) => ability !== reduce);
      const raise = raiseAbility ?? (raisable.length === 1 ? raisable[0] : undefined);
      if (!raise) {
        this.prompt(
          this.choice({
            chooserSeat: actor,
            kind: "focus-efforts-raise",
            optional: false,
            visibility: "public",
            prompt: `Choose an ability of ${this.def(target).name} to raise by 2.`,
            publicPrompt: `${this.name(actor)} is focusing efforts (raise).`,
            options: raisable.map((ability) => ({ id: `ability:${ability}`, label: ability })),
            min: 1,
            max: 1,
            resume: {
              flow: "focus-efforts-raise",
              instanceId: card.id,
              conflictId: conflict.id,
              targetId: target.id,
              reduceAbility: reduce,
            },
          }),
        );
        return;
      }
      if (raise === reduce || !raisable.includes(raise)) throw new Error("That ability cannot be raised.");
      ops = ops.flatMap((op) =>
        op.op === "swapAbilitiesFocusEfforts"
          ? [
              { op: "printedAbility" as const, ability: reduce, amount: -2 },
              { op: "printedAbility" as const, ability: raise, amount: 2 },
            ]
          : [op],
      );
    }
    if (aftermath?.chooseAbilityPerSupportingFaction) {
      const host = this.state.instances[targets[0]];
      const abilities = ABILITIES.filter(ability => currentAbility(this.state, host, this.def(host), ability, this.deps.catalog) > 0);
      if (!developmentAbility) {
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
          prompt: "Choose a non-zero ability to improve.", publicPrompt: `${this.name(actor)} is choosing an ability.`,
          options: abilities.map(id => ({ id, label: id })), min: 1, max: 1,
          resume: { flow: "development-ability", instanceId: card.id, sourceGeneration: card.entryGeneration, targetId: host.id, hostGeneration: host.entryGeneration, conflictId: conflict.id } })); return;
      }
      if (!abilities.includes(developmentAbility)) throw new Error("Choose a non-zero ability.");
      const seats = new Set(conflict.commitments.filter(c => c.role === "support").map(c => c.seatId));
      seats.add(conflict.initiatorSeat);
      for (const adjustment of this.activeStrengthAdjustments(conflict)) if (adjustment.role === "support" && adjustment.amount > 0) {
        const operation = this.state.operations.find(op => op.kind === "conflictStrength" && op.ruleEffectId === adjustment.id && !op.reversed);
        const provider = operation?.seatId ?? this.state.instances[adjustment.sourceInstanceId]?.controllerSeat;
        if (provider) seats.add(provider);
      }
      card.aftermathDevelopment = { hostGeneration: host.entryGeneration, ability: developmentAbility, amount: seats.size };
    }
    if (aftermath?.losingLedFleetThresholdReduction) {
      const host = this.state.instances[targets[0]];
      const losing = this.ledParticipantCommitments(host, conflict).some(entry => (entry.role === "support" && !conflict.won) || (entry.role === "oppose" && conflict.won));
      card.aftermathDevelopment = { hostGeneration: host.entryGeneration, thresholdReduction: losing ? aftermath.losingLedFleetThresholdReduction : 0 };
    }
    this.payShadowCardSurcharge(actor, card);
    if (this.def(card).identityClass === "unique") this.consumeUnique(card);
    // Spotlight / To the Victor are bookkeeping thieves — do not nest them in the replay ledger.
    const recordPlay =
      !ops.some(
        (op) => op.op === "spotlightReplayAftermaths" || op.op === "stealInitiatorNonInfluenceBenefits",
      );
    if (recordPlay) this.aftermathPlayContextId = playId;
    if (aftermath?.boostAbilityUsedInConflict && effectTargets[0] && conflict) {
      const host = this.state.instances[effectTargets[0]];
      const commitment = conflict.commitments.find(
        (entry) => entry.instanceId === effectTargets[0] && entry.role !== "leader",
      );
      const ability = commitment?.asAbility ?? commitment?.sourceAbility;
      if (host && ability) {
        host.continuous.push({
          ability,
          amount: aftermath.boostAbilityUsedInConflict,
          until: "whileSourceInPlay",
          sourceId: card.id,
          createsPsi: false,
        });
        this.recordBenefit({
          kind: "continuousAbility",
          seatId: host.controllerSeat,
          amount: aftermath.boostAbilityUsedInConflict,
          ability,
          targetInstanceId: host.id,
          sourceInstanceId: card.id,
          until: "whileSourceInPlay",
          createsPsi: false,
          conflictId: conflict.id,
        });
      }
    }
    this.applyOps(actor, card, ops, effectTargets);
    this.aftermathPlayContextId = null;
    if (recordPlay) {
      const operationIds = this.state.operations.slice(opStart).map((entry) => entry.id);
      this.state.aftermathPlays.push({
        id: playId,
        definitionId: card.definitionId,
        playerSeat: actor,
        conflictId: conflict.id,
        sequence: this.state.sequence,
        turn: this.state.turn,
        operationIds,
        targets: [...effectTargets],
        opsJson: JSON.stringify(ops),
        reversed: false,
      });
    }
    if (aftermath?.remainsInPlay) {
      const hostId = aftermath.factionAftermath ? null : effectTargets[0] ?? this.ambassadorCard(faction(this.state, actor))?.id ?? null;
      this.moveZone(card, "support");
      card.faceDown = false;
      card.attachedTo = hostId;
      if (aftermath.factionAftermath) card.enhancedFactionSeat = actor;
      card.controllerSeat = actor;
      if (aftermath.hostCannotHealNextTurn && hostId) {
        const host = this.state.instances[hostId];
        if (host) host.cannotHealUntilTurn = this.state.turn + 1;
        card.discardAtEndOfTurnNumber = this.state.turn + 1;
      }
      if (aftermath.discardAtStartOfNextAftermathRound) {
        card.discardAtNextAftermathOpen = true;
      }
    } else {
      this.moveZone(card, "discard");
      card.faceDown = false;
    }
    if (aftermath?.immediate && conflict) {
      conflict.immediateAftermaths.push(`${card.definitionId}:${conflict.id}`);
    }
    if (aftermath?.remainsInPlay && effectTargets[0]) this.checkNeutralization(this.state.instances[effectTargets[0]]);
    this.state.aftermathMarks = [];
    this.log("public", `${this.name(actor)} plays ${this.def(card).name}.`);
    // Ops may have opened a nested choice (Casualty Reports / Well Publicized / Purge).
    if (this.state.pending) return;
    this.advanceAftermathRound();
  }

  private advanceAftermathRound(): void {
    const seats = this.turnOrder();
    if (seats.every((seatId) => this.state.aftermathMarks.includes(seatId))) {
      this.cleanupCurrent();
      return;
    }
    this.state.cursor = (this.state.cursor + 1) % seats.length;
    this.promptAftermath();
  }

  private cleanupCurrent(): void {
    const conflict = this.currentResolving();
    if (conflict) this.cleanupConflict(conflict);
    this.state.cursor = this.state.resolutionQueue.indexOf(conflict?.id ?? "") + 1;
    this.resolveNextConflict();
  }

  private cleanupConflict(conflict: ConflictState): void {
    if (conflict.cardInstanceId) {
      const card = this.state.instances[conflict.cardInstanceId];
      // Crusade / Undermine Trust may already have returned the card to hand.
      // Shadow Symbiont / Forced Impairment / Supplement Security leave the card in play as an enhancement.
      if (
        card &&
        card.zone !== "discard" &&
        card.zone !== "removed" &&
        card.zone !== "hand" &&
        card.zone !== "support" &&
        card.zone !== "innerCircle"
      ) {
        this.moveZone(card, "discard");
        card.faceDown = false;
      }
    }
    conflict.fleetSupportEntries ??= conflict.commitments.filter(entry => entry.role === "support" && this.state.instances[entry.instanceId] && this.def(this.state.instances[entry.instanceId]).primaryType === "fleet").map(entry => ({ id: entry.instanceId, generation: this.state.instances[entry.instanceId].entryGeneration }));
    conflict.commitments = [];
    conflict.immediateAftermaths = [];
  }

  private beginDraw(): void {
    this.state.phase = "draw";
    this.state.substep = "cleanup";
    this.withDiscardBatch(() => {
      for (const card of Object.values(this.state.instances)) {
        if (card.neutralized && card.zone === "support") {
          this.removeInstance(card, "discard");
          card.faceDown = false;
          this.log("public", `${this.def(card).name} is discarded from the supporting row.`);
        }
      }
    });
    this.state.cursor = 0;
    this.promptDiscard();
  }

  private promptDiscard(): void {
    const seats = this.turnOrder();
    if (this.state.cursor >= seats.length) {
      this.checkVictory();
      return;
    }
    const seatId = seats[this.state.cursor];
    const options = [
      { id: "none", label: "Discard nothing" },
      ...this.hand(seatId).map((card) => ({ id: `discard:${card.id}`, label: `Discard ${this.def(card).name}` })),
      ...this.surrenderOptions(seatId),
    ];
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "discard",
      optional: true,
      visibility: "chooser",
      prompt: this.atWar(seatId)
        ? "You may discard from hand, or surrender unconditionally to a race you are at war with."
        : "You may discard cards from hand.",
      publicPrompt: `${this.name(seatId)} is choosing discards.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "discard" },
    }));
  }

  /** R1 p. 25: during Discard Round, a player at war may surrender to a war opponent. */
  private surrenderOptions(seatId: string): Array<{ id: string; label: string }> {
    if (!this.atWar(seatId)) return [];
    return this.turnOrder()
      .filter((other) => other !== seatId)
      .filter((other) =>
        this.state.relations.some(
          (relation) => relation.kind === "war" && relation.parties.includes(seatId) && relation.parties.includes(other),
        ),
      )
      .map((other) => ({ id: `surrender:${other}`, label: `Surrender to ${this.name(other)}` }));
  }

  private finishDiscard(actor: string, optionIds: string[], pending: PendingChoice): void {
    const option = optionIds[0] ?? "none";
    if (option.startsWith("surrender:")) {
      this.applyUnconditionalSurrender(actor, option.slice("surrender:".length));
      return;
    }
    this.withDiscardBatch(() => {
      for (const entry of optionIds) {
        if (entry.startsWith("discard:")) {
          const card = this.state.instances[entry.slice(8)];
          if (card && card.ownerSeat === actor && card.zone === "hand") this.moveZone(card, "discard");
        }
      }
    });
    this.requiredDraw(actor);
  }

  /**
   * D05 / R1 p. 25: unconditional surrender to a war opponent.
   * Recipient gains +3 influence. Asylum is optional and prompted separately when implemented;
   * last-player Major Victory fires only when every other seat left by surrender.
   */
  private applyUnconditionalSurrender(actor: string, recipientSeat: string): void {
    const seat = faction(this.state, actor);
    const recipient = faction(this.state, recipientSeat);
    if (
      !this.state.relations.some(
        (relation) => relation.kind === "war" && relation.parties.includes(actor) && relation.parties.includes(recipientSeat),
      )
    ) {
      throw new Error("You may only surrender to a race with whom you are at war.");
    }
    seat.eliminated = true;
    seat.forfeitCause = "surrender";
    gainInfluence(this.state, recipient, 3);
    this.log(
      "public",
      `${this.name(actor)} surrenders unconditionally to ${this.name(recipientSeat)} (+3 influence). Asylum is offered separately.`,
    );
    if (this.checkLastSurvivorSurrenderVictory()) return;
    this.nextDrawSeat();
  }

  /**
   * D05: last-player Major Victory only when every inactive seat left by unconditional surrender
   * (R1 p. 25). Deck-exhaustion / disconnection / Drakh do not qualify.
   */
  private checkLastSurvivorSurrenderVictory(): boolean {
    const active = activeFactions(this.state);
    if (active.length !== 1) return false;
    const inactive = this.state.factions.filter((entry) => entry.seatId !== active[0].seatId);
    if (inactive.length === 0) return false;
    if (!inactive.every((entry) => entry.forfeitCause === "surrender")) return false;
    this.state.winners = [{ seatId: active[0].seatId, method: "last-survivor-surrender" }];
    this.state.status = "finished";
    this.state.phase = "finished";
    this.state.pending = null;
    this.log("public", `Victory: ${this.name(active[0].seatId)} (last-survivor-surrender).`);
    return true;
  }

  private requiredDraw(actor: string, remaining?: number): void {
    const count = remaining ?? Math.max(1, ...controlled(this.state, actor).filter(card => this.inPlay(card) && !this.hostTextBlanked(card)).map(card => this.behavior(card)?.character?.mandatoryFreeDrawCount ?? 1));
    if (count <= 0) { this.offerBuy(actor); return; }
    const deck = this.deck(actor);
    if (deck.length === 0) {
      const sacrifices = controlled(this.state, actor, "innerCircle").filter((card) => card.id !== faction(this.state, actor).ambassadorInstanceId);
      if (sacrifices.length === 0) {
        const seat = faction(this.state, actor);
        seat.eliminated = true;
        seat.forfeitCause = "deck-exhaustion";
        this.log("public", `${this.name(actor)} cannot draw and has no Inner Circle character to discard. The ambassador stays. This forfeit is not a surrender.`);
        // D05: do not award last-survivor Major Victory for deck-exhaustion.
        this.nextDrawSeat();
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "forfeit-pick",
        optional: false,
        visibility: "public",
        prompt: "Discard an Inner Circle character other than the ambassador.",
        publicPrompt: `${this.name(actor)} must discard an Inner Circle character.`,
        options: sacrifices.map((card) => ({ id: card.id, label: this.def(card).name })),
        min: 1,
        max: 1,
        resume: { flow: "forfeit-pick", remaining: count },
      }));
      return;
    }
    this.drawOne(actor, deck);
    this.requiredDraw(actor, count - 1);
  }

  private finishForfeitPick(actor: string, option: string): void {
    const card = this.state.instances[option];
    if (!card || card.controllerSeat !== actor || card.zone !== "innerCircle" || card.id === faction(this.state, actor).ambassadorInstanceId) throw new Error("Choose a current Inner Circle character other than the ambassador.");
    this.moveZone(card, "discard");
    this.log("public", `${this.name(actor)} discards ${this.def(card).name} for a failed draw.`);
    this.nextDrawSeat();
  }

  private paidDrawCost(actor: string): number {
    const seat = faction(this.state, actor); let cost = 3;
    for (const source of Object.values(this.state.instances)) {
      if (!this.inPlay(source) || this.hostTextBlanked(source)) continue;
      const effect = this.behavior(source)?.enhancement?.paidDrawCost;
      if (effect === "unrest-minus-one") cost += seat.unrest - 1;
      if (effect === "hand-groups-of-four" && this.factionEnhancementTargets(source).includes(actor)) cost += Math.floor(this.hand(actor).length / 4);
    }
    cost-=this.activeTurnRules("catchup-draw").filter(e=>e.actorSeat===actor && !e.passedSeats.includes(actor) && this.hand(actor).length<this.hand(e.targetSeat!).length).length;
    return Math.max(0, cost);
  }

  private offerBuy(actor: string): void {
    for(const effect of this.activeTurnRules("catchup-draw"))if(effect.actorSeat===actor && this.hand(actor).length>=this.hand(effect.targetSeat!).length && !effect.passedSeats.includes(actor))effect.passedSeats.push(actor);
    const seat = faction(this.state, actor);
    if (this.deck(actor).length === 0 || spendable(seat) < this.paidDrawCost(actor)) {
      this.nextDrawSeat();
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "buy",
      optional: true,
      visibility: "public",
      prompt: `Buy another card for ${this.paidDrawCost(actor)} influence, or decline.`,
      publicPrompt: `${this.name(actor)} may buy a card.`,
      options: [{ id: "decline", label: "Decline" }, { id: "buy", label: `Apply ${this.paidDrawCost(actor)} influence and draw` }],
      min: 1,
      max: 1,
      resume: { flow: "buy" },
    }));
  }

  private finishBuy(actor: string, option: string): void {
    if (option === "buy") {
      const seat = faction(this.state, actor);
      const paymentError = applyInfluence(seat, this.paidDrawCost(actor));
      if (paymentError) throw new Error(paymentError);
      const deck = this.deck(actor);
      if (deck.length === 0) throw new Error("There is no card to buy.");
      this.drawOne(actor, deck);
      this.offerBuy(actor);
      return;
    }
    this.nextDrawSeat();
  }

  private nextDrawSeat(): void {
    if (this.state.pending) return;
    this.state.cursor += 1;
    this.promptDiscard();
  }

  private recordBabylonMilestone():void{
    const threshold=shadowWarThreshold(this.state,this.deps.catalog);
    if(!this.state.shadowWar && !this.state.shadowWarHasBegun && !this.state.shadowVorlonInfluenceLocked && this.state.shadowInfluence<threshold && this.state.vorlonInfluence<threshold && this.effectiveBabylonInfluence()>=20)this.state.babylonReachedTwentyBeforeShadowWar=true;
  }
  private checkShadowWarThreshold():void {
    this.recordBabylonMilestone();
    if(this.state.shadowWar)return;
    const threshold=shadowWarThreshold(this.state,this.deps.catalog);
    if(this.state.shadowInfluence>=threshold || this.state.vorlonInfluence>=threshold){
      this.state.shadowWar=true;
      this.state.shadowWarHasBegun=true;
      this.log("public","The Shadow War begins.");
    }
  }

  private checkVictory(): void {
    this.checkShadowWarThreshold();
    const active = activeFactions(this.state);
    const winners: Array<{ seatId: string; method: string }> = [];
    const power = (seat: FactionState) => powerOf(seat, this.state, this.deps.catalog);
    const ignored=(actor:string,target:string)=>this.activeTurnRules("ignore-player-power").some(effect=>effect.actorSeat===actor && effect.targetSeat===target);
    const rivals=(seat:FactionState)=>active.filter(other=>other.seatId!==seat.seatId && !ignored(seat.seatId,other.seatId));
    for (const seat of active) {
      if (this.state.shadowWar || !seat.standardVictoryEligible || this.victoryCheckBlocked(seat) || ignored(seat.seatId,seat.seatId)) continue;
      const seatPower = ignored(seat.seatId,seat.seatId)?0:power(seat);
      const minimum = this.state.manifest.victoryPower - seat.thresholdReduction;
      const ahead = rivals(seat).every((other) => seatPower > power(other) - seat.thresholdReduction);
      if (seatPower >= minimum && ahead) {
        const major = rivals(seat).every((other) => seatPower >= power(other) + this.state.manifest.majorMargin);
        if (major || !this.standardVictoryBlocked(seat)) winners.push({ seatId: seat.seatId, method: major ? "major-margin" : "standard" });
      }
    }
    if (this.effectiveBabylonInfluence() >= 20 && !this.state.shadowWar) {
      for(const seat of active) {
        if(ignored(seat.seatId,seat.seatId))continue;
        const own=power(seat);
        if(rivals(seat).every(other=>own>power(other)) && seat.standardVictoryEligible && !this.victoryCheckBlocked(seat) && !this.standardVictoryBlocked(seat) && !winners.some(winner=>winner.seatId===seat.seatId))winners.push({seatId:seat.seatId,method:"babylon-5"});
      }
    }
    for(const seat of active){
      if(this.victoryCheckBlocked(seat))continue;
      const mark=this.activeAgenda(seat)?.victoryAllFactionMarkAndHighestInfluence;
      if(mark && active.every(other=>this.factionMarkTotal(other,mark)>0) && active.filter(other=>other.seatId!==seat.seatId).every(other=>effectiveInfluenceRating(this.state,seat,this.deps.catalog)>effectiveInfluenceRating(this.state,other,this.deps.catalog))){
        const existing=winners.find(winner=>winner.seatId===seat.seatId);if(existing)existing.method="agenda";else winners.push({seatId:seat.seatId,method:"agenda"});
      }
    }
    this.expireEndOfTurn();
    if (winners.length > 0) {
      this.state.winners = winners;
      this.state.status = "finished";
      this.state.phase = "finished";
      this.state.pending = null;
      this.log("public", `Victory: ${winners.map((winner) => `${this.name(winner.seatId)} (${winner.method})`).join(", ")}.`);
      return;
    }
    this.state.turn += 1;
    this.beginReady();
  }

  private expireEndOfTurn(): void {
    this.state.grantedAbilityActions=this.state.grantedAbilityActions?.filter(g=>g.turn>this.state.turn);
    for(const operation of this.state.operations)if(operation.kind==="printedAbility" && operation.effectTurn===this.state.turn && !operation.reversed)this.reverseBenefit(operation);
    for (const seat of this.state.factions) {
      const ending = (seat.scheduledInfluence ?? []).filter(grant => grant.turn === this.state.turn && grant.activated && !grant.suspended && !grant.purpose).reduce((sum, grant) => sum + (grant.remaining ?? grant.amount), 0);
      seat.temporaryInfluence = Math.max(0, seat.temporaryInfluence - ending);
      seat.scheduledInfluence = (seat.scheduledInfluence ?? []).filter(grant => grant.turn > this.state.turn);
    }
    const losingAbilityBonus = Object.values(this.state.instances).filter((card) => card.normalDamage > 0 &&
      (card.ignoreNormalDamageUntilEot || actionGrantAmount(this.state,card,"ignoreDamage") > 0 || card.continuous.some((mod) => mod.until === "endOfTurn" && mod.amount > 0)));
    this.state.actionGrants = this.state.actionGrants?.filter(grant=>{
      if(grant.turn>this.state.turn)return true;
      const action=this.state.sourceActions?.find(action=>action.id===grant.actionId),source=action?this.state.instances[action.sourceId]:undefined;
      if(grant.kind==="suppressStrife" && source && action?.boost && this.canSustainAbility(source,action.boost)){grant.turn=this.state.turn+1;return true;}
      return false;
    });
    this.state.actionBans=this.state.actionBans?.filter(ban=>ban.turn>this.state.turn);
    this.state.participationHistory=this.state.participationHistory?.filter(entry=>entry.turn>this.state.turn);
    for (const seat of this.state.factions) seat.typedSponsorshipDiscounts = seat.typedSponsorshipDiscounts?.filter(grant => grant.turn > this.state.turn);
    for(const seat of this.state.factions) seat.assistantDiscounts = seat.assistantDiscounts?.filter(grant => grant.turn > this.state.turn);
    for(const card of Object.values(this.state.instances))card.participationGuards=card.participationGuards?.filter(guard=>guard.turn>this.state.turn);
    this.withDiscardBatch(() => {
    const borrowed = this.state.borrowedDiscardCharacters ?? [];
    this.state.borrowedDiscardCharacters = borrowed.filter(entry => entry.turn > this.state.turn);
    for (const entry of borrowed) {
      const card = this.state.instances[entry.instanceId];
      if (entry.turn <= this.state.turn && card && card.entryGeneration === entry.generation && this.inPlay(card)) this.removeInstance(card, "discard");
    }
      for (const card of Object.values(this.state.instances)) {
        card.continuous = card.continuous.filter(mod => mod.until !== "endOfTurn" || Boolean(mod.sustainActionId && this.state.instances[mod.sourceId] && this.sustainedActions(this.state.instances[mod.sourceId]).some(boost=>boost.id===mod.sustainActionId && this.canSustainAbility(this.state.instances[mod.sourceId],boost))));
        if(card.grantedSpecialAttack && card.grantedSpecialAttack.untilTurn<=this.state.turn)delete card.grantedSpecialAttack;
        card.resolutionDouble = false;
        card.combatRestrictions = (card.combatRestrictions ?? []).filter(effect => effect.untilTurn > this.state.turn);
        card.textSuppressions = (card.textSuppressions ?? []).filter(effect => effect.turn > this.state.turn);
        card.temporaryMarkGrants = (card.temporaryMarkGrants ?? []).filter(grant => grant.turn > this.state.turn);
        card.cannotBeAttackedUntilEot = false;
        card.halfDamageWhenAttackedUntilEot = false;
        card.halfDamageAbilityFilterUntilEot = null;
        card.attackDamageResistUntilEot = 0;
        card.attackOutgoingBonusUntilEot = 0;
        card.ignoreNormalDamageUntilEot = false;
        card.normalDamageRemovedThisTurn = 0;
        if (card.dustStartedZeroPsi) {
          card.zeroed = true;
          card.dustStartedZeroPsi = false;
        }
        if (card.dustNeutralizeAtEot) {
          this.markNeutralized(card);
          card.neutralizedAtTurn = this.state.turn;
          card.dustNeutralizeAtEot = false;
        }
        if (
          card.discardAtEndOfTurnNumber === this.state.turn &&
          (card.zone === "support" || card.zone === "innerCircle")
        ) {
          const hostId = card.attachedTo;
          this.removeInstance(card, "discard");
          card.faceDown = false;
          card.discardAtEndOfTurnNumber = null;
          if (hostId) {
            const host = this.state.instances[hostId];
            if (host?.cannotHealUntilTurn === this.state.turn) host.cannotHealUntilTurn = null;
          }
        }
        if (card.temporaryUntilEndOfTurn && (card.zone === "support" || card.zone === "innerCircle")) {
          this.removeInstance(card, "discard");
          card.temporaryUntilEndOfTurn = false;
          card.faceDown = false;
        }
        if (card.controlUntilEotPriorSeat !== null) {
          const prior = card.controlUntilEotPriorSeat;
          this.transferControl(card,prior,{});
          card.controlUntilEotPriorSeat = null;
          this.log("public", `${this.def(card).name} returns to ${this.name(prior)}'s control.`);
        }
        if (card.suppressionClearedUntilEot) {
          card.suppressionClearedUntilEot = false;
          if (this.def(card).primaryType === "location" && card.capturedFromSeat) {
            const printedRace = this.race(card);
            const controllerRace = faction(this.state, card.controllerSeat).race;
            const treatAsOwn = this.controllerTreatsCapturedAsOwn(card.controllerSeat);
            card.suppressed = Boolean(printedRace && printedRace !== controllerRace && !treatAsOwn);
          }
        }
        if (card.suppressedUntilTurn === this.state.turn) {
          card.suppressed = false;
          card.suppressedUntilTurn = null;
        }
      }
    });
    // powerBonus is permanent (agenda/conflict/event power); do not clear at EOT.
    for (const card of losingAbilityBonus) {
      if (card.zone === "support" || card.zone === "innerCircle") this.checkNeutralization(card);
    }
    this.state.turnRules = (this.state.turnRules ?? []).filter(effect => effect.endTurn > this.state.turn);
    this.state.conflictPolicies = (this.state.conflictPolicies ?? []).filter(effect => effect.endTurn > this.state.turn);
  }

  private beginReady(): void {
    for (const seat of this.state.factions) for (const grant of seat.scheduledInfluence ?? []) if (grant.turn === this.state.turn && !grant.activated) { if(grant.markAtActivation)grant.amount=this.factionMarkTotal(seat,grant.markAtActivation); if(!grant.purpose)seat.temporaryInfluence += grant.amount; grant.remaining = grant.amount; grant.activated = true; }
    this.state.phase = "ready";
    this.state.substep = "sustain";
    this.promptFlagshipTransfers("readyStart",this.state.factions.map(seat=>seat.seatId));
  }

  private applyReadyEffects(): void {
    for (const card of Object.values(this.state.instances)) {
      if ((card.zone !== "support" && card.zone !== "innerCircle") || card.neutralized || card.normalDamage <= 0 || this.hostTextBlanked(card)) continue;
      const damage = this.behavior(card)?.fleet?.readyDamageIfDamaged ?? 0;
      if (damage > 0) { this.addNormalDamage(card, damage,card.id); this.checkNeutralization(card); }
    }
    const readyDamage=Object.values(this.state.instances).filter(source=>this.inPlay(source) && !this.hostTextBlanked(source)).flatMap(source=>{
      const effect=this.behavior(source)?.group?.readyDamageOtherRaceWithBasePsi;
      if(!effect)return [];
      return controlled(this.state,source.controllerSeat).filter(target=>this.inPlay(target) && this.def(target).primaryType==="character" && this.race(target)!==effect.exceptRace && this.restingAbility(target,"psi")>0).map(target=>({id:target.id,sourceId:source.id,amount:effect.amount}));
    });
    for(const effect of readyDamage) this.damage(this.state.instances[effect.id],effect.amount,false,effect.sourceId);
    this.state.readyRounds += 1;
    for (const seat of this.state.factions) {
      seat.conflictDeclared = false;
      seat.extraCardConflictUsed = false;
      seat.extraCardConflictsUsed = 0;
      seat.healRotations = [];
      seat.mercenaryBids = {};
    }
    this.state.conflicts = this.state.conflicts.filter((conflict) => conflict.status === "initiated" || conflict.status === "resolved");
    if (
      this.state.forbidSustainUntilTurn !== null &&
      this.state.turn > this.state.forbidSustainUntilTurn
    ) {
      this.state.forbidSustainUntilTurn = null;
    }
    if (this.state.forbidEventsUntilTurn !== null && this.state.turn > this.state.forbidEventsUntilTurn) {
      this.state.forbidEventsUntilTurn = null;
    }
    if (
      this.state.forbidCharacterSponsorUntilTurn !== null &&
      this.state.turn > this.state.forbidCharacterSponsorUntilTurn
    ) {
      this.state.forbidCharacterSponsorUntilTurn = null;
    }
    if (this.state.cannotAttackUntilTurn !== null && this.state.turn > this.state.cannotAttackUntilTurn) {
      this.state.cannotAttackUntilTurn = null;
    }
    if (
      this.state.onlyInitiatorMayDeclareUntilTurn !== null &&
      this.state.turn > this.state.onlyInitiatorMayDeclareUntilTurn
    ) {
      this.state.onlyInitiatorMayDeclareUntilTurn = null;
      this.state.onlyInitiatorMayDeclareSeat = null;
    }
    this.promptFlagshipTransfers("ready", this.state.factions.map(seat=>seat.seatId));
  }

  private continueReadySustain(): void {
    const sources = Object.values(this.state.instances).filter(card => card.rotated && ((card.sustainLeadership && this.canSustainLeadership(card)) || this.sustainedActions(card).some(boost=>this.canSustainAbility(card,boost))));
    if (this.state.forbidSustainUntilTurn !== null && this.state.turn <= this.state.forbidSustainUntilTurn) { this.finishReady(new Set()); return; }
    const forced = sources.filter(card => (card.readySkips ?? []).some(skip => skip.generation === card.entryGeneration && skip.turn === this.state.turn) || this.hostReadyInfluenceCost(card) > spendable({ ...faction(this.state, card.controllerSeat), appliedInfluence: 0 }));
    this.promptSustainSources(sources.filter(card => !forced.includes(card)).map(card => card.id), forced.map(card => card.id));
  }

  private sustainRecordOptions(source: CardInstance) {
    return (this.state.sourceActions ?? []).filter(action=>action.sourceId===source.id && action.generation===source.entryGeneration && !action.canceled && !action.stopped && ((action.boost && this.canSustainAbility(source,action.boost)) || (action.leadingFleetId && this.canSustainLeadership(source,action.leadingFleetId) && ledFleetIds(this.state,source).includes(action.leadingFleetId))));
  }

  private promptSustainSources(ids: string[], keep: string[], keptActions?: string[]): void {
    const selected = keptActions ?? keep.flatMap(id=>this.sustainRecordOptions(this.state.instances[id]).map(action=>action.id));
    if (!ids.length) { this.finishReady(new Set(keep),new Set(selected)); return; }
    const chooser = this.state.instances[ids[0]].controllerSeat;
    const own = ids.filter(id => this.state.instances[id].controllerSeat === chooser);
    const options = own.flatMap(id=>{
      const source=this.state.instances[id], records=this.sustainRecordOptions(source);
      return records.length<=1 ? [{id:`sustain:${id}`,label:`Sustain ${this.def(source).name}`}] : records.map(action=>({id:`sustain-action:${action.id}`,label:`Sustain ${this.def(source).name}: ${action.leadingFleetId ? `lead ${this.def(this.state.instances[action.leadingFleetId]).name}` : `boost ${action.boost?.targets.map(ref=>this.def(this.state.instances[ref.id]).name).join(", ")}`}`}));
    });
    this.prompt(this.choice({ chooserSeat: chooser, kind: "sustain", optional: true, visibility: "public",
      prompt: "Choose actions to sustain. Sustained cards stay rotated.", publicPrompt: "Sustain decisions are being made.",
      options: [{ id: "sustain:none", label: "Sustain nothing" }, ...options],
      min: 1, max: options.length, resume: { flow: "sustain", remaining: ids.filter(id => !own.includes(id)), keep, keptActions:selected } }));
  }

  private canSustainLeadership(card: CardInstance, fleetId?: string): boolean {
    if(card.neutralized || !this.inPlay(card))return false;
    return ledFleetIds(this.state,card).filter(id=>!fleetId || id===fleetId).some(id=>{const fleet=this.state.instances[id];if(!this.fleetLeaderAllowed(card,fleet))return false;return this.hostTextBlanked(card) || !this.behavior(card)?.character?.cannotSustainLeadingDamagedFleet || (fleet.normalDamage===0 && fleet.severeDamage===0);});
  }

  private finishSustain(actor: string, optionIds: string[], pending: PendingChoice): void {
    if (optionIds.includes("sustain:none") && optionIds.length > 1) throw new Error("Choose actions or sustain nothing.");
    const keep = [...(pending.resume.keep as string[] ?? [])], actions=[...(pending.resume.keptActions as string[] ?? [])];
    for (const option of optionIds.filter(id => id !== "sustain:none")) {
      const record=option.startsWith("sustain-action:") ? this.state.sourceActions?.find(action=>action.id===option.slice(15)) : undefined;
      const source=this.state.instances[record?.sourceId ?? option.slice(8)];
      if (!source || source.controllerSeat !== actor || !source.rotated || !((source.sustainLeadership && this.canSustainLeadership(source)) || this.sustainedActions(source).some(boost=>this.canSustainAbility(source,boost)))) throw new Error("That action cannot be sustained.");
      const records=this.sustainRecordOptions(source);
      if(record && !records.some(action=>action.id===record.id))throw new Error("That sustained action changed.");
      actions.push(...(record ? [record.id] : records.map(action=>action.id)));keep.push(source.id);
    }
    this.promptSustainSources((pending.resume.remaining as string[] ?? []), keep,actions);
  }

  private finishReady(keep: Set<string>, keptActions?: Set<string>): void {
    if(keptActions)for(const action of this.state.sourceActions ?? [])if((action.boost || action.leadingFleetId) && !keptActions.has(action.id))action.stopped=true;
    // Clear prior-turn applied influence first so Hunted ready costs stick for this turn.
    for (const seat of this.state.factions) seat.appliedInfluence = 0;
    this.collectReadyPayments("ready");
    for (const card of Object.values(this.state.instances)) {
      if (card.rotated && (this.state.forbidSustainUntilTurn === null || this.state.turn > this.state.forbidSustainUntilTurn) && (this.canSustainAbility(card) || (card.sustainLeadership && this.canSustainLeadership(card))) && ((card.readySkips ?? []).some(skip => skip.generation === card.entryGeneration && skip.turn === this.state.turn) || this.hostReadyInfluenceCost(card) > spendable(faction(this.state, card.controllerSeat)))) keep.add(card.id);
      if (card.sustainedAbility && (!keep.has(card.id) || this.state.sourceActions?.some(action=>action.boost?.id===card.sustainedAbility!.id && action.stopped))) this.stopSustainedAbility(card);
      if(!keep.has(card.id)) {
        for(const action of this.state.sourceActions ?? []) if(action.sourceId===card.id && action.generation===card.entryGeneration && (action.boost || action.leadingFleetId))action.stopped=true;
        card.leaderOf=null;card.additionalLeaderOf=undefined;
      }
      const skipsReady = (card.readySkips ?? []).some(skip => skip.generation === card.entryGeneration && skip.turn === this.state.turn);
      if (card.rotated && !keep.has(card.id) && !card.neutralized && !skipsReady) {
        const readyCost = this.hostReadyInfluenceCost(card);
        if (readyCost > 0) {
          const seat = faction(this.state, card.controllerSeat);
          if (spendable(seat) >= readyCost) {
            const paymentError = applyInfluence(seat, readyCost);
            if (paymentError) continue;
            card.rotated = false;
            this.discardPaidReadyAftermaths(card);
            this.log("public", `${this.name(card.controllerSeat)} pays ${readyCost} to ready ${this.def(card).name}.`);
          } else {
            this.log("public", `${this.def(card).name} remains rotated (cannot pay ready cost).`);
          }
        } else {
          card.rotated = false;
          this.discardPaidReadyAftermaths(card);
        }
      }
      if (card.readySkips) card.readySkips = card.readySkips.filter(skip => skip.turn > this.state.turn && skip.generation === card.entryGeneration);
      if (!keep.has(card.id)) card.sustainLeadership = false;
    }
    // Declining one boost may neutralize another source which had elected to sustain.
    for (let pass = 0; pass < Object.keys(this.state.instances).length; pass++) {
      const invalid = Object.values(this.state.instances).filter(card => card.sustainedAbility && !this.canSustainAbility(card));
      if (!invalid.length) break;
      for (const source of invalid) this.stopSustainedAbility(source);
    }
    for (const card of Object.values(this.state.instances)) {
      if (card.neutralized) continue;
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      const heal = this.hostTextBlanked(card) ? 0 :
        this.behavior(card)?.fleet?.readyHeal ?? this.behavior(card)?.character?.readyHeal ?? 0;
      if (heal > 0 && card.normalDamage > 0) {
        card.normalDamage = Math.max(0, card.normalDamage - heal);
      }
    }
    for (const card of Object.values(this.state.instances)) this.checkNeutralization(card);
    for (const card of Object.values(this.state.instances)) {
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      if (card.neutralized) continue;
      const extra = this.behavior(card)?.character?.extraApplyPerTurn ?? 0;
      if (extra > 0) faction(this.state, card.controllerSeat).temporaryInfluence += extra;
    }
    for (const card of Object.values(this.state.instances)) {
      if (card.neutralized) continue;
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      const perLoc = this.behavior(card)?.aftermath?.hostExtraApplyPerLoyalLocation;
      if (!perLoc || !card.attachedTo) continue;
      const host = this.state.instances[card.attachedTo];
      if (!host) continue;
      const seat = faction(this.state, host.controllerSeat);
      const race = seat.race;
      let loyal = 0;
      for (const loc of Object.values(this.state.instances)) {
        if (loc.controllerSeat !== seat.seatId) continue;
        if (loc.zone !== "support" && loc.zone !== "innerCircle") continue;
        if (this.def(loc).primaryType !== "location") continue;
        if (this.race(loc) === race) loyal += 1;
      }
      if (loyal > 0) seat.temporaryInfluence += perLoc * loyal;
    }
    this.calculateInitiative();
    this.collectReadyPayments("endReady");
    this.promptFlagshipTransfers("endReady", this.state.factions.map(seat=>seat.seatId));
  }

  private leaveReady(): void {
    this.state.phase = "conflict";
    this.state.substep = "declare";
    this.state.cursor = 0;
    this.state.passMarks = [];
    this.promptConflict();
  }

  /** Public, serializable attachment movement. Neither entry nor an ordinary card action. */
  private promptFlagshipTransfers(timing: "readyStart" | "ready" | "endReady", seats: string[]): void {
    if (!seats.length) {
      if (timing === "readyStart") this.applyReadyEffects();
      else if (timing === "ready") this.continueReadySustain(); else this.promptOrderedDiscardEndReady();
      return;
    }
    const actor=seats[0];
    const moves=controlled(this.state,actor).flatMap(source=>{
      const permission=this.behavior(source)?.enhancement?.flagshipTransfer;
      if (!permission || (timing!=="endReady" && permission!=="ready") || !this.inPlay(source) || source.neutralized || this.hostTextBlanked(source) || !source.attachedTo) return [];
      const oldHost=this.state.instances[source.attachedTo];
      if (!oldHost || !this.inPlay(oldHost)) return [];
      return controlled(this.state,actor).filter(host=>host.id!==source.attachedTo && this.enhancementAttachmentLegal(source,host)).map(host=>({
        sourceId:source.id,sourceGeneration:source.entryGeneration,hostId:host.id,hostGeneration:host.entryGeneration,
        oldHostId:oldHost.id,oldHostGeneration:oldHost.entryGeneration
      }));
    });
    if (!moves.length) {this.promptFlagshipTransfers(timing,seats.slice(1));return;}
    this.prompt(this.choice({chooserSeat:actor,kind:"target",optional:true,visibility:"public",
      prompt:"Move a Flagship, or finish moving Flagships.",publicPrompt:`${this.name(actor)} may move a Flagship.`,
      options:[{id:"done",label:"Finish moving Flagships"},...moves.map((move,index)=>({id:`move:${index}`,label:`Move ${this.def(this.state.instances[move.sourceId]).name} to ${this.def(this.state.instances[move.hostId]).name}`}))],
      min:1,max:1,resume:{flow:"flagship-transfer",timing,seats,moves}}));
  }

  private finishFlagshipTransfer(actor: string, option: string, pending: PendingChoice): void {
    const timing=pending.resume.timing as "readyStart"|"ready"|"endReady",seats=pending.resume.seats as string[];
    if (this.state.phase!=="ready" || seats[0]!==actor) throw new Error("That Flagship transfer window has ended.");
    if (option==="done") {this.promptFlagshipTransfers(timing,seats.slice(1));return;}
    const moves=pending.resume.moves as Array<{sourceId:string;sourceGeneration:number;hostId:string;hostGeneration:number;oldHostId:string;oldHostGeneration:number}>;
    const index=Number(option.slice(5)),move=option.startsWith("move:") && Number.isInteger(index) ? moves[index] : undefined;
    if (!move) throw new Error("Choose a valid Flagship destination.");
    const source=this.state.instances[move.sourceId],host=this.state.instances[move.hostId],oldHost=this.state.instances[move.oldHostId];
    const permission=source && this.behavior(source)?.enhancement?.flagshipTransfer;
    if (!source || !host || !oldHost || !permission || (timing!=="endReady" && permission!=="ready") ||
      source.entryGeneration!==move.sourceGeneration || host.entryGeneration!==move.hostGeneration || oldHost.entryGeneration!==move.oldHostGeneration ||
      !this.inPlay(source) || source.neutralized || this.hostTextBlanked(source) || !this.inPlay(oldHost) || source.attachedTo!==oldHost.id ||
      source.controllerSeat!==actor || host.controllerSeat!==actor || !this.enhancementAttachmentLegal(source,host)) throw new Error("That Flagship destination is no longer legal.");
    source.attachedTo=host.id;
    this.checkNeutralization(oldHost);
    this.checkNeutralization(host);
    this.log("public",`${this.def(source).name} moves to ${this.def(host).name}.`);
    this.promptFlagshipTransfers(timing,seats);
  }

  private collectReadyPayments(timing: "ready"|"endReady"): void {
    const due=(this.state.readyPayments ?? []).filter(payment=>payment.turn===this.state.turn && payment.timing===timing);
    this.state.readyPayments=(this.state.readyPayments ?? []).filter(payment=>!due.includes(payment) && payment.turn>=this.state.turn);
    for(const payment of due){
      const recipient=faction(this.state,payment.seatId);
      if(recipient.eliminated)continue;
      const amount=payment.amount*(payment.perMark?this.factionMarkTotal(recipient,payment.perMark):1)*(payment.perFreeTrade ? this.state.relations.filter(relation=>activeFreeTrade(this.state,relation,this.deps.catalog) && relation.parties.includes(payment.seatId)).length : 1);
      const start=this.state.operations.length, prior=this.recordingEventEffects;this.recordingEventEffects=true;
      try{this.applyOps(payment.seatId,this.state.instances[payment.sourceId],[{op:"forceApplyInfluence",basis:"fixed",amount}],[`seat:${payment.seatId}`]);}finally{this.recordingEventEffects=prior;}
      const parent=this.state.eventPlays.find(play=>play.operationIds.includes(payment.operationId));
      if(parent)parent.operationIds.push(...this.state.operations.slice(start).map(op=>op.id));
    }
  }

  private refreshAbilitySnapshot(source:CardInstance):void {
    const spec=this.behavior(source)?.enhancement?.initiativeAbilitySnapshot,host=source.attachedTo?this.state.instances[source.attachedTo]:undefined;
    if(!spec || !host || !this.inPlay(source) || !this.inPlay(host) || this.hostTextBlanked(source))return;
    const instances=Object.fromEntries(Object.entries(this.state.instances).map(([id,card])=>[id,this.behavior(card)?.id===spec.excludeBehavior?{...card,suppressed:true}:card]));
    const amount=Math.ceil(currentAbility({...this.state,instances},host,this.def(host),spec.from,this.deps.catalog)/2);
    source.hostAbilitySnapshot={hostGeneration:host.entryGeneration,amount};
  }

  private calculateInitiative(): void {
    for(const source of Object.values(this.state.instances))this.refreshAbilitySnapshot(source);
    const snapshotHosts=new Set(Object.values(this.state.instances).filter(source=>this.inPlay(source) && this.behavior(source)?.enhancement?.initiativeAbilitySnapshot && source.attachedTo).map(source=>source.attachedTo!));
    for(const id of snapshotHosts)if(this.inPlay(this.state.instances[id]))this.checkNeutralization(this.state.instances[id]);
    const rng = makeRng(this.state);
    const ranked = activeFactions(this.state).map((seat) => ({
      seatId: seat.seatId,
      rating: seat.influenceRating + (seat.scheduledInfluence ?? []).filter(grant => grant.turn === this.state.turn && !grant.sourceId && grant.countsForInitiative !== false).reduce((sum, grant) => sum + grant.amount, 0) + controlled(this.state, seat.seatId).reduce((bonus, card) => bonus + (this.inPlay(card) && !card.neutralized && !this.hostTextBlanked(card) ? this.behavior(card)?.group?.initiativeInfluenceBonus ?? 0 : 0), 0),
      abilities: (["diplomacy", "intrigue", "psi", "leadership"] as const).map((ability) => this.ambassadorAbility(seat, ability)),
      tie: rng.float(`initiative:${seat.seatId}`),
    }));
    ranked.sort((a, b) => a.rating - b.rating || a.abilities[0] - b.abilities[0] || a.abilities[1] - b.abilities[1] || a.abilities[2] - b.abilities[2] || a.abilities[3] - b.abilities[3] || a.tie - b.tie);
    this.state.initiative = ranked.map((entry) => entry.seatId);
    this.log("public", `Initiative: ${this.state.initiative.map((seatId) => this.name(seatId)).join(", ")}.`);
  }

  private ambassadorAbility(seat: FactionState, ability: AbilityName): number {
    const card = seat.ambassadorInstanceId ? this.state.instances[seat.ambassadorInstanceId] : undefined;
    if (!card || card.neutralized) return 0;
    return currentAbility(this.state, card, this.def(card), ability, this.deps.catalog);
  }

  private characterAttackModifier(card: CardInstance, opponent: CardInstance | undefined, ability: AbilityName | undefined, attacking: boolean, field: "outgoing" | "resist"): number {
    const effect = this.hostTextBlanked(card) ? undefined : this.behavior(card)?.character?.attackModifiers;
    if (!effect || (effect.ability && effect.ability !== ability) || (effect.attackerOnly && !attacking) ||
        (effect.opponentRace && (!opponent || this.race(opponent) !== effect.opponentRace)) || (effect.opponentType && (!opponent || this.def(opponent).primaryType !== effect.opponentType))) return 0;
    return effect[field] ?? 0;
  }

  private activeAgenda(seat: FactionState) {
    const card = controlled(this.state, seat.seatId, "agenda")[0];
    return card && !card.faceDown && !card.neutralized && !this.hostTextBlanked(card) ? this.behavior(card)?.agenda : undefined;
  }

  private factionMaySponsor(seat: FactionState, card: CardInstance): boolean {
    const def = this.def(card);
    if(def.primaryType==="location" && this.activeTurnRules("location-sponsorship").some(e=>e.actorSeat===seat.seatId))return true;
    if(def.primaryType==="group" && def.raceRestricted && def.printedRace && def.printedRace!=="Neutral" && def.printedRace!==seat.race)return false;
    if (def.primaryType === "group" && this.behavior(card)?.group?.sponsorWithoutRotation) return true;
    if (def.primaryType === "agenda") return !controlled(this.state, seat.seatId, "agenda").length && !!this.behavior(card)?.agenda?.sponsorWithoutRotation;
    return def.primaryType === "character" && !def.subtypes.includes("Drakh") && !!this.activeAgenda(seat)?.characterEntryWithoutRotation;
  }

  private beginSponsor(actor: string, instanceId: string, destinationSeat?: string, enhancementHostId?: string): void {
    const card = this.mustControlHand(actor, instanceId);
    if (!this.canSponsor(faction(this.state, actor), card)) throw new Error("That sponsorship is not legal.");
    const sharedHosts=this.legalIsaEnhancementHosts(card);
    if(sharedHosts.length && !card.sponsorshipFactionDestination){
      const options=[...this.legalFactionEnhancementTargets(card).map(id=>({id:`faction:${id}`,label:this.name(id)})),...sharedHosts.map(host=>({id:`relay:${host.id}`,label:`${this.def(host).name}: all current ISA members`}))];
      this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose the faction enhancement's destination before sponsorship payment.",publicPrompt:`${this.name(actor)} is choosing a faction enhancement destination.`,options,min:1,max:1,resume:{flow:"faction-enhancement-destination",sourceId:card.id,sourceGeneration:card.entryGeneration,hosts:sharedHosts.map(host=>({id:host.id,generation:host.entryGeneration}))}}));return;
    }
    const enhancement = this.behavior(card)?.enhancement;
    if (enhancement?.attachTo === "character" || enhancement?.namedHostSponsorDiscount) {
      const hosts = Object.values(this.state.instances).filter(host => this.enhancementAttachmentLegal(card, host));
      if (enhancementHostId) {
        const host = hosts.find(entry => entry.id === enhancementHostId); if (!host) throw new Error("That enhancement host is no longer legal.");
        card.sponsorshipHostId = host.id; card.sponsorshipHostGeneration = host.entryGeneration;
      } else if (hosts.some(host => this.enhancementHostDiscount(actor, host) > 0) || enhancement.namedHostSponsorDiscount) {
        const affordable = hosts.filter(host => { const cost = this.sponsorCost(faction(this.state, actor), this.def(card), host.id); return typeof cost === "number" && spendable(faction(this.state, actor)) >= cost; });
        if (!affordable.length) throw new Error("No affordable enhancement host.");
        this.prompt(this.choice({ chooserSeat: actor, kind: "target", optional: false, visibility: "public", prompt: "Choose the enhancement target and cost.", publicPrompt: `${this.name(actor)} is choosing an enhancement target.`, options: affordable.map(host => ({ id: host.id, label: `${this.def(host).name}: ${this.sponsorCost(faction(this.state, actor), this.def(card), host.id)} influence` })), min: 1, max: 1, resume: { flow: "sponsor-enhancement-host", instanceId } })); return;
      }
    }
    const destMark = this.behavior(card)?.character?.sponsorIntoFactionWithMarks;
    if (destMark && !destinationSeat) {
      const destinations = this.state.factions.filter(
        (entry) => !entry.eliminated && this.factionMarkTotal(entry, destMark.mark) > 0,
      );
      if (destinations.length === 0) {
        throw new Error(`Requires a faction with ${destMark.mark} marks.`);
      }
      if (destinations.length === 1) {
        this.beginSponsor(actor, instanceId, destinations[0].seatId);
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "sponsor-destination",
        optional: false,
        visibility: "public",
        prompt: "Choose which faction receives this card.",
        publicPrompt: `${this.name(actor)} is choosing a destination faction.`,
        options: destinations.map((entry) => ({ id: entry.seatId, label: this.name(entry.seatId) })),
        min: 1,
        max: 1,
        resume: { flow: "sponsor-destination", instanceId: card.id },
      }));
      return;
    }
    const sponsors = this.sponsorshipSponsors(faction(this.state, actor), card).filter(sponsor => this.enhancementSponsorLegal(card, sponsor) && this.sponsorAffordable(faction(this.state, actor), card, sponsor));
    const factionCost = this.sponsorCost(faction(this.state, actor), this.def(card), card.sponsorshipHostId, "faction");
    const factionSponsor = this.factionMaySponsor(faction(this.state, actor), card) && typeof factionCost === "number" &&
      spendable(faction(this.state, actor)) >= this.sponsorPayable(faction(this.state,actor),this.def(card),factionCost);
    if (factionSponsor && !sponsors.some(source => this.namedSponsorDiscount(source, this.def(card)))) { this.finishSponsor(actor, card.id, "faction", destinationSeat ?? actor); return; }
    if (sponsors.length === 0) throw new Error("No ready Inner Circle character can sponsor.");
    if (sponsors.length === 1 && !factionSponsor) this.finishSponsor(actor, card.id, sponsors[0].id, destinationSeat ?? actor);
    else {
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "sponsor-pick",
        optional: false,
        visibility: "public",
        prompt: "Choose a sponsor. Readiness can matter, so this stays a choice.",
        publicPrompt: `${this.name(actor)} is choosing a sponsor.`,
        options: [...(factionSponsor ? [{ id: "faction", label: `Faction: ${this.sponsorCost(faction(this.state, actor), this.def(card), card.sponsorshipHostId, "faction")} influence; no character rotates` }] : []), ...sponsors.map((sponsor) => ({ id: sponsor.id, label: `${this.def(sponsor).name}: ${this.sponsorCost(faction(this.state, actor), this.def(card), card.sponsorshipHostId, sponsor.id)} influence${this.namedSponsorDiscount(sponsor, this.def(card)) ? "; does not rotate" : ""}` }))],
        min: 1,
        max: 1,
        resume: { flow: "sponsor-pick", instanceId: card.id, sourceGeneration: card.entryGeneration, sponsorCosts: Object.fromEntries([...sponsors.map(source => [source.id, this.sponsorCost(faction(this.state, actor), this.def(card), card.sponsorshipHostId, source.id)]), ...(factionSponsor ? [["faction", this.sponsorCost(faction(this.state, actor), this.def(card), card.sponsorshipHostId, "faction")]] : [])]), sponsorGenerations: Object.fromEntries(sponsors.map(source => [source.id, source.entryGeneration])), destinationSeat: destinationSeat ?? actor },
      }));
    }
  }

  private finishSponsor(actor: string, instanceId: string, sponsorId: string, destinationSeat = actor): void {
    const seat = faction(this.state, actor);
    const card = this.mustControlHand(actor, instanceId);
    const sponsor = this.state.instances[sponsorId];
    const definition = this.def(card);
    const destMark = this.behavior(card)?.character?.sponsorIntoFactionWithMarks;
    if (destMark) {
      const dest = faction(this.state, destinationSeat);
      if (this.factionMarkTotal(dest, destMark.mark) <= 0) {
        throw new Error(`That faction needs ${destMark.mark} marks.`);
      }
    }
    const factionSponsor = sponsorId === "faction" && this.factionMaySponsor(seat, card);
    if (!this.canSponsor(seat, card) || (!factionSponsor && (!sponsor || !this.sponsorshipSponsors(seat, card).some(entry => entry.id === sponsor.id) || !this.enhancementSponsorLegal(card, sponsor) || sponsor.controllerSeat !== actor))) throw new Error("That sponsorship is not legal.");
    if (definition.subtypes.includes("Drakh")) throw new Error("Drakh cards cannot enter by ordinary sponsorship.");
    const factionDestination=card.sponsorshipFactionDestination;
    if(factionDestination?.kind==="isa-relay" && !this.legalIsaEnhancementHosts(card).some(host=>host.id===factionDestination.hostId && host.entryGeneration===factionDestination.generation))throw new Error("That shared enhancement destination is no longer legal.");
    if(factionDestination?.kind==="faction" && !this.legalFactionEnhancementTargets(card).includes(factionDestination.seatId))throw new Error("That faction enhancement target changed.");
    const hostId = card.sponsorshipHostId;
    if (hostId && (!this.state.instances[hostId] || this.state.instances[hostId].entryGeneration !== card.sponsorshipHostGeneration || !this.enhancementAttachmentLegal(card, this.state.instances[hostId]))) throw new Error("The chosen enhancement host changed.");
    const cost = this.sponsorCost(seat, definition, hostId, factionSponsor ? "faction" : sponsorId);
    if (cost === "illegal") throw new Error("That card's cost is undefined or the race restriction fails.");
    const payable = this.sponsorPayable(seat,definition,cost);
    const paymentError = applyInfluence(seat, payable);
    if (paymentError) throw new Error(paymentError);
    let restrictedUsed=Math.min(this.characterSponsorAllowance(seat,definition),Math.max(0,cost-seat.sponsorDiscount-this.sponsorTextApplication(definition)));
    for(const grant of seat.scheduledInfluence??[])if(grant.turn===this.state.turn && grant.activated && grant.purpose==="character-sponsor" && restrictedUsed>0){const used=Math.min(restrictedUsed,grant.remaining??grant.amount);grant.remaining=(grant.remaining??grant.amount)-used;restrictedUsed-=used;}
    seat.assistantDiscounts = (seat.assistantDiscounts ?? []).filter(grant => grant.turn === this.state.turn && grant.ambassadorId !== sponsorId);
    if (!factionSponsor && !this.namedSponsorDiscount(sponsor, definition)) { if(this.actionBanned(sponsor,"sponsor"))throw new Error("That canceled sponsorship cannot repeat."); this.markRotated(sponsor); beginCardAction(this.state,sponsor,"sponsor"); }
    const agendaTransfers: CardInstance[] = [];
    if (definition.primaryType === "agenda") for (const prior of controlled(this.state, actor, "agenda")) {
      for(const attachment of Object.values(this.state.instances))if(attachment.attachedTo===prior.id && this.inPlay(attachment) && !this.hostTextBlanked(attachment) && this.behavior(attachment)?.aftermath?.transferOnAgendaReplacement){attachment.attachedTo=null;agendaTransfers.push(attachment);}
      if (this.def(prior).identityClass === "limited" || this.def(prior).identityClass === "unique") this.banIdentity(this.def(prior));
      this.removeInstance(prior, "removed");
    }
    this.enterPlay(card, definition.primaryType === "agenda" ? "agenda" : "support", destinationSeat, "sponsor", actor, sponsor?.id);
    for(const attachment of agendaTransfers)attachment.attachedTo=card.id;
    this.foreignCharacterSponsored(actor, card);
    const controllerSeat = faction(this.state, destinationSeat);
    if (definition.marksGranted.shadow || definition.marksGranted.vorlon) {
      this.giveMarks(controllerSeat, definition.marksGranted, card.id, true);
    }
    this.log(
      "public",
      destinationSeat === actor
        ? `${this.name(actor)} sponsors ${definition.name}.`
        : `${this.name(actor)} sponsors ${definition.name} into ${this.name(destinationSeat)}'s control.`,
    );
    this.defer(actor, true);
    if(this.state.pending?.resume.flow==="group-effect-race")return;
    delete card.sponsorshipFactionDestination;
    if(factionDestination){
      if(factionDestination.kind==="isa-relay"){
        card.attachedTo=factionDestination.hostId;card.isaEnhancementRelay={hostId:factionDestination.hostId,hostGeneration:factionDestination.generation};card.uncontrolledGlobal=this.state.instances[factionDestination.hostId].uncontrolledGlobal;
      }else card.enhancedFactionSeat=factionDestination.seatId;
      this.openResponses("characterSponsored");return;
    }
    const enhancement = this.behavior(card)?.enhancement;
    if (hostId) { this.applyAttachEnhancement(actor, card.id, hostId, true); return; }
    if ((enhancement?.targetFaction || enhancement?.factionCost?.scope === "target" || enhancement?.factionBuildLimit !== undefined || enhancement?.blocksStandardVictoryAtUnrest !== undefined || enhancement?.paidDrawCost === "hand-groups-of-four" || enhancement?.requiresConflictWinToCheckVictory || enhancement?.blockFleetRepair)) {
      const targets = this.legalFactionEnhancementTargets(card);
      if (!targets.length) throw new Error("That faction enhancement has no legal target.");
      this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
        prompt: "Choose a faction to enhance.", publicPrompt: `${this.name(actor)} is choosing a faction to enhance.`,
        options: targets.map((id) => ({ id, label: this.name(id) })), min: 1, max: 1,
        resume: { flow: "enhance-faction", instanceId: card.id, sourceGeneration: card.entryGeneration } }));
      return;
    }
    if (enhancement?.squadron || enhancement?.attachTo === "fleet") {
      this.promptAttachEnhancement(destinationSeat, card.id, true);
      return;
    }
    if (enhancement?.attachTo === "character" || enhancement?.attachTo === "location" || enhancement?.attachTo === "any-in-play") {
      this.promptAttachEnhancementToCharacter(destinationSeat, card.id, true);
      return;
    }
    if (this.state.pending?.resume.flow === "tualakh-ability" || this.state.pending?.resume.flow === "fleet-mode") {
      this.state.pending.resume.openResponses = true;
    } else {
      this.openResponses("characterSponsored");
    }
  }

  private canReturnHostEnhancement(actor: string, source: CardInstance): boolean {
    const host = source.attachedTo ? this.state.instances[source.attachedTo] : undefined;
    return Boolean(this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) &&
      this.behavior(source)?.enhancement?.hostMayReturnToOwnerHand && host && this.inPlay(host) && host.controllerSeat === actor);
  }

  private enhancementAttachmentLegal(source: CardInstance, host: CardInstance): boolean {
    const effect = this.behavior(source)?.enhancement;
    if (!effect) return false;
    if (!this.hostTextBlanked(host) && this.behavior(host)?.fleet?.cannotBeEnhanced) return false;
    if (host.id === source.id || (host.zone !== "support" && host.zone !== "innerCircle" && !(effect.attachTo === "any-in-play" && host.zone === "agenda"))) return false;
    if (effect.attachTo && effect.attachTo !== "any-in-play" && this.def(host).primaryType !== effect.attachTo) return false;
    if(effect.ambassadorRaceSponsorship && (host.id!==faction(this.state,source.controllerSeat).ambassadorInstanceId || !this.workingRaceChoices(source,host).length))return false;
    if (effect.requireHostType && this.def(host).primaryType!==effect.requireHostType) return false;
    if (effect.hostControl !== "any" && host.controllerSeat !== source.controllerSeat) return false;
    if (Object.entries(this.def(source).printedMarks).some(([mark, amount]) => amount && !this.markGainAllowed(host, mark as MarkName))) return false;
    if (effect.hostGrantsPrintedMarks) {
      const recipient = faction(this.state, host.controllerSeat), marks = this.def(source).printedMarks;
      if ((marks.vorlon && this.factionHasMark(recipient, "shadow")) || (marks.shadow && this.factionHasMark(recipient, "vorlon"))) return false;
    }
    if (host.neutralized && !effect.allowNeutralizedHost) return false;
    if (!this.enhancementHostLegal(effect, host)) return false;
    const race = this.def(source).raceRestricted ? this.race(source) : null;
    if (race && race !== "Neutral" && this.race(host) !== race && !this.enhancementUniversalRace(host)) return false;
    if (effect.exclusiveWeapon && Object.values(this.state.instances).some(other => other.id !== source.id && other.attachedTo === host.id && this.inPlay(other) && this.def(other).boldTraits.some(trait => /weapon/i.test(trait)))) return false;
    if (effect.uniquePerHost && !(effect.squadron && !this.hostTextBlanked(host) && this.behavior(host)?.fleet?.carrierGroup) && Object.values(this.state.instances).some((other) => other.id !== source.id &&
      other.attachedTo === host.id && (other.zone === "support" || other.zone === "innerCircle") && this.def(other).identityKey === this.def(source).identityKey)) return false;
    return true;
  }

  private promptAttachEnhancement(actor: string, instanceId: string, openResponses: boolean): void {
    const source = this.state.instances[instanceId];
    const fleets = Object.values(this.state.instances).filter((card) => this.def(card).primaryType === "fleet" && this.enhancementAttachmentLegal(source, card));
    if (fleets.length === 0) throw new Error("That enhancement needs a fleet to attach to.");
    if (fleets.length === 1) {
      this.applyAttachEnhancement(actor, instanceId, fleets[0].id, openResponses);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "attach-enhancement",
      optional: false,
      visibility: "public",
      prompt: "Choose a fleet for this enhancement.",
      publicPrompt: `${this.name(actor)} is attaching an enhancement.`,
      options: fleets.map((fleet) => ({ id: fleet.id, label: this.def(fleet).name })),
      min: 1,
      max: 1,
      resume: { flow: "attach-enhancement", instanceId, openResponses },
    }));
  }

  private promptAttachEnhancementToCharacter(actor: string, instanceId: string, openResponses: boolean): void {
    const enhancement = this.behavior(this.state.instances[instanceId])?.enhancement;
    const source = this.state.instances[instanceId];
    const hosts = Object.values(this.state.instances).filter((card) => (enhancement?.attachTo === "any-in-play" || this.def(card).primaryType === (enhancement?.attachTo ?? "character")) && this.enhancementAttachmentLegal(source, card));
    if (hosts.length === 0) throw new Error("That enhancement needs a matching host to attach to.");
    if (hosts.length === 1) {
      this.applyAttachEnhancement(actor, instanceId, hosts[0].id, openResponses);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "attach-enhancement",
      optional: false,
      visibility: "public",
      prompt: "Choose a host for this enhancement.",
      publicPrompt: `${this.name(actor)} is attaching an enhancement.`,
      options: hosts.map((host) => ({ id: host.id, label: this.def(host).name })),
      min: 1,
      max: 1,
      resume: { flow: "attach-enhancement", instanceId, openResponses, sourceGeneration: source.entryGeneration, targetGenerations: Object.fromEntries(hosts.map(host => [host.id, host.entryGeneration])) },
    }));
  }

  private finishAttachEnhancement(actor: string, instanceId: string, fleetId: string, pending: PendingChoice): void {
    const source = this.state.instances[instanceId], host = this.state.instances[fleetId];
    const generations = pending.resume.targetGenerations as Record<string, number> | undefined;
    if ((pending.resume.sourceGeneration !== undefined && source?.entryGeneration !== pending.resume.sourceGeneration) || (generations?.[fleetId] !== undefined && host?.entryGeneration !== generations[fleetId])) throw new Error("That attachment choice refers to an earlier card entry.");
    this.applyAttachEnhancement(actor, instanceId, fleetId, Boolean(pending.resume.openResponses));
  }

  private enhancementHostLegal(
    enhancement: NonNullable<Behavior["enhancement"]> | undefined,
    host: CardInstance,
  ): boolean {
    if (!enhancement) return true;
    const definition = this.def(host);
    if (enhancement.requireHostPsiCorps && !this.instancePsiCorps(host)) return false;
    if(enhancement.requireHostRaces && !enhancement.requireHostRaces.includes(this.race(host)??"Neutral"))return false;
    if(enhancement.requireHostTypes && !enhancement.requireHostTypes.includes(definition.primaryType))return false;
    if (enhancement.liftHomeDefenseRestriction && (definition.primaryType !== "fleet" ||
      (/\bhomeworld\b/i.test(definition.name) || this.effectiveBoldTraits(host).some(trait => /homeworld/i.test(trait))) || !this.behavior(host)?.fleet?.homeDefenseOnly || this.hostTextBlanked(host) ||
      (this.behavior(host)?.fleet?.homeDefenseUnlessAtWar && this.atWar(host.controllerSeat)))) return false;
    if (enhancement.requireForeignRaceLocation && (!this.race(host) || this.race(host) === "Neutral" || this.race(host) === faction(this.state, host.controllerSeat).race)) return false;
    if (enhancement.requireHostAmbassadorRace && !this.state.factions.some(seat => seat.ambassadorInstanceId === host.id && seat.race === enhancement.requireHostAmbassadorRace)) return false;
    if (enhancement.requireHostRace && this.race(host) !== enhancement.requireHostRace && !this.enhancementUniversalRace(host)) return false;
    if (enhancement.requireHostPsiGreaterThan !== undefined) {
      const psi = currentAbility(this.state, host, definition, "psi", this.deps.catalog);
      if (psi <= enhancement.requireHostPsiGreaterThan) return false;
    }
    if (enhancement.requireHostAnyTraits && !enhancement.requireHostAnyTraits.some(trait => hasCharacterTrait(host, definition, trait, this.state, this.deps.catalog))) return false;
    if (enhancement.requireHostTrait) {
      const needle = enhancement.requireHostTrait.toLowerCase();
      if (!this.effectiveBoldTraits(host).some((trait) => trait.toLowerCase().includes(needle))) return false;
    }
    if (enhancement.requireHostPrintedPsi !== undefined) {
      if ((definition.printedAbilities.psi ?? 0) !== enhancement.requireHostPrintedPsi) return false;
    }
    if (enhancement.forbidAmbassador) {
      if (this.state.factions.some((seat) => seat.ambassadorInstanceId === host.id)) return false;
    }
    if (enhancement.forbidHostRace && this.race(host) === enhancement.forbidHostRace) return false;
    return true;
  }

  private applyAttachEnhancement(actor: string, instanceId: string, hostId: string, openResponses: boolean, chosenAbility?: AbilityName, chosenRace?:string): void {
    const card = this.state.instances[instanceId];
    const host = this.state.instances[hostId];
    const enhancement = this.behavior(card)?.enhancement;
    if (!card || card.controllerSeat !== actor || !host || !this.enhancementAttachmentLegal(card, host)) {
      throw new Error("That enhancement attachment is not legal.");
    }
    const want = enhancement?.attachTo ?? (enhancement?.squadron ? "fleet" : null);
    if (want === "fleet" && this.def(host).primaryType !== "fleet") {
      throw new Error("That enhancement attaches to fleets.");
    }
    if (want === "location" && this.def(host).primaryType !== "location") throw new Error("That enhancement attaches to locations.");
    if (want === "character" && this.def(host).primaryType !== "character") {
      throw new Error("That enhancement attaches to characters.");
    }
    if (!want && enhancement?.squadron && this.def(host).primaryType !== "fleet") {
      throw new Error("Squadron enhancements attach to fleets.");
    }
    if (!this.enhancementHostLegal(enhancement, host)) {
      throw new Error("That host is not legal for this enhancement.");
    }
    if(enhancement?.ambassadorRaceSponsorship){
      const races=this.workingRaceChoices(card,host);
      if(!chosenRace){this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose a foreign race for this ambassador's sponsorship.",publicPrompt:`${this.name(actor)} is choosing a race.`,options:races.map(race=>({id:race,label:race})),min:1,max:1,resume:{flow:"sponsorship-race",instanceId,hostId,sourceGeneration:card.entryGeneration,hostGeneration:host.entryGeneration,openResponses}}));return;}
      if(!races.includes(chosenRace))throw new Error("That race already has a Working Relationship or is not foreign.");
      card.chosenSponsorshipRace=chosenRace;
    }
    if (enhancement?.exclusiveWeapon) {
      const hasWeapon = Object.values(this.state.instances).some((other) => {
        if (other.id === card.id || other.attachedTo !== host.id) return false;
        if (other.neutralized || (other.zone !== "support" && other.zone !== "innerCircle")) return false;
        return this.def(other).boldTraits.some((trait) => /weapon/i.test(trait));
      });
      if (hasWeapon) throw new Error("May not be used with any other Weapon enhancement.");
    }
    if (enhancement?.hostHighestAbilityBonus) {
      const abilities = (["diplomacy", "intrigue", "psi", "leadership"] as AbilityName[]).filter(ability => ability !== "psi" || currentAbility(this.state, host, this.def(host), "psi", this.deps.catalog) > 0);
      const highest = Math.max(...abilities.map(ability => currentAbility(this.state, host, this.def(host), ability, this.deps.catalog)));
      const choices = abilities.filter(ability => currentAbility(this.state, host, this.def(host), ability, this.deps.catalog) === highest);
      if (!chosenAbility && choices.length > 1) {
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose a tied highest ability to enhance.", publicPrompt: this.name(actor) + " is choosing an ability.", options: choices.map(ability => ({ id: ability, label: ability })), min: 1, max: 1, resume: { flow: "enhancement-highest-ability", instanceId, hostId, sourceGeneration: card.entryGeneration, hostGeneration: host.entryGeneration, openResponses } })); return;
      }
      const ability = chosenAbility ?? choices[0];
      if (!choices.includes(ability)) throw new Error("Choose a current highest ability.");
      card.hostAbilitySelection = { ability, hostGeneration: host.entryGeneration };
    }
    // Carrier Group may host any number of each squadron; fixtures allow multiples on non-carriers too.
    const firstWeapon = !this.hostTextBlanked(host) && this.behavior(host)?.character?.onFirstWeaponGainStrife &&
      this.effectiveBoldTraits(card).some(trait => /weapon/i.test(trait)) && !Object.values(this.state.instances).some(other =>
        other.attachedTo === host.id && this.inPlay(other) && this.def(other).primaryType === "enhancement" && this.def(other).boldTraits.some(trait => /weapon/i.test(trait)));
    card.attachedTo = host.id;
    card.uncontrolledGlobal=host.uncontrolledGlobal;
    this.refreshAbilitySnapshot(card);
    if (firstWeapon) this.applyOps(host.controllerSeat, card, [{ op: "addMark", mark: "strife", amount: 1 }], [host.id]);
    this.reconcileAttachedMarkPurges();
    this.log("public", `${this.def(card).name} attaches to ${this.def(host).name}.`);
    if (enhancement?.requireLinkedLocation) {
      this.promptAttachLinkedLocation(actor, instanceId, openResponses);
      return;
    }
    if (openResponses) this.openResponses("characterSponsored");
  }

  private promptAttachLinkedLocation(actor: string, instanceId: string, openResponses: boolean): void {
    const locations = controlled(this.state, actor).filter(
      (card) =>
        (card.zone === "support" || card.zone === "innerCircle") &&
        this.def(card).primaryType === "location" &&
        !card.neutralized,
    );
    if (locations.length === 0) throw new Error("That enhancement needs a location to link.");
    if (locations.length === 1) {
      this.applyLinkedLocation(actor, instanceId, locations[0].id, openResponses);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "attach-linked-location",
      optional: false,
      visibility: "public",
      prompt: "Choose a location to link.",
      publicPrompt: `${this.name(actor)} is linking a location.`,
      options: locations.map((location) => ({ id: location.id, label: this.def(location).name })),
      min: 1,
      max: 1,
      resume: { flow: "attach-linked-location", instanceId, openResponses },
    }));
  }

  private finishAttachLinkedLocation(
    actor: string,
    instanceId: string,
    locationId: string,
    pending: PendingChoice,
  ): void {
    this.applyLinkedLocation(actor, instanceId, locationId, Boolean(pending.resume.openResponses));
  }

  private applyLinkedLocation(
    actor: string,
    instanceId: string,
    locationId: string,
    openResponses: boolean,
  ): void {
    const card = this.state.instances[instanceId];
    const location = this.state.instances[locationId];
    if (!card || card.controllerSeat !== actor || !location || location.controllerSeat !== actor) {
      throw new Error("That location link is not legal.");
    }
    if (this.def(location).primaryType !== "location") throw new Error("Choose a location.");
    card.linkedInstanceId = location.id;
    this.log("public", `${this.def(card).name} links to ${this.def(location).name}.`);
    if (openResponses) this.openResponses("characterSponsored");
  }

  private markCostSources(actor: string, mark: MarkName): CardInstance[] {
    return controlled(this.state, actor).filter((card) =>
      (card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda") && (card.marks[mark] ?? 0) > 0);
  }

  private supportsLocationConflict(target: CardInstance): boolean {
    return this.def(target).primaryType === "fleet" && (target.zone === "support" || target.zone === "innerCircle") &&
      this.state.conflicts.some((conflict) => conflict.status === "initiated" && Boolean(conflict.targetLocationId) &&
        conflict.commitments.some((entry) => entry.instanceId === target.id && entry.role === "support"));
  }

  private eventSelectionCards(actor: string, source: CardInstance): CardInstance[] {
    const mode = this.behavior(source)?.event?.selection;
    return Object.values(this.state.instances).filter(target => {
      if (!this.inPlay(target)) return false;
      if (mode === "severe-damage") return target.controllerSeat === actor && target.severeDamage > 0;
      if (this.eventHostProtected(actor, target.id, "any-in-play")) return false;
      if (mode === "newly-sponsored") return target.sponsoredAtTurn === this.state.turn;
      if (mode === "weapons") return this.def(target).primaryType === "enhancement" &&
        this.effectiveBoldTraits(target).some(trait => /\bweapon\b/i.test(trait)) &&
        this.def(target).printedCost !== null && !this.def(target).undefinedInfluenceCost;
      if (mode === "same-conflict-fleets") return target.controllerSeat === actor && this.def(target).primaryType === "fleet" &&
        this.state.conflicts.some(conflict => conflict.status === "initiated" && conflict.commitments.some(entry =>
          entry.instanceId === target.id && (entry.role === "support" || entry.role === "oppose")));
      return false;
    });
  }

  private eventDiplomaticFields(actor: string): string[] {
    const seat = faction(this.state, actor);
    return ["unrest", ...Object.keys(this.state.tensions).filter(key =>
      key.startsWith(`${seat.race}->`) || key.startsWith(`${seat.factionId}->`)).sort()];
  }

  /** Every selection is public and serializable; nothing is paid until all choices validate. */
  private promptEventSelection(actor: string, source: CardInstance, existing?: EventSelectionPlan): void {
    const mode = this.behavior(source)?.event?.selection;
    if (!mode || !this.eventPlayLegal(actor, source)) throw new Error("That event is no longer legal.");
    const available = Math.floor(spendable(faction(this.state, actor)) - this.eventInfluenceCost(actor, source, null));
    if (available < 0) throw new Error("There is not enough influence to play that event.");
    const cards = this.eventSelectionCards(actor, source);
    const plan: EventSelectionPlan = existing ?? { sourceGeneration: source.entryGeneration, ids: [], generations: Object.fromEntries(cards.map(card => [card.id, card.entryGeneration])) };
    const resume = { flow: "event-selection", instanceId: source.id, plan };
    if (mode === "diplomatic-adjustments") {
      const field = this.eventDiplomaticFields(actor).find(key => plan.deltas?.[key] === undefined);
      if (field) {
        const current = field === "unrest" ? faction(this.state, actor).unrest : this.state.tensions[field];
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
          prompt: `Adjust ${field} (currently ${current}).`, publicPrompt: `${this.name(actor)} is choosing diplomatic adjustments.`,
          options: [-1, 0, 1].map(amount => ({ id: String(amount), label: amount ? `${amount > 0 ? "+" : ""}${amount}` : "Leave unchanged" })), min: 1, max: 1,
          resume: { ...resume, stage: "diplomacy", field } })); return;
      }
      this.finishPlay(actor, source.id, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, plan); return;
    }
    if (mode === "severe-damage" && plan.amount === undefined) {
      this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
        prompt: "Choose influence to apply, then allocate severe damage removal.", publicPrompt: `${this.name(actor)} is choosing a payment.`,
        options: Array.from({ length: available + 1 }, (_, amount) => ({ id: String(amount), label: `Apply ${amount} influence` })), min: 1, max: 1,
        resume: { ...resume, stage: "payment" } })); return;
    }
    const label = (card: CardInstance) => card.faceDown ? "Face-down card" : this.def(card).name;
    const options = mode === "severe-damage" ? cards.flatMap(card => Array.from({ length: card.severeDamage }, (_, index) =>
      ({ id: `${card.id}#${index + 1}`, label: `${label(card)}: severe damage token ${index + 1}` }))) :
      cards.map(card => ({ id: card.id, label: `${label(card)}${mode === "newly-sponsored" ? ": apply 4 influence" : mode === "weapons" ? `: apply ${this.def(card).printedCost} influence` : ""}` }));
    const count = mode === "severe-damage" ? Math.min(plan.amount!, options.length) : undefined;
    const min = count ?? (mode === "same-conflict-fleets" ? 2 : 0);
    const max = count ?? (mode === "newly-sponsored" ? Math.min(options.length, Math.floor(available / 4)) : options.length);
    this.prompt(this.choice({ chooserSeat: actor, kind: "target", optional: false, visibility: "public",
      prompt: mode === "same-conflict-fleets" ? "Choose at least two of your fleets supporting or opposing the same conflict." :
        mode === "severe-damage" ? `Choose ${count} severe damage tokens to remove.` : "Choose any number of targets; the listed payments are added together.",
      publicPrompt: `${this.name(actor)} is choosing ${this.def(source).name} recipients.`, options, min, max,
      resume: { ...resume, stage: "targets" } }));
  }

  private validateEventSelection(actor: string, source: CardInstance, plan: EventSelectionPlan): number {
    if (source.entryGeneration !== plan.sourceGeneration || new Set(plan.ids).size !== plan.ids.length) throw new Error("That event selection changed.");
    const mode = this.behavior(source)?.event?.selection;
    if (mode === "diplomatic-adjustments") {
      const fields = this.eventDiplomaticFields(actor);
      if (Object.keys(plan.deltas ?? {}).length !== fields.length || fields.some(key => ![-1, 0, 1].includes(plan.deltas?.[key] ?? NaN))) throw new Error("Complete each diplomatic adjustment.");
      return 0;
    }
    const cards = this.eventSelectionCards(actor, source);
    const ids = mode === "severe-damage" ? plan.ids.map(id => id.slice(0, id.lastIndexOf("#"))) : plan.ids;
    for (const id of ids) if (!cards.some(card => card.id === id && card.entryGeneration === plan.generations[id])) throw new Error("A selected card is no longer eligible.");
    if (mode === "same-conflict-fleets") {
      if (ids.length < 2 || !this.state.conflicts.some(conflict => conflict.status === "initiated" && ids.every(id =>
        conflict.commitments.some(entry => entry.instanceId === id && (entry.role === "support" || entry.role === "oppose"))))) throw new Error("Choose at least two fleets in the same conflict.");
      return 0;
    }
    if (mode === "newly-sponsored") return 4 * ids.length;
    if (mode === "weapons") return ids.reduce((sum, id) => sum + this.def(this.state.instances[id]).printedCost!, 0);
    if (mode === "severe-damage") {
      const amount = plan.amount;
      if (!Number.isInteger(amount) || amount! < 0 || plan.ids.length !== Math.min(amount!, cards.reduce((sum, card) => sum + card.severeDamage, 0))) throw new Error("Choose the paid number of available severe damage tokens.");
      for (const token of plan.ids) {
        const id = token.slice(0, token.lastIndexOf("#")), index = Number(token.slice(token.lastIndexOf("#") + 1));
        if (!Number.isInteger(index) || index < 1 || index > this.state.instances[id].severeDamage) throw new Error("That severe damage token changed.");
      }
      return amount!;
    }
    throw new Error("Unsupported event selection.");
  }

  private applyEventSelection(actor: string, source: CardInstance, plan: EventSelectionPlan): void {
    const mode = this.behavior(source)?.event?.selection;
    if (mode === "diplomatic-adjustments") {
      for (const [key, amount] of Object.entries(plan.deltas!)) {
        const start = this.state.changeLog.length;
        if (key === "unrest") this.applyOps(actor, source, [{ op: "adjustUnrest", amount, who: "actor" }], []);
        else { const before = this.state.tensions[key]; this.setTension(key, before + amount); this.recordTensionChange(key, this.state.tensions[key] - before); }
        for (const change of this.state.changeLog.slice(start)) this.recordBenefit({ kind: "directedChange", seatId: actor, amount: change.amount, ruleEffectId: change.id });
      }
      return;
    }
    if (mode === "severe-damage") {
      const amounts = new Map<string, number>();
      for (const token of plan.ids) { const id = token.slice(0, token.lastIndexOf("#")); amounts.set(id, (amounts.get(id) ?? 0) + 1); }
      for (const [id, amount] of amounts) this.applyOps(actor, source, [{ op: "removeDamage", kind: "severe", amount }], [id]);
      return;
    }
    for (const id of plan.ids) {
      if (mode === "same-conflict-fleets") this.applyOps(actor, source, [{ op: "continuousAbility", ability: "military", amount: 2, until: "endOfTurn" }], [id]);
      else if (mode === "weapons") this.applyOps(actor, source, [{ op: "discardEnhancementReversibly" }], [id]);
      else if (mode === "newly-sponsored") {
        const target = this.state.instances[id];
        if (target.rotated || target.neutralized || !this.canRotateCard(target, actor)) continue;
        this.rotateCard(target, actor);
        this.recordBenefit({ kind: "forcedRotation", seatId: target.controllerSeat, amount: 1, targetInstanceId: id,
          targetEntryGeneration: target.entryGeneration, effectSequence: target.rotationSequence, effectTurn: this.state.turn });
      }
    }
  }

  private findFocusLegal(actor:string):boolean {
    const ambassador=this.ambassadorCard(faction(this.state,actor));
    return !controlled(this.state,actor,"agenda").length && !!ambassador && this.searchCostCharacterReady(actor,ambassador);
  }
  private openFindFocus(actor:string):void {
    if(!this.findFocusLegal(actor))throw new Error("Find Focus prerequisites changed.");
    this.rotateCard(this.ambassadorCard(faction(this.state,actor))!);
    this.promptFindFocusSelection(actor);
  }
  private promptFindFocusSelection(actor:string):void {
    const matches=this.deck(actor).filter(card=>this.def(card).primaryType==="agenda" && this.canSponsor(faction(this.state,actor),card,true));
    if(!matches.length){this.shuffleOwnedDeck(actor,"find-focus");return;}
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"chooser",prompt:"Choose a legal agenda to sponsor for free.",publicPrompt:`${this.name(actor)} is searching for an agenda.`,options:matches.map(card=>({id:card.id,label:this.def(card).name})),min:1,max:1,resume:{flow:"find-focus-agenda",entries:matches.map(card=>({id:card.id,generation:card.entryGeneration,key:card.secretKey}))}}));
  }
  private finishFindFocus(actor:string,pending:PendingChoice,id:string):void {
    const card=this.state.instances[id],entries=pending.resume.entries as Array<{id:string;generation:number;key:string}>;
    if(!card || card.zone!=="deck" || !entries.some(entry=>entry.id===id && entry.generation===card.entryGeneration && entry.key===card.secretKey) || controlled(this.state,actor,"agenda").length || !this.canSponsor(faction(this.state,actor),card,true))throw new Error("That agenda is no longer a legal search choice.");
    this.enterPlay(card,"agenda",actor,"sponsor",actor);
    if(this.def(card).marksGranted.shadow || this.def(card).marksGranted.vorlon)this.giveMarks(faction(this.state,actor),this.def(card).marksGranted,card.id,true);
    (this.state.influenceOnlyAgendaBindings??=[]).push({seatId:actor,agendaId:card.id,generation:card.entryGeneration});
    this.shuffleOwnedDeck(actor,"find-focus");this.openResponses("characterSponsored");
  }
  private powerRestrictionActions(actor:string):Array<{id:string;label:string;explanation:string}> {
    if(this.state.status!=="playing" || this.state.damageCommandContinuation || this.state.discardCommandContinuation)return [];
    return Object.values(this.state.instances).flatMap(source=>{
      const multiple=this.behavior(source)?.enhancement?.discardForUnrestMultiple;
      if(multiple===undefined || !this.inPlay(source) || this.hostTextBlanked(source) || !factionEnhancementSeats(this.state,source,{textActive:card=>!this.hostTextBlanked(card),identity:card=>this.def(card).identityKey}).includes(actor))return [];
      const cost=multiple*Math.max(0,faction(this.state,actor).unrest);
      if(spendable(faction(this.state,actor))<cost)return [];
      const label=`Apply ${cost} influence to discard ${this.def(source).name}`;
      return [{id:`anytime-discard:${source.id}:${source.entryGeneration}`,label,explanation:label}];
    });
  }
  private discardPowerRestriction(actor:string,id:string,generation:number):void {
    if(!this.powerRestrictionActions(actor).some(action=>action.id===`anytime-discard:${id}:${generation}`))throw new Error("That removal is not currently legal.");
    const source=this.state.instances[id],cost=this.behavior(source)!.enhancement!.discardForUnrestMultiple!*Math.max(0,faction(this.state,actor).unrest);
    const error=applyInfluence(faction(this.state,actor),cost);if(error)throw new Error(error);
    this.removeInstance(source,"discard");this.log("public",`${this.name(actor)} applies ${cost} influence to discard ${this.def(source).name}.`);
    if(this.state.pending?.resume.flow==="find-focus-agenda"){const chooser=this.state.pending.chooserSeat;this.state.pending=null;this.promptFindFocusSelection(chooser);}
  }
  private eventPlayLegal(actor: string, card: CardInstance): boolean {
    const behavior = this.behavior(card)?.event;
    if (!behavior || !this.identityAllows(this.def(card))) return false;
    if(behavior.findFocus && !this.findFocusLegal(actor))return false;
    if (behavior.selection === "same-conflict-fleets" && !this.state.conflicts.some(conflict =>
      conflict.status === "initiated" && this.eventSelectionCards(actor, card).filter(target =>
        conflict.commitments.some(entry => entry.instanceId === target.id && (entry.role === "support" || entry.role === "oppose"))).length >= 2)) return false;
    if (behavior.abilityTrade && spendable(faction(this.state,actor)) < this.eventInfluenceCost(actor,card,null)) return false;
    if (behavior.requireActorRace && faction(this.state, actor).race !== behavior.requireActorRace) return false;
    if (behavior.requireDiscardCount && Object.values(this.state.instances).filter(card => card.ownerSeat === actor && card.zone === "discard").length < behavior.requireDiscardCount) return false;
    if (behavior.requireDrakhFaction && !faction(this.state, actor).drakh) return false;
    if (this.activeTurnRules("no-conflicts").length && (this.behavior(card)?.id === "event.news-of-galactic-import" || behavior.ops.some(op => op.op === "generateConflict"))) return false;
    if (behavior.rotateControlledLocation || behavior.rotateControlledCharacter || behavior.rotateAmbassadorAndTrait || behavior.rotateControlledTrait || behavior.rotateControlledMinPsi !== undefined) {
      const ambassador = this.state.instances[faction(this.state, actor).ambassadorInstanceId ?? ""];
      if (behavior.rotateAmbassadorAndTrait && (!ambassador || !this.searchCostCharacterReady(actor, ambassador))) return false;
      if (!this.eventRotationCandidates(actor, behavior).length) return false;
    }
    if (behavior.readyAction && !this.targetsFor(actor,behavior.target).some(target=>this.eventAdditionalTargetLegal(actor,behavior,target) && spendable(faction(this.state,actor))>=this.eventInfluenceCost(actor,card,target.id))) return false;
    if (behavior.targetPrintedCostPayment && !this.targetsFor(actor, behavior.target).some(target => this.eventAdditionalTargetLegal(actor, behavior, target) && spendable(faction(this.state, actor)) >= this.eventInfluenceCost(actor, card, target.id))) return false;
    if (behavior.conflictStrength && !this.state.conflicts.some(conflict => this.eventStrengthConflictLegal(behavior, conflict))) return false;
    if (behavior.maxTargetPrintedMilitary !== undefined && !this.targetsFor(actor, "fleet").some(target => (this.def(target).printedAbilities.military ?? 0) <= behavior.maxTargetPrintedMilitary!)) return false;
    if (behavior.requireSupportingLocationConflict && !this.targetsFor(actor, "fleet").some((target) => this.supportsLocationConflict(target))) return false;
    if (behavior.purgeMarkCost && (this.purgeMarkBlocked(behavior.purgeMarkCost) || this.markCostSources(actor, behavior.purgeMarkCost).length === 0)) return false;
    if ((behavior.target === "discard-event" || behavior.target === "discard-character") && this.targetsFor(actor, behavior.target).length === 0) return false;
    if (
      this.state.forbidEventsUntilTurn !== null &&
      this.state.turn <= this.state.forbidEventsUntilTurn
    ) {
      return false;
    }
    if (behavior.oncePerTurn && this.state.eventPlays.some(play => play.definitionId === card.definitionId && play.turn === this.state.turn)) return false;
    if (behavior.oncePerPlayerPerGame) {
      const already = this.state.eventPlays.some(
        (play) => play.definitionId === card.definitionId && play.playerSeat === actor && !play.reversed,
      );
      if (already) return false;
    }
    if (behavior.requireFreeTrade) {
      const hasTrade = this.state.relations.some(
        (relation) => activeFreeTrade(this.state,relation,this.deps.catalog) && relation.parties.includes(actor),
      );
      if (!hasTrade) return false;
    }
    if (behavior.requireTensionTowardTarget !== undefined) {
      // Legality for listing: at least one other faction meets the tension gate.
      const fromRace = faction(this.state, actor).race;
      const min = behavior.requireTensionTowardTarget;
      const any = this.turnOrder().some((seatId) => {
        if (seatId === actor) return false;
        const toRace = faction(this.state, seatId).race;
        return (this.state.tensions[tensionKey(fromRace, toRace)] ?? 2) >= min;
      });
      if (!any) return false;
      const ambassador = this.ambassadorCard(faction(this.state, actor));
      if (!ambassador || ambassador.rotated || ambassador.neutralized) return false;
    }
    if (behavior.target === "outside") {
      if (this.targetsFor(actor, "outside").length === 0) return false;
    }
    if (behavior.requireInfluenceAboveShadowVorlon) {
      if (faction(this.state, actor).influenceRating <= this.state.shadowInfluence + this.state.vorlonInfluence) {
        return false;
      }
    }
    if (behavior.requireOpposableConflict && !this.state.conflicts.some(conflict=>conflict.status==="initiated" && !conflict.multiSide)) return false;
    if ((behavior.requireMundaneTarget || behavior.requireSourcePsiParticipation || behavior.rotationTargetComparison || behavior.requireConflictTargetCharacter || behavior.requireTargetPositivePsi || behavior.readyTarget || behavior.requireReadyPositivePsiTarget || behavior.targetForeignRace || behavior.variableInfluence || behavior.requireTargetAmbassador || behavior.requireUnmarkedTargetInMarkedFaction || behavior.targetMarkRequired || behavior.controlledFleetMilitaryPerUnrest !== undefined || behavior.requireTargetMarksAll || behavior.targetPrintedRace || behavior.ops.some(op => op.op === "raceDrink")) &&
        !(behavior.target === "faction" ? activeFactions(this.state).flatMap(seat => seat.ambassadorInstanceId ? [this.state.instances[seat.ambassadorInstanceId]] : []) : this.targetsFor(actor, behavior.target)).some(target => this.eventAdditionalTargetLegal(actor, behavior, target))) return false;
    if (behavior.requireConflictCard && !this.state.conflicts.some(conflict =>
      (conflict.status === "initiated" || conflict.status === "declared") && conflict.cardInstanceId && this.inPlay(this.state.instances[conflict.cardInstanceId]))) return false;
    if (behavior.requireAllMajorAgendasBeforeShadowWar && (this.state.shadowWar || !activeFactions(this.state).every(seat =>
      controlled(this.state, seat.seatId, "agenda").some(card => !card.faceDown && Boolean(this.behavior(card)?.agenda?.major))))) return false;
    if (behavior.requireFactionMarks) {
      const need = behavior.requireFactionMarks;
      if (this.factionMarkTotal(faction(this.state, actor), need.mark) < need.amount) return false;
    }
    if (behavior.forbidPsiCorpsFaction) {
      if (this.state.factions.some((entry) => !entry.eliminated && entry.psiCorps)) return false;
    }
    if (behavior.requireLeadingFleet) {
      const leaders = this.targetsFor(actor, "controlled-character").filter((target) =>
        this.eventCharacterTargetLegal(behavior, target),
      );
      if (leaders.length === 0) return false;
    }
    if (behavior.target === "conflict" && behavior.conflictType) {
      const matching = this.state.conflicts.some(
        (conflict) => conflict.status === "initiated" && conflict.type === behavior.conflictType,
      );
      if (!matching) return false;
    }
    return true;
  }

  private finishControlBid(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    const bid = this.behavior(card)?.fleet?.openControlBid;
    if (!card || !bid) throw new Error("That control bid is not available.");
    if ((this.state.controlBidUsedTurn[card.id] ?? -1) === this.state.turn) {
      throw new Error("That control bid was already used this turn.");
    }
    const paymentError = applyInfluence(faction(this.state, actor), bid.cost);
    if (paymentError) throw new Error(paymentError);
    this.state.controlBidUsedTurn[card.id] = this.state.turn;
    this.transferControl(card, actor, { until: "permanent" });
    this.log("public", `${this.name(actor)} pays ${bid.cost} to control ${this.def(card).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private finishCharacterOpenControl(actor: string, option: string): void {
    // char-control-bid:{id}:pay | char-control-bid:{id}:discard:{handId}
    const parts = option.split(":");
    const instanceId = parts[1] ?? "";
    const mode = parts[2] ?? "";
    const card = this.state.instances[instanceId];
    const bid = this.behavior(card)?.character?.openControlBid;
    if (!card || !bid) throw new Error("That control bid is not available.");
    if ((this.state.controlBidUsedTurn[card.id] ?? -1) === this.state.turn) {
      throw new Error("That control bid was already used this turn.");
    }
    if (mode === "pay") {
      if (bid.influenceCost === undefined) throw new Error("That payment is not available.");
      const paymentError = applyInfluence(faction(this.state, actor), bid.influenceCost);
      if (paymentError) throw new Error(paymentError);
    } else if (mode === "discard") {
      if (!bid.discardCopyFromHand) throw new Error("That payment is not available.");
      const handId = parts[3] ?? "";
      const copy = this.state.instances[handId];
      if (!copy || copy.ownerSeat !== actor || copy.zone !== "hand") throw new Error("Choose a hand copy to discard.");
      if (this.def(copy).name !== this.def(card).name) throw new Error("Discard a copy of that character.");
      this.moveZone(copy, "discard");
      copy.faceDown = false;
    } else {
      throw new Error("Illegal control bid.");
    }
    this.state.controlBidUsedTurn[card.id] = this.state.turn;
    this.transferControl(card, actor, { until: bid.until });
    this.log("public", `${this.name(actor)} takes control of ${this.def(card).name} until end of turn.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private finishPurgeMarkControl(actor: string, enhancementId: string): void {
    const enhancement = this.state.instances[enhancementId];
    const bid = this.behavior(enhancement)?.enhancement?.openControlByPurgeMark;
    if (!enhancement?.attachedTo || !bid) throw new Error("That control ability is not available.");
    if (this.purgeMarkBlocked(bid.mark)) {
      throw new Error(`${bid.mark} marks cannot be purged while Ulkesh Kosh is in play.`);
    }
    const host = this.state.instances[enhancement.attachedTo];
    if (!host) throw new Error("Host missing.");
    const seat = faction(this.state, actor);
    if (this.factionMarkTotal(seat, bid.mark) < bid.amount) throw new Error("Not enough marks to purge.");
    // Purge from ambassador / controlled cards with those marks.
    let remaining = bid.amount;
    for (const card of controlled(this.state, actor)) {
      if (remaining <= 0) break;
      const have = card.marks[bid.mark] ?? 0;
      if (have <= 0) continue;
      const take = Math.min(have, remaining);
      card.marks[bid.mark] = have - take;
      remaining -= take;
    }
    if (remaining > 0) throw new Error("Not enough marks to purge.");
    this.transferControl(host, actor, { until: bid.until });
    this.log("public", `${this.name(actor)} purges ${bid.mark} marks to control ${this.def(host).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private beginPlay(actor: string, instanceId: string): void {
    const card = this.mustControlHand(actor, instanceId);
    const behavior = this.behavior(card);
    if (!behavior?.event) throw new Error("That card is not an event.");
    if(behavior.event.findFocus && !this.findFocusLegal(actor))throw new Error("Find Focus requires no agenda and a ready ambassador.");
    if (!this.eventPlayLegal(actor, card)) throw new Error("That event's requirements are not met.");
    if (behavior.event.selection) { this.promptEventSelection(actor, card); return; }
    const targetKind = behavior.event.target;
    if (behavior.event.chooseSpecies) {
      this.prompt(this.choice({chooserSeat:actor,kind:"target",optional:false,visibility:"public",prompt:"Choose a Non-Aligned species.",publicPrompt:`${this.name(actor)} is choosing a Non-Aligned species.`,options:this.nonAlignedSpecies().map(name=>({id:`species:${name}`,label:name})),min:1,max:1,resume:{flow:"target",instanceId:card.id,mode:"event",sourceGeneration:card.entryGeneration}}));
      return;
    }
    if (targetKind === "reversible-event") {
      const eligible = this.eligibleReversiblePlays(actor).filter((play) => play.definitionId !== card.definitionId);
      if (eligible.length === 0) throw new Error("There is no reversible event since your last act.");
      if (eligible.length === 1) {
        this.finishPlay(actor, card.id, eligible[0].id);
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "target",
        optional: false,
        visibility: "public",
        prompt: "Choose an event play to reverse.",
        publicPrompt: `${this.name(actor)} is choosing an event to reverse.`,
        options: eligible.map((play) => ({
          id: play.id,
          label: `${this.deps.catalog.get(play.definitionId)?.name ?? play.definitionId} (${play.id})`,
        })),
        min: 1,
        max: 1,
        resume: { flow: "target", instanceId: card.id, mode: "event", sourceGeneration: card.entryGeneration },
      }));
      return;
    }
    if (targetKind === "conflict") {
      const requiredType = behavior.event.conflictType;
      const conflicts = this.state.conflicts.filter(
        (entry) =>
          (entry.status === "initiated" || entry.status === "declared") &&
          (!requiredType || entry.type === requiredType) && !this.eventHostProtected(actor, entry.id, "conflict") &&
          (!behavior.event.requireConflictCard || Boolean(entry.cardInstanceId && this.inPlay(this.state.instances[entry.cardInstanceId]))),
      ).filter(conflict => (!behavior.event!.requireOpposableConflict || (conflict.status==="initiated" && !conflict.multiSide)) && (!behavior.event!.conflictStrength || this.eventStrengthConflictLegal(behavior.event!, conflict)));
      if (conflicts.length === 0) throw new Error("There is no legal target.");
      if (conflicts.length === 1) {
        this.finishPlay(actor, card.id, conflicts[0].id);
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "target",
        optional: false,
        visibility: "public",
        prompt: "Choose a conflict.",
        publicPrompt: `${this.name(actor)} is choosing a conflict.`,
        options: conflicts.map((conflict) => ({ id: conflict.id, label: `${conflict.type} (${conflict.id})` })),
        min: 1,
        max: 1,
        resume: { flow: "target", instanceId: card.id, mode: "event", sourceGeneration: card.entryGeneration },
      }));
      return;
    }
    if (targetKind === "faction") {
      // Tension events typically need another race; unrest can name any race including self.
      const allowSelf = behavior.event.allowSelfFactionTarget || behavior.event.ops.some((op) => op.op === "adjustUnrest");
      const otherRaceOnly = Boolean(behavior.event.pickTensionDestinationRace);
      const actorRace = faction(this.state, actor).race;
      const seats = this.turnOrder().filter((seatId) => {
        if (!allowSelf && seatId === actor) return false;
        if (otherRaceOnly && faction(this.state, seatId).race === actorRace) return false;
        return true;
      });
      const factions = seats.map((seatId) => {
        const ambassador = this.ambassadorCard(faction(this.state, seatId));
        return {
          id: ambassador?.id ?? `seat:${seatId}`,
          label: this.name(seatId),
        };
      });
      if (factions.length === 0) throw new Error("There is no legal target.");
      if (factions.length === 1) {
        this.finishPlay(actor, card.id, factions[0].id);
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "target",
        optional: false,
        visibility: "public",
        prompt: "Choose a faction.",
        publicPrompt: `${this.name(actor)} is choosing a faction.`,
        options: factions.map((entry) => ({ id: entry.id, label: entry.label })),
        min: 1,
        max: 1,
        resume: { flow: "target", instanceId: card.id, mode: "event", sourceGeneration: card.entryGeneration },
      }));
      return;
    }
    let targets = this.targetsFor(actor, targetKind);
    targets = targets.filter(target => this.eventAdditionalTargetLegal(actor, behavior.event!, target) && ((!behavior.event!.targetPrintedCostPayment && !behavior.event!.readyAction?.cost) || spendable(faction(this.state, actor)) >= this.eventInfluenceCost(actor, card, target.id)));
    if (behavior.event.maxTargetPrintedMilitary !== undefined) targets = targets.filter(target => this.def(target).primaryType === "fleet" && (this.def(target).printedAbilities.military ?? 0) <= behavior.event!.maxTargetPrintedMilitary!);
    if (behavior.event.requireSupportingLocationConflict) targets = targets.filter((target) => this.supportsLocationConflict(target));
    if (targetKind === "character" || targetKind === "controlled-character") {
      targets = targets.filter((target) => this.eventCharacterTargetLegal(behavior.event!, target));
    }
    if (targetKind !== "none" && targets.length === 0) throw new Error("There is no legal target.");
    if (targetKind === "none" || targets.length === 1) this.finishPlay(actor, card.id, targets[0]?.id ?? null);
    else {
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "target",
        optional: false,
        visibility: "public",
        prompt: "Choose a target.",
        publicPrompt: `${this.name(actor)} is choosing a target.`,
        options: targets.map((target) => ({ id: target.id, label: `${this.def(target).name}: ${this.eventInfluenceCost(actor, card, target.id)} influence` })),
        min: 1,
        max: 1,
        resume: { flow: "target", instanceId: card.id, mode: "event", sourceGeneration: card.entryGeneration, targetGenerations: Object.fromEntries(targets.map(target => [target.id, target.entryGeneration])) },
      }));
    }
  }

  private variableTargetLegal(actor: string, spec: VariableInfluenceSpec, target: CardInstance): boolean {
    if (!this.inPlay(target)) return false;
    if (spec.kind === "discardHand") return activeFactions(this.state).some(seat => seat.ambassadorInstanceId === target.id);
    if (spec.kind === "repair") return this.def(target).primaryType === "fleet" && target.controllerSeat === actor && !target.neutralized && !this.fleetRepairBlocked(target);
    if (spec.kind === "healNormal") return this.def(target).primaryType === "character" && !target.neutralized && target.cannotHealUntilTurn !== this.state.turn;
    return this.def(target).primaryType === "character";
  }

  private variableMax(actor: string, spec: VariableInfluenceSpec, target: CardInstance, discount = 0): number {
    let maximum = Math.floor(spendable(faction(this.state, actor))) + discount;
    if (spec.kind === "repair" || spec.kind === "healNormal") {
      let damage = target.normalDamage;
      if (spec.kind === "repair") { const cap = this.hostRepairMaxPerTurn(target); if (cap > 0) damage = Math.min(damage, Math.max(0, cap - (target.normalDamageRemovedThisTurn ?? 0))); }
      maximum = Math.min(maximum, damage * spec.perPoint);
    }
    if (spec.kind === "ability" && spec.cap !== undefined) maximum = Math.min(maximum, Math.max(0, spec.cap - currentAbility(this.state, target, this.def(target), spec.ability, this.deps.catalog)) * spec.perPoint);
    return maximum;
  }

  private variableStep(spec: VariableInfluenceSpec): number { return spec.kind === "removeSevere" || spec.kind === "discardHand" ? 1 : spec.perPoint; }

  private promptVariableInfluence(actor: string, source: CardInstance, target: CardInstance, spec: VariableInfluenceSpec, mode: "event" | "activate", targetId: string | null = target.id): void {
    const discount = mode === "event" ? this.variableEventDiscount(actor, target) : 0;
    const maximum = this.variableMax(actor, spec, target, discount), step = this.variableStep(spec);
    this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose influence to apply.", publicPrompt: this.name(actor) + " is choosing an influence payment.",
      options: Array.from({ length: Math.floor(maximum / step) + 1 }, (_, index) => ({ id: String(index * step), label: "Apply " + Math.max(0, index * step - discount) + " influence" + (discount ? " (effect cost " + index * step + ")" : "") })), min: 1, max: 1,
      resume: { flow: "variable-influence", instanceId: source.id, targetId: targetId ?? "", sourceGeneration: source.entryGeneration, targetGeneration: target.entryGeneration, mode } }));
  }

  private validateVariableInfluence(actor: string, target: CardInstance, spec: VariableInfluenceSpec, amount: number, discount = 0): void {
    if (!Number.isInteger(amount) || amount < 0 || amount % this.variableStep(spec) || amount > this.variableMax(actor, spec, target, discount)) throw new Error("That influence amount cannot be applied.");
  }

  private variableInfluenceOps(spec: VariableInfluenceSpec, target: CardInstance, paid: number): EffectOp[] {
    const amount = Math.floor(paid / spec.perPoint);
    if (spec.kind === "discardHand") return [{ op: "discardHandTypeOrShow", cardType: spec.cardType, amount }];
    if (spec.kind === "ability") {
      const current = currentAbility(this.state, target, this.def(target), spec.ability, this.deps.catalog);
      const delta = spec.direction > 0 ? Math.min(amount, Math.max(0, (spec.cap ?? Infinity) - current)) : -Math.min(amount, Math.max(0, current - (spec.floor ?? 0)));
      return [{ op: "continuousAbility", ability: spec.ability, amount: delta, until: "endOfTurn" }];
    }
    return [{ op: "removeDamage", kind: spec.kind === "removeSevere" ? "severe" : "normal", amount, repair: spec.kind === "repair" }];
  }

  private variableEventDiscount(actor: string, target: CardInstance): number {
    return target.controllerSeat === actor && this.inPlay(target) && !this.hostTextBlanked(target) ? this.behavior(target)?.character?.ownEventOnSelfDiscount ?? 0 : 0;
  }

  private beginTypedHandDiscard(actor: string, sourceId: string, targetSeat: string, cardType: string, remaining: number): void {
    if (remaining <= 0) return;
    const hand = this.hand(targetSeat).filter(card => card.id !== sourceId);
    const matches = hand.filter(card => this.def(card).primaryType === cardType);
    if (matches.length) {
      this.prompt(this.choice({ chooserSeat: targetSeat, kind: "hand-discard", optional: false, visibility: "chooser", prompt: "Choose a " + cardType + " to discard (" + remaining + " remaining).", publicPrompt: this.name(targetSeat) + " is choosing cards to discard.",
        options: matches.map(card => ({ id: card.id, label: this.def(card).name })), min: 1, max: 1,
        resume: { flow: "typed-hand-discard", sourceId, effectActor: actor, cardType, remaining } }));
      return;
    }
    if (!hand.length || actor === targetSeat) return;
    const play = this.state.eventPlays.slice().reverse().find(entry => entry.sourceInstanceId === sourceId);
    if (play) play.irreversibleReason = "Private hand information cannot be unrevealed (REV03).";
    this.log("chooser", this.name(targetSeat) + " shows: " + hand.map(card => this.def(card).name).join(", ") + ".", actor);
    this.promptHandInspection(actor, sourceId, hand.map(card => ({ id: card.id, key: card.secretKey, generation: card.entryGeneration })), 0);
  }

  private promptHandInspection(actor: string, sourceId: string, cards: Array<{ id: string; key: string; generation: number }>, page: number, zone: "hand" | "deck" = "hand"): void {
    const pages = Math.ceil(cards.length / 3);
    if (!Number.isInteger(page) || page < 0 || page >= pages) throw new Error("Choose a hand page.");
    const options: Array<{ id: string; label: string }> = [];
    if (page > 0) options.push({ id: "page:" + (page - 1), label: "Previous cards" });
    if (page + 1 < pages) options.push({ id: "page:" + (page + 1), label: "Next cards" });
    options.push({ id: "done", label: "Finished reviewing" });
    this.prompt(this.choice({ chooserSeat: actor, kind: "hand-inspection", optional: false, visibility: "chooser", prompt: "Review the shown " + zone + " (page " + (page + 1) + " of " + pages + "). Tap a card to inspect it.", publicPrompt: this.name(actor) + " is reviewing shown cards.", options, min: 1, max: 1, resume: { flow: "hand-inspection", sourceId, cards, page, zone } }));
  }

  private beginCardInspection(actor: string, sourceId: string, cards: CardInstance[], zone: "hand" | "deck"): void {
    if (!cards.length) return;
    const play = this.state.eventPlays.slice().reverse().find(entry => entry.sourceInstanceId === sourceId);
    if (play) play.irreversibleReason = "Private information cannot be unrevealed (REV03).";
    this.log("chooser", "Shown cards: " + cards.map(card => this.def(card).name).join(", ") + ".", actor);
    this.promptHandInspection(actor, sourceId, cards.map(card => ({ id: card.id, key: card.secretKey, generation: card.entryGeneration })), 0, zone);
  }

  private revealSponsorTopCharacter(actor:string,source:CardInstance,targetSeat:string):void{
    const top=this.deck(targetSeat)[0];if(!top)return;const definition=this.def(top),seat=faction(this.state,targetSeat);
    this.log("public",`${this.name(targetSeat)} reveals ${definition.name} from the top of the deck.`);this.noteChance(actor,true);
    const drakh=definition.printedRace==="Drakh"||definition.subtypes.includes("Drakh");
    const hypothetical={...top,zone:"hand" as const,controllerSeat:targetSeat};
    const legal=definition.primaryType==="character" && (!drakh||seat.drakh) && this.canSponsor(seat,hypothetical,false,true);
    if(legal&&drakh)return;
    if(!legal){this.removeInstance(top,"discard");top.faceDown=false;return;}
    this.enterPlay(top,"support",targetSeat,"sponsor",targetSeat);this.foreignCharacterSponsored(targetSeat,top);
    if(definition.marksGranted.shadow||definition.marksGranted.vorlon)this.giveMarks(seat,definition.marksGranted,top.id,true);
  }

  private beginDeckBottomInspection(actor:string,sourceId:string,deckSeat:string,amount:number,afterConflictId?:string):void{
    const cards=this.deck(deckSeat).slice(0,amount);if(!cards.length)return;
    this.beginCardInspection(actor,sourceId,cards,"deck");if(this.state.pending)this.state.pending.resume.inspectionNext={kind:"bottom",deckSeat,afterConflictId,entries:cards.map(c=>({id:c.id,key:c.secretKey,generation:c.entryGeneration}))};
  }
  private promptInspectedBottom(actor:string,sourceId:string,deckSeat:string,entries:Array<{id:string;key:string;generation:number}>,afterConflictId?:string):void{
    const live=entries.filter(e=>{const c=this.state.instances[e.id];return c&&c.zone==="deck"&&c.ownerSeat===deckSeat&&c.entryGeneration===e.generation&&c.secretKey===e.key&&(this.state.deckOrder[deckSeat]??[]).includes(c.id);});
    if(!live.length){if(afterConflictId && afterConflictId===this.state.resolvingConflictId)this.continueResolvedConflict(this.currentResolving()!);return;}
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"chooser",prompt:"You may place one inspected card at the bottom of that deck.",publicPrompt:`${this.name(actor)} is finishing a deck inspection.`,options:[{id:"decline",label:"Leave the deck in its original order"},...live.map(e=>({id:e.id,label:this.def(this.state.instances[e.id]).name}))],min:1,max:1,resume:{flow:"inspection-bottom",sourceId,deckSeat,entries:live,afterConflictId}}));
  }
  private promptPaidHandInspection(actor:string,sourceId:string,remaining:number):void{
    if(remaining<=0)return;
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"chooser",prompt:`Choose a hand to inspect (${remaining} opportunities remain), or decline.`,publicPrompt:`${this.name(actor)} may inspect a hand.`,options:[{id:"decline",label:"Decline remaining inspections"},...activeFactions(this.state).map(f=>({id:`seat:${f.seatId}`,label:this.name(f.seatId)}))],min:1,max:1,resume:{flow:"inspection-hand-target",sourceId,remaining}}));
  }
  private inspectionRotationCandidates(actor:string,trait:string):CardInstance[]{return controlled(this.state,actor).filter(c=>this.def(c).primaryType==="character"&&this.searchCostCharacterReady(actor,c)&&this.effectiveBoldTraits(c).some(t=>t.toLowerCase().includes(trait.toLowerCase())));}

  private bottomDrawSacrifices(actor: string): CardInstance[] {
    return controlled(this.state, actor, "innerCircle").filter(card =>
      card.id !== faction(this.state, actor).ambassadorInstanceId && this.def(card).primaryType === "character" &&
      !(card.neutralized && this.behavior(card)?.character?.cannotDiscardWhileNeutralized));
  }

  private drawThenBottomHand(actor: string, sourceId: string, draw: number, bottom: number): void {
    const available = this.deck(actor).slice(0, draw);
    for (const card of available) this.drawOne(actor, this.deck(actor));
    if (available.length < draw) {
      // R1 p.14: one failed required draw bundle, not one sacrifice per missing card.
      const sacrifices = this.bottomDrawSacrifices(actor);
      if (!sacrifices.length) {
        const seat = faction(this.state, actor);
        seat.eliminated = true;
        seat.forfeitCause = "deck-exhaustion";
        this.log("public", `${this.name(actor)} forfeits after failing to draw.`);
        return;
      }
      this.prompt(this.choice({ chooserSeat: actor, kind: "forfeit-pick", optional: false, visibility: "public",
        prompt: "Discard an Inner Circle character other than your ambassador for the failed draw.", publicPrompt: `${this.name(actor)} must discard an Inner Circle character.`,
        options: sacrifices.map(card => ({ id: card.id, label: this.def(card).name })), min: 1, max: 1,
        resume: { flow: "draw-bottom-exhaustion", sourceId, bottom, generations: Object.fromEntries(sacrifices.map(card => [card.id, card.entryGeneration])) } }));
      return;
    }
    this.promptBottomHand(actor, sourceId, bottom);
  }

  private promptBottomHand(actor: string, sourceId: string, remaining: number, placed = 0): void {
    const cards = this.hand(actor);
    const count = Math.min(remaining, cards.length);
    if (count <= 0 || faction(this.state, actor).eliminated) return;
    // One card per decision makes order explicit on every client. Earlier picks
    // are closer to the top of the deck; there is no shuffle or random fallback.
    this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "chooser",
      prompt: `Choose card ${placed + 1} of ${placed + count} for the bottom of your deck. Earlier choices will be drawn first.`,
      publicPrompt: `${this.name(actor)} is choosing a hand card to place on the bottom of their deck.`,
      options: cards.map(card => ({ id: card.id, label: this.def(card).name })), min: 1, max: 1,
      resume: { flow: "bottom-hand-card", sourceId, remaining: count, placed, entries: cards.map(card => ({ id: card.id, key: card.secretKey, generation: card.entryGeneration })) } }));
  }

  private promptDrawnDiscard(actor: string, sourceId: string, ids: string[], remaining: number, entries = ids.map(id => ({ id, key: this.state.instances[id].secretKey, generation: this.state.instances[id].entryGeneration }))): void {
    const choices = ids.map(id => this.state.instances[id]).filter(card => card && card.zone === "hand" && card.ownerSeat === actor && entries.some(entry => entry.id === card.id && entry.key === card.secretKey && entry.generation === card.entryGeneration));
    if (remaining <= 0 || !choices.length) return;
    this.prompt(this.choice({ chooserSeat: actor, kind: "hand-discard", optional: false, visibility: "chooser", prompt: "Discard a card just drawn (" + remaining + " remaining).", publicPrompt: this.name(actor) + " is choosing from drawn cards.", options: choices.map(card => ({ id: card.id, label: this.def(card).name })), min: 1, max: 1, resume: { flow: "drawn-discard", sourceId, ids, entries, remaining } }));
  }

  private grantActionEffect(source: CardInstance, target: CardInstance, kind: import("./model").ActionGrant["kind"], amount?: number, ability?: AbilityName, seatId?: string): boolean {
    const actionId = this.ongoingActionId(source);
    if (!actionId) return false;
    (this.state.actionGrants ??= []).push({actionId,targetId:target.id,generation:target.entryGeneration,turn:this.state.turn,kind,amount,ability,seatId});
    return true;
  }

  private readyActionCost(spec: ReadyActionSpec, target: CardInstance): number {
    if (spec.cost === "highestAbility") return Math.max(0, ...ABILITIES.map(ability => currentAbility(this.state, target, this.def(target), ability, this.deps.catalog)));
    if (spec.cost === "halfPrintedCost") return this.def(target).printedCost === null ? Infinity : roundUpFraction(this.def(target).printedCost!, 2);
    return 0;
  }

  private readyTargetLegal(actor: string, spec: ReadyActionSpec, target: CardInstance): boolean {
    if (!this.inPlay(target) || !target.rotated || (spec.own && target.controllerSeat !== actor) ||
        (spec.otherController && target.controllerSeat === actor) || (spec.innerCircle && target.zone !== "innerCircle")) return false;
    if (this.def(target).primaryType !== "character" && target.neutralized) return false;
    // R2 Shal Mayan/Crisis of Self: this explicit prohibition takes priority.
    return !Object.values(this.state.instances).some(source => source.attachedTo === target.id && this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.aftermath?.hostReadyDoublePrintedCostAndDiscard);
  }

  private beginReadyAction(actor: string, source: CardInstance, target: CardInstance, spec: ReadyActionSpec): void {
    if (!target || !this.readyTargetLegal(actor, spec, target)) throw new Error("That card cannot be readied.");
    const receipt: ReadyActionReceipt = {withdrawn:spec.withdraw,targetId:target.id,generation:target.entryGeneration,turn:this.state.turn,rotationSequence:target.rotationSequence,dispositions:[],applied:false};
    const id = `op-${this.state.nextSerial++}`;
    this.state.operations.push({id,kind:"readyAction",seatId:actor,amount:1,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration,reversible:true,reversed:false,readyReceipt:receipt});
    const cost = this.hostReadyInfluenceCost(target);
    if (cost > 0) {
      this.prompt(this.choice({chooserSeat:target.controllerSeat,kind:"list",optional:false,visibility:"public",prompt:`Apply ${cost} influence to ready ${this.def(target).name}?`,publicPrompt:"A player is deciding whether to pay a ready cost.",options:[...(spendable(faction(this.state,target.controllerSeat)) >= cost ? [{id:"pay",label:`Apply ${cost} influence`}] : []),{id:"decline",label:"Leave rotated"}],min:1,max:1,resume:{flow:"ready-action-cost",operationId:id,spec,cost,controller:target.controllerSeat}}));
    } else this.finishReadyAction(receipt,spec);
    void source;
  }

  private finishReadyAction(receipt: ReadyActionReceipt, spec: ReadyActionSpec): void {
    const target = this.state.instances[receipt.targetId];
    if (!target || target.entryGeneration !== receipt.generation || !target.rotated) throw new Error("That ready target changed.");
    // Migrate pre-ledger/legacy participation before adding the guard.
    for (const conflict of this.state.conflicts) if (conflict.commitments.some(entry => entry.instanceId === target.id && (entry.entryGeneration === undefined || entry.entryGeneration === target.entryGeneration))) {
      if (!(this.state.participationHistory ?? []).some(entry => entry.sourceId === target.id && entry.generation === target.entryGeneration && entry.turn === this.state.turn && entry.conflictId === conflict.id))
        (this.state.participationHistory ??= []).push({sourceId:target.id,generation:target.entryGeneration,turn:this.state.turn,conflictId:conflict.id});
    }
    let action = latestCardAction(this.state,target);
    if (!action) {
      const commitment = this.state.conflicts.flatMap(conflict=>conflict.commitments).find(entry=>entry.instanceId===target.id);
      action = beginCardAction(this.state,target,target.leaderOf ? "lead" : commitment?.role ?? "rotation");
      action.leadingFleetId = target.leaderOf ?? undefined;
      action.leadingFleetGeneration = target.leaderOf ? this.state.instances[target.leaderOf]?.entryGeneration : undefined;
      action.boost = target.sustainedAbility;
      for(const entry of this.state.conflicts.flatMap(conflict=>conflict.commitments).filter(entry=>entry.instanceId===target.id && !entry.cardActionId))entry.cardActionId=action.id;
    }
    receipt.latestActionId = action.id;
    const disposition = setActionDisposition(this.state,target,spec.preserve);
    if (disposition) receipt.dispositions.push(disposition);
    if(!spec.preserve || spec.withdraw) {
      receipt.canceledCommitments=[];
      for(const conflict of this.state.conflicts){
        if(spec.withdraw && conflict.status!=="initiated")continue;
        for(const entry of conflict.commitments.filter(entry=>spec.withdraw ? (entry.instanceId===target.id || entry.leadingFleetId===target.id) : entry.cardActionId===action.id))receipt.canceledCommitments.push({conflictId:conflict.id,entry:structuredClone(entry)});
        conflict.commitments=conflict.commitments.filter(entry=>spec.withdraw ? (entry.instanceId!==target.id && entry.leadingFleetId!==target.id) : entry.cardActionId!==action.id);
      }
    }
    target.rotated = false;
    if (spec.noRepeatConflict) {
      receipt.guardId = `ready-guard-${this.state.nextSerial++}`;
      (target.participationGuards ??= []).push({id:receipt.guardId,turn:this.state.turn,generation:target.entryGeneration});
    }
    if (spec.banPreviousAction) {
      receipt.banId = `action-ban-${this.state.nextSerial++}`;
      (this.state.actionBans ??= []).push({id:receipt.banId,sourceId:target.id,generation:target.entryGeneration,turn:this.state.turn,key:action.key});
    }
    receipt.applied = true;
  }

  private reverseReadyAction(receipt: ReadyActionReceipt): void {
    if (!receipt.applied || receipt.turn !== this.state.turn) return;
    const target = this.state.instances[receipt.targetId];
    if (!target || target.entryGeneration !== receipt.generation || !this.inPlay(target)) return;
    target.participationGuards = target.participationGuards?.filter(guard=>guard.id!==receipt.guardId);
    this.state.actionBans = this.state.actionBans?.filter(ban=>ban.id!==receipt.banId);
    const restored=new Set(receipt.dispositions.filter(disposition=>reverseActionDisposition(this.state,disposition)).map(disposition=>disposition.actionId));
    for(const saved of receipt.canceledCommitments ?? []) {
      const conflict=this.state.conflicts.find(conflict=>conflict.id===saved.conflictId);
      const member=this.state.instances[saved.entry.instanceId];
      if(conflict && member && this.inPlay(member) && (saved.entry.entryGeneration===undefined || member.entryGeneration===saved.entry.entryGeneration) && (!saved.entry.cardActionId || restored.has(saved.entry.cardActionId) || (receipt.withdrawn && restored.has(receipt.latestActionId!) && actionActive(this.state,saved.entry.cardActionId))) && !conflict.commitments.some(entry=>entry.instanceId===saved.entry.instanceId && entry.role===saved.entry.role && entry.leadingFleetId===saved.entry.leadingFleetId))conflict.commitments.push(structuredClone(saved.entry));
    }
    if (latestCardAction(this.state,target)?.id === receipt.latestActionId && target.rotationSequence === receipt.rotationSequence) {
      target.rotated = true;
      const action = latestCardAction(this.state,target);
      if (action?.boost && !target.sustainedAbility) target.sustainedAbility = action.boost;
    }
  }

  private actionBanned(card: CardInstance, key: string): boolean {
    return Boolean(this.state.actionBans?.some(ban=>ban.sourceId===card.id && ban.generation===card.entryGeneration && ban.turn===this.state.turn && ban.key===key));
  }

  private actionOptionBanned(option: string): boolean {
    return Object.values(this.state.instances).some(card=>["support","oppose","attack","lead","heal","repair","build","sponsor","promote"].some(key=>option.startsWith(`${key}:${card.id}`) && this.actionBanned(card,key)) || (option===`activate:${card.id}` && this.actionBanned(card,"activate:default")));
  }

  private abilityTradeCharacters(actor: string, event: NonNullable<Behavior["event"]>): Array<{card:CardInstance; qualifies:boolean}> {
    const spec = event.abilityTrade;
    if (!spec) return [];
    return controlled(this.state,actor).filter(card=>this.inPlay(card) && this.def(card).primaryType === "character").map(card=>({card, qualifies:spec.teeps ? preDamageAbility(this.state,{...card,neutralized:false},this.def(card),"psi",this.deps.catalog)>0 : currentAbility(this.state,card,this.def(card),spec.ability,this.deps.catalog)>0}));
  }

  private eventEffectTextCost(source: CardInstance, targetId?: string | null, actor = source.controllerSeat): number {
    const payment = this.behavior(source)?.event?.targetPrintedCostPayment, target = targetId ? this.state.instances[targetId] : undefined;
    const readySpec = this.behavior(source)?.event?.readyAction;
    if (this.behavior(source)?.event?.abilityTrade) return this.abilityTradeCharacters(actor,this.behavior(source)!.event!).filter(entry=>entry.qualifies).length;
    if (readySpec && target) return this.readyActionCost(readySpec, target);
    if (payment && target) { const cost = this.def(target).printedCost; if (cost === null || this.def(target).undefinedInfluenceCost) throw new Error("A defined printed cost is required."); return Math.max(payment.minimum ?? 0, payment.multiplier * cost + (payment.vorlonRequirement ? this.def(target).printedVorlonRequirement ?? 0 : 0)); }
    const kind = this.behavior(source)?.event?.effectTextCost;
    if (kind === "intrigue-conflicts") return 5 * this.state.conflicts.filter(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflict.type === "intrigue").length;
    if (kind === "ready-neutral-characters") return Object.values(this.state.instances).filter(card => this.inPlay(card) && this.def(card).primaryType === "character" && (!this.race(card) || this.race(card) === "Neutral") && !card.rotated && !card.neutralized).length;
    return 0;
  }

  private eventInfluenceCost(actor: string, source: CardInstance, targetId: string | null): number {
    const target = targetId ? this.state.instances[targetId] : undefined;
    const discount = !this.behavior(source)?.event?.targetPrintedCostPayment && target?.controllerSeat === actor && this.inPlay(target) && !this.hostTextBlanked(target) ? this.behavior(target)?.character?.ownEventOnSelfDiscount ?? 0 : 0;
    return Math.max(0, (this.behavior(source)?.event?.influenceCost ?? 0) + this.eventEffectTextCost(source, targetId, actor) + this.shadowCardSurcharge(faction(this.state, actor), this.def(source)) - discount);
  }

  private eventHostProtected(actor: string, targetId: string | null, targetKind?: string): boolean {
    if (!targetId || targetKind === "faction") return false;
    const target = this.state.instances[targetId] ?? this.state.instances[this.state.conflicts.find(conflict => conflict.id === targetId)?.cardInstanceId ?? ""];
    if(target && this.inPlay(target) && !this.hostTextBlanked(target) && this.behavior(target)?.enhancement?.untargetableByEvents)return true;
    return !!target && actor !== target.controllerSeat && Object.values(this.state.instances).some(source => source.attachedTo === target.id && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.protectHostFromOtherEvents);
  }

  private fleetRepairBlocked(card: CardInstance): boolean {
    return this.def(card).primaryType === "fleet" && Object.values(this.state.instances).some(source => this.inPlay(source) && !this.hostTextBlanked(source) && this.factionEnhancementTargets(source).includes(card.controllerSeat) && this.behavior(source)?.enhancement?.blockFleetRepair);
  }

  /** R2 Religious Festival: species titles designate fleets, groups and locations too. */
  private nonAlignedSpecies(): string[] {
    const names = new Set(["Abbai","Brakiri","Drazi","Gaim","Golian","Hyach","Ipsha","Llort","Markab","Pak'ma'ra","Sh'lassan","Vree"]);
    for (const definition of this.deps.catalog.values()) if (definition.printedRace === "Non-Aligned") for (const species of definition.species) names.add(species);
    return [...names].sort();
  }

  private isSpeciesMember(card: CardInstance, species: string): boolean {
    const definition = this.def(card);
    if (this.race(card) !== "Non-Aligned") return false;
    const words = `${definition.name}. ${this.effectiveBoldTraits(card).join(" ")}`.toLowerCase();
    const needle = species.toLowerCase();
    if (definition.species.some(value=>value.toLowerCase()===needle)) return true;
    let index = words.indexOf(needle);
    while (index >= 0) {
      if (!/[a-z]/.test(words[index-1] ?? "") && !/[a-z]/.test(words[index+needle.length] ?? "")) return true;
      index = words.indexOf(needle,index+1);
    }
    return false;
  }

  private eventAdditionalTargetLegal(actor: string, event: NonNullable<Behavior["event"]>, target: CardInstance): boolean {
    if(event.requireMundaneTarget && (this.def(target).primaryType!=="character" || this.isTeep(target)))return false;
    if(event.requireSourcePsiParticipation && (!this.isTeep(target) || !this.state.conflicts.some(c=>c.status==="initiated" && c.commitments.some(e=>e.instanceId===target.id && e.sourceAbility==="psi" && (e.entryGeneration===undefined || e.entryGeneration===target.entryGeneration) && actionActive(this.state,e.cardActionId)))))return false;
    if(event.rotationTargetComparison && !this.eventRotationCandidates(actor,event).some(p=>this.rotationComparisonLegal(event,p,target)))return false;

    if(event.requireConflictTargetCharacter && !this.targetConflicts(target).length)return false;
    if (event.readyAction && !this.readyTargetLegal(actor, event.readyAction, target)) return false;
    if (event.rotationSourceDifferentFromTarget && !this.eventRotationCandidates(actor,event).some(card=>card.id!==target.id)) return false;
    if (event.requireTargetPositivePsi && (this.def(target).primaryType !== "character" || currentAbility(this.state,target,this.def(target),"psi",this.deps.catalog)<=0)) return false;
    if (event.targetPrintedCostPayment && (this.def(target).printedCost === null || this.def(target).undefinedInfluenceCost)) return false;
    if(event.readyTarget && (target.rotated || target.neutralized || (event.readyTarget.ability && currentAbility(this.state,target,this.def(target),event.readyTarget.ability,this.deps.catalog)<=(event.readyTarget.above??0))))return false;
    if (event.requireReadyPositivePsiTarget && (this.def(target).primaryType !== "character" || target.rotated || target.neutralized || preDamageAbility(this.state,target,this.def(target),"psi",this.deps.catalog) <= 0)) return false;
    if (event.promoteOwnLoyalConspiracy && (target.controllerSeat !== actor || target.zone !== "support" || this.def(target).primaryType !== "character" || this.race(target) !== faction(this.state, actor).race || this.markTotal(target, "conspiracy") < 1 || (!this.hostTextBlanked(target) && this.behavior(target)?.character?.cannotPromote) || this.hostHasAftermathFlag(target, "hostCannotPromote"))) return false;
    if (this.eventHostProtected(actor, target.id, event.target)) return false;
    if(cardIrrevocable(this.state,target,this.deps.catalog) && event.ops.some(op=>["discardEnhancementReversibly","discardTarget","suppressTextUntilEot","returnTargetToHand"].includes(op.op)))return false;
    if (event.ops.some(op => op.op === "removeNormalDamage" || (op.op === "removeDamage" && op.repair)) && this.fleetRepairBlocked(target)) return false;
    if (event.targetForeignRace && (!this.race(target) || this.race(target) === "Neutral" || this.race(target) === faction(this.state, actor).race)) return false;
    if (event.targetPrintedRace && this.race(target) !== event.targetPrintedRace) return false;
    if (event.requireTargetMarksAll?.some(mark => this.markTotal(target, mark) < 1)) return false;
    if (event.ops.some(op => op.op === "raceDrink" && this.race(target) === op.damageRace) && target.controllerSeat === actor) return false;
    if (event.variableInfluence && !this.variableTargetLegal(actor, event.variableInfluence, target)) return false;
    if (event.requireTargetAmbassador && !this.state.factions.some(seat => seat.ambassadorInstanceId === target.id)) return false;
    if (event.requireUnmarkedTargetInMarkedFaction) {
      if (target.controllerSeat === actor || event.requireUnmarkedTargetInMarkedFaction.some(mark => this.markTotal(target, mark) > 0) ||
          !event.requireUnmarkedTargetInMarkedFaction.some(mark => this.factionMarkTotal(faction(this.state, target.controllerSeat), mark) > 0)) return false;
    }
    if (event.targetMarkRequired && this.markTotal(target, event.targetMarkRequired) < 1) return false;
    if (event.controlledFleetMilitaryPerUnrest !== undefined && (this.def(target).primaryType !== "fleet" ||
      target.controllerSeat !== actor || target.neutralized || currentAbility(this.state, target, this.def(target), "military", this.deps.catalog) <
        event.controlledFleetMilitaryPerUnrest * faction(this.state, actor).unrest)) return false;
    return true;
  }

  private eventCharacterTargetLegal(
    event: NonNullable<Behavior["event"]>,
    target: CardInstance,
  ): boolean {
    if (event.requireNotAmbassador) {
      if (this.state.factions.some((seat) => seat.ambassadorInstanceId === target.id)) return false;
    }
    if (event.minTargetDoomMarks !== undefined) {
      if (this.markTotal(target, "doom") < event.minTargetDoomMarks) return false;
    }
    if (event.requireLeadingFleet && !ledFleetIds(this.state,target).length) return false;
    return true;
  }

  private resolveTarget(actor: string, option: string, pending: PendingChoice): void {
    if (pending.resume.sourceGeneration !== undefined && this.state.instances[String(pending.resume.instanceId)]?.entryGeneration !== pending.resume.sourceGeneration) throw new Error("That event source changed.");
    const targetGenerations = pending.resume.targetGenerations as Record<string, number> | undefined;
    if (targetGenerations?.[option] !== undefined && this.state.instances[option]?.entryGeneration !== targetGenerations[option]) throw new Error("That event target entry changed.");
    if (pending.resume.mode === "event") this.finishPlay(actor, String(pending.resume.instanceId), option);
    else throw new Error("Unknown target choice.");
  }

  private finishPlay(
    actor: string,
    instanceId: string,
    targetId: string | null,
    signedAmount?: number,
    destinationRace?: string,
    markSourceId?: string,
    rotationCostId?: string,
    participantRole?: "support" | "oppose",
    variableAmount?: number,
    conversionTo?: MarkName,
    conversionAmount?: number,
    strengthChoice?: { role: "support" | "oppose"; sideSeat?: string },
    selection?: EventSelectionPlan,
    selectedConflictId?:string,
  ): void {
    this.activateParticipationBans(actor);
    const card = this.mustControlHand(actor, instanceId);
    const behavior = this.behavior(card);
    if (!behavior?.event) throw new Error("That card is not an event.");
    if(behavior.event.rotationInspectionTrait){
      const candidates=this.inspectionRotationCandidates(actor,behavior.event.rotationInspectionTrait);
      if(card.inspectionRotationCosts===undefined){this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose any number of Seeresses to rotate, or submit no selections.",publicPrompt:`${this.name(actor)} is choosing rotation costs.`,options:candidates.map(c=>({id:c.id,label:this.def(c).name})),min:0,max:candidates.length,resume:{flow:"inspection-rotation-costs",sourceId:card.id,generation:card.entryGeneration,entries:Object.fromEntries(candidates.map(c=>[c.id,c.entryGeneration]))}}));return;}
      if(card.inspectionRotationCosts.some(e=>!candidates.some(c=>c.id===e.id&&c.entryGeneration===e.generation)))throw new Error("A selected rotation cost changed.");
      const cost=this.eventInfluenceCost(actor,card,null)+card.inspectionRotationCosts.reduce((n,e)=>n+this.hostRotateInfluenceCost(this.state.instances[e.id]),0);if(spendable(faction(this.state,actor))<cost)throw new Error("The event and rotation costs are unaffordable.");
    }
    if(behavior.event.findFocus && !this.findFocusLegal(actor))throw new Error("Find Focus requires no agenda and a ready ambassador.");
    if (behavior.event.selection && !selection) throw new Error("Complete the event's selections first.");
    const selectionCost = selection ? this.validateEventSelection(actor, card, selection) : 0;
    if (this.eventHostProtected(actor, targetId, behavior.event.target)) throw new Error("That card is protected from your events.");
    if(targetId && this.state.instances[targetId] && cardIrrevocable(this.state,this.state.instances[targetId],this.deps.catalog) && behavior.event.ops.some(op=>["discardEnhancementReversibly","discardTarget","suppressTextUntilEot","returnTargetToHand"].includes(op.op)))throw new Error("Irrevocable protects that card.");
    if (targetId && this.state.instances[targetId] && behavior.event.ops.some(op => op.op === "removeNormalDamage" || (op.op === "removeDamage" && op.repair)) && this.fleetRepairBlocked(this.state.instances[targetId])) throw new Error("That fleet cannot be repaired.");
    if (!this.identityAllows(this.def(card))) throw new Error("That event identity cannot be played again.");
    const seat = faction(this.state, actor);
    const isReversal = behavior.event.ops.some((op) => op.op === "reverseEventPlay");
    let influencePaid = this.eventInfluenceCost(actor, card, targetId);
    if (isReversal) {
      const play = this.state.eventPlays.find((entry) => entry.id === targetId);
      if (!play || !this.eligibleReversiblePlays(actor).some((entry) => entry.id === play.id)) {
        throw new Error("That event play cannot be reversed.");
      }
      influencePaid = play.influencePaid + 2 * play.marksRequired;
    }
    if (behavior.event.pickTensionDestinationRace && !destinationRace && targetId) {
      const fromSeat = this.targetSeat([targetId], actor);
      const fromRace = faction(this.state, fromSeat).race;
      const races = [...new Set(this.state.factions.map((entry) => entry.race))].filter((race) => race !== fromRace);
      if (races.length === 0) throw new Error("There is no legal destination race.");
      if (races.length === 1) {
        this.finishPlay(actor, instanceId, targetId, signedAmount, races[0]);
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "tension-destination",
        optional: false,
        visibility: "public",
        prompt: "Choose the race that tension is directed toward.",
        publicPrompt: `${this.name(actor)} is choosing a tension destination.`,
        options: races.map((race) => ({ id: `race:${race}`, label: race })),
        min: 1,
        max: 1,
        resume: { flow: "tension-destination", instanceId: card.id, targetId: targetId ?? "" },
      }));
      return;
    }
    if (behavior.event.signedDelta && signedAmount === undefined) {
      const base = behavior.event.ops.find(
        (op) => op.op === "adjustUnrest" || op.op === "adjustTension" || op.op === "adjustTensionFromTargetRace",
      );
      const magnitude = base && "amount" in base ? Math.abs(base.amount) : 1;
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "signed-delta",
        optional: false,
        visibility: "public",
        prompt: `Choose +${magnitude} or −${magnitude}.`,
        publicPrompt: `${this.name(actor)} is choosing a signed amount.`,
        options: [
          { id: `delta:+${magnitude}`, label: `+${magnitude}` },
          { id: `delta:-${magnitude}`, label: `−${magnitude}` },
        ],
        min: 1,
        max: 1,
        resume: {
          flow: "signed-delta",
          instanceId: card.id,
          targetId: targetId ?? "",
          mode: "event",
          destinationRace: destinationRace ?? "",
        },
      }));
      return;
    }
    if (!this.eventPlayLegal(actor, card)) throw new Error("That event's requirements are not met.");
    if (behavior.event.chooseSpecies && !this.nonAlignedSpecies().some(name=>targetId===`species:${name}`)) throw new Error("Choose a Non-Aligned species.");
    if (behavior.event.requireOpposableConflict && !this.state.conflicts.some(c=>c.id===targetId && c.status==="initiated" && !c.multiSide)) throw new Error("Choose an opposable conflict.");
    if (behavior.event.requireMundaneTarget || behavior.event.requireSourcePsiParticipation || behavior.event.rotationTargetComparison || behavior.event.requireConflictTargetCharacter || behavior.event.requireTargetPositivePsi || behavior.event.readyAction || behavior.event.readyTarget || behavior.event.requireReadyPositivePsiTarget || behavior.event.targetPrintedCostPayment || behavior.event.targetForeignRace || behavior.event.variableInfluence || behavior.event.requireTargetAmbassador || behavior.event.requireUnmarkedTargetInMarkedFaction || behavior.event.targetMarkRequired || behavior.event.controlledFleetMilitaryPerUnrest !== undefined || behavior.event.requireTargetMarksAll || behavior.event.targetPrintedRace || behavior.event.ops.some(op => op.op === "raceDrink")) {
      const target = this.state.instances[targetId ?? ""];
      if (!target || !this.inPlay(target) || (behavior.event.target === "character" && this.def(target).primaryType !== "character") || !this.eventAdditionalTargetLegal(actor, behavior.event, target)) throw new Error("Choose a legal target.");
    }
    if (behavior.event.ambassadorDestinyConversion) {
      const target = this.ambassadorCard(seat); if (!target || !this.inPlay(target)) throw new Error("There is no ambassador.");
      targetId = target.id;
      const cap = Math.min(2, this.markTotal(target, "destiny"));
      if (conversionAmount === undefined) {
        const options = [{ id: "0:shadow", label: "Convert no marks" }];
        for (const to of ["shadow", "vorlon"] as const) if (this.markCompatible(seat, to) && this.markGainAllowed(target, to)) for (let amount = 1; amount <= cap; amount++) options.push({ id: amount + ":" + to, label: "Convert " + amount + " Destiny to " + to });
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose how many marks to convert and their type.", publicPrompt: this.name(actor) + " is choosing an ambassador conversion.", options, min: 1, max: 1, resume: { flow: "event-ambassador-conversion", instanceId, targetId, sourceGeneration: card.entryGeneration, targetGeneration: target.entryGeneration } })); return;
      }
      if (!Number.isInteger(conversionAmount) || conversionAmount < 0 || conversionAmount > cap || (conversionTo !== "shadow" && conversionTo !== "vorlon") || (conversionAmount > 0 && (!this.markCompatible(seat, conversionTo) || !this.markGainAllowed(target, conversionTo)))) throw new Error("That conversion is not legal.");
    }
    if (behavior.event.chooseDoomDestinyConversion && !conversionTo) {
      const target = this.state.instances[targetId!];
      this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose one mark to convert.", publicPrompt: this.name(actor) + " is choosing a mark conversion.", options: [{ id: "destiny", label: "Convert one Doom to Destiny" }, { id: "doom", label: "Convert one Destiny to Doom" }], min: 1, max: 1, resume: { flow: "event-mark-conversion", instanceId, targetId: target.id, sourceGeneration: card.entryGeneration, targetGeneration: target.entryGeneration } })); return;
    }
    if (behavior.event.chooseDoomDestinyConversion && conversionTo && conversionTo !== "doom" && conversionTo !== "destiny") throw new Error("Choose Doom or Destiny.");
    if (behavior.event.requireConflictCard && !this.state.conflicts.some(conflict => conflict.id === targetId &&
      (conflict.status === "initiated" || conflict.status === "declared") && conflict.cardInstanceId && this.inPlay(this.state.instances[conflict.cardInstanceId]))) throw new Error("Choose a conflict card in play.");
    if(behavior.event.ops.some(op=>op.op==="banParticipationAbilityNextAction") && !this.state.conflicts.some(conflict=>conflict.id===targetId && conflict.status==="initiated" && conflict.type===behavior.event!.conflictType))throw new Error("That ability-ban conflict is no longer legal.");
    if (behavior.event.chooseParticipantRole && !participantRole) {
      const conflict = this.state.conflicts.find(value => value.id === targetId);
      if (!conflict || conflict.status !== "initiated" || conflict.type !== behavior.event.conflictType) throw new Error("Choose an active conflict of the required type.");
      this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
        prompt: "Which characters gain +1 Intrigue?", publicPrompt: `${this.name(actor)} is choosing which participants to boost.`,
        options: [{ id: "support", label: "All supporting characters" }, { id: "oppose", label: "All opposing characters" }], min: 1, max: 1,
        resume: { flow: "event-participant-role", instanceId, targetId: targetId! } })); return;
    }
    if (behavior.event.chooseParticipantRole && !this.state.conflicts.some(value => value.id === targetId && value.status === "initiated" && value.type === behavior.event!.conflictType)) throw new Error("That conflict is no longer a legal target.");
    const markCost = behavior.event.purgeMarkCost;
    if (markCost && !markSourceId) {
      const sources = this.markCostSources(actor, markCost);
      this.prompt(this.choice({ chooserSeat: actor, kind: "event-mark-cost", optional: false,
        visibility: "public", prompt: `Choose a card to purge a ${markCost} mark from.`,
        publicPrompt: `${this.name(actor)} is choosing a mark to purge.`,
        options: sources.map((entry) => ({ id: entry.id, label: this.def(entry).name })), min: 1, max: 1,
        resume: { flow: "event-mark-cost", instanceId, targetId: targetId ?? "" } }));
      return;
    }
    if (markCost && !this.markCostSources(actor, markCost).some((entry) => entry.id === markSourceId)) throw new Error("Choose a legal mark source.");
    if ((behavior.event.target === "discard-event" || behavior.event.target === "discard-character") &&
        !this.targetsFor(actor, behavior.event.target).some((entry) => entry.id === targetId)) throw new Error("Choose a matching card in your discard pile.");
    if (behavior.event.target === "character" && !this.targetsFor(actor, "character").some((entry) => entry.id === targetId)) throw new Error("Choose an in-play character.");
    if (behavior.event.requireSupportingLocationConflict && (!targetId || !this.state.instances[targetId] || !this.supportsLocationConflict(this.state.instances[targetId]!))) throw new Error("Choose a fleet supporting a location-targeting conflict.");
    if (["character", "controlled-character", "character-or-fleet", "fleet", "enhancement"].includes(behavior.event.target) && !this.targetsFor(actor, behavior.event.target).some(target => target.id === targetId)) throw new Error("Choose a matching in-play target.");
    if (behavior.event.maxTargetPrintedMilitary !== undefined && (!targetId || this.def(this.state.instances[targetId]).primaryType !== "fleet" || (this.def(this.state.instances[targetId]).printedAbilities.military ?? 0) > behavior.event.maxTargetPrintedMilitary)) throw new Error("That fleet's printed Military is too high.");
    if (behavior.event.allowSelfFactionTarget && (!targetId || !activeFactions(this.state).some(entry => entry.ambassadorInstanceId === targetId || `seat:${entry.seatId}` === targetId))) throw new Error("Choose an active player.");
    if (behavior.event.target === "faction") {
      const allowSelf = behavior.event.allowSelfFactionTarget || behavior.event.ops.some(op => op.op === "adjustUnrest");
      if (!activeFactions(this.state).some(entry => (allowSelf || entry.seatId !== actor) && (entry.ambassadorInstanceId === targetId || `seat:${entry.seatId}` === targetId))) throw new Error("Choose an active eligible player.");
    }
    const rotationTrait = behavior.event.rotateAmbassadorAndTrait ?? behavior.event.rotateControlledTrait;
    if (behavior.event.rotateControlledLocation || behavior.event.rotateControlledCharacter || rotationTrait || behavior.event.rotateControlledMinPsi !== undefined) {
      const ambassador = this.state.instances[seat.ambassadorInstanceId ?? ""];
      if (behavior.event.rotateAmbassadorAndTrait && (!ambassador || !this.searchCostCharacterReady(actor, ambassador))) throw new Error("Your ambassador must be ready to rotate.");
      const candidates = this.eventRotationCandidates(actor, behavior.event).filter(entry => (!behavior.event!.rotationSourceDifferentFromTarget || entry.id !== targetId) && (!behavior.event!.rotationTargetComparison || (targetId && this.rotationComparisonLegal(behavior.event!,entry,this.state.instances[targetId]))));
      if (!rotationCostId) {
        if (!candidates.length) throw new Error("A separate ready character with the required trait must rotate.");
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
          prompt: behavior.event.rotationSelectionOnly ? "Choose a teep whose current Psi determines the effect." : "Choose a card to rotate for this event.", publicPrompt: behavior.event.rotationSelectionOnly ? `${this.name(actor)} is choosing a source teep.` : `${this.name(actor)} is choosing a card to rotate.`,
          options: candidates.map((entry) => ({ id: entry.id, label: this.def(entry).name })), min: 1, max: 1,
          resume: { flow: "event-rotation-cost", instanceId, sourceGeneration: card.entryGeneration, targetId: targetId ?? "", targetGeneration: targetId ? this.state.instances[targetId]?.entryGeneration : undefined, rotationGenerations: Object.fromEntries(candidates.map(entry => [entry.id, entry.entryGeneration])) } })); return;
      }
      if (!candidates.some((entry) => entry.id === rotationCostId)) throw new Error("That character cannot pay the rotation cost.");
    }
    if(behavior.event.requireConflictTargetCharacter){
      const target=this.state.instances[targetId??""],conflicts=target?this.targetConflicts(target):[];
      if(!conflicts.length)throw new Error("Choose a current conflict target character.");
      if(!selectedConflictId){
        this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose which conflict prevents further participation.",publicPrompt:`${this.name(actor)} is choosing a conflict.`,options:conflicts.map(conflict=>({id:conflict.id,label:`${conflict.cardInstanceId && !conflict.faceDown ? this.def(this.state.instances[conflict.cardInstanceId]).name : conflict.type} (${this.name(conflict.initiatorSeat)})`})),min:1,max:1,resume:{flow:"event-target-conflict",instanceId,sourceGeneration:card.entryGeneration,targetId,targetGeneration:target.entryGeneration,rotationCostId,rotationGeneration:rotationCostId?this.state.instances[rotationCostId]?.entryGeneration:undefined}}));return;
      }
      if(!conflicts.some(conflict=>conflict.id===selectedConflictId))throw new Error("That conflict no longer targets the character.");
    }
    if (behavior.event.chooseInfluence && variableAmount === undefined) {
      const mode = behavior.event.chooseInfluence;
      const availableHand = this.hand(actor).filter(entry => entry.id !== card.id).length;
      const maximum = Math.max(0, Math.min(Math.floor(spendable(seat) - influencePaid), mode === "return-half" ? 2 * availableHand : mode === "draw-return" || mode === "reveal-agendas" ? this.deck(actor).length : Infinity));
      const options = Array.from({length: maximum + 1}, (_, amount) => ({id: String(amount), label: `Apply ${amount} influence: ${Math.floor(amount / (behavior.event!.chooseInfluence === "military-strength" ? 2 : 3))} ${behavior.event!.chooseInfluence === "military-strength" ? "Military strength" : "influence next turn"}`}));
      if (mode === "return-half") for (let index = options.length - 1; index >= 0; index--) if (Number(options[index].id) % 2) options.splice(index, 1);
      if (mode === "draw-return" || mode === "return-half" || mode === "reveal-agendas") for (const option of options) option.label = `Apply ${option.id} influence: ${mode === "return-half" ? Number(option.id)/2 : option.id} card(s)`;
      this.prompt(this.choice({chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose influence to apply.", publicPrompt: `${this.name(actor)} is choosing an influence payment.`, options, min: 1, max: 1, resume: {flow: "event-chosen-influence", instanceId, sourceGeneration: card.entryGeneration, targetId: targetId ?? "", targetGeneration: targetId ? this.state.instances[targetId]?.entryGeneration : undefined}})); return;
    }
    if (behavior.event.chooseInfluence === "return-half" && (variableAmount! % 2 !== 0 || variableAmount! > 2 * this.hand(actor).filter(entry => entry.id !== card.id).length)) throw new Error("Choose an even payment with enough hand cards.");
    if ((behavior.event.chooseInfluence === "draw-return" || behavior.event.chooseInfluence === "reveal-agendas") && variableAmount! > this.deck(actor).length) throw new Error("Choose no more cards than the current deck contains.");
    if (behavior.event.chooseInfluence && (!Number.isInteger(variableAmount) || variableAmount! < 0 || variableAmount! > spendable(seat) - influencePaid)) throw new Error("Choose an affordable whole influence payment.");
    if (behavior.event.conflictStrength) {
      const conflict = this.state.conflicts.find(entry => entry.id === targetId);
      if (!conflict || !this.eventStrengthConflictLegal(behavior.event, conflict)) throw new Error("Choose a legal conflict for the applied strength.");
      const options = behavior.event.conflictStrength.mode === "oppose" ? [{ id: "oppose", label: "Apply opposition" }] :
        [...(conflict.multiSide ? activeFactions(this.state).map(entry => ({ id: "support:" + entry.seatId, label: "Support " + this.name(entry.seatId) })) : [{ id: "support:" + conflict.initiatorSeat, label: "Support the conflict" }, { id: "oppose", label: "Oppose the conflict" }])];
      if (!strengthChoice && options.length === 1) strengthChoice = options[0].id === "oppose" ? { role: "oppose" } : { role: "support", sideSeat: options[0].id.slice(8) };
      if (!strengthChoice) {
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose how to apply the conflict strength.", publicPrompt: `${this.name(actor)} is choosing a side.`, options, min: 1, max: 1,
          resume: { flow: "event-strength-choice", instanceId, sourceGeneration: card.entryGeneration, targetId: targetId!, rotationCostId: rotationCostId ?? "", variableAmount, rotationGenerations: rotationCostId ? { [rotationCostId]: this.state.instances[rotationCostId].entryGeneration } : {} } })); return;
      }
      if (!options.some(option => option.id === (strengthChoice!.role === "oppose" ? "oppose" : "support:" + strengthChoice!.sideSeat))) throw new Error("That conflict side is not legal.");
    }
    let effectTextPaid = this.eventEffectTextCost(card, targetId, actor);
    const printedPaid = influencePaid - effectTextPaid;
    const tradeCharacters = this.abilityTradeCharacters(actor,behavior.event);
    effectTextPaid += selectionCost; influencePaid += selectionCost;
    if (behavior.event.chooseInfluence) { effectTextPaid += variableAmount!; influencePaid += variableAmount!; }
    if (behavior.event.variableInfluence) {
      const target = this.state.instances[targetId ?? ""];
      if (!target || !this.variableTargetLegal(actor, behavior.event.variableInfluence, target)) throw new Error("Choose a legal target.");
      if (variableAmount === undefined) { this.promptVariableInfluence(actor, card, target, behavior.event.variableInfluence, "event"); return; }
      this.validateVariableInfluence(actor, target, behavior.event.variableInfluence, variableAmount, this.variableEventDiscount(actor, target));
      effectTextPaid = Math.max(0, variableAmount - this.variableEventDiscount(actor, target));
      influencePaid += effectTextPaid;
    }
    // R2 Not Meant to Be, 30 July 1999: only orange-bubble payment is retained.
    const ordinaryForEffect = Math.min(effectTextPaid, Math.max(0, spendable(seat) - seat.temporaryInfluence - printedPaid));
    const paymentError = applyInfluence(seat, influencePaid);
    if (paymentError) throw new Error(paymentError);
    if (behavior.event.requireFreeTrade) {
      const hasTrade = this.state.relations.some(
        (relation) => activeFreeTrade(this.state,relation,this.deps.catalog) && relation.parties.includes(actor),
      );
      if (!hasTrade) throw new Error("Requires a state of Free Trade.");
    }
    if (behavior.event.requireTensionTowardTarget !== undefined && targetId) {
      const targetSeat = this.targetSeat([targetId], actor);
      const fromRace = seat.race;
      const toRace = faction(this.state, targetSeat).race;
      const tension = this.state.tensions[tensionKey(fromRace, toRace)] ?? 2;
      if (tension < behavior.event.requireTensionTowardTarget) {
        throw new Error(`Requires tension of ${behavior.event.requireTensionTowardTarget} toward the target race.`);
      }
    }
    if (behavior.event.requireInfluenceAboveShadowVorlon) {
      if (seat.influenceRating <= this.state.shadowInfluence + this.state.vorlonInfluence) {
        throw new Error("Your influence must exceed combined Shadow and Vorlon influence.");
      }
    }
    if (behavior.event.requireFactionMarks) {
      const need = behavior.event.requireFactionMarks;
      if (this.factionMarkTotal(seat, need.mark) < need.amount) {
        throw new Error(`Requires ${need.amount} ${need.mark} marks.`);
      }
    }
    if (behavior.event.forbidPsiCorpsFaction) {
      if (this.state.factions.some((entry) => !entry.eliminated && entry.psiCorps)) {
        throw new Error("Cannot play while a Psi Corps faction is in the game.");
      }
    }
    if (!behavior.event.rotationSelectionOnly && (behavior.event.rotateControlledLocation || behavior.event.rotateControlledCharacter || rotationTrait || behavior.event.rotateControlledMinPsi !== undefined) && rotationCostId) {
      if (behavior.event.rotateAmbassadorAndTrait) this.rotateCard(this.state.instances[seat.ambassadorInstanceId!]);
      this.rotateCard(this.state.instances[rotationCostId]);
    }
    if(behavior.event.rotationInspectionTrait)for(const entry of card.inspectionRotationCosts??[])this.rotateCard(this.state.instances[entry.id],actor);
    if (this.def(card).identityClass === "unique") this.consumeUnique(card);
    const targets = targetId ? [targetId] : [];
    if (selectedConflictId) targets.push(selectedConflictId);
    if (destinationRace) targets.push(`race:${destinationRace}`);
    if (rotationCostId && behavior.event.ops.some(op=>op.op==="boostNonzeroFromRotationPsi" || op.op==="reduceAllFromSelectedPsi")) targets.push(rotationCostId);
    const ops =
      signedAmount === undefined
        ? behavior.event.ops
        : behavior.event.ops.map((op) =>
            op.op === "adjustUnrest" || op.op === "adjustTension" || op.op === "adjustTensionFromTargetRace"
              ? { ...op, amount: signedAmount }
              : op,
          );
    const opStart = this.state.operations.length;
    this.recordingEventEffects = Boolean(markCost || behavior.event.recordEffects);
    try {
      if (behavior.event.selection || behavior.event.chooseInfluence || behavior.event.targetPrintedCostPayment || behavior.event.variableInfluence || behavior.event.effectTextCost || behavior.event.abilityTrade || behavior.event.readyAction?.cost) this.recordBenefit({ kind: "effectTextApplication", seatId: actor, amount: effectTextPaid, ordinaryApplied: ordinaryForEffect, temporaryApplied: effectTextPaid - ordinaryForEffect, effectTurn: this.state.turn });
      if (selection) this.applyEventSelection(actor, card, selection);
      if (behavior.event.abilityTrade) {
        const spec = behavior.event.abilityTrade;
        for (const {card:recipient,qualifies} of tradeCharacters) {
          if (qualifies) this.applyOps(actor,card,[{op:"continuousAbility",ability:spec.ability,amount:1,until:"endOfTurn",requiresExistingPsi:spec.ability==="psi"}],[recipient.id]);
          for (const ability of spec.penalties) this.applyOps(actor,card,[{op:"continuousAbility",ability,amount:-1,until:"endOfTurn"}],[recipient.id]);
        }
        for (const {card:recipient} of tradeCharacters) this.checkNeutralization(recipient);
      }

      if (markCost) this.applyOps(actor, card, [{ op: "purgeMark", mark: markCost, amount: 1 }], [markSourceId!]);
      if (behavior.event.conflictStrength && strengthChoice) this.applyOps(actor, card, [{ op: "conflictStrength", role: strengthChoice.role, sideSeat: strengthChoice.sideSeat, amount: behavior.event.conflictStrength.amount === "vorlon-influence" ? this.state.vorlonInfluence : behavior.event.conflictStrength.amount === "paid-half" ? Math.floor(variableAmount! / 2) : behavior.event.conflictStrength.amount }], targets);
      if (behavior.event.chooseInfluence === "next-turn-investment") this.applyOps(actor, card, [{op: "scheduleTemporaryInfluence", amount: Math.floor(variableAmount! / 3)}], []);
      if (behavior.event.chooseInfluence === "draw-return" || behavior.event.chooseInfluence === "return-half" || behavior.event.chooseInfluence === "reveal-agendas") this.applyOps(actor, card, [{op:"paidDeckCycle",kind:behavior.event.chooseInfluence,amount:variableAmount!}], []);
      this.applyOps(actor, card, [...ops, ...(conversionTo ? [{ op: "convertMark" as const, from: behavior.event.ambassadorDestinyConversion ? "destiny" as const : conversionTo === "doom" ? "destiny" as const : "doom" as const, to: conversionTo, amount: conversionAmount ?? 1 }] : []), ...(behavior.event.variableInfluence ? this.variableInfluenceOps(behavior.event.variableInfluence, this.state.instances[targetId!], variableAmount!) : [])].map(op => op.op === "boostConflictParticipantCharacters" && participantRole ? { ...op, role: participantRole } : op), targets);
    } finally { this.recordingEventEffects = false; }
    this.moveZone(card, behavior.event.staysUntilEndOfTurn ? "support" : "discard");
    if(behavior.event.staysUntilEndOfTurn)card.temporaryUntilEndOfTurn=true;
    card.faceDown = false;
    if (["draw-return","return-half","reveal-agendas"].includes(behavior.event.chooseInfluence ?? "") || behavior.event.ops.some(op => op.op === "blindDiscardToDeck" || op.op === "refreshShadowHands")) {delete this.state.instances[card.id];this.state.instances[card.id]=card;}
    this.log("public", `${this.name(actor)} plays ${this.def(card).name}.`);
    if (!isReversal) {
      const operationIds = this.state.operations.slice(opStart).map((op) => op.id);
      const hasSearch = behavior.event.ops.some((op) => op.op === "searchDeck" || op.op === "filteredDeckSearch");
      this.state.eventPlays.push({
        id: `event-play-${this.state.nextSerial++}`,
        sourceInstanceId: card.id,
        ...(behavior.event.irrevocableWhileTargetDrakh ? {irrevocableWhileTargetDrakhSeat:this.targetSeat(targets,actor)} : {}),
        ...(this.state.discardEventPlay?.eventId === card.id ? {origin:{zone:"discard" as const,ownerSeat:card.ownerSeat,permissionSourceId:this.state.discardEventPlay.sourceId}} : {}),
        ...(behavior.event.staysUntilEndOfTurn?{sourceEntryGeneration:card.entryGeneration}:{}),
        definitionId: card.definitionId,
        playerSeat: actor,
        sequence: this.state.sequence,
        turn: this.state.turn,
        influencePaid,
        marksRequired: behavior.event.marksRequired ?? 0,
        operationIds,
        irreversibleReason: (this.state.pending?.resume.flow === "hand-inspection" && this.state.pending.resume.sourceId === card.id ? "Private hand information cannot be unrevealed (REV03)." : undefined) ?? behavior.event.irreversibleEffectReason ?? (behavior.event.irrevocable
          ? "Irrevocable."
          : hasSearch
            ? "Search and shuffle are irreversible (REV01)."
            : undefined),
        reversed: false,
      });
    }
    if (this.state.councilVoteEffect?.sourceId===card.id && !this.state.councilVoteEffect.aftermathPlayId) this.state.councilVoteEffect.eventPlayId=this.state.eventPlays[this.state.eventPlays.length-1]?.id;
    if (this.state.discardEventPlay?.eventId === card.id) this.state.discardEventPlay = undefined;
    this.noteChance(actor, true);
    this.defer(actor, true);
    if (this.state.pendingDiscardRetrieval) this.openResponses("discardRetrieve");
  }

  private eventIrreversibleReason(play:EventPlayRecord):string|undefined {
    return play.irreversibleReason ?? (play.irrevocableWhileTargetDrakhSeat && play.turn===this.state.turn && faction(this.state,play.irrevocableWhileTargetDrakhSeat).drakh ? "Irrevocable while targeting a Drakh player." : undefined);
  }

  private eligibleReversiblePlays(actor: string): EventPlayRecord[] {
    const since = this.state.lastChanceSequence[actor] ?? -1;
    return this.state.eventPlays.filter(
      (play) => play.sequence > since && !play.reversed && !this.eventIrreversibleReason(play),
    );
  }

  private boostCharacterAbilities(actor: string, source: CardInstance, target: CardInstance, amount: number): void {
    const abilities: AbilityName[] = ["diplomacy", "intrigue", "leadership", "psi"];
    if (this.def(target).printedAbilities.military !== undefined) abilities.push("military");
    for (const ability of abilities) this.applyOps(actor, source, [{ op: "continuousAbility", ability, amount, until: "endOfTurn", requiresExistingPsi: ability === "psi" }], [target.id]);
  }

  /** R1 base ability: evaluate the existing derived pipeline with cards ready and characters healed. */
  private repairBaseMilitary(target: CardInstance): number {return this.restingAbility(target,"military");}
  private restingAbility(target: CardInstance, ability: AbilityName): number {
    const instances = Object.fromEntries(Object.values(this.state.instances).map(card => [card.id, {...card, rotated: false, leaderOf: null, additionalLeaderOf: undefined,
      ...(this.def(card).primaryType === "character" ? {neutralized: false, normalDamage: 0, severeDamage: 0} : {})}]));
    const resting = {...this.state, instances, conflicts: [], attackContext: null};
    return preDamageAbility(resting, instances[target.id], this.def(target), ability, this.deps.catalog);
  }
  private concealInDeck(actor: string, ids: string[]): void {
    const order = this.state.deckOrder[actor] ?? [];
    for (const id of ids) {const card=this.state.instances[id];this.moveZone(card, "deck");card.faceDown=true;card.controllerSeat=card.ownerSeat;card.secretKey=`deck-${actor}-${this.state.nextSerial++}`;}
    this.state.deckOrder[actor]=[...order.filter(id=>!ids.includes(id)),...ids];
  }
  private shuffleOwnedDeck(actor: string, label: string): void {
    const order=makeRng(this.state).shuffle(this.deck(actor).map(card=>card.id),`${label}:${actor}:${this.state.sequence}`);this.state.deckOrder[actor]=order;
    for(const id of order)this.state.instances[id].secretKey=`deck-${actor}-${this.state.nextSerial++}`;
    this.log("public",`${this.name(actor)} shuffles their deck.`);
  }
  private offerHandReturn(actor: string, sourceId: string, count: number): void {
    const cards=this.hand(actor).filter(card=>card.id!==sourceId);
    if(count===0){this.shuffleOwnedDeck(actor,"paid-cycle");return;}
    if(cards.length<count)throw new Error("Not enough cards to return.");
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"chooser",prompt:`Choose ${count} hand card(s) to shuffle into your deck.`,publicPrompt:`${this.name(actor)} is choosing cards to return.`,options:cards.map(card=>({id:card.id,label:this.def(card).name})),min:count,max:count,resume:{flow:"cycle-hand-return",count,entries:cards.map(card=>({id:card.id,key:card.secretKey,generation:card.entryGeneration}))}}));
  }
  private offerShadowRefresh(queue: string[], sourceId: string): void {
    const [actor,...rest]=queue;if(!actor)return;
    if(!activeFactions(this.state).some(seat=>seat.seatId===actor)||this.factionMarkTotal(faction(this.state,actor),"shadow")<1){this.offerShadowRefresh(rest,sourceId);return;}
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:true,visibility:"public",prompt:"Shuffle your hand into your deck and draw cards equal to your Shadow Marks?",publicPrompt:`${this.name(actor)} may replace their hand.`,options:[{id:"accept",label:"Replace hand"},{id:"decline",label:"Keep hand"}],min:1,max:1,resume:{flow:"shadow-refresh-offer",queue:rest,sourceId}}));
  }
  private refreshShadowHand(actor: string, sourceId: string, queue: string[]): void {
    const count=this.factionMarkTotal(faction(this.state,actor),"shadow");
    this.concealInDeck(actor,this.hand(actor).filter(card=>card.id!==sourceId).map(card=>card.id));this.shuffleOwnedDeck(actor,"chaos-reigns");
    const available=this.deck(actor).length;for(let i=0;i<Math.min(count,available);i++)this.drawOne(actor,this.deck(actor));
    if(count>available){const sacrifices=controlled(this.state,actor,"innerCircle").filter(card=>card.id!==faction(this.state,actor).ambassadorInstanceId);
      if(!sacrifices.length){faction(this.state,actor).eliminated=true;faction(this.state,actor).forfeitCause="deck-exhaustion";this.log("public",`${this.name(actor)} forfeits after a failed draw.`);}
      else{this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Discard an Inner Circle character other than the ambassador for the failed draw.",publicPrompt:`${this.name(actor)} must discard an Inner Circle character.`,options:sacrifices.map(card=>({id:card.id,label:this.def(card).name})),min:1,max:1,resume:{flow:"shadow-refresh-exhaustion",queue,sourceId}}));return;}}
    this.offerShadowRefresh(queue,sourceId);
  }
  private applyOps(actor: string, source: CardInstance, ops: EffectOp[], targets: string[]): void {
    const priorDamageSource=this.damageSourceId,priorDamageRefs=this.damageSourceRefs;this.damageSourceId=source.id;this.damageSourceRefs=undefined;
    try {
    const seat = faction(this.state, actor);
    for (const op of ops) {
      this.recordBabylonMilestone();
      if(op.op==="grantSpecialAttack"){
        const target=this.state.instances[targets[0]];
        if(!target || !this.inPlay(target) || this.def(target).primaryType!=="character")throw new Error("Choose an in-play character.");
        target.grantedSpecialAttack={generation:target.entryGeneration,untilTurn:this.state.turn,spec:op.spec};continue;
      }
      if(op.op==="paidDeckCycle") {
        if(op.kind==="draw-return"){for(let i=0;i<op.amount;i++)this.drawOne(actor,this.deck(actor));this.offerHandReturn(actor,source.id,op.amount);}
        else if(op.kind==="return-half")this.offerHandReturn(actor,source.id,op.amount/2);
        else {const revealed=this.deck(actor).slice(0,op.amount);this.log("public",`${this.name(actor)} reveals: ${revealed.map(card=>this.def(card).name).join(", ")||"no cards"}.`);const agendas=revealed.filter(card=>this.def(card).primaryType==="agenda");for(const card of agendas){this.moveZone(card, "hand");card.faceDown=true;card.secretKey=`hand-${actor}-${this.state.nextSerial++}`;}this.state.deckOrder[actor]=(this.state.deckOrder[actor]??[]).filter(id=>!agendas.some(card=>card.id===id));this.shuffleOwnedDeck(actor,"search-direction");}continue;
      }
      if(op.op==="refreshShadowHands"){this.refreshShadowHand(actor,source.id,this.turnOrder().filter(seat=>seat!==actor));continue;}
      if(op.op==="blindDiscardToDeck") {const pile=Object.values(this.state.instances).filter(card=>card.ownerSeat===actor&&card.zone==="discard");if(pile.length<op.amount)throw new Error("Not enough discard cards.");const shuffled=makeRng(this.state).shuffle(pile,`blind-discard:${actor}:${this.state.sequence}`);(this.state.discardOrder ??= {})[actor]=shuffled.map(card=>card.id);if(this.state.discardUnknown)delete this.state.discardUnknown[actor];for(const card of shuffled)delete this.state.instances[card.id];for(const card of shuffled)this.state.instances[card.id]=card;this.concealInDeck(actor,shuffled.slice(0,op.amount).map(card=>card.id));this.log("public",`${this.name(actor)} shuffles their discard pile and places ${op.amount} random cards on the bottom of their deck without looking.`);continue;}
      if (op.op === "repairPerBaseMilitary") {
        const target = this.state.instances[targets[0]];
        if (!target) throw new Error("Choose a fleet to repair.");
        this.applyOps(actor, source, [{op:"removeDamage",kind:"normal",amount:op.amount * Math.floor(this.repairBaseMilitary(target) / op.per),repair:true}], targets); continue;
      }
      if (op.op === "councilVote") {
        if(this.state.councilVoteEffect)throw new Error("A council vote is already pending.");
        const human=activeFactions(this.state).find(seat=>seat.race==="Human" && !seat.homeFaction && Boolean(this.ambassadorCard(seat)))?.seatId;
        this.state.councilVoteEffect={sourceId:source.id,actorSeat:actor,chair:this.state.isa.exists ? this.state.isa.founderSeat ?? actor : human ?? actor,targetId:targets[0],targetSeat:this.targetSeat(targets,actor),spec:op.spec,sequence:this.state.sequence,turn:this.state.turn,aftermathPlayId:this.aftermathPlayContextId ?? undefined,yesSeats:[]};
        this.openVote(actor);continue;
      }
      if(op.op==="grantAbilityAction"){
        const target=op.fixedTarget?this.state.instances[targets[0]]:undefined;
        if(op.fixedTarget && (!target || !this.inPlay(target)))throw new Error("Choose an in-play target.");
        const id=`ability-grant-${this.state.nextSerial++}`;
        (this.state.grantedAbilityActions??=[]).push({id,seatId:actor,turn:this.state.turn,spec:structuredClone(op.spec),...(target?{target:{id:target.id,generation:target.entryGeneration}}:{})});
        this.recordBenefit({kind:"abilityActionGrant",seatId:actor,amount:1,ruleEffectId:id});continue;
      }
      if(op.op==="reduceAllFromSelectedPsi"){
        const target=this.state.instances[targets[0]],selected=this.state.instances[targets[1]];
        if(!target || !selected)throw new Error("Choose an effect source and target.");
        const amount=-Math.max(0,currentAbility(this.state,selected,this.def(selected),"psi",this.deps.catalog));
        for(const ability of ABILITIES)this.applyOps(actor,source,[{op:"continuousAbility",ability,amount,until:"endOfTurn"}],[target.id]);continue;
      }
      if (op.op === "boostNonzeroFromRotationPsi") {
        const target=this.state.instances[targets[0]], payer=this.state.instances[targets[1]];
        if (!target || !payer || target.id===payer.id) throw new Error("Choose a different Psi character.");
        const amount=Math.ceil(currentAbility(this.state,payer,this.def(payer),"psi",this.deps.catalog)/2);
        const abilities=ABILITIES.filter(ability=>currentAbility(this.state,target,this.def(target),ability,this.deps.catalog)>0);
        for (const ability of abilities) this.applyOps(actor,source,[{op:"continuousAbility",ability,amount,until:"endOfTurn",createsPsi:ability==="psi"}],[target.id]);
        continue;
      }
      if (op.op === "drawCrusadeCards") {
        const order = this.state.crusadeOrder[actor] ?? [];
        for (const id of order.slice(0,op.amount)) { const card=this.state.instances[id]; if(!card || card.zone!=="crusade")throw new Error("That Crusade pile changed."); this.moveZone(card, "hand");card.faceDown=true;card.secretKey=`hand-${card.id}-${this.state.nextSerial++}`; }
        this.state.crusadeOrder[actor] = order.slice(op.amount); continue;
      }
      if (op.op === "reduceInfluencePerAttachedHostDestiny") {
        const host = source.attachedTo ? this.state.instances[source.attachedTo] : undefined;
        if (!host || !this.inPlay(host)) throw new Error("That aftermath has no host in play.");
        const amount = this.markTotal(host,"destiny");
        this.applyOps(actor,source,[op.pool === "shadow" ? {op:"loseShadowInfluence",amount} : op.pool === "vorlon" ? {op:"loseVorlonInfluence",amount} : {op:"loseBabylonInfluence",amount}],[]);continue;
      }
      if(op.op==="scheduleEconomy"){
        const addRule=(kind:"location-sponsorship"|"extra-card-conflict"|"catchup-draw")=>{const id=`economy-${this.state.nextSerial++}`;(this.state.turnRules??=[]).push({id,kind,sourceId:source.id,actorSeat:actor,targetSeat:this.targetSeat(targets,actor),startTurn:this.state.turn+1,endTurn:this.state.turn+1,passedSeats:[]});this.recordBenefit({kind:"turnRule",seatId:actor,amount:1,ruleEffectId:id});};
        if(op.kind==="locations")addRule("location-sponsorship");
        if(op.kind==="second-conflict")addRule("extra-card-conflict");
        if(op.kind==="catchup-draw")addRule("catchup-draw");
        if(op.kind==="strife-sponsors"){
          const ranked=activeFactions(this.state).map(seat=>({seat,marks:this.factionMarkTotal(seat,"strife")})).sort((a,b)=>b.marks-a.marks);
          if(ranked[0] && (!ranked[1] || ranked[0].marks>ranked[1].marks)){const recipient=ranked[0].seat,id=`sponsor-allowance-${this.state.nextSerial++}`;(recipient.scheduledInfluence??=[]).push({id,turn:this.state.turn+1,amount:4,purpose:"character-sponsor",countsForInitiative:false});this.recordBenefit({kind:"scheduledInfluence",seatId:recipient.seatId,amount:4,ruleEffectId:id});}
        }
        if(op.kind==="marks")for(const recipient of activeFactions(this.state)){
          const id=`marks-allowance-${this.state.nextSerial++}`;(recipient.scheduledInfluence??=[]).push({id,turn:this.state.turn+1,amount:0,markAtActivation:"destiny",countsForInitiative:false});this.recordBenefit({kind:"scheduledInfluence",seatId:recipient.seatId,amount:0,ruleEffectId:id});
          this.applyOps(recipient.seatId,source,[{op:"scheduleReadyPayment",amount:1,timing:"endReady"}],[`seat:${recipient.seatId}`]);const payment=this.state.readyPayments!.at(-1)!;payment.perMark="doom";
        }
        continue;
      }
      if(op.op === "scheduleFactionAllowances"){
        const recipients=activeFactions(this.state).filter(recipient=>op.eligibility==="vorlon" ? this.factionMarkTotal(recipient,"vorlon")>0 : this.state.isa.exists && this.state.isa.members.includes(recipient.seatId));
        const amount=op.amount*(op.perRecipient?recipients.length:1);
        for(const recipient of recipients)this.applyOps(recipient.seatId,source,[{op:"scheduleTemporaryInfluence",amount,countsForInitiative:false}],[]);
        continue;
      }
      if(op.op === "scheduleReadyPayment"){
        const recipients=op.perFreeTrade?activeFactions(this.state):[faction(this.state,this.targetSeat(targets,actor))];
        for(const recipient of recipients){
          const id=`ready-payment-${this.state.nextSerial++}`;
          this.recordBenefit({kind:"readyPayment",seatId:recipient.seatId,amount:op.amount,ruleEffectId:id});
          const operation=this.state.operations.at(-1);
          if(!operation || operation.ruleEffectId!==id)throw new Error("Delayed payments require recorded event provenance.");
          (this.state.readyPayments ??= []).push({id,turn:this.state.turn+1,timing:op.timing,amount:op.amount,perFreeTrade:op.perFreeTrade,seatId:recipient.seatId,sourceId:source.id,operationId:operation.id});
        }
        continue;
      }
      if (op.op === "scheduleTemporaryInfluence") {
        if (op.amount > 0) { const id = `scheduled-${this.state.nextSerial++}`; (seat.scheduledInfluence ??= []).push({id, turn: this.state.turn + 1, amount: op.amount, ...(op.countsForInitiative === false ? {countsForInitiative:false} : {})}); this.recordBenefit({kind: "scheduledInfluence", seatId: actor, amount: op.amount, ruleEffectId: id}); } continue;
      }
      if (op.op === "discardEnhancementReversibly" || op.op === "promoteReversibly") {
        const target = this.state.instances[targets[0]];
        if (!target || !this.inPlay(target)) throw new Error("Choose a card in play.");
        const host = target.attachedTo ? this.state.instances[target.attachedTo] : undefined;
        const {zone, attachedTo, hostAbilitySelection, hostAbilitySnapshot, chosenSponsorshipRace, linkedInstanceId, continuous, printedDelta, enhancedFactionSeat, isaEnhancementRelay, uncontrolledGlobal, combatRestrictions, sustainedAbility, neutralizedAtGeneration, readySkips, entryGeneration, chaos} = target;
        const discardedEnhancement = structuredClone({zone, attachedTo, hostAbilitySelection, hostAbilitySnapshot, chosenSponsorshipRace, linkedInstanceId, continuous, printedDelta, enhancedFactionSeat, isaEnhancementRelay, uncontrolledGlobal, combatRestrictions, sustainedAbility, neutralizedAtGeneration, readySkips, entryGeneration, chaos});
        const discardedChildren = this.attachedDescendants(target.id).map(card => ({id: card.id, zone: card.zone, generation: card.entryGeneration}));
        if (op.op === "promoteReversibly") {
          if (this.def(target).primaryType !== "character" || target.zone !== "support" || (!this.hostTextBlanked(target) && this.behavior(target)?.character?.cannotPromote) || this.hostHasAftermathFlag(target, "hostCannotPromote")) throw new Error("That character cannot be promoted.");
          this.moveZone(target, "innerCircle"); target.faceDown = false;
        } else this.removeInstance(target, "discard");
        this.recordBenefit({kind: "eventZoneChange", seatId: actor, amount: 1, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, zoneChange: op.op === "promoteReversibly" ? "promote" : "discard", zoneBefore: zone, priorController: target.controllerSeat, discardedEnhancement: op.op === "discardEnhancementReversibly" ? discardedEnhancement : undefined, discardedChildren, restoredHostGeneration: host?.entryGeneration}); continue;
      }
      if (op.op === "conflictStrength") {
        const conflict = this.state.conflicts.find(entry => entry.id === targets[0]);
        if (!conflict || conflict.status !== "initiated") throw new Error("Choose an initiated conflict.");
        if (op.amount > 0) {
          const id = `strength-${this.state.nextSerial++}`;
          (conflict.strengthAdjustments ??= []).push({ id, sourceInstanceId: source.id, amount: op.amount, role: op.role, sideSeat: op.sideSeat, ...(this.ongoingActionId(source)?{cardActionId:this.ongoingActionId(source),turn:this.state.turn}:{}) });
          this.recordBenefit({ kind: "conflictStrength", ruleEffectId: id, targetConflictId: conflict.id, seatId: actor, amount: op.amount });
        }
        continue;
      }
      if (op.op === "damagePerActorTension") {
        const target = this.state.instances[targets[0]], race = this.race(target);
        this.applyOps(actor, source, [{ op: "dealDamage", amount: this.state.tensions[tensionKey(seat.race, race!)] ?? 2, attack: false }], targets); continue;
      }
      if(op.op==="boostRaceCharacters"){
        for(const target of Object.values(this.state.instances))if(this.inPlay(target) && this.def(target).primaryType==="character" && this.race(target)===op.race && (!op.excludeTrait || !hasCharacterTrait(target,this.def(target),op.excludeTrait,this.state,this.deps.catalog)))for(const ability of op.abilities)this.applyOps(actor,source,[{op:"continuousAbility",ability,amount:op.amount,until:"endOfTurn"}],[target.id]);
        continue;
      }
      if (op.op === "boostAllFleetsPerAmbassadorDestiny") {
        const ambassador = this.ambassadorCard(seat), amount = ambassador ? this.markTotal(ambassador, "destiny") : 0;
        if (amount > 0) for (const target of Object.values(this.state.instances)) if (this.inPlay(target) && this.def(target).primaryType === "fleet") this.applyOps(actor, source, [{ op: "continuousAbility", ability: "military", amount, until: "endOfTurn" }], [target.id]);
        continue;
      }

      if (op.op === "convertMark") {
        const target = this.state.instances[targets[0]], amount = Math.min(op.amount, this.markTotal(target, op.from));
        if (amount > 0 && (!this.markGainAllowed(target, op.to) || !this.markCompatible(faction(this.state, target.controllerSeat), op.to))) throw new Error("That converted mark is not compatible.");
        this.applyOps(actor, source, [{ op: "purgeMark", mark: op.from, amount }], [target.id]);
        target.marks[op.to] = (target.marks[op.to] ?? 0) + amount;
        this.recordBenefit({ kind: "markGrant", amount, mark: op.to, seatId: target.controllerSeat, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration }); continue;
      }
      if (op.op === "raceDrink") {
        const target = this.state.instances[targets[0]], race = this.race(target);
        if (race === op.boostRace) this.boostCharacterAbilities(actor, source, target, 1);
        else if (race === op.damageRace) this.applyOps(actor, source, [{ op: "dealDamage", amount: 1, attack: false }], [target.id]);
        else if (race === "Human") this.applyOps(actor, source, [{ op: "grantAttackDamageResist", amount: 1, until: "endOfTurn" }], [target.id]);
        else if (race === "Minbari") this.applyOps(actor, source, [{ op: "temporaryMark", mark: "strife", amount: 1 }], [target.id]);
        else if (race === "Non-Aligned" && !hasCharacterTrait(target, this.def(target), "Pak'ma'ra",this.state,this.deps.catalog)) this.applyOps(actor, source, [{ op: "forceApplyInfluence", basis: "fixed", amount: 1 }], [target.id]);
        continue;
      }
      if (op.op === "boostCharactersPerDestiny") {
        const recipients = Object.values(this.state.instances).filter(target => this.inPlay(target) && this.def(target).primaryType === "character").map(target => ({ target, marks: this.markTotal(target, "destiny") }));
        for (const { target, marks } of recipients) if (marks > 0) this.boostCharacterAbilities(actor, source, target, marks === 1 ? 3 : 5);
        continue;
      }
      if (op.op === "grantChaosPerTargetMarks") {
        const target = this.state.instances[targets[0]], amount = op.base + this.markTotal(target, op.mark); target.chaos += amount;
        this.recordBenefit({ kind: "chaos", amount, seatId: target.controllerSeat, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration }); continue;
      }
      if(op.op==="grantChaosPerRaceInfluence"){
        const members=activeFactions(this.state).filter(entry=>entry.race===op.race);
        const total=members.reduce((sum,entry)=>sum+effectiveInfluenceRating(this.state,entry,this.deps.catalog),0);
        this.applyOps(actor,source,[{op:"grantChaos",amount:members.length?Math.floor(total/(members.length*op.per)):0}],[source.id]);continue;
      }
      if(op.op==="oppositionPerInitiatorMarks"){
        const conflict=this.state.conflicts.find(entry=>entry.id===targets[0] && entry.status==="initiated" && !entry.multiSide);
        if(!conflict)throw new Error("Choose an opposable conflict.");
        this.applyOps(actor,source,[{op:"conflictStrength",role:"oppose",amount:this.factionMarkTotal(faction(this.state,conflict.initiatorSeat),op.mark)}],[conflict.id]);continue;
      }
      if(op.op==="withdrawParticipation"){
        const target=this.state.instances[targets[0]];
        if(!target || target.controllerSeat!==actor || this.def(target).primaryType!=="character" || !this.inPlay(target))throw new Error("Choose an owned character in play.");
        const withdrawnCommitments=this.state.conflicts.filter(conflict=>conflict.status==="initiated").flatMap(conflict=>conflict.commitments.filter(entry=>entry.instanceId===target.id).map(entry=>({conflictId:conflict.id,entry:structuredClone(entry)})));
        this.recordBenefit({kind:"participationWithdrawal",seatId:actor,amount:withdrawnCommitments.length,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration,withdrawnCommitments,effectTurn:this.state.turn});
        for(const conflict of this.state.conflicts)if(conflict.status==="initiated")conflict.commitments=conflict.commitments.filter(entry=>entry.instanceId!==target.id);
        if(!target.rotated){this.markRotated(target);this.recordBenefit({kind:"forcedRotation",seatId:actor,amount:1,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration,effectSequence:target.rotationSequence,effectTurn:this.state.turn});}
        continue;
      }
      if(op.op==="blockTargetConflictParticipation" || op.op==="suppressOppositionAtResolution" || op.op==="banParticipationAbilityNextAction"){
        const target=op.op==="banParticipationAbilityNextAction"?undefined:this.state.instances[targets[0]];
        const conflictId=op.op==="banParticipationAbilityNextAction"?targets[0]:op.op==="blockTargetConflictParticipation"?targets[1]:undefined;
        const id="participation-effect-"+this.state.nextSerial++;
        (this.state.participationEffects??=[]).push({id,kind:op.op==="blockTargetConflictParticipation"?"block-entry":op.op==="suppressOppositionAtResolution"?"suppress-opposition":"ban-ability",turn:this.state.turn,sourceSeat:actor,targetId:target?.id,generation:target?.entryGeneration,conflictId,ability:op.op==="banParticipationAbilityNextAction"?op.ability:undefined,active:op.op!=="banParticipationAbilityNextAction",actionId:this.ongoingActionId(source)});
        this.recordBenefit({kind:"participationEffect",seatId:actor,amount:1,ruleEffectId:id});continue;
      }
      if (op.op === "conflictPolicy") {
        const conflictId = (op.kind === "exclude-neutral" || op.kind === "insufficient-support" || op.kind === "dangerous-game") ? targets[0] : undefined;
        if (conflictId && !this.state.conflicts.some(conflict => conflict.id === conflictId && conflict.status === "initiated")) throw new Error("Choose an active conflict.");
        const id = "conflict-policy-" + this.state.nextSerial++;
        (this.state.conflictPolicies ??= []).push({ id, sourceId: source.id, kind: op.kind, startTurn: this.state.turn, endTurn: this.state.turn + (op.throughNextTurn ? 1 : 0), seatId: actor, conflictId });
        this.recordBenefit({ kind: "conflictPolicy", ruleEffectId: id, seatId: actor, amount: 1 }); continue;
      }
      if (op.op === "turnRule") {
        const id = "turn-rule-" + this.state.nextSerial++, turn = this.state.turn + (op.nextTurn ? 1 : 0);
        (this.state.turnRules ??= []).push({ id, kind: op.kind, sourceId: source.id, cardActionId: op.kind==="ignore-player-power" ? undefined : this.ongoingActionId(source), actorSeat:op.kind==="ignore-player-power"?actor:undefined,targetSeat:op.kind==="ignore-player-power"?this.targetSeat(targets,actor):undefined, startTurn: turn, endTurn: turn, race: op.kind === "avert-tension" ? op.race ?? seat.race : undefined, fromRace: op.fromRace, passedSeats: [] });
        this.recordBenefit({ kind: "turnRule", ruleEffectId: id, seatId: actor, amount: 1 }); continue;
      }

      if (op.op === "protectFleetLeader") {
        const target=this.state.instances[targets[0]];
        if(!target || !this.grantActionEffect(source,target,"protectLeader",1))throw new Error("Leader protection needs an accepted source action.");
      } else if (op.op === "grantActionAttackResistance") {
        const target=this.state.instances[targets[0]];
        if(!target || !this.grantActionEffect(source,target,"resistance",op.amount)) throw new Error("Resistance requires an accepted source action and target.");
      } else if (op.op === "readyAction") {
        this.beginReadyAction(actor, source, this.state.instances[targets[0]], op.spec);
      } else if (op.op === "grantAbilityConversion") {
        for (const id of targets) {
          const target = this.state.instances[id];
          if (target && this.inPlay(target) && this.def(target).primaryType === "character")
            (target.abilityConversions ??= []).push({ ...op.conversion, untilTurn: this.state.turn, ...(this.ongoingActionId(source) ? {cardActionId:this.ongoingActionId(source)} : {}) });
        }
      } else if (op.op === "bankSponsorshipDiscount") {
        if (op.trait || op.race) (seat.typedSponsorshipDiscounts ??= []).push({ amount: op.amount, trait: op.trait, race:op.race, turn: this.state.turn });
        else seat.bankedSponsorshipDiscount=(seat.bankedSponsorshipDiscount ?? 0)+op.amount;
      } else if (op.op === "addConstructionToken") {
        source.constructionTokens = (source.constructionTokens ?? 0) + 1;
        this.log("public", `${this.def(source).name} has ${source.constructionTokens} construction tokens.`);
      } else if (op.op === "loseBabylonInfluence") {
        const actual=Math.min(this.state.babylon5Influence,op.amount);
        this.state.babylon5Influence-=actual;
        this.recordBenefit({kind:"babylonInfluence",seatId:actor,amount:-actual});
      } else if (op.op === "addMarksPerOutcomeMargin") {
        const conflict=this.state.conflicts.find(entry=>entry.id===this.conflictRewardContextId);
        if (!conflict) throw new Error("Outcome marks need a resolving conflict.");
        const amount=op.base+Math.floor(Math.abs(conflict.support-conflict.opposition)/op.per);
        this.applyOps(actor,source,[{op:"addMark",mark:op.mark,amount}],targets);
      } else if (op.op === "neutralizeWithSevereFromMarks") {
        const target=this.state.instances[targets[0]];
        const amount=this.factionMarkTotal(seat,op.actorMark)+this.markTotal(target,op.targetMark);
        this.applyOps(actor,source,[{op:"neutralizeTarget"},{op:"dealSevereDamage",amount}],[target.id]);
      } else if (op.op === "gainInfluenceOtherFactionsOfTargetRace") {
        const victim=this.targetSeat(targets,actor), race=faction(this.state,victim).race;
        for (const recipient of activeFactions(this.state)) if (recipient.seatId!==victim && recipient.race===race) this.gainFromSource(source,recipient,op.amount);
      } else if (op.op === "gainInfluence") {
        this.gainFromSource(source,seat,op.amount);
      } else if (op.op === "loseInfluence") {
        const victim = targets[0] ? this.targetSeat(targets, actor) : actor;
        const recipient=faction(this.state,victim), appliedBefore=recipient.appliedInfluence;
        const actual = loseInfluence(recipient, op.amount, 3);
        if (actual > 0) {
          this.recordBenefit({ kind: "loseInfluence", seatId: victim, amount: actual, ordinaryApplied:appliedBefore-recipient.appliedInfluence });
        }
      } else if (op.op === "transferInfluence") {
        if (this.activeTurnRules("block-transfers").length) continue;
        const targetSeat = targets[0] ? this.state.instances[targets[0]]?.controllerSeat : this.turnOrder().find((id) => id !== actor);
        if (!targetSeat) throw new Error("Choose a faction that can receive influence.");
        const appliedBefore=seat.appliedInfluence,recipient=faction(this.state,targetSeat),ratingBefore=recipient.influenceRating,operationStart=this.state.operations.length;
        const error = transferInfluence(seat, recipient, op.amount, this.conflictRewardContextId ? { state: this.state, conflictId: this.conflictRewardContextId } : undefined);
        if (error) throw new Error(error);
        if(this.def(source).primaryType==="event"){
          const previous=this.recordingEventEffects;this.recordingEventEffects=true;
          try{this.recordBenefit({kind:"loseInfluence",seatId:actor,amount:op.amount,ordinaryApplied:appliedBefore-seat.appliedInfluence});const gains=this.state.operations.slice(operationStart).filter(entry=>entry.kind==="gainInfluence" && entry.seatId===targetSeat);for(const gain of gains){gain.sourceInstanceId=source.id;gain.effectTurn=this.state.turn;}if(!gains.length && recipient.influenceRating>ratingBefore)this.recordBenefit({kind:"gainInfluence",seatId:targetSeat,amount:recipient.influenceRating-ratingBefore,sourceInstanceId:source.id,effectTurn:this.state.turn});}finally{this.recordingEventEffects=previous;}
        }
      } else if (op.op === "transferInfluenceFromTarget") {
        if (this.activeTurnRules("block-transfers").length) continue;
        const fromSeat = this.targetSeat(targets, actor);
        const from=faction(this.state,fromSeat),appliedBefore=from.appliedInfluence,ratingBefore=seat.influenceRating,operationStart=this.state.operations.length;
        const error = transferInfluence(from, seat, op.amount, this.conflictRewardContextId ? { state: this.state, conflictId: this.conflictRewardContextId } : undefined);
        if (error) throw new Error(error);
        if(this.def(source).primaryType==="event"){
          const previous=this.recordingEventEffects;this.recordingEventEffects=true;
          try{this.recordBenefit({kind:"loseInfluence",seatId:fromSeat,amount:op.amount,ordinaryApplied:appliedBefore-from.appliedInfluence});const gains=this.state.operations.slice(operationStart).filter(entry=>entry.kind==="gainInfluence" && entry.seatId===actor);for(const gain of gains){gain.sourceInstanceId=source.id;gain.effectTurn=this.state.turn;}if(!gains.length && seat.influenceRating>ratingBefore)this.recordBenefit({kind:"gainInfluence",seatId:actor,amount:seat.influenceRating-ratingBefore,sourceInstanceId:source.id,effectTurn:this.state.turn});}finally{this.recordingEventEffects=previous;}
        }
        this.log("public", `${this.name(fromSeat)} transfers ${op.amount} influence to ${this.name(actor)}.`);
      } else if (op.op === "loseInfluenceExceptActor") {
        for (const entry of activeFactions(this.state)) {
          if (entry.seatId === actor) continue;
          const actual = loseInfluence(entry, op.amount, 3);
          if (actual > 0) {
            this.recordBenefit({ kind: "loseInfluence", seatId: entry.seatId, amount: actual });
          }
        }
      } else if (op.op === "discardHandTypeOrShow") {
        this.beginTypedHandDiscard(actor, source.id, this.targetSeat(targets, actor), op.cardType, op.amount);
      } else if (op.op === "dealDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Damage needs a target.");
        const applied = target.neutralized ? 0 : op.attack ? this.ignoreFirstAttackPoints(target,this.resist(target, op.amount)) : op.amount;
        const damageBefore = target.normalDamage;
        this.addNormalDamage(target, applied);
        this.recordBenefit({ kind: "damage", seatId: target.controllerSeat, amount: target.normalDamage - damageBefore, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration });
        this.checkNeutralization(target);
      } else if (op.op === "damagePerTargetDoomAndLostAftermath") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        const lost = Object.values(this.state.instances).filter(card => card.attachedTo === target.id && this.inPlay(card) && this.def(card).primaryType === "aftermath" && this.def(card).subtypes.some(type => type.toLowerCase().includes("lost"))).length;
        this.damage(target, this.markTotal(target, "doom") + lost, false,this.damageSourceId,true);
      } else if (op.op === "halveTargetAbilities") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose an ambassador.");
        // R1 glossary Double, etc.: sequential instantaneous changes, rounded up.
        const reductions = ABILITIES.map(ability => ({ ability, amount: -Math.floor(currentAbility(this.state, target, this.def(target), ability, this.deps.catalog) / 2) }));
        for (const reduction of reductions) this.applyOps(actor, source, [{ op: "continuousAbility", ...reduction, until: "endOfTurn", createsPsi: reduction.ability === "psi" }], [target.id]);
        this.checkNeutralization(target);
      } else if (op.op === "dealDamageEqualToWinMargin") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Damage needs a target.");
        const conflict =
          this.state.conflicts.find((entry) => entry.id === this.conflictRewardContextId) ??
          this.currentResolving() ??
          this.state.conflicts.find((entry) => entry.status === "resolved");
        const margin = Math.max(0, (conflict?.support ?? 0) - (conflict?.opposition ?? 0));
        if (margin > 0) this.damage(target, margin, op.attack ?? false,this.damageSourceId,true);
      } else if (op.op === "returnConflictTargetToOwnerDeck") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("That conflict has no target.");
        const ownerSeat = target.ownerSeat;
        this.moveZone(target, "deck");
        target.faceDown = true;
        target.attachedTo = null;
        target.controllerSeat = ownerSeat;
        const order = [...(this.state.deckOrder[ownerSeat] ?? []), target.id];
        this.state.deckOrder[ownerSeat] = makeRng(this.state).shuffle(order, `return-to-deck:${ownerSeat}:${target.id}`);
        this.log("public", `${this.def(target).name} is shuffled into ${this.name(ownerSeat)}'s deck.`);
      } else if (op.op === "grantDoomEqualToConspiracyOnTargetFactionCharacters") {
        const targetSeatId = this.targetSeat(targets, actor);
        for (const card of Object.values(this.state.instances)) {
          if (card.controllerSeat !== targetSeatId) continue;
          if (card.zone !== "support" && card.zone !== "innerCircle") continue;
          if (this.def(card).primaryType !== "character") continue;
          const conspiracy = this.markTotal(card, "conspiracy");
          if (conspiracy <= 0) continue;
          if (!this.markCompatible(faction(this.state, targetSeatId), "doom")) continue;
          card.marks.doom = (card.marks.doom ?? 0) + conspiracy;
        }
        this.log("public", `${this.name(targetSeatId)}'s characters gain Doom equal to their Conspiracy Marks.`);
      } else if (op.op === "blankConflictTargetExtendedByMargin") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Blank needs a target.");
        if (this.behavior(target)?.character?.cannotBeBlanked) {
          this.log("public", `${this.def(target).name} cannot be blanked.`);
          continue;
        }
        const conflict =
          this.state.conflicts.find((entry) => entry.id === this.conflictRewardContextId) ??
          this.currentResolving() ??
          this.state.conflicts.find((entry) => entry.status === "resolved");
        const margin = Math.max(0, (conflict?.support ?? 0) - (conflict?.opposition ?? 0));
        const extraTurns = Math.floor(margin / op.perMargin);
        target.suppressed = true;
        target.suppressedUntilTurn = this.state.turn + extraTurns;
        this.reconcileAttachedMarkPurges();
        this.log(
          "public",
          `${this.def(target).name} is blanked through the end of turn ${target.suppressedUntilTurn}.`,
        );
      } else if (op.op === "revealHiddenAgendasExceptActor") {
        for (const card of Object.values(this.state.instances)) {
          if (card.zone !== "agenda" || !card.faceDown) continue;
          if (card.controllerSeat === actor) continue;
          const agenda = this.behavior(card)?.agenda;
          if (!agenda) continue;
          card.faceDown = false;
          if (agenda.onReveal) {
            this.applyOps(card.controllerSeat, card, agenda.onReveal, []);
          }
          this.log("public", `${this.def(card).name} is revealed.`);
        }
      } else if (op.op === "takeConflictTargetFromDiscardToSupportIfMarginGeCost") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || target.zone !== "discard") throw new Error("Choose a character in discard.");
        const conflict =
          this.state.conflicts.find((entry) => entry.id === this.conflictRewardContextId) ??
          this.currentResolving() ??
          this.state.conflicts.find((entry) => entry.status === "resolved");
        const margin = Math.max(0, (conflict?.support ?? 0) - (conflict?.opposition ?? 0));
        const cost = this.def(target).printedCost ?? 0;
        if (margin < cost) {
          this.log(
            "public",
            `${this.def(target).name} stays in discard (margin ${margin} < cost ${cost}).`,
          );
          continue;
        }
        this.moveZone(target, "support");
        target.faceDown = false;
        target.controllerSeat = actor;
        target.rotated = false;
        target.neutralized = false;
        target.neutralizedAtTurn = null;
        target.normalDamage = 0;
        target.severeDamage = 0;
        target.lastEntryMethod = "putIntoPlay";
        this.log("public", `${this.name(actor)} brings ${this.def(target).name} into support.`);
      } else if (op.op === "garrisonDuty") {
        const target = this.state.instances[targets[0]];
        this.markNeutralized(target); this.neutralizeFleetLeaders(target);
        const before = seat.unrest; seat.unrest = clampTension(seat.unrest - 1);
        this.recordUnrestChange(actor, seat.unrest - before);
        this.recordBenefit({ kind: "garrisonDuty", seatId: actor, amount: seat.unrest - before,
          targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, effectSequence: target.neutralizedAtSequence });
      } else if (op.op === "rotateSpecies") {
        const species = targets[0]?.replace(/^species:/, "");
        if (!this.nonAlignedSpecies().includes(species)) throw new Error("Choose a Non-Aligned species.");
        const recipients = Object.values(this.state.instances).filter(target=>this.inPlay(target) && this.isSpeciesMember(target,species));
        for (const target of recipients) {
          if (target.rotated || target.neutralized || !this.canRotateCard(target,actor)) continue;
          this.rotateCard(target,actor);
          this.recordBenefit({kind:"forcedRotation",seatId:target.controllerSeat,amount:1,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration,effectSequence:target.rotationSequence,effectTurn:this.state.turn});
        }
      } else if (op.op === "setCurrentAbility") {
        const target = this.state.instances[targets[0]];
        const ignoresDamage = target.ignoreNormalDamageUntilEot || actionGrantAmount(this.state,target,"ignoreDamage") > 0 || (!this.hostTextBlanked(target) && this.behavior(target)?.character?.ignoresDamageAbilityReduction);
        const amount = op.value + (ignoresDamage ? 0 : target.normalDamage) - preDamageAbility(this.state,target,this.def(target),op.ability,this.deps.catalog);
        this.applyOps(actor,source,[{op:"continuousAbility",ability:op.ability,amount,until:"endOfTurn",afterModifiers:true,requiresExistingPsi:true}],[target.id]);
      } else if (op.op === "snapshotAbilityPenalty") {
        const target = this.state.instances[targets[0]];
        // R2 22/23 Dec 1999: fixed at activation, noncumulative on one recipient.
        if (target.continuous.some(mod=>mod.family===op.family && mod.until==="endOfTurn" && actionActive(this.state,mod.cardActionId))) continue;
        const amounts = op.abilities.map(ability=>({ability,amount:-currentAbility(this.state,source,this.def(source),ability,this.deps.catalog)}));
        for (const {ability,amount} of amounts) this.applyOps(actor,source,[{op:"continuousAbility",ability,amount,until:"endOfTurn",afterModifiers:true,family:op.family}],[target.id]);
        this.checkNeutralization(target);
      } else if (op.op === "rotateTargetIfReady") {
        const target = this.state.instances[targets[0]];
        if (target && !target.rotated && !target.neutralized && this.canRotateCard(target, actor)) {
          this.rotateCard(target, actor);
          if(op.record)this.recordBenefit({kind:"forcedRotation",seatId:target.controllerSeat,amount:1,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration,effectSequence:target.rotationSequence,effectTurn:this.state.turn});
        }
      } else if (op.op === "boostConflictParticipantCharacters") {
        const conflict = this.state.conflicts.find(value => value.id === targets[0]);
        if (!conflict) throw new Error("Choose a conflict.");
        const ids = [...new Set(conflict.commitments.filter(value => value.role === op.role).map(value => value.instanceId))];
        for (const id of ids) {
          const target = this.state.instances[id];
          if (!target || !this.inPlay(target) || this.def(target).primaryType !== "character") continue;
          this.applyOps(actor, source, [{ op: "continuousAbility", ability: op.ability, amount: op.amount, until: "endOfTurn" }], [id]);
        }
      } else if(op.op==="contextualAttackMark") {
        const host=this.state.instances[targets[0]];if(!host || !this.inPlay(host) || this.def(host).primaryType!=="character")throw new Error("Choose an in-play character.");
        const id=`attack-mark-${this.state.nextSerial++}`;
        source.chosenAttackTargetLabel=op.attacking.kind==="seat" ? this.name(op.attacking.seatId) : this.def(this.state.instances[op.attacking.entry.id]).name;
        addContextualMark(host,{id,mark:"strife",amount:1,source:{id:source.id,generation:source.entryGeneration},attacking:op.attacking});
        this.recordBenefit({kind:"contextualMarkGrant",seatId:host.controllerSeat,amount:1,mark:"strife",targetInstanceId:host.id,targetEntryGeneration:host.entryGeneration,sourceInstanceId:source.id,combatRestrictionId:id});
      } else if (op.op === "conflictParticipationMark") {
        const conflict=this.state.conflicts.find(c=>c.id===targets[0] && c.status==="initiated");
        if(!conflict)throw new Error("Choose a current conflict.");
        const id=`conflict-mark-${this.state.nextSerial++}`;
        (conflict.participationMarkGrants??=[]).push({id,mark:op.mark,amount:op.amount});
        for(const host of Object.values(this.state.instances))if(this.inPlay(host) && this.def(host).primaryType==="character")addContextualMark(host,{id,mark:op.mark,amount:op.amount,participatingIn:conflict.id});
        this.recordBenefit({kind:"conflictParticipationMark",seatId:actor,amount:op.amount,mark:op.mark,targetConflictId:conflict.id,combatRestrictionId:id});
      } else if (op.op === "temporaryMark") {
        const target = this.state.instances[targets[0]];
        if (!this.markGainAllowed(target, op.mark)) continue;
        const id = `temporary-mark-${this.state.nextSerial++}`;
        (target.temporaryMarkGrants ??= []).push({ id, mark: op.mark, amount: op.amount, turn: this.state.turn });
        this.recordBenefit({ kind: "temporaryMarkGrant", seatId: target.controllerSeat, amount: op.amount, mark: op.mark,
          targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, combatRestrictionId: id });
      } else if (op.op === "repeatAmbassadorShadowVorlonMarks") {
        const recipients = activeFactions(this.state).flatMap(seat => {
          const ambassador = this.ambassadorCard(seat);
          return ambassador ? [ambassador] : [];
        });
        const grants = recipients.flatMap(host => (["shadow", "vorlon"] as const).filter(mark => this.markTotal(host, mark) > 0).map(mark => ({ host, mark })));
        for (const { host, mark } of grants) this.applyOps(host.controllerSeat, source, [{ op: "addMark", mark, amount: 1 }], [host.id]);
      } else if (op.op === "discardConflictCard") {
        const conflict = this.state.conflicts.find(value => value.id === targets[0])!;
        const card = this.state.instances[conflict.cardInstanceId!];
        this.recordBenefit({ kind: "conflictDiscard", seatId: actor, amount: 1, targetInstanceId: card.id,
          targetEntryGeneration: card.entryGeneration, discardedConflict: { id: conflict.id, status: conflict.status, zone: card.zone, faceDown: card.faceDown } });
        conflict.status = "canceled"; conflict.won = null; this.moveZone(card, "discard"); card.faceDown = false;
      } else if (op.op === "addMark") {
        const host = op.toActorAmbassador
          ? this.ambassadorCard(seat)
          : targets[0]
            ? this.state.instances[targets[0]]
            : this.ambassadorCard(seat);
        if (!host) throw new Error("There is no mark recipient.");
        if (!this.markCompatible(faction(this.state, host.controllerSeat), op.mark) || !this.markGainAllowed(host, op.mark)) {
          this.log("public", "The mark grant fails.");
          continue;
        }
        host.marks[op.mark] = (host.marks[op.mark] ?? 0) + op.amount;
        if (op.ongoing) this.state.grantLinks.push({ sourceInstanceId: source.id, mark: op.mark, amount: op.amount, recipientSeat: host.controllerSeat });
        this.recordBenefit({
          kind: "markGrant",
          targetEntryGeneration: host.entryGeneration,
          seatId: host.controllerSeat,
          amount: op.amount,
          mark: op.mark,
          targetInstanceId: host.id,
          sourceInstanceId: source.id,
        });
      } else if (op.op === "forceApplyInfluence") {
        const recipient = faction(this.state, this.targetSeat(targets, actor));
        const requested = op.basis === "fixed" ? op.amount : op.basis === "twiceUnrest" ? 2 * recipient.unrest : Math.floor(this.hand(recipient.seatId).filter(card => card.id !== source.id).length / 3);
        const amount = Math.min(Math.max(0, spendable(recipient)), requested);
        const ordinaryBefore = recipient.appliedInfluence, temporaryBefore = recipient.temporaryInfluence;
        const error = applyInfluence(recipient, amount); if (error) throw new Error(error);
        this.recordBenefit({ kind: "forcedApplication", seatId: recipient.seatId, amount, ordinaryApplied: recipient.appliedInfluence - ordinaryBefore, temporaryApplied: temporaryBefore - recipient.temporaryInfluence, effectTurn: this.state.turn });
      } else if (op.op === "damageCharactersWithTrait") {
        const recipients = Object.values(this.state.instances).filter(target => this.inPlay(target) && this.def(target).primaryType === "character" && this.effectiveBoldTraits(target).some(trait => trait.toLowerCase().includes(op.trait.toLowerCase())) && !target.suppressedBoldTraits.some(trait => trait.toLowerCase().includes(op.trait.toLowerCase())));
        for (const target of recipients) {
          if (target.neutralized) continue;
          const before=target.normalDamage;this.addNormalDamage(target, op.amount);
          this.recordBenefit({ kind: "damage", seatId: target.controllerSeat, amount: target.normalDamage-before, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration });
        }
        for (const target of recipients) this.checkNeutralization(target);
      } else if (op.op === "suppressTextUntilEot") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || !this.inPlay(target) || (!op.anyCard && this.def(target).primaryType !== "enhancement" && !this.behavior(target)?.enhancement)) throw new Error("Choose a matching card in play.");
        if (cardIrrevocable(this.state,target,this.deps.catalog) || this.behavior(target)?.character?.cannotBeBlanked) {
          if (!op.anyCard) throw new Error("That enhancement cannot be negated.");
          this.log("public", `${this.def(target).name} cannot be blanked.`); continue;
        }
        const id = `text-suppression-${this.state.nextSerial++}`;
        target.textSuppressions = [...(target.textSuppressions ?? []), { id, sourceId: source.id, turn: this.state.turn, generation: target.entryGeneration, cardActionId: this.ongoingActionId(source) }];
        this.reconcileAttachedMarkPurges();
        this.recordBenefit({ kind: "textSuppression", seatId: target.controllerSeat, amount: 1, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, combatRestrictionId: id });
        const host = target.attachedTo ? this.state.instances[target.attachedTo] : undefined; if (host && this.inPlay(host)) this.checkNeutralization(host);
      } else if (op.op === "purgeOneOfEachRepeatedMark") {
        const target = this.state.instances[targets[0] ?? ""]; if (!target || !this.inPlay(target) || this.def(target).primaryType !== "character") throw new Error("Choose an in-play character.");
        const marks: MarkName[] = ["destiny", "doom", "conspiracy", "strife", "shadow", "vorlon"];
        const repeated = marks.filter(mark => this.markTotal(target, mark) >= 2 && !this.purgeMarkBlocked(mark));
        for (const mark of repeated) this.applyOps(actor, source, [{ op: "purgeMark", mark, amount: 1 }], [target.id]);
      } else if (op.op === "discardTargetAgenda") {
        const targetSeatId = this.targetSeat(targets, actor);
        const agenda = controlled(this.state, targetSeatId, "agenda")[0];
        if (!agenda) throw new Error("That faction has no agenda.");
        if (op.requireNonMajor && this.behavior(agenda)?.agenda?.major) {
          throw new Error("That agenda is major.");
        }
        this.removeInstance(agenda, "discard");
        this.log("public", `${this.name(targetSeatId)}'s agenda is discarded.`);
      } else if (op.op === "purgeMark") {
        if (this.purgeMarkBlocked(op.mark)) {
          throw new Error(`${op.mark} marks cannot be purged while Ulkesh Kosh is in play.`);
        }
        const host = this.state.instances[targets[0] ?? ""];
        if (host) {
          const before = host.marks[op.mark] ?? 0;
          const removed = Math.min(before, op.amount);
          host.marks[op.mark] = before - removed;
          const printed = this.behavior(host)?.symbolicMarks || this.behavior(host)?.group?.entryCharacterMarks ? 0 : Math.max(0, (this.def(host).printedMarks[op.mark] ?? 0) - (host.purgedPrintedMarks?.[op.mark] ?? 0));
          const removedPrinted = Math.min(printed, Math.max(0, op.amount - removed));
          if (removedPrinted > 0) host.purgedPrintedMarks = { ...host.purgedPrintedMarks, [op.mark]: (host.purgedPrintedMarks?.[op.mark] ?? 0) + removedPrinted };
          const remaining = Math.max(0, op.amount - removed - removedPrinted);
          const removedAttached = Math.min(remaining, this.attachedMarkTotal(host, op.mark));
          const contextualPurges = purgeContextualMarks(this.state, host, op.mark, remaining - removedAttached, source => !this.hostTextBlanked(source), this.deps.catalog);
          for (const delta of contextualPurges) this.recordBenefit({ kind: "contextualMarkPurge", seatId: host.controllerSeat, amount: delta.amount, mark: op.mark, targetInstanceId: host.id, targetEntryGeneration: host.entryGeneration, combatRestrictionId: delta.id });
          if (removedAttached) host.purgedAttachedMarks = { ...host.purgedAttachedMarks, [op.mark]: (host.purgedAttachedMarks?.[op.mark] ?? 0) + removedAttached };
          if (removedAttached) this.recordBenefit({ kind: "attachedMarkPurge", seatId: host.controllerSeat, amount: removedAttached, mark: op.mark, targetInstanceId: host.id, targetEntryGeneration: host.entryGeneration });
          this.recordBenefit({ kind: "markGrant", targetEntryGeneration: host.entryGeneration, seatId: host.controllerSeat, amount: -removed - removedPrinted,
            mark: op.mark, targetInstanceId: host.id, sourceInstanceId: source.id });
        }
      } else if (op.op === "continuousAbility") {
        const target = this.state.instances[targets[0] ?? ""] ?? source;
        const definition = this.def(target);
        if (op.ability === "psi" && (definition.printedAbilities.psi ?? 0) <= 0 && !op.createsPsi && !(op.requiresExistingPsi && preDamageAbility(this.state, target, definition, "psi", this.deps.catalog) > 0)) {
          this.log("public", "A generic bonus does not create Psi.");
          continue;
        }
        if (op.amount > 0 && this.hostBlocksAbilityIncreases(target)) {
          this.log("public", `${this.def(target).name}'s abilities cannot be increased (Nowhere But Down).`);
          continue;
        }
        target.continuous.push({
          cardActionId: this.ongoingActionId(source),
          ability: op.ability,
          amount: op.amount,
          afterModifiers: op.afterModifiers,
          family: op.family,
          until: op.until,
          sourceId: source.id,
          createsPsi: Boolean(op.createsPsi),
          requiresExistingPsi: op.requiresExistingPsi,
          perMark: op.perMark,
          perMarkAmount: op.perMarkAmount,
        });
        this.recordBenefit({
          kind: "continuousAbility",
          afterModifiers: op.afterModifiers,
          effectTurn: this.state.turn,
          targetEntryGeneration: target.entryGeneration,
          seatId: target.controllerSeat,
          amount: op.amount,
          ability: op.ability,
          targetInstanceId: target.id,
          sourceInstanceId: source.id,
          until: op.until,
          createsPsi: Boolean(op.createsPsi),
        });
      } else if (op.op === "printedAbility") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a target card.");
        if (op.amount > 0 && this.hostBlocksAbilityIncreases(target)) {
          this.log("public", `${this.def(target).name}'s abilities cannot be increased (Nowhere But Down).`);
          continue;
        }
        const definition = this.def(target);
        const before = (definition.printedAbilities[op.ability] ?? 0) + (target.printedDelta[op.ability] ?? 0);
        const intended = before + op.amount;
        const after = op.floor !== undefined ? Math.max(op.floor, intended) : intended;
        const actual = after - before;
        if (actual !== 0) {
          target.printedDelta[op.ability] = (target.printedDelta[op.ability] ?? 0) + actual;
          this.recordBenefit({
            kind: "printedAbility",
            ...(op.until==="endOfTurn"?{effectTurn:this.state.turn,targetEntryGeneration:target.entryGeneration}:{}),
            seatId: target.controllerSeat,
            amount: actual,
            ability: op.ability,
            targetInstanceId: target.id,
            sourceInstanceId: source.id,
          });
        }
      } else if (op.op === "printedAllAbilitiesPerTargetMarks") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a target card.");
        const marks = this.markTotal(target, op.mark);
        if (marks > 0) {
          const definition = this.def(target);
          const drop = marks * op.amountPer;
          for (const ability of ABILITIES) {
            const before = (definition.printedAbilities[ability] ?? 0) + (target.printedDelta[ability] ?? 0);
            if (before <= 0) continue;
            const after = Math.max(op.floor, before - drop);
            const actual = after - before;
            if (actual !== 0) {
              target.printedDelta[ability] = (target.printedDelta[ability] ?? 0) + actual;
              this.recordBenefit({
                kind: "printedAbility",
                seatId: target.controllerSeat,
                amount: actual,
                ability,
                targetInstanceId: target.id,
                sourceInstanceId: source.id,
              });
            }
          }
        }
      } else if (op.op === "purgeAllMarksFromTarget") {
        if (this.purgeMarkBlocked(op.mark)) {
          throw new Error(`${op.mark} marks cannot be purged while Ulkesh Kosh is in play.`);
        }
        const host = this.state.instances[targets[0] ?? ""];
        if (host) this.applyOps(actor, source, [{ op: "purgeMark", mark: op.mark, amount: this.markTotal(host, op.mark) }], [host.id]);
      } else if (op.op === "adjustUnrestPerFactionMarks") {
        const marksSeatId = op.marksWho === "target" ? this.targetSeat(targets, actor) : actor;
        const unrestSeatId = (op.who ?? "target") === "target" ? this.targetSeat(targets, actor) : actor;
        const total = this.factionMarkTotal(faction(this.state, marksSeatId), op.mark);
        const amount = Math.floor(total / op.divisor);
        if (amount !== 0) {
          const entry = faction(this.state, unrestSeatId);
          const before = entry.unrest;
          entry.unrest = clampTension(entry.unrest + amount);
          this.recordUnrestChange(unrestSeatId, entry.unrest - before);
        }
      } else if (op.op === "skipNextReady") {
        const target = this.state.instances[targets[0] ?? ""]; if (!target || !this.inPlay(target)) throw new Error("Choose a live ready-skip recipient.");
        const id = `ready-skip-${this.state.nextSerial++}`, turn = this.state.turn + 1;
        (target.readySkips ??= []).push({ id, turn, generation: target.entryGeneration });
        this.recordBenefit({ kind: "readySkip", seatId: target.controllerSeat, amount: 1, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, combatRestrictionId: id, effectTurn: turn });
      } else if (op.op === "offerDiscardedConflict") {
        const conflict = this.currentResolving(); if (!conflict) throw new Error("There is no resolving conflict.");
        const candidates = Object.values(this.state.instances).filter(card => card.zone === "discard" && this.def(card).primaryType === "conflict" && this.def(card).identityClass !== "unique");
        this.prompt(this.choice({ chooserSeat: conflict.initiatorSeat, kind: "list", optional: true, visibility: "public", prompt: "Return a non-Unique conflict to its owner's hand, or decline.", publicPrompt: `${this.name(conflict.initiatorSeat)} may retrieve a discarded conflict.`, options: [{ id: "decline", label: "Decline" }, ...candidates.map(card => ({ id: card.id, label: `${this.def(card).name} (${this.name(card.ownerSeat)} discard pile)` }))], min: 1, max: 1, resume: { flow: "discarded-conflict", sourceId: source.id, sourceGeneration: source.entryGeneration, entries: Object.fromEntries(candidates.map(card => [card.id, card.entryGeneration])), aftermathPlayId: this.aftermathPlayContextId } }));
      } else if (op.op === "promoteTargetToInnerCircle") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || this.def(target).primaryType !== "character") {
          throw new Error("Choose a character to promote.");
        }
        if (target.zone !== "support") throw new Error("That character is not in the supporting row.");
        this.moveZone(target, "innerCircle");
        target.faceDown = false;
        this.log("public", `${this.def(target).name} is promoted to the Inner Circle.`);
      } else if (op.op === "demoteTargetToSupport") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || this.def(target).primaryType !== "character") {
          throw new Error("Choose a character to demote.");
        }
        if (target.zone !== "innerCircle") throw new Error("That character is not in the Inner Circle.");
        const ambId = faction(this.state, target.controllerSeat).ambassadorInstanceId;
        if (target.id === ambId) throw new Error("The ambassador cannot be demoted.");
        this.moveZone(target, "support");
        target.faceDown = false;
        this.log("public", `${this.def(target).name} is demoted to a supporting character.`);
      } else if (op.op === "loseInfluencePerFactionMarks") {
        const who = op.who ?? "target";
        const seatId = who === "target" ? this.targetSeat(targets, actor) : actor;
        const entry = faction(this.state, seatId);
        let total = 0;
        for (const mark of op.marks) total += this.factionMarkTotal(entry, mark);
        const amount = Math.floor(total / op.divisor);
        if (amount > 0) {
          loseInfluence(entry, amount, 3);
          this.log("public", `${this.name(seatId)} loses ${amount} influence (${op.marks.join("/")}).`);
        }
      } else if (op.op === "zeroAbilityNoDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (target) target.zeroed = true;
      } else if (op.op === "resolutionDouble") {
        const target = this.state.instances[targets[0] ?? ""];
        if (target) target.resolutionDouble = true;
      } else if (op.op === "cancelConflict") {
        const conflict = this.state.conflicts.find((entry) => entry.id === targets[0]) ?? this.state.conflicts.find((entry) => entry.status === "initiated");
        if (conflict) {
          conflict.status = "canceled";
          conflict.won = null;
          this.log("public", "The conflict is canceled.");
        }
      } else if(op.op === "becomeIsaGlobalAftermath"){
        const kind=this.behavior(source)?.isaAftermathPolicy;if(!kind)throw new Error("Missing trusted ISA aftermath policy.");
        if(Object.values(this.state.instances).some(other=>other.id!==source.id && this.inPlay(other) && other.activeIsaAftermathPolicy && this.def(other).identityKey===this.def(source).identityKey)){this.removeInstance(source,"discard");continue;}
        this.moveZone(source,"support");source.faceDown=false;source.uncontrolledGlobal=true;source.convertedCardType="aftermath";source.activeIsaAftermathPolicy=true;
      } else if(op.op === "findFocusAgenda") { this.openFindFocus(actor);
      } else if (op.op === "generateConflict") {
        this.addConflict({
          origin: "agenda",
          initiatingCardTraits: [...this.effectiveBoldTraits(source)],
          initiatorSeat: actor,
          type: op.conflictType,
          cardInstanceId: null,
          behaviorId: "agenda.generate",
          faceDown: false,
          resolveFirst: Boolean(op.resolveFirst),
          rewardMargin: op.rewardMargin ?? null,
          multiSide: false,
          war: false,
          automaticOpposition: 0,
          status: "initiated",
        });
      } else if (op.op === "reverseLastGain") this.reverseGain(seat);
      else if (op.op === "tryReverseBuild") this.reverseBuild(seat);
      else if (op.op === "reverseEventPlay") this.reverseEventPlay(actor, targets[0]);
      else if (op.op === "powerBonus") {
        const who = op.who ?? "actor";
        const seatId = who === "target" ? this.targetSeat(targets, actor) : actor;
        faction(this.state, seatId).powerBonus += op.amount;
        this.recordBenefit({ kind: "powerBonus", seatId, amount: op.amount });
      } else if (op.op === "powerBonusExceptActorAndTarget") {
        const targetSeat = this.targetSeat(targets, actor);
        for (const entry of activeFactions(this.state)) {
          if (entry.seatId === actor || entry.seatId === targetSeat) continue;
          entry.powerBonus += op.amount;
          this.recordBenefit({ kind: "powerBonus", seatId: entry.seatId, amount: op.amount });
        }
      } else if (op.op === "discardTargetControlledGroup") {
        this.beginDiscardTargetControlledGroup(actor, targets);
        return;
      }
      else if (op.op === "grantCombatRestriction") {
        let recipients = targets[0] && this.state.instances[targets[0]] ? [this.state.instances[targets[0]]] : [];
        if (op.recipients === "controlled-destiny-characters") recipients = controlled(this.state, actor).filter(card => this.inPlay(card) && this.def(card).primaryType === "character" && this.markTotal(card, "destiny") > 0);
        if (op.recipients === "target-faction-diplomats") {
          const seatId = this.targetSeat(targets, actor); const ambassador = faction(this.state, seatId).ambassadorInstanceId;
          recipients = controlled(this.state, seatId).filter(card => this.inPlay(card) && this.def(card).primaryType === "character" &&
            (card.id === ambassador || this.effectiveBoldTraits(card).some(trait => /ambassador['’]?s assistant/i.test(trait))));
        }
        for (const recipient of recipients) {
          const id = `combat-restriction-${this.state.nextSerial++}`;
          (recipient.combatRestrictions ??= []).push({ id, kind: op.restriction, generation: recipient.entryGeneration, untilTurn: this.state.turn });
          this.recordBenefit({ kind: "combatRestriction", seatId: recipient.controllerSeat, amount: 1, targetInstanceId: recipient.id, sourceInstanceId: source.id, combatRestrictionId: id, targetEntryGeneration: recipient.entryGeneration });
          if(op.restriction==="ignore-leader-military")this.checkNeutralization(recipient);
        }
      }
      else if (op.op === "searchDeck") this.openSearch(actor, op.count);
      else if (op.op === "filteredDeckSearch") this.openFilteredSearch(actor, op);
      else if (op.op === "callVote") this.openVote(actor);
      else if (op.op === "foundIsa") {
        this.state.isa = { exists: true, founderSeat: actor, members: [actor] };
        this.log("public", `${this.name(actor)} founds the ISA.`);
      } else if (op.op === "joinIsa") {
        if (!this.state.isa.exists) throw new Error("The ISA does not exist.");
        if (!this.state.isa.members.includes(actor)) this.state.isa.members.push(actor);
        this.log("public", `${this.name(actor)} joins the ISA.`);
      } else if (op.op === "beginCivilWar") this.beginCivilWar(seat.race);
      else if (op.op === "endCivilWar") this.endCivilWar(seat.race);
      else if (op.op === "declareWarState") this.declareWar(actor, this.targetSeat(targets, actor), "self");
      else if (op.op === "rotateAmbassador") {
        const ambassador = this.ambassadorCard(seat);
        if (!ambassador || ambassador.rotated || ambassador.neutralized) {
          throw new Error("Your ambassador must be ready to rotate.");
        }
        this.markRotated(ambassador);
      } else if (op.op === "neutralizeAmbassador") {
        const ambassador = this.ambassadorCard(seat);
        if (!ambassador) throw new Error("You have no ambassador.");
        this.markNeutralized(ambassador);
        ambassador.neutralizedAtTurn = this.state.turn;
      } else if (op.op === "discardTarget") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || (target.zone !== "support" && target.zone !== "innerCircle")) {
          throw new Error("Choose a card in play to discard.");
        }
        this.removeInstance(target, "discard");
        target.faceDown = false;
      } else if (op.op === "discardSupportingFleetLeadersOnePerSeat") {
        this.beginCasualtyReportsDiscard(actor);
        return;
      } else if (op.op === "initiatorPowerBonusRotatingMedia") {
        this.beginWellPublicized(actor, op.amount);
        return;
      } else if (op.op === "reduceAllAbilities") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        const factor = op.perTargetFactionMark ? this.factionMarkTotal(faction(this.state, target.controllerSeat), op.perTargetFactionMark) : 1;
        for (const ability of ABILITIES) this.applyOps(actor, source, [{ op: "continuousAbility", ability, amount: -Math.abs(op.amount) * factor, until: op.until, createsPsi: ability === "psi" }], [target.id]);
        this.checkNeutralization(target);
      } else if (op.op === "repairLedFleet") {
        const fleet = this.state.instances[targets[0] && ledFleetIds(this.state,source).includes(targets[0]) ? targets[0] : ledFleetIds(this.state,source)[0]];
        if (!fleet || !this.inPlay(fleet) || fleet.controllerSeat !== actor || this.def(fleet).primaryType !== "fleet" || fleet.neutralized) throw new Error("That character must lead a non-neutralized fleet.");
        const amount = op.leadershipMultiplier * currentAbility(this.state, source, this.def(source), "leadership", this.deps.catalog);
        this.applyOps(actor, source, [{ op: "removeNormalDamage", amount }], [fleet.id]);
      } else if (op.op === "removeDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a damage recipient.");
        if (op.repair && this.fleetRepairBlocked(target)) continue;
        const cap = op.repair ? this.hostRepairMaxPerTurn(target) : 0;
        const amount = Math.min(op.amount, op.kind === "severe" ? target.severeDamage : target.normalDamage, cap > 0 ? Math.max(0, cap - (target.normalDamageRemovedThisTurn ?? 0)) : Infinity);
        if (op.kind === "severe") target.severeDamage -= amount;
        else target.normalDamage -= amount;
        if (op.repair) { target.normalDamageRemovedThisTurn = (target.normalDamageRemovedThisTurn ?? 0) + amount; this.discardAftermathsOnHostFullyRepaired(target); }
        this.recordBenefit({ kind: "damageRemoval", seatId: target.controllerSeat, amount, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, severeRemoval: op.kind === "severe", repairRemoval: op.repair, effectTurn: this.state.turn });
      } else if (op.op === "removeNormalDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a fleet or location.");
        if (this.fleetRepairBlocked(target)) continue;
        const cap = this.hostRepairMaxPerTurn(target);
        const remaining = cap > 0 ? Math.max(0, cap - (target.normalDamageRemovedThisTurn ?? 0)) : op.amount;
        const removed = Math.min(op.amount, remaining, target.normalDamage);
        target.normalDamage -= removed;
        target.normalDamageRemovedThisTurn = (target.normalDamageRemovedThisTurn ?? 0) + removed;
        this.discardAftermathsOnHostFullyRepaired(target);
      } else if (op.op === "boostNonZeroAbilities") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        if (op.amount > 0 && this.hostBlocksAbilityIncreases(target)) {
          this.log("public", `${this.def(target).name}'s abilities cannot be increased (Nowhere But Down).`);
          continue;
        }
        for (const ability of ABILITIES) {
          if (currentAbility(this.state, target, this.def(target), ability, this.deps.catalog) <= 0) continue;
          target.continuous.push({
          cardActionId: this.ongoingActionId(source),
            ability,
            amount: op.amount,
            until: op.until,
            sourceId: source.id,
            createsPsi: ability === "psi",
          });
        }
      } else if (op.op === "halveMutualTensionWithTarget") {
        const targetSeat = this.targetSeat(targets, actor);
        const fromRace = faction(this.state, actor).race;
        const toRace = faction(this.state, targetSeat).race;
        const halve = (from: string, to: string) => {
          const key = tensionKey(from, to);
          const before = this.state.tensions[key] ?? 2;
          const after = clampTension(Math.floor(before / 2));
          this.setTension(key, after);
          this.recordTensionChange(key, (this.state.tensions[key] ?? 2) - before);
        };
        halve(fromRace, toRace);
        halve(toRace, fromRace);
        this.log("public", `Tensions between ${fromRace} and ${toRace} are halved.`);
      } else if (op.op === "discardOtherSupportingCharacterOfActorRace") {
        this.beginPurgeDisloyalDiscard(actor);
        return;
      } else if (op.op === "grantParticipantsAttackDamageResist") {
        const conflict =
          this.state.conflicts.find((entry) => entry.id === targets[0]) ??
          this.state.conflicts.find((entry) => entry.status === "initiated");
        if (!conflict) throw new Error("Choose a conflict.");
        const seen = new Set<string>();
        for (const commitment of conflict.commitments) {
          if (seen.has(commitment.instanceId)) continue;
          seen.add(commitment.instanceId);
          const participant = this.state.instances[commitment.instanceId];
          if (!participant) continue;
          if (op.until === "endOfTurn") {
            participant.attackDamageResistUntilEot = (participant.attackDamageResistUntilEot ?? 0) + op.amount;
          }
        }
      } else if (op.op === "freeTrade") this.addRelation("free-trade", [actor, this.targetSeat(targets, actor)]);
      else if (op.op === "startShadowWar") {
        this.state.shadowWar = true;
        this.state.shadowWarHasBegun = true;
        this.log("public", "The Shadow War begins.");
      } else if (op.op === "setBabylonInfluence") this.state.babylon5Influence = op.amount;
      else if (op.op === "sponsorDiscount") seat.sponsorDiscount += op.amount;
      else if (op.op === "replaceLimited") this.replaceLimited(actor, targets[0]);
      else if (op.op === "costProbe") {
        const target = this.state.instances[targets[0] ?? ""];
        const cost = target ? this.def(target).printedCost : null;
        this.state.costProbe = { defined: cost !== null, value: cost };
      } else if (op.op === "fractionProbe") {
        this.state.fractionProbe = { rounded: roundUpFraction(11, 5), groups: completedGroups(11, 5) };
      } else if (op.op === "removeAgenda") {
        const agenda = controlled(this.state, actor, "agenda")[0];
        if (agenda) this.removeInstance(agenda, "removed");
      } else if (op.op === "grantChaos") {
        const target = this.state.instances[targets[0] ?? source.id];
        if (target) target.chaos += op.amount;
      } else if (op.op === "forceWarByOther") this.declareWar(this.targetSeat(targets, actor), actor, "forced");
      else if (op.op === "thresholdReduction") seat.thresholdReduction += op.amount;
      else if (op.op === "blankText") {
        const target = this.state.instances[targets[0] ?? ""];
        if (target && this.behavior(target)?.character?.cannotBeBlanked) {
          this.log("public", `${this.def(target).name} cannot be blanked.`);
        } else if (target) {
          target.suppressed = true;
          this.reconcileAttachedMarkPurges();
        }
      } else if (op.op === "returnToPlayFromDiscard") {
        this.returnToPlayFromDiscard();
      } else if (op.op === "dustBoost") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || target.controllerSeat !== actor) throw new Error("Dust must target a character you control.");
        const printedPsi = this.def(target).printedAbilities.psi ?? 0;
        target.dustStartedZeroPsi = printedPsi <= 0;
        target.dustNeutralizeAtEot = true;
        target.continuous.push({
          cardActionId: this.ongoingActionId(source),
          ability: "psi",
          amount: 6,
          until: "endOfTurn",
          sourceId: source.id,
          createsPsi: true,
        });
      } else if (op.op === "selectAftermathFilter") {
        const conflict = this.state.conflicts.find((entry) => entry.id === targets[0]) ?? this.state.conflicts.find((entry) => entry.status === "initiated");
        if (!conflict) throw new Error("Choose a conflict.");
        this.prompt(this.choice({
          chooserSeat: actor,
          kind: "list",
          optional: false,
          visibility: "public",
          prompt: "Choose conflict type and result for Destined to Be.",
          publicPrompt: `${this.name(actor)} is selecting aftermath conditions.`,
          options: [
            { id: "diplomacy:won", label: "Diplomacy / won" },
            { id: "diplomacy:lost", label: "Diplomacy / lost" },
            { id: "military:won", label: "Military / won" },
            { id: "military:lost", label: "Military / lost" },
            { id: "intrigue:won", label: "Intrigue / won" },
            { id: "intrigue:lost", label: "Intrigue / lost" },
          ],
          min: 1,
          max: 1,
          resume: { flow: "destined-filter", conflictId: conflict.id },
        }));
      } else if (op.op === "clearSevereDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        target.severeDamage = 0;
      } else if (op.op === "consultantsDeploy") {
        this.consultantsDeploy(actor, targets[0]);
      } else if (op.op === "retrieveDiscardToHand") {
        const picked = this.state.instances[targets[0] ?? ""];
        if (!picked || picked.ownerSeat !== actor || picked.zone !== "discard") throw new Error("Choose a card in your discard pile.");
        this.log("public", `${this.name(actor)} reveals ${this.def(picked).name} from discard.`);
        this.state.pendingDiscardRetrieval = { cardId: picked.id, seatId: actor };
        this.state.operations.push({ id: `op-${this.state.nextSerial++}`, kind: "discardRetrieval", seatId: actor,
          amount: 1, reversible: true, reversed: false, targetInstanceId: picked.id, sourceInstanceId: source.id });
      } else if (op.op === "returnTopFleetToHand") {
        const fleet = Object.values(this.state.instances)
          .filter((card) => card.ownerSeat === actor && card.zone === "discard" && this.def(card).primaryType === "fleet" && this.race(card) === op.race)
          .at(-1);
        if (!fleet) throw new Error("There is no matching fleet in your discard pile.");
        this.moveZone(fleet, "hand");
        fleet.faceDown = true;
      } else if (op.op === "addConflictSupport") {
        const conflict = this.state.conflicts.find((entry) => entry.id === targets[0]) ?? this.state.conflicts.find((entry) => entry.status === "initiated");
        if (!conflict) throw new Error("Choose a conflict.");
        conflict.support += op.amount;
        conflict.sides[actor] = (conflict.sides[actor] ?? 0) + op.amount;
      } else if(op.op==="revealSponsorTopCharacter"){
        this.revealSponsorTopCharacter(actor,source,this.targetSeat(targets,actor));
      } else if(op.op==="inspectDeckAndBottom"){
        this.beginDeckBottomInspection(actor,source.id,op.who==="actor"?actor:this.targetSeat(targets,actor),op.amount);
      } else if(op.op==="inspectHandsFromRotations"){
        const amount=source.inspectionRotationCosts?.length??0;source.inspectionRotationCosts=undefined;this.promptPaidHandInspection(actor,source.id,amount);
      } else if (op.op === "inspectCards") {
        if (op.optionalOtherPlayer) {
          this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: true, visibility: "chooser", prompt: "You may inspect a random card in another player's hand.", publicPrompt: this.name(actor) + " may inspect a hand.", options: [{ id: "decline", label: "Decline inspection" }, ...activeFactions(this.state).filter(seat => seat.seatId !== actor).map(seat => ({ id: seat.seatId, label: this.name(seat.seatId) }))], min: 1, max: 1, resume: { flow: "optional-hand-inspection", sourceId: source.id, amount: op.amount ?? 1 } }));
        } else {
          const deckSeat = op.deckOwner === "target" ? this.targetSeat(targets, actor) : actor;
          const ordered = op.zone === "deck" ? (this.state.deckOrder[deckSeat] ?? []).map(id => this.state.instances[id]).filter(card => card?.zone === "deck" && card.ownerSeat === deckSeat) : [];
          const inspectedDeck = op.deckEnd === "bottom" && op.amount !== undefined ? (op.amount > 0 ? ordered.slice(-op.amount) : []) : ordered.slice(0, op.amount);
          const cards = op.zone === "deck" ? inspectedDeck : this.hand(this.targetSeat(targets, actor)).filter(card => card.id !== source.id);
          this.beginCardInspection(actor, source.id, cards, op.zone);
        }
      } else if (op.op === "drawThenBottomHand") {
        this.drawThenBottomHand(actor, source.id, op.draw, op.bottom);
      } else if (op.op === "drawThenDiscardDrawn") {
        const drawn = this.deck(actor).slice(0, op.draw);
        for (const card of drawn) this.drawOne(actor, this.deck(actor));
        if (drawn.length < op.draw) {
          const sacrifices = controlled(this.state, actor, "innerCircle").filter(card => card.id !== faction(this.state, actor).ambassadorInstanceId && this.def(card).primaryType === "character");
          if (!sacrifices.length) { const seat = faction(this.state, actor); seat.eliminated = true; seat.forfeitCause = "deck-exhaustion"; this.log("public", this.name(actor) + " forfeits after failing to draw."); }
          else this.prompt(this.choice({ chooserSeat: actor, kind: "forfeit-pick", optional: false, visibility: "public", prompt: "Discard an Inner Circle character other than your ambassador for the failed draw.", publicPrompt: this.name(actor) + " must discard an Inner Circle character.", options: sacrifices.map(card => ({ id: card.id, label: this.def(card).name })), min: 1, max: 1, resume: { flow: "event-draw-exhaustion", sourceId: source.id, ids: drawn.map(card => card.id), entries: drawn.map(card => ({ id: card.id, key: card.secretKey, generation: card.entryGeneration })), remaining: op.discard } }));
        } else this.promptDrawnDiscard(actor, source.id, drawn.map(card => card.id), op.discard);
      } else if (op.op === "drawCards") {
        const drawSeat = (op.who ?? "actor") === "target" ? this.targetSeat(targets, actor) : actor;
        const order = this.state.deckOrder[drawSeat] ?? [];
        for (let i = 0; i < op.amount; i += 1) {
          const nextId = order[i];
          if (!nextId) break;
          const next = this.state.instances[nextId];
          if (!next || next.zone !== "deck") continue;
          this.moveZone(next, "hand");
          next.faceDown = true;
        }
        this.state.deckOrder[drawSeat] = order.slice(op.amount);
      } else if (op.op === "shuffleHandIntoDeck") {
        const shuffleSeat = (op.who ?? "actor") === "target" ? this.targetSeat(targets, actor) : actor;
        const hand = Object.values(this.state.instances).filter(
          (card) => card.ownerSeat === shuffleSeat && card.zone === "hand",
        );
        const order = [...(this.state.deckOrder[shuffleSeat] ?? [])];
        for (const card of hand) {
          this.moveZone(card, "deck");
          card.faceDown = true;
          order.push(card.id);
        }
        this.state.deckOrder[shuffleSeat] = makeRng(this.state).shuffle(order, `hand-into-deck:${shuffleSeat}`);
        this.log("public", `${this.name(shuffleSeat)} shuffles their hand into their deck.`);
      } else if (op.op === "rescueNeutralizedFleetLeader") {
        const fleet = this.state.instances[targets[0] ?? ""];
        if (!fleet || this.def(fleet).primaryType !== "fleet" || !fleet.neutralized) {
          throw new Error("Choose a neutralized participant fleet.");
        }
        const leader = Object.values(this.state.instances).find((card) => ledFleetIds(this.state, card).includes(fleet.id));
        if (!leader) throw new Error("That fleet has no leader.");
        leader.normalDamage = 0;
        leader.severeDamage = 0;
        leader.neutralized = false;
        leader.neutralizedAtTurn = null;
        this.markRotated(leader);
        leader.marks.doom = (leader.marks.doom ?? 0) + 1;
        this.log("public", `${this.def(leader).name} is rescued (rotated, Doom Mark).`);
      } else if (op.op === "gainShadowInfluence") {
        if (this.state.shadowVorlonInfluenceLocked) {
          this.log("public", "Shadow influence cannot increase.");
        } else {
          this.state.shadowInfluence += op.amount;
          this.recordBenefit({ kind: "shadowInfluence", seatId: actor, amount: op.amount });
        }
      } else if (op.op === "gainVorlonInfluence") {
        if (this.state.shadowVorlonInfluenceLocked) {
          this.log("public", "Vorlon influence cannot increase.");
        } else {
          this.state.vorlonInfluence += op.amount;
          this.recordBenefit({ kind: "vorlonInfluence", seatId: actor, amount: op.amount });
        }
      } else if (op.op === "gainBabylonInfluence") {
        this.state.babylon5Influence += op.amount;
        this.recordBenefit({ kind: "babylonInfluence", seatId: actor, amount: op.amount });
      } else if (op.op === "adjustUnrest") {
        const who = op.who ?? (targets[0] ? "target" : "actor");
        const targetSeat = who === "target" ? this.targetSeat(targets, actor) : actor;
        const recipients = op.race ? activeFactions(this.state).filter((entry) => entry.race === op.race) : [faction(this.state, targetSeat)];
        for (const entry of recipients) {
          const before = entry.unrest;
          entry.unrest = clampTension(entry.unrest + op.amount);
          this.recordUnrestChange(entry.seatId, entry.unrest - before);
        }
      } else if (op.op === "loseShadowInfluence") {
        const before = this.state.shadowInfluence;
        this.state.shadowInfluence = Math.max(0, this.state.shadowInfluence - op.amount);
        this.log("public", `Shadow influence falls by ${op.amount}.`);
        this.recordBenefit({ kind: "shadowInfluence", seatId: actor, amount: this.state.shadowInfluence - before });
      } else if (op.op === "loseVorlonInfluence") {
        const before = this.state.vorlonInfluence;
        this.state.vorlonInfluence = Math.max(0, this.state.vorlonInfluence - op.amount);
        this.recordBenefit({ kind: "vorlonInfluence", seatId: actor, amount: this.state.vorlonInfluence - before });
        this.log("public", `Vorlon influence falls by ${op.amount}.`);
      } else if (op.op === "initiatorLoseInfluenceIfSupportZero") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict) throw new Error("There is no resolving conflict.");
        if ((conflict.support ?? 0) === 0) {
          loseInfluence(faction(this.state, conflict.initiatorSeat), op.amount, 3);
          this.log("public", `${this.name(conflict.initiatorSeat)} loses ${op.amount} influence (support was 0).`);
        } else {
          this.log("public", "Support was not 0; Loss of Face has no effect.");
        }
      } else if (op.op === "initiatorLoseInfluence") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict) throw new Error("There is no resolving conflict.");
        loseInfluence(faction(this.state, conflict.initiatorSeat), op.amount, 3);
        this.log("public", `${this.name(conflict.initiatorSeat)} loses ${op.amount} influence.`);
      } else if (op.op === "drawPerOwnSupportingCharacters") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict) throw new Error("There is no resolving conflict.");
        if (op.onlyIfNoParticipationRestrictions) {
          const conflictCard = conflict.cardInstanceId ? this.state.instances[conflict.cardInstanceId] : undefined;
          if (this.behavior(conflictCard)?.conflict?.participationRequireBoldTrait) {
            this.log("public", "Participation was restricted; no Feast of Lights draw.");
            continue;
          }
        }
        const supporters = conflict.commitments.filter(
          (entry) =>
            entry.seatId === actor &&
            entry.role === "support" &&
            this.def(this.state.instances[entry.instanceId]!).primaryType === "character",
        ).length;
        const draws = Math.floor(supporters / op.divisor);
        for (let i = 0; i < draws; i += 1) {
          const deck = this.deck(actor);
          if (deck.length === 0) break;
          this.drawOne(actor, deck);
        }
        if (draws > 0) this.log("public", `${this.name(actor)} draws ${draws} card(s).`);
      } else if (op.op === "rotateTarget") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character to rotate.");
        if (this.def(target).primaryType !== "character") throw new Error("Target must be a character.");
        if (target.zone !== "support" && target.zone !== "innerCircle") {
          throw new Error("Target must be in play.");
        }
        if (target.rotated || target.neutralized) throw new Error("That character cannot be rotated.");
        this.rotateCard(target, actor);
      } else if (op.op === "restoreAppliedInfluence") {
        const restored = Math.min(op.amount, seat.appliedInfluence);
        seat.appliedInfluence -= restored;
      } else if (op.op === "gainInfluenceIfRatingBelow") {
        if (seat.influenceRating < op.below) {
          this.gainFromSource(source,seat,op.amount);
        }
      } else if (op.op === "grantControlledFleetsAttackOutgoingBonus") {
        for (const card of Object.values(this.state.instances)) {
          if (card.controllerSeat !== actor) continue;
          if (card.zone !== "support" && card.zone !== "innerCircle") continue;
          if (this.def(card).primaryType !== "fleet") continue;
          card.attackOutgoingBonusUntilEot = (card.attackOutgoingBonusUntilEot ?? 0) + op.amount;
        }
      } else if (op.op === "adjustTension") {
        const targetSeat = this.targetSeat(targets, actor);
        const fromRace = faction(this.state, actor).race;
        const toRace = faction(this.state, targetSeat).race;
        const applyDirected = (from: string, to: string, delta: number) => {
          const key = tensionKey(from, to);
          const before = this.state.tensions[key] ?? 2;
          this.setTension(key, before + delta);
          this.recordTensionChange(key, (this.state.tensions[key] ?? 2) - before);
        };
        applyDirected(fromRace, toRace, op.amount);
        if (op.mutual) applyDirected(toRace, fromRace, op.amount);
      } else if (op.op === "adjustTensionFromTargetRace") {
        const fromSeat = this.targetSeat(targets, actor);
        const fromRace = faction(this.state, fromSeat).race;
        const dest = targets.find((entry) => entry.startsWith("race:"));
        const toRace = dest?.slice("race:".length);
        if (!toRace) throw new Error("Choose a destination race.");
        const key = tensionKey(fromRace, toRace);
        const before = this.state.tensions[key] ?? 2;
        this.setTension(key, before + op.amount);
        this.recordTensionChange(key, (this.state.tensions[key] ?? 2) - before);
      } else if (op.op === "adjustTensionBetweenFactions") {
        const fromSeat = this.targetSeat([targets[0] ?? ""], actor);
        const toRaw = targets[1];
        if (!toRaw) throw new Error("Choose a destination faction.");
        const toSeat = this.targetSeat([toRaw], actor);
        const fromId = faction(this.state, fromSeat).factionId;
        const toId = faction(this.state, toSeat).factionId;
        if (fromId === toId) throw new Error("Choose two different factions.");
        const key = tensionKey(fromId, toId);
        const before = this.state.tensions[key] ?? 2;
        this.setTension(key, before + op.amount);
        this.recordTensionChange(key, (this.state.tensions[key] ?? 2) - before);
      } else if (op.op === "grantAlternateParticipation") {
        const conflict =
          this.state.conflicts.find((entry) => entry.id === targets[0]) ??
          this.state.conflicts.find((entry) => entry.status === "initiated");
        if (!conflict) throw new Error("Choose a conflict.");
        if (!conflict.alternateParticipationAbilities.includes(op.ability)) {
          conflict.alternateParticipationAbilities.push(op.ability);
        }
      } else if (op.op === "grantAlternateOpposition") {
        const conflict =
          this.state.conflicts.find((entry) => entry.id === targets[0]) ??
          this.state.conflicts.find((entry) => entry.status === "initiated");
        if (!conflict) throw new Error("Choose a conflict.");
        const actionId=this.ongoingActionId(source);
        if(actionId){(this.state.actionGrants??=[]).push({actionId,targetId:conflict.id,generation:0,turn:this.state.turn,kind:"oppositionAbility",ability:op.ability});continue;}
        const opposition = conflict.alternateOppositionAbilities ?? (conflict.alternateOppositionAbilities = []);
        const priorGrant = this.state.operations.find(entry => entry.kind === "oppositionPermission" &&
          entry.targetConflictId === conflict.id && entry.ability === op.ability && !entry.reversed);
        this.recordBenefit({
          kind: "oppositionPermission", seatId: actor, amount: 1, ability: op.ability,
          targetConflictId: conflict.id, halfOppositionGrant: Boolean(op.half),
          oppositionBaseline: priorGrant?.oppositionBaseline ?? opposition.includes(op.ability),
          halfOppositionBaseline: priorGrant?.halfOppositionBaseline ??
            (conflict.halfAlternateOppositionAbilities ?? []).includes(op.ability),
        });
        if (!opposition.includes(op.ability)) opposition.push(op.ability);
        if (op.half) {
          const half = conflict.halfAlternateOppositionAbilities ?? (conflict.halfAlternateOppositionAbilities = []);
          if (!half.includes(op.ability)) half.push(op.ability);
        }
      } else if (op.op === "clearLeadership") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target || !ledFleetIds(this.state,target).length) throw new Error("Choose a character leading a fleet.");
        for(const fleetId of ledFleetIds(this.state,target)) {
        const fleet = this.state.instances[fleetId];
        this.recordBenefit({ kind: "leadershipClear", seatId: actor, amount: 1,
          targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration,
          clearedLeadership: {
            fleetId, fleetGeneration: fleet.entryGeneration,
            sustained: target.sustainLeadership,
            commitments: this.state.conflicts.filter(conflict => conflict.status === "initiated").flatMap(conflict => conflict.commitments
              .filter(commitment => commitment.instanceId === target.id && commitment.role === "leader" && (commitment.entryGeneration === undefined || commitment.entryGeneration === target.entryGeneration))
              .map(commitment => ({ conflictId: conflict.id, commitment: { ...commitment } }))),
          },
        });
        }
        for (const conflict of this.state.conflicts) if (conflict.status === "initiated") conflict.commitments = conflict.commitments.filter(entry => entry.instanceId !== target.id || entry.role !== "leader" || (entry.entryGeneration !== undefined && entry.entryGeneration !== target.entryGeneration));
        target.leaderOf=null;target.additionalLeaderOf=undefined;target.sustainLeadership=false;
      } else if (op.op === "grantParticipantHalfDamage") {
        const conflict =
          this.state.conflicts.find((entry) => entry.id === targets[0]) ??
          this.state.conflicts.find((entry) => entry.status === "initiated");
        if (!conflict) throw new Error("Choose a conflict.");
        const actionId = this.ongoingActionId(source);
        if (actionId) { (this.state.actionGrants ??= []).push({actionId,targetId:conflict.id,generation:0,turn:this.state.turn,kind:"participantHalfDamage",seatId:actor}); continue; }
        if (!conflict.participantHalfDamageSeats.includes(actor)) {
          conflict.participantHalfDamageSeats.push(actor);
        }
      } else if (op.op === "grantCannotBeAttacked") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a target.");
        if (op.until === "endOfTurn") target.cannotBeAttackedUntilEot = true;
      } else if (op.op === "grantHalfDamageWhenAttacked") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a target.");
        if (op.until === "endOfTurn") {
          if (!this.grantActionEffect(source,target,"halfDamage",1,op.ability)) { target.halfDamageWhenAttackedUntilEot = true; target.halfDamageAbilityFilterUntilEot = op.ability ?? null; }
        }
      } else if (op.op === "grantAttackOutgoingBonus") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a target.");
        if (op.until === "endOfTurn") {
          if (!this.grantActionEffect(source,target,"outgoing",op.amount)) target.attackOutgoingBonusUntilEot = (target.attackOutgoingBonusUntilEot ?? 0) + op.amount;
        }
      } else if (op.op === "grantAttackDamageResist") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a target.");
        if (op.until === "endOfTurn") {
          target.attackDamageResistUntilEot = (target.attackDamageResistUntilEot ?? 0) + op.amount;
          this.recordBenefit({ kind: "attackResistance", amount: op.amount, seatId: target.controllerSeat, targetInstanceId: target.id, targetEntryGeneration: target.entryGeneration, effectTurn: this.state.turn });
        }
      } else if (op.op === "damageParticipantFleets") {
        const conflict = this.currentResolving();
        if (!conflict) throw new Error("No resolving conflict.");
        for (const fleet of this.participantFleets(conflict)) {
          this.addNormalDamage(fleet, op.amount);
          this.checkNeutralization(fleet);
        }
      } else if (op.op === "damageInitiatorSupportingCharactersPerFailureMargin") {
        const conflict =
          this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict) throw new Error("That effect needs a resolving conflict.");
        const failure = Math.max(0, (conflict.opposition ?? 0) - (conflict.support ?? 0));
        const amount = Math.floor(failure / op.per);
        if (amount > 0) {
          const seen = new Set<string>();
          for (const commitment of conflict.commitments) {
            if (commitment.role !== "support") continue;
            if (commitment.seatId !== conflict.initiatorSeat && commitment.sideSeat !== conflict.initiatorSeat) {
              continue;
            }
            if (seen.has(commitment.instanceId)) continue;
            seen.add(commitment.instanceId);
            const participant = this.state.instances[commitment.instanceId];
            if (!participant || this.def(participant).primaryType !== "character") continue;
            this.damage(participant, amount, false,this.damageSourceId,true);
          }
        }
      } else if (op.op === "neutralizeParticipantFleetsMaxMilitary") {
        const conflict = this.currentResolving();
        if (!conflict) throw new Error("No resolving conflict.");
        for (const fleet of this.participantFleets(conflict)) {
          const military = currentAbility(this.state, fleet, this.def(fleet), "military", this.deps.catalog);
          if (military <= op.maxMilitary) {
            this.markNeutralized(fleet);
            fleet.neutralizedAtTurn = this.state.turn;
            this.neutralizeFleetLeaders(fleet);
          }
        }
      } else if (op.op === "takeControl") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a card to take control of.");
        if (op.until === "endOfTurn" && this.ongoingActionId(source)) (this.state.actionControls ??= []).push({actionId:this.ongoingActionId(source)!,targetId:target.id,generation:target.entryGeneration,turn:this.state.turn,priorSeat:target.controllerSeat,seat:actor,appliedSeat:actor});
        this.transferControl(target, actor, {
          until: op.until ?? "permanent",
          asLocationCapture: Boolean(op.asLocationCapture) || this.def(target).primaryType === "location",
          captureMethod: op.asLocationCapture || this.def(target).primaryType === "location" ? "effect" : null,
        });
      } else if (op.op === "dealSevereDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Severe damage needs a target.");
        const before=target.severeDamage;this.addSevereDamage(target,op.amount);
        this.recordBenefit({kind:"damage",severeDamage:true,seatId:target.controllerSeat,amount:target.severeDamage-before,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration});
      } else if (op.op === "dealSevereDamagePerTargetDoomMarks") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Severe damage needs a target.");
        const amount = this.markTotal(target, "doom");
        if (amount > 0) {const before=target.severeDamage;this.addSevereDamage(target,amount);this.recordBenefit({kind:"damage",severeDamage:true,seatId:target.controllerSeat,amount:target.severeDamage-before,targetInstanceId:target.id,targetEntryGeneration:target.entryGeneration});}
      } else if (op.op === "damageParticipantCharactersPerDoomMarks") {
        const conflict =
          this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict) throw new Error("That effect needs a resolving conflict.");
        const seen = new Set<string>();
        for (const commitment of conflict.commitments) {
          if (commitment.role === "leader" || seen.has(commitment.instanceId)) continue;
          seen.add(commitment.instanceId);
          const participant = this.state.instances[commitment.instanceId];
          if (!participant || this.def(participant).primaryType !== "character") continue;
          const amount = this.markTotal(participant, "doom");
          if (amount > 0) this.damage(participant, amount, false,this.damageSourceId,true);
        }
      } else if (op.op === "returnConflictToHand") {
        const conflict =
          this.currentResolving() ??
          this.state.conflicts.find((entry) => entry.id === this.conflictRewardContextId) ??
          this.state.conflicts.find((entry) => entry.status === "resolved" || entry.status === "initiated");
        const card = conflict?.cardInstanceId ? this.state.instances[conflict.cardInstanceId] : source;
        if (!card) throw new Error("There is no conflict card to return.");
        this.moveZone(card, "hand");
        card.faceDown = false;
        card.controllerSeat = card.ownerSeat;
        card.attachedTo = null;
        this.log("public", `${this.def(card).name} returns to ${this.name(card.ownerSeat)}'s hand.`);
      } else if (op.op === "purgeFactionMark") {
        const who = op.who ?? "actor";
        const seatId = who === "target" ? this.targetSeat(targets, actor) : actor;
        let remaining = op.amount;
        for (const card of Object.values(this.state.instances)) {
          if (remaining <= 0) break;
          if (card.controllerSeat !== seatId) continue;
          if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") continue;
          if (!["character", "fleet", "location"].includes(this.def(card).primaryType)) continue;
          const have = this.markTotal(card, op.mark);
          if (have <= 0) continue;
          if (this.purgeMarkBlocked(op.mark)) throw new Error(`${op.mark} marks cannot be purged while Ulkesh Kosh is in play.`);
          const take = Math.min(have, remaining);
          this.applyOps(actor, source, [{ op: "purgeMark", mark: op.mark, amount: take }], [card.id]);
          remaining -= take;
        }
        if (remaining > 0) throw new Error(`Not enough ${op.mark} marks to purge.`);
      } else if (op.op === "purgeAllFactionMarks") {
        const who = op.who ?? "target";
        const seatId = who === "target" ? this.targetSeat(targets, actor) : actor;
        if (this.purgeMarkBlocked(op.mark)) {
          throw new Error(`${op.mark} marks cannot be purged while Ulkesh Kosh is in play.`);
        }
        for (const card of Object.values(this.state.instances)) {
          if (card.controllerSeat !== seatId) continue;
          if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") continue;
          if (["character", "fleet", "location"].includes(this.def(card).primaryType)) this.applyOps(actor, source, [{ op: "purgeMark", mark: op.mark, amount: this.markTotal(card, op.mark) }], [card.id]);
        }
      } else if (op.op === "loseInfluencePerFactionDoomMarks") {
        const who = op.who ?? "target";
        const seatId = who === "target" ? this.targetSeat(targets, actor) : actor;
        const amount = this.factionMarkTotal(faction(this.state, seatId), "doom");
        if (amount > 0) {
          loseInfluence(faction(this.state, seatId), amount, 3);
          this.log("public", `${this.name(seatId)} loses ${amount} influence (Doom marks).`);
        }
      } else if (op.op === "dealDamagePerOwnNonNeutralizedInnerCircle") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        const amount = controlled(this.state, actor, "innerCircle").filter((card) => !card.neutralized).length;
        if (amount > 0) this.damage(target, amount, false,this.damageSourceId,true);
      } else if (op.op === "dealDamagePerTargetFactionDoomMarks") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        const amount = this.factionMarkTotal(faction(this.state, target.controllerSeat), "doom");
        if (amount > 0) this.damage(target, amount, false,this.damageSourceId,true);
      } else if (op.op === "discardOtherPlayersCardsWithTrait") {
        const trait = op.trait.toLowerCase();
        this.withDiscardBatch(() => {
          for (const card of Object.values(this.state.instances)) {
            if (card.controllerSeat === actor) continue;
            if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") continue;
            const traits = this.def(card).boldTraits.join(" ").toLowerCase();
            if (!traits.includes(trait)) continue;
            this.removeInstance(card, "discard");
            card.faceDown = false;
            this.log("public", `${this.def(card).name} is discarded (Suppress the Media).`);
          }
        });
      } else if (op.op === "purgeChosenMarkFromTarget") {
        throw new Error("purgeChosenMarkFromTarget must be resolved before applyOps.");
      } else if (op.op === "grantOtherConflictParticipantsCannotBeAttacked") {
        const ctx = this.state.attackContext;
        const hostId = targets[0] ?? null;
        if (!ctx) throw new Error("That effect needs an attack context.");
        const conflict = this.state.conflicts.find((entry) => entry.id === ctx.conflictId);
        if (!conflict) throw new Error("That conflict is no longer available.");
        const peerIds = new Set(
          conflict.commitments
            .filter((commitment) => commitment.role !== "leader")
            .map((commitment) => commitment.instanceId),
        );
        for (const id of peerIds) {
          if (id === hostId) continue;
          const peer = this.state.instances[id];
          if (!peer || peer.controllerSeat !== actor) continue;
          if (this.def(peer).primaryType !== op.peerType) continue;
          peer.cannotBeAttackedUntilEot = true;
        }
      } else if (op.op === "modifyPendingAttack") {
        const ctx = this.state.attackContext;
        if (!ctx?.attackOption) throw new Error("That effect needs a pending attack.");
        if (op.effect === "preventDamage") ctx.preventDamage = true;
        if (op.effect === "improvisedWeapon") ctx.attackBonus = (ctx.attackBonus ?? 0) + 2;
        if (op.effect === "entrap") ctx.entrap = true;
        if (op.effect === "telepathicRevenge") {
          ctx.revenge = true;
          const attacker = this.state.instances[ctx.attackerId];
          attacker.marks.doom = (attacker.marks.doom ?? 0) + 1;
        }
      } else if (op.op === "neutralizeAttackerIfReady") {
        const ctx = this.state.attackContext;
        const attacker = ctx ? this.state.instances[ctx.attackerId] : undefined;
        if (attacker && !attacker.neutralized) {
          this.markNeutralized(attacker);
          attacker.neutralizedAtTurn = this.state.turn;
        }
      } else if (op.op === "neutralizeTarget") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character to neutralize.");
        if (!target.neutralized) {
          this.markNeutralized(target);
          target.neutralizedAtTurn = this.state.turn;
          if (this.def(target).primaryType === "fleet") this.neutralizeFleetLeaders(target);
        }
      } else if (op.op === "removeFromGame") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a card to remove from the game.");
        this.removeInstance(target, "removed");
        this.log("public", `${this.def(target).name} is removed from the game.`);
      } else if (op.op === "emptyAllDiscardsToRemoved") {
        for (const card of Object.values(this.state.instances)) {
          if (card.zone !== "discard") continue;
          this.removeInstance(card, "removed");
        }
        this.log("public", "All discard piles are removed from the game.");
      } else if (op.op === "reverseLastTensionChange") {
        const since = faction(this.state, actor).lastSubstantiveSequence;
        const change = [...this.state.changeLog]
          .reverse()
          .find((entry) => entry.kind === "tension" && !entry.reversed && entry.sequence > since && entry.tensionKey);
        if (!change?.tensionKey) throw new Error("There is no tension change to reverse.");
        const before = this.state.tensions[change.tensionKey] ?? 2;
        this.setTension(change.tensionKey, before - change.amount);
        change.reversed = true;
        this.log("public", `${this.name(actor)} reverses a tension change.`);
      } else if (op.op === "ignoreNormalDamageUntilEot") {
        const target = this.state.instances[targets[0]]; if (!this.grantActionEffect(source,target,"ignoreDamage")) target.ignoreNormalDamageUntilEot = true;

      } else if (op.op === "lowerRecentUnrest") {
        const entry = faction(this.state, this.targetSeat(targets, actor));
        if (!this.unrestIncreasedSinceAction(actor, entry.seatId)) throw new Error("No eligible unrest increase.");
        const before = entry.unrest; entry.unrest = clampTension(entry.unrest - 1); this.recordUnrestChange(entry.seatId, entry.unrest - before);
      } else if (op.op === "reverseLastUnrestChange") {
        const since = faction(this.state, actor).lastSubstantiveSequence;
        const change = [...this.state.changeLog]
          .reverse()
          .find((entry) => {
            if (entry.kind !== "unrest" || entry.reversed || entry.sequence <= since || !entry.unrestSeatId) return false;
            if (op.race && faction(this.state, entry.unrestSeatId).race !== op.race) return false;
            return true;
          });
        if (!change?.unrestSeatId) throw new Error("There is no unrest change to reverse.");
        const entry = faction(this.state, change.unrestSeatId);
        entry.unrest = clampTension(entry.unrest - change.amount);
        change.reversed = true;
        this.log("public", `${this.name(actor)} reverses an unrest change.`);
      } else if (op.op === "captureConflictTargetLocation") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict?.targetLocationId) throw new Error("That conflict has no location target.");
        const location = this.state.instances[conflict.targetLocationId];
        if (!location) throw new Error("The location target is missing.");
        this.transferControl(location, actor, {
          until: "permanent",
          asLocationCapture: true,
          captureMethod: "effect",
          conflict,
        });
      } else if (op.op === "takeOutsideIntoHand") {
        const outside = Object.values(this.state.instances).filter(
          (card) => card.ownerSeat === actor && card.zone === "outside" && !card.storedOnInstanceId,
        );
        if (outside.length === 0) throw new Error("There is no outside-game card available.");
        const picked = targets[0] ? this.state.instances[targets[0]] : outside[0];
        if (!picked || picked.ownerSeat !== actor || picked.zone !== "outside") {
          throw new Error("Choose an outside-game card.");
        }
        this.moveZone(picked, "hand");
        picked.faceDown = true;
        picked.secretKey = `hand-${picked.id}-${this.state.nextSerial++}`;
        this.log("public", `${this.name(actor)} adds a card from outside the game to hand.`);
      } else if (op.op === "stealInitiatorConflictInfluenceGains") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict) throw new Error("There is no resolving conflict.");
        let stolen = 0;
        for (const entry of this.state.operations) {
          if (entry.kind !== "gainInfluence" || entry.reversed || !entry.reversible) continue;
          if (entry.seatId !== conflict.initiatorSeat) continue;
          if (entry.conflictId !== conflict.id) continue;
          loseInfluence(faction(this.state, entry.seatId), entry.amount, 3);
          entry.reversed = true;
          stolen += entry.amount;
        }
        if (stolen > 0) this.gainFromSource(source,seat,stolen);
        this.log("public", `${this.name(actor)} steals ${stolen} influence from the conflict initiator.`);
      } else if (op.op === "captureTargetFleetIfMarginExceedsMilitary") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict?.targetCardId) throw new Error("That conflict has no fleet target.");
        const fleet = this.state.instances[conflict.targetCardId];
        if (!fleet || this.def(fleet).primaryType !== "fleet") throw new Error("The fleet target is missing.");
        const margin = (conflict.support ?? 0) - (conflict.opposition ?? 0);
        const military = currentAbility(this.state, fleet, this.def(fleet), "military", this.deps.catalog);
        if (margin <= military) {
          this.log("public", `${this.def(fleet).name} is not captured (margin ${margin} ≤ Military ${military}).`);
          continue;
        }
        this.transferControl(fleet, actor, { until: "permanent" });
        const leader = Object.values(this.state.instances).find((card) => ledFleetIds(this.state, card).includes(fleet.id));
        const leadDamage = leader
          ? currentAbility(this.state, leader, this.def(leader), "leadership", this.deps.catalog)
          : 0;
        if (leadDamage > 0) {
          this.addNormalDamage(fleet, leadDamage);
          this.checkNeutralization(fleet);
        }
        this.log("public", `${this.name(actor)} gains control of ${this.def(fleet).name}.`);
      } else if (op.op === "discardTopOfDeck") {
        const amount =
          op.amount === "shadowPlusVorlon"
            ? this.state.shadowInfluence + this.state.vorlonInfluence
            : op.amount;
        const order = this.state.deckOrder[actor] ?? [];
        const take = Math.min(amount, order.length);
        this.withDiscardBatch(() => {
          for (const id of order.slice(0, take)) {
            const card = this.state.instances[id];
            if (card) {
              this.moveZone(card, "discard");
              card.faceDown = false;
            }
          }
        });
        this.state.deckOrder[actor] = order.slice(take);
        this.log("public", `${this.name(actor)} discards ${take} card(s) from the top of the deck.`);
      } else if (op.op === "endShadowWar") {
        this.resolveEndShadowWar(op);
      } else if (op.op === "offerDiscardCardsRequiringShadowVorlonMarks") {
        this.beginDiscardSvMarkCards(0, false);
        return;
      } else if (op.op === "shadowAssaultWinChoice") {
        this.beginShadowAssaultWinChoice(actor, source);
        return;
      } else if (op.op === "removeNamedFromTargetDiscard") {
        const targetSeat = this.targetSeat(targets, actor);
        const names = new Set(op.names.map((name) => name.toLowerCase()));
        const candidate = Object.values(this.state.instances).find(
          (card) =>
            card.zone === "discard" &&
            card.ownerSeat === targetSeat &&
            names.has(this.def(card).name.toLowerCase()),
        );
        if (!candidate) throw new Error("That discard pile has no matching card.");
        this.removeInstance(candidate, "removed");
        loseInfluence(faction(this.state, targetSeat), op.loseInfluence, 3);
        this.log("public", `${this.def(candidate).name} is removed from the game.`);
      } else if (op.op === "removeRetrievingCardFromGame") {
        const retrievingId = this.state.pendingDiscardRetrieval?.cardId ?? this.retrievingCardId;
        const card = retrievingId ? this.state.instances[retrievingId] : undefined;
        if (!card) throw new Error("There is no retrieving card.");
        const retrieval=this.state.pendingDiscardRetrieval;
        if(retrieval && (card.zone!=="discard" || (retrieval.generation!==undefined && card.entryGeneration!==retrieval.generation) || (retrieval.ownerSeat!==undefined && card.ownerSeat!==retrieval.ownerSeat)))continue;

        this.removeInstance(card, "removed");
        this.retrievingCardId = null;
        this.log("public", `${this.def(card).name} is removed from the game (Lost Opportunities).`);
      } else if (op.op === "removeConflictTargetFromGame") {
        const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict?.targetLocationId) throw new Error("That conflict has no location target.");
        const location = this.state.instances[conflict.targetLocationId];
        if (!location) throw new Error("The location target is missing.");
        this.removeInstance(location, "removed");
        this.log("public", `${this.def(location).name} is removed from the game.`);
      } else if (op.op === "sponsorTargetFromDiscardToSupport") {
        const location = this.state.instances[targets[0] ?? ""];
        if (!location || location.zone !== "discard" || this.def(location).primaryType !== "location") {
          throw new Error("Choose a location in a discard pile.");
        }
        if (!this.identityAllows(this.def(location))) throw new Error("That location identity cannot enter play.");
        this.enterPlay(location, "support", actor, "sponsor");
        location.suppressed = false;
        location.capturedFromSeat = null;
        location.captureMethod = null;
        location.suppressionClearedUntilEot = false;
        this.log("public", `${this.name(actor)} sponsors ${this.def(location).name} from discard.`);
      } else if (op.op === "clearSuppressionUntilEot") {
        const location = this.state.instances[targets[0] ?? ""];
        if (!location || this.def(location).primaryType !== "location") {
          throw new Error("Choose a captured location.");
        }
        if (!this.grantActionEffect(source,location,"clearSuppression")) { location.suppressed = false; location.suppressionClearedUntilEot = true; }
        this.log("public", `${this.name(actor)} may use ${this.def(location).name}'s effect text this turn.`);
      } else if (op.op === "attachSelfAsEnhancementOnConflictTarget") {
        const conflict =
          this.state.conflicts.find((entry) => entry.id === this.conflictRewardContextId) ??
          this.currentResolving() ??
          this.state.conflicts.find((entry) => entry.status === "resolved");
        if (!conflict?.targetCardId) throw new Error("That conflict has no card target.");
        const host = this.state.instances[conflict.targetCardId];
        if (!host) throw new Error("The conflict target is missing.");
        // R2:p123:e11: the conflict can succeed without attaching an enhancement.
        if (!this.hostTextBlanked(host) && this.behavior(host)?.fleet?.cannotBeEnhanced) continue;
        this.moveZone(source, "support");
        source.faceDown = false;
        source.controllerSeat = actor;
        source.attachedTo = host.id;
        this.log("public", `${this.def(source).name} becomes an enhancement on ${this.def(host).name}.`);
      } else if (op.op === "attachSelfAsFactionEnhancement") {
        this.moveZone(source, "support");
        source.faceDown = false;
        source.controllerSeat = actor;
        source.attachedTo = null;
        this.log("public", `${this.def(source).name} becomes a faction enhancement for ${this.name(actor)}.`);
      } else if (op.op === "removeNamedFromPlay") {
        const names = new Set(op.names.map((name) => name.toLowerCase()));
        for (const card of Object.values(this.state.instances)) {
          if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") continue;
          if (!names.has(this.def(card).name.toLowerCase())) continue;
          this.removeInstance(card, "removed");
          if (op.banFromReentry) this.banIdentity(this.def(card));
          this.log("public", `${this.def(card).name} is removed from the game.`);
        }
      } else if (op.op === "takeNamedOutsideIntoSupport") {
        const needle = op.name.toLowerCase();
        let picked = Object.values(this.state.instances).find(
          (card) =>
            card.ownerSeat === actor &&
            card.zone === "outside" &&
            !card.storedOnInstanceId &&
            this.def(card).name.toLowerCase() === needle,
        );
        if (!picked) {
          const definition = [...this.deps.catalog.values()].find(
            (entry) => entry.name.toLowerCase() === needle && entry.coverageByRuleset[this.state.manifest.rulesetId] !== undefined,
          );
          if (!definition) throw new Error(`${op.name} is not available outside the game.`);
          picked = this.makeInstance(actor, definition.id, "outside");
        }
        this.enterPlay(picked, "support", actor, "putIntoPlay");
        if (op.grantFreeReplaceWith) picked.freeReplaceWithName = op.grantFreeReplaceWith;
        this.log("public", `${this.name(actor)} puts ${this.def(picked).name} into support from outside the game.`);
      } else if (op.op === "adjustMutualTensionWithRace") {
        const fromRace = faction(this.state, actor).race;
        const toRace = op.race;
        if (fromRace === toRace) {
          this.log("public", "Mutual tension with the same race does nothing.");
          continue;
        }
        const applyDirected = (from: string, to: string, delta: number) => {
          const key = tensionKey(from, to);
          if (!(key in this.state.tensions)) this.state.tensions[key] = 2;
          const before = this.state.tensions[key] ?? 2;
          this.setTension(key, before + delta);
          this.recordTensionChange(key, (this.state.tensions[key] ?? 2) - before);
        };
        applyDirected(fromRace, toRace, op.amount);
        applyDirected(toRace, fromRace, op.amount);
      } else if (op.op === "playerVoteTakeOutsideIntoHand") {
        const outside = this.state.instances[targets[0] ?? ""];
        if (!outside || outside.ownerSeat !== actor || outside.zone !== "outside") {
          throw new Error("Choose an outside-game card to show.");
        }
        this.log("public", `${this.name(actor)} shows ${this.def(outside).name} from outside the game.`);
        this.state.playerVoteEffect = {
          kind: "takeOutsideIntoHand",
          actorSeat: actor,
          outsideId: outside.id,
        };
        this.openPlayerVote(actor);
        return;
      } else if (op.op === "becomePsiCorps") {
        this.resolveBecomePsiCorps(actor);
      } else if (op.op === "denshaWin") {
        this.resolveDenshaWin(actor);
      } else if (op.op === "denshaLose") {
        this.resolveDenshaLose(actor);
      } else if (op.op === "stealInitiatorNonInfluenceBenefits") {
        this.resolveStealInitiatorNonInfluenceBenefits(actor);
      } else if (op.op === "spotlightReplayAftermaths") {
        this.resolveSpotlightReplayAftermaths(actor);
      } else if (op.op === "babylon4RebuildOffers") {
        this.beginBabylon4RebuildOffers();
        return;
      }
      this.checkShadowWarThreshold();
    }
    } finally {this.recordBabylonMilestone();this.damageSourceId=priorDamageSource;this.damageSourceRefs=priorDamageRefs;}
  }

  private recordBenefit(
    partial: Omit<OperationRecord, "id" | "reversible" | "reversed" | "conflictId" | "aftermathPlayId"> & {
      conflictId?: string;
      aftermathPlayId?: string;
    },
  ): void {
    const conflictId = partial.conflictId ?? this.conflictRewardContextId ?? undefined;
    const aftermathPlayId = partial.aftermathPlayId ?? this.aftermathPlayContextId ?? undefined;
    if (!conflictId && !aftermathPlayId && !this.recordingEventEffects) return;
    this.state.operations.push({
      id: `op-${this.state.nextSerial++}`,
      reversible: true,
      reversed: false,
      conflictId,
      aftermathPlayId,
      ...partial,
    });
  }

  private isInfluenceBenefitKind(kind: OperationKind): boolean {
    return (
      kind === "gainInfluence" ||
      kind === "loseInfluence" ||
      kind === "babylonInfluence" ||
      kind === "shadowInfluence" ||
      kind === "vorlonInfluence"
    );
  }

  private benefitBelongsToConflict(entry: OperationRecord, conflictId: string): boolean {
    if (entry.conflictId === conflictId) return true;
    if (!entry.aftermathPlayId) return false;
    return this.state.aftermathPlays.some(
      (play) => play.id === entry.aftermathPlayId && play.conflictId === conflictId,
    );
  }

  private reverseBenefit(entry: OperationRecord, grantToSeat?: string): void {
    if(entry.kind==="gainInfluence" || entry.kind==="loseInfluence"){
      if(entry.reversed || !entry.reversible)return;
      const recipient=faction(this.state,entry.seatId);
      if(entry.kind==="gainInfluence")loseInfluence(recipient,entry.amount,3);
      else {recipient.influenceRating+=entry.amount;recipient.appliedInfluence+=entry.ordinaryApplied ?? 0;}
      entry.reversed=true;return;
    }

    if (entry.kind === "directedChange") {
      if (entry.reversed || !entry.reversible) return;
      const change = this.state.changeLog.find(change => change.id === entry.ruleEffectId);
      if (change && !change.reversed) {
        if (change.tensionKey) this.setTension(change.tensionKey, (this.state.tensions[change.tensionKey] ?? 2) - change.amount);
        else if (change.unrestSeatId) {
          const seat = faction(this.state, change.unrestSeatId); seat.unrest = clampTension(seat.unrest - change.amount);
          this.discardAftermathsOnHostFactionUnrest(seat.seatId);
        }
        change.reversed = true;
      }
      entry.reversed = true; return;
    }
    if (entry.kind === "readyAction" && entry.readyReceipt) { this.reverseReadyAction(entry.readyReceipt); return; }
    if (entry.kind === "forcedRotation") {
      const target = this.state.instances[entry.targetInstanceId!];
      if (target && this.inPlay(target) && target.entryGeneration===entry.targetEntryGeneration && target.rotationSequence===entry.effectSequence && entry.effectTurn===this.state.turn) target.rotated=false;
    } else if (entry.kind === "readySkip") {
      if (entry.reversed || !entry.reversible) return; const target = entry.targetInstanceId ? this.state.instances[entry.targetInstanceId] : undefined;
      if (target && target.entryGeneration === entry.targetEntryGeneration) target.readySkips = (target.readySkips ?? []).filter(skip => skip.id !== entry.combatRestrictionId);
      entry.reversed = true; return;
    }
    if ((entry.kind === "attackResistance" || entry.kind === "chaos") && entry.targetInstanceId) {
      if (entry.reversed || !entry.reversible) return;
      const target = this.state.instances[entry.targetInstanceId];
      if (target && this.inPlay(target) && target.entryGeneration === entry.targetEntryGeneration) {
        if (entry.kind === "chaos") target.chaos = Math.max(0, target.chaos - entry.amount);
        else if (entry.effectTurn === this.state.turn) target.attackDamageResistUntilEot = Math.max(0, (target.attackDamageResistUntilEot ?? 0) - entry.amount);
      }
      entry.reversed = true; return;
    }
    if(entry.kind === "readyPayment") {
      this.state.readyPayments=(this.state.readyPayments ?? []).filter(payment=>payment.id!==entry.ruleEffectId);
    } else if (entry.kind === "scheduledInfluence") {
      const seat = faction(this.state, entry.seatId), grant = seat.scheduledInfluence?.find(grant => grant.id === entry.ruleEffectId);
      if (grant?.activated && !grant.purpose && grant.turn === this.state.turn) seat.temporaryInfluence = Math.max(0, seat.temporaryInfluence - (grant.remaining ?? grant.amount));
      seat.scheduledInfluence = (seat.scheduledInfluence ?? []).filter(grant => grant.id !== entry.ruleEffectId);
    } else if (entry.kind === "eventZoneChange" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId], removed = entry.discardedEnhancement;
      const host = removed?.attachedTo ? this.state.instances[removed.attachedTo] : undefined;
      if (target?.entryGeneration === entry.targetEntryGeneration && target.controllerSeat === entry.priorController) {
        if (entry.zoneChange === "promote" && target.zone === "innerCircle" && entry.zoneBefore) this.moveZone(target, entry.zoneBefore);
        else if (entry.zoneChange === "discard" && target.zone === "discard" && removed && (!removed.attachedTo || (host && this.inPlay(host) && host.entryGeneration === entry.restoredHostGeneration))) {
          // Undo only the fields cleared by removal, retaining later unrelated mark/damage changes.
          this.moveZone(target,removed.zone);
          Object.assign(target, structuredClone(removed));
          for (const child of entry.discardedChildren ?? []) {const live = this.state.instances[child.id];if (live?.zone === "discard" && live.entryGeneration === child.generation) this.moveZone(live, child.zone);}
          this.reconcileAttachedMarkPurges();
        }
      }
    } else if (entry.kind === "conflictStrength") {
      const conflict = this.state.conflicts.find(value => value.id === entry.targetConflictId);
      if (conflict) conflict.strengthAdjustments = (conflict.strengthAdjustments ?? []).filter(effect => effect.id !== entry.ruleEffectId);
      entry.reversed = true; return;
    }
    if(entry.kind==="participationEffect"){
      this.state.participationEffects=(this.state.participationEffects??[]).filter(effect=>effect.id!==entry.ruleEffectId);entry.reversed=true;return;
    }
    if(entry.kind==="participationWithdrawal"){
      const target=this.state.instances[entry.targetInstanceId!];
      if(target && this.inPlay(target) && target.entryGeneration===entry.targetEntryGeneration && entry.effectTurn===this.state.turn)for(const saved of entry.withdrawnCommitments??[]){
        const conflict=this.state.conflicts.find(conflict=>conflict.id===saved.conflictId);
        if(conflict?.status==="initiated" && (saved.entry.entryGeneration===undefined || saved.entry.entryGeneration===target.entryGeneration) && actionActive(this.state,saved.entry.cardActionId) && !conflict.commitments.some(current=>current.instanceId===target.id && current.role===saved.entry.role && current.leadingFleetId===saved.entry.leadingFleetId))conflict.commitments.push(structuredClone(saved.entry));
      }
      entry.reversed=true;return;
    }
    if (entry.kind === "conflictPolicy") {
      this.state.conflictPolicies = (this.state.conflictPolicies ?? []).filter(effect => effect.id !== entry.ruleEffectId);
      entry.reversed = true; return;
    }
    if (entry.kind === "turnRule") {
      this.state.turnRules = (this.state.turnRules ?? []).filter(effect => effect.id !== entry.ruleEffectId);
      entry.reversed = true; return;
    }
    if (entry.reversed || !entry.reversible) return;
    if (entry.kind === "garrisonDuty" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId];
      const seat = faction(this.state, entry.seatId); const before = seat.unrest;
      seat.unrest = clampTension(seat.unrest - entry.amount); this.recordUnrestChange(entry.seatId, seat.unrest - before);
      if (target && this.inPlay(target) && target.entryGeneration === entry.targetEntryGeneration && target.neutralizedAtSequence === entry.effectSequence) target.neutralized = false;
    } else if(entry.kind==="abilityActionGrant"){
      if(entry.reversed || !entry.reversible)return;
      this.state.grantedAbilityActions=this.state.grantedAbilityActions?.filter(g=>g.id!==entry.ruleEffectId);
    } else if (entry.kind === "conflictParticipationMark") {
      if(entry.reversed || !entry.reversible)return;
      const conflict=this.state.conflicts.find(c=>c.id===entry.targetConflictId);
      if(conflict)conflict.participationMarkGrants=(conflict.participationMarkGrants??[]).filter(g=>g.id!==entry.combatRestrictionId);
      for(const host of Object.values(this.state.instances))host.contextualMarkGrants=host.contextualMarkGrants?.filter(g=>g.id!==entry.combatRestrictionId && g.originId!==entry.combatRestrictionId);
    } else if(entry.kind==="contextualMarkGrant" && entry.targetInstanceId){
      if(entry.reversed || !entry.reversible)return;
      const host=this.state.instances[entry.targetInstanceId],grant=host?.entryGeneration===entry.targetEntryGeneration?host.contextualMarkGrants?.find(g=>g.id===entry.combatRestrictionId):undefined;
      for(const card of Object.values(this.state.instances))card.contextualMarkGrants=card.contextualMarkGrants?.filter(g=>g.id!==entry.combatRestrictionId && g.originId!==entry.combatRestrictionId);
      if(grantToSeat && grant && grant.amount>grant.purged){const dest=this.ambassadorCard(faction(this.state,grantToSeat));if(dest)addContextualMark(dest,{...grant,id:`stolen-mark-${this.state.nextSerial++}`,amount:Math.max(0,grant.amount-grant.purged)});}
    } else if (entry.kind === "contextualMarkPurge" && entry.targetInstanceId) {
      if (entry.reversed || !entry.reversible) return;
      const target = this.state.instances[entry.targetInstanceId];
      if (target?.entryGeneration === entry.targetEntryGeneration) {
        const grant = target.contextualMarkGrants?.find(grant => grant.id === entry.combatRestrictionId && grant.recipientGeneration === target.entryGeneration);
        if (grant) grant.purged = Math.max(0, grant.purged - entry.amount);
      }
    } else if (entry.kind === "temporaryMarkGrant" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId];
      if (target?.entryGeneration === entry.targetEntryGeneration) target.temporaryMarkGrants = (target.temporaryMarkGrants ?? []).filter(grant => grant.id !== entry.combatRestrictionId);
    } else if (entry.kind === "conflictDiscard" && entry.targetInstanceId && entry.discardedConflict) {
      const saved = entry.discardedConflict; const card = this.state.instances[entry.targetInstanceId];
      const conflict = this.state.conflicts.find(value => value.id === saved.id);
      if (conflict?.status === "canceled" && card?.zone === "discard" && card.entryGeneration === entry.targetEntryGeneration) {
        conflict.status = saved.status; this.moveZone(card, saved.zone); card.faceDown = saved.faceDown;
      }
    } else if (entry.kind === "leadershipClear" && entry.targetInstanceId && entry.clearedLeadership) {
      const target = this.state.instances[entry.targetInstanceId];
      const prior = entry.clearedLeadership;
      const fleet = this.state.instances[prior.fleetId];
      if (target && fleet && target.entryGeneration === entry.targetEntryGeneration &&
          fleet.entryGeneration === prior.fleetGeneration && this.inPlay(target) && this.inPlay(fleet) &&
          !target.neutralized && !fleet.neutralized &&
          target.controllerSeat === fleet.controllerSeat &&
          !Object.values(this.state.instances).some(card => ledFleetIds(this.state, card).includes(fleet.id))) {
        if(!target.leaderOf)target.leaderOf = fleet.id;else (target.additionalLeaderOf ??= []).push(fleet.id);
        target.sustainLeadership = prior.sustained;
        for (const saved of prior.commitments) {
          const conflict = this.state.conflicts.find(value => value.id === saved.conflictId);
          if (conflict?.status === "initiated" && !conflict.commitments.some(value => value.instanceId === target.id)) {
            conflict.commitments.push({ ...saved.commitment });
          }
        }
      }
    } else if (entry.kind === "oppositionPermission" && entry.targetConflictId && entry.ability) {
      const conflict = this.state.conflicts.find(value => value.id === entry.targetConflictId);
      if (conflict) {
        const remaining = this.state.operations.filter(value => value.id !== entry.id &&
          value.kind === "oppositionPermission" && value.targetConflictId === entry.targetConflictId &&
          value.ability === entry.ability && !value.reversed);
        conflict.alternateOppositionAbilities = (conflict.alternateOppositionAbilities ?? []).filter(value => value !== entry.ability);
        conflict.halfAlternateOppositionAbilities = (conflict.halfAlternateOppositionAbilities ?? []).filter(value => value !== entry.ability);
        if (entry.oppositionBaseline || remaining.length) conflict.alternateOppositionAbilities.push(entry.ability);
        if (entry.halfOppositionBaseline || remaining.some(value => value.halfOppositionGrant)) conflict.halfAlternateOppositionAbilities.push(entry.ability);
      }
    } else if (entry.kind === "attachedMarkPurge" && entry.targetInstanceId && entry.mark) {
      const target = this.state.instances[entry.targetInstanceId];
      if (target?.entryGeneration === entry.targetEntryGeneration && this.inPlay(target)) target.purgedAttachedMarks = { ...target.purgedAttachedMarks, [entry.mark]: Math.max(0, (target.purgedAttachedMarks?.[entry.mark] ?? 0) - entry.amount) };
    } else if ((entry.kind === "forcedApplication" || entry.kind === "effectTextApplication")) {
      if (entry.effectTurn === this.state.turn) {
        const recipient = faction(this.state, entry.seatId);
        recipient.appliedInfluence = Math.max(0, recipient.appliedInfluence - (entry.ordinaryApplied ?? 0));
        recipient.temporaryInfluence += entry.temporaryApplied ?? 0;
        let refund = entry.temporaryApplied ?? 0;
        for (const grant of recipient.scheduledInfluence ?? []) if (grant.activated && !grant.suspended && !grant.purpose && grant.turn === this.state.turn && refund > 0) { const restored = Math.min(refund, grant.amount - (grant.remaining ?? grant.amount)); grant.remaining = (grant.remaining ?? grant.amount) + restored; refund -= restored; }
      }
    } else if (entry.kind === "textSuppression" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId];
      if (target?.entryGeneration === entry.targetEntryGeneration) target.textSuppressions = (target.textSuppressions ?? []).filter(effect => effect.id !== entry.combatRestrictionId);
    } else if (entry.kind === "handDiscard" && entry.targetInstanceId) {
      const card = this.state.instances[entry.targetInstanceId];
      if (card?.zone === "discard" && card.ownerSeat === entry.seatId && card.entryGeneration === entry.targetEntryGeneration) {
        this.moveZone(card, "hand"); card.faceDown = true; card.controllerSeat = card.ownerSeat;
        card.secretKey = `hand-${card.id}-${this.state.nextSerial++}`;
      }
    } else if (entry.kind === "damageRemoval" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId];
      if (target && this.inPlay(target) && target.entryGeneration === entry.targetEntryGeneration) {
        if (entry.severeRemoval) target.severeDamage += entry.amount;
        else {target.normalDamage+=entry.amount;target.lastNormalDamageTurn=this.state.turn;}
        if (entry.repairRemoval && entry.effectTurn === this.state.turn) target.normalDamageRemovedThisTurn = Math.max(0, (target.normalDamageRemovedThisTurn ?? 0) - entry.amount);
        this.checkNeutralization(target);
      }
    } else if (entry.kind === "damage" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId];
      if (target?.entryGeneration === entry.targetEntryGeneration && this.inPlay(target)) {if(entry.severeDamage)target.severeDamage=Math.max(0,target.severeDamage-entry.amount);else target.normalDamage = Math.max(0, target.normalDamage - entry.amount);}
    } else if (entry.kind === "discardRetrieval" && entry.targetInstanceId) {
      if (entry.reversed || !entry.reversible) return;
      const card = this.state.instances[entry.targetInstanceId];
      if (card?.zone === "hand" && card.ownerSeat === entry.seatId && (entry.targetEntryGeneration === undefined || card.entryGeneration === entry.targetEntryGeneration) && (entry.retrievalHandKey === undefined || card.secretKey === entry.retrievalHandKey)) {
        this.moveZone(card, "discard"); card.faceDown = false;
        this.log("public", `${this.def(card).name} returns to discard (event reversed).`);
      }
    } else if (entry.kind === "combatRestriction" && entry.targetInstanceId) {
      const target = this.state.instances[entry.targetInstanceId];
      if (target && target.entryGeneration === entry.targetEntryGeneration) target.combatRestrictions = (target.combatRestrictions ?? []).filter(effect => effect.id !== entry.combatRestrictionId);
    } else if (entry.kind === "powerBonus") {
      faction(this.state, entry.seatId).powerBonus -= entry.amount;
      if (grantToSeat) faction(this.state, grantToSeat).powerBonus += entry.amount;
    } else if (entry.kind === "markGrant" && entry.mark && entry.targetInstanceId) {
      const host = this.state.instances[entry.targetInstanceId];
      if (host && (entry.targetEntryGeneration === undefined || host.entryGeneration === entry.targetEntryGeneration)) host.marks[entry.mark] = Math.max(0, (host.marks[entry.mark] ?? 0) - entry.amount);
      if (grantToSeat) {
        const dest =
          this.ambassadorCard(faction(this.state, grantToSeat)) ??
          controlled(this.state, grantToSeat).find((card) => this.def(card).primaryType === "character");
        if (dest) dest.marks[entry.mark] = (dest.marks[entry.mark] ?? 0) + entry.amount;
      }
    } else if (entry.kind === "babylonInfluence") {
      this.state.babylon5Influence = Math.max(0, this.state.babylon5Influence - entry.amount);
    } else if (entry.kind === "shadowInfluence") {
      this.state.shadowInfluence = Math.max(0, this.state.shadowInfluence - entry.amount);
    } else if (entry.kind === "vorlonInfluence") {
      this.state.vorlonInfluence = Math.max(0, this.state.vorlonInfluence - entry.amount);
    } else if (entry.kind === "printedAbility" && entry.ability && entry.targetInstanceId) {
      const host = this.state.instances[entry.targetInstanceId];
      if (host && (entry.targetEntryGeneration===undefined || host.entryGeneration===entry.targetEntryGeneration)) host.printedDelta[entry.ability] = (host.printedDelta[entry.ability] ?? 0) - entry.amount;
      if (grantToSeat) {
        const dest = this.ambassadorCard(faction(this.state, grantToSeat));
        if (dest) dest.printedDelta[entry.ability] = (dest.printedDelta[entry.ability] ?? 0) + entry.amount;
      }
    } else if (entry.kind === "continuousAbility" && entry.ability && entry.targetInstanceId && !(entry.until === "endOfTurn" && entry.effectTurn !== undefined && entry.effectTurn !== this.state.turn)) {
      const host = this.state.instances[entry.targetInstanceId];
      if (host && (entry.targetEntryGeneration === undefined || host.entryGeneration === entry.targetEntryGeneration)) {
        const idx = host.continuous.findIndex(
          (mod) =>
            mod.ability === entry.ability &&
            mod.amount === entry.amount &&
            mod.sourceId === entry.sourceInstanceId,
        );
        if (idx >= 0) host.continuous.splice(idx, 1);
      }
      if (grantToSeat) {
        const dest = this.ambassadorCard(faction(this.state, grantToSeat));
        if (dest) {
          dest.continuous.push({
            ability: entry.ability,
            amount: entry.amount,
            until: entry.until ?? "endOfTurn",
            sourceId: entry.sourceInstanceId ?? dest.id,
            createsPsi: Boolean(entry.createsPsi),
            afterModifiers: entry.afterModifiers,
          });
        }
      }
    }
    entry.reversed = true;
  }

  private resolveStealInitiatorNonInfluenceBenefits(actor: string): void {
    const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict) throw new Error("There is no resolving conflict.");
    let count = 0;
    for (const entry of this.state.operations) {
      if (entry.reversed || !entry.reversible) continue;
      if (this.isInfluenceBenefitKind(entry.kind)) continue;
      if (entry.seatId !== conflict.initiatorSeat) continue;
      if (!this.benefitBelongsToConflict(entry, conflict.id)) continue;
      this.reverseBenefit(entry, actor);
      count += 1;
    }
    this.log(
      "public",
      count > 0
        ? `${this.name(actor)} steals ${count} non-influence benefit(s) from the initiator.`
        : `${this.name(actor)} finds no non-influence benefits to steal.`,
    );
  }

  private resolveSpotlightReplayAftermaths(actor: string): void {
    const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict) throw new Error("There is no resolving conflict.");
    const initiator = conflict.initiatorSeat;
    const plays = this.state.aftermathPlays
      .filter((play) => play.conflictId === conflict.id && !play.reversed)
      .sort((a, b) => a.sequence - b.sequence);
    for (const play of plays) {
      const affectedOps = play.operationIds
        .map((opId) => this.state.operations.find((op) => op.id === opId))
        .filter((entry): entry is OperationRecord => entry != null && !entry.reversed);
      const hitsInitiator = affectedOps.some((entry) => {
        if (entry.seatId === initiator) return true;
        if (!entry.targetInstanceId) return false;
        return this.state.instances[entry.targetInstanceId]?.controllerSeat === initiator;
      });
      if (!hitsInitiator) continue;
      for (const entry of affectedOps) {
        if (entry.seatId === initiator) this.reverseBenefit(entry);
        else if (entry.targetInstanceId) {
          const target = this.state.instances[entry.targetInstanceId];
          if (target?.controllerSeat === initiator) this.reverseBenefit(entry);
        }
      }
      play.reversed = true;
      try {
        const ops = JSON.parse(play.opsJson) as EffectOp[];
        const retargeted = play.targets.map((targetId) => {
          const original = this.state.instances[targetId];
          if (!original || original.controllerSeat !== initiator) return targetId;
          if (this.def(original).primaryType === "character") {
            return this.ambassadorCard(faction(this.state, actor))?.id ?? targetId;
          }
          return targetId;
        });
        const source =
          Object.values(this.state.instances).find(
            (card) => card.definitionId === play.definitionId && (card.zone === "discard" || (ops.some(op=>op.op==="contextualAttackMark") && this.inPlay(card))),
          ) ??
          this.ambassadorCard(faction(this.state, actor)) ??
          Object.values(this.state.instances).find((card) => card.controllerSeat === actor);
        if (!source) throw new Error("No source for spotlight replay.");
        const replay = getBehavior(this.deps.catalog.get(play.definitionId)?.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.aftermath;
        if (replay?.target === "initiator-faction" && actor !== initiator) {
          this.log("public", "The aftermath requires the conflict initiator as its target and cannot be replayed on this faction.");
          continue;
        }
        this.applyOps(actor, source, ops, retargeted);
        this.log("public", `${this.name(actor)} replays aftermath effects onto their faction.`);
      } catch {
        this.log("public", `${this.name(actor)} cannot replay an aftermath onto their faction.`);
      }
    }
  }

  private beginBabylon4RebuildOffers(): void {
    const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict) throw new Error("There is no resolving conflict.");
    const opposed = new Set(
      conflict.commitments.filter((entry) => entry.role === "oppose").map((entry) => entry.seatId),
    );
    const seats = activeFactions(this.state)
      .map((entry) => entry.seatId)
      .filter((seatId) => !opposed.has(seatId));
    if (seats.length === 0) {
      this.log("public", "No faction is eligible for the Babylon 4 rebuild.");
      return;
    }
    this.state.babylon4Rebuild = { conflictId: conflict.id, seats, index: 0, step: "offer" };
    this.promptBabylon4Step();
  }

  private promptBabylon4Step(): void {
    const rebuild = this.state.babylon4Rebuild;
    if (!rebuild) return;
    if (rebuild.index >= rebuild.seats.length) {
      this.state.babylon4Rebuild = null;
      this.openAftermath();
      return;
    }
    const seatId = rebuild.seats[rebuild.index]!;
    if (rebuild.step === "offer") {
      this.prompt(this.choice({
        chooserSeat: seatId,
        kind: "babylon4-offer",
        optional: true,
        visibility: "public",
        prompt: "Accept the Babylon 4 deck rebuild?",
        publicPrompt: `${this.name(seatId)} may rebuild their deck.`,
        options: [
          { id: "accept", label: "Rebuild hand and deck" },
          { id: "decline", label: "Decline" },
        ],
        min: 1,
        max: 1,
        resume: { flow: "babylon4-offer" },
      }));
      return;
    }
    if (rebuild.step === "remove-deck") {
      const deck = this.deck(seatId);
      const options = [
        { id: "none", label: "Remove no cards" },
        ...deck.map((card) => ({ id: card.id, label: this.def(card).name })),
      ];
      this.prompt(this.choice({
        chooserSeat: seatId,
        kind: "babylon4-remove",
        optional: true,
        visibility: "chooser",
        prompt: "Remove up to 10 cards from your deck (from the game).",
        publicPrompt: `${this.name(seatId)} is removing cards from their deck.`,
        options,
        min: 1,
        max: Math.min(11, options.length),
        resume: { flow: "babylon4-remove" },
      }));
      return;
    }
    if (rebuild.step === "add-outside") {
      const outside = Object.values(this.state.instances).filter(
        (card) => card.ownerSeat === seatId && card.zone === "outside" && !card.storedOnInstanceId,
      );
      const options = [
        { id: "none", label: "Add no cards" },
        ...outside.map((card) => ({ id: card.id, label: this.def(card).name })),
      ];
      this.prompt(this.choice({
        chooserSeat: seatId,
        kind: "babylon4-add",
        optional: true,
        visibility: "chooser",
        prompt: "Add up to 10 cards from outside the game into your deck.",
        publicPrompt: `${this.name(seatId)} is adding outside cards.`,
        options,
        min: 1,
        max: Math.min(11, options.length),
        resume: { flow: "babylon4-add" },
      }));
      return;
    }
    // pick-hand
    const deck = this.deck(seatId);
    const need = Math.min(5, deck.length);
    if (need === 0) {
      this.finishBabylon4Seat(seatId);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "babylon4-hand",
      optional: false,
      visibility: "chooser",
      prompt: `Choose ${need} card(s) for your new hand.`,
      publicPrompt: `${this.name(seatId)} is selecting a new hand.`,
      options: deck.map((card) => ({ id: card.id, label: this.def(card).name })),
      min: need,
      max: need,
      resume: { flow: "babylon4-hand" },
    }));
  }

  private finishBabylon4Offer(actor: string, option: string): void {
    const rebuild = this.state.babylon4Rebuild;
    if (!rebuild || rebuild.seats[rebuild.index] !== actor) throw new Error("Babylon 4 offer mismatch.");
    if (option === "decline") {
      rebuild.index += 1;
      rebuild.step = "offer";
      this.promptBabylon4Step();
      return;
    }
    // Place hand into deck.
    for (const card of this.hand(actor)) {
      this.moveZone(card, "deck");
      card.faceDown = true;
      this.state.deckOrder[actor] = [...(this.state.deckOrder[actor] ?? []), card.id];
    }
    rebuild.step = "remove-deck";
    this.promptBabylon4Step();
  }

  private finishBabylon4Remove(actor: string, optionIds: string[]): void {
    const rebuild = this.state.babylon4Rebuild;
    if (!rebuild || rebuild.seats[rebuild.index] !== actor) throw new Error("Babylon 4 remove mismatch.");
    const picks = optionIds.filter((id) => id !== "none").slice(0, 10);
    for (const id of picks) {
      const card = this.state.instances[id];
      if (!card || card.ownerSeat !== actor || card.zone !== "deck") continue;
      this.removeInstance(card, "removed");
      this.state.deckOrder[actor] = (this.state.deckOrder[actor] ?? []).filter((entry) => entry !== id);
    }
    rebuild.step = "add-outside";
    this.promptBabylon4Step();
  }

  private finishBabylon4Add(actor: string, optionIds: string[]): void {
    const rebuild = this.state.babylon4Rebuild;
    if (!rebuild || rebuild.seats[rebuild.index] !== actor) throw new Error("Babylon 4 add mismatch.");
    const picks = optionIds.filter((id) => id !== "none").slice(0, 10);
    for (const id of picks) {
      const card = this.state.instances[id];
      if (!card || card.ownerSeat !== actor || card.zone !== "outside") continue;
      this.moveZone(card, "deck");
      card.faceDown = true;
      this.state.deckOrder[actor] = [...(this.state.deckOrder[actor] ?? []), card.id];
    }
    rebuild.step = "pick-hand";
    this.promptBabylon4Step();
  }

  private finishBabylon4Hand(actor: string, optionIds: string[]): void {
    const rebuild = this.state.babylon4Rebuild;
    if (!rebuild || rebuild.seats[rebuild.index] !== actor) throw new Error("Babylon 4 hand mismatch.");
    for (const id of optionIds) {
      const card = this.state.instances[id];
      if (!card || card.ownerSeat !== actor || card.zone !== "deck") continue;
      this.moveZone(card, "hand");
      card.faceDown = true;
      card.secretKey = `hand-${card.id}-${this.state.nextSerial++}`;
      this.state.deckOrder[actor] = (this.state.deckOrder[actor] ?? []).filter((entry) => entry !== id);
    }
    this.finishBabylon4Seat(actor);
  }

  private finishBabylon4Seat(actor: string): void {
    const order = this.state.deckOrder[actor] ?? [];
    const shuffled = makeRng(this.state).shuffle([...order], `babylon4:${actor}`);
    this.state.deckOrder[actor] = shuffled;
    shuffled.forEach((id, index) => {
      const card = this.state.instances[id];
      if (!card) return;
      this.moveZone(card, "deck");
      card.faceDown = true;
      card.secretKey = `deck-${actor}-${this.state.nextSerial++}-${index}`;
    });
    this.log("public", `${this.name(actor)} finishes the Babylon 4 rebuild and shuffles.`);
    const rebuild = this.state.babylon4Rebuild;
    if (!rebuild) return;
    rebuild.index += 1;
    rebuild.step = "offer";
    this.promptBabylon4Step();
  }

  private purgeMarkBlocked(mark: MarkName): boolean {
    return Object.values(this.state.instances).some((card) => {
      if (card.zone !== "support" && card.zone !== "innerCircle") return false;
      if (this.hostTextBlanked(card)) return false;
      const blocked = this.behavior(card)?.character?.blockPurgeMarksWhileInPlay;
      return Boolean(blocked?.includes(mark));
    });
  }

  private findCatalogByName(name: string): CardDefinition | undefined {
    const needle = name.toLowerCase();
    return [...this.deps.catalog.values()].find((entry) => entry.name.toLowerCase() === needle);
  }

  private findCatalogByBoldTrait(trait: string): CardDefinition | undefined {
    const needle = trait.toLowerCase();
    return [...this.deps.catalog.values()].find((entry) =>
      entry.boldTraits.some((entryTrait) => entryTrait.toLowerCase().includes(needle)),
    );
  }

  private ensureOutsideCard(owner: string, definition: CardDefinition): CardInstance {
    const existing = Object.values(this.state.instances).find(
      (card) =>
        card.ownerSeat === owner &&
        card.zone === "outside" &&
        card.definitionId === definition.id &&
        !card.storedOnInstanceId,
    );
    if (existing) return existing;
    return this.makeInstance(owner, definition.id, "outside");
  }

  private resolveBecomePsiCorps(actor: string): void {
    const seat = faction(this.state, actor);
    if (this.state.factions.some((entry) => !entry.eliminated && entry.psiCorps)) {
      throw new Error("A Psi Corps faction is already in the game.");
    }
    const besterDef = this.findCatalogByName("Alfred Bester");
    if (!besterDef) throw new Error("Alfred Bester is not in the catalog.");
    const assistantDef = this.findCatalogByBoldTrait("Psi Corps Ambassador's Assistant");
    const ambassador = this.ambassadorCard(seat);
    if (!ambassador) throw new Error("You have no ambassador to replace.");
    const marks = { ...ambassador.marks };
    const attachments = Object.values(this.state.instances).filter((card) => card.attachedTo === ambassador.id);
    this.moveZone(ambassador, "removed");
    ambassador.attachedTo = null;
    ambassador.leaderOf = null; ambassador.additionalLeaderOf = undefined;
    const bester = this.ensureOutsideCard(actor, besterDef);
    this.enterPlay(bester, "innerCircle", actor, "replace");
    bester.marks = marks;
    for (const attached of attachments) {
      attached.attachedTo = bester.id;
      this.moveZone(attached, "support");
    }
    this.assignAmbassador(actor, bester);
    this.log("public", `${this.name(actor)} replaces their ambassador with Alfred Bester.`);

    const assistant = controlled(this.state, actor).find(
      (card) =>
        (card.zone === "support" || card.zone === "innerCircle") &&
        this.effectiveBoldTraits(card).some((trait) => /ambassador'?s assistant/i.test(trait)) &&
        card.id !== bester.id,
    );
    if (assistant && assistantDef) {
      const assistMarks = { ...assistant.marks };
      const assistAttach = Object.values(this.state.instances).filter((card) => card.attachedTo === assistant.id);
      this.moveZone(assistant, "removed");
      assistant.attachedTo = null;
      const replacement = this.ensureOutsideCard(actor, assistantDef);
      this.enterPlay(replacement, "support", actor, "replace");
      replacement.marks = assistMarks;
      for (const attached of assistAttach) {
        attached.attachedTo = replacement.id;
        this.moveZone(attached, "support");
      }
      this.log("public", `${this.name(actor)} replaces ${this.def(assistant).name} with ${assistantDef.name}.`);
    }
    seat.psiCorps = true;
    if (!seat.designations.includes("psi-corps")) seat.designations.push("psi-corps");
    this.log("public", `${this.name(actor)} is now the Psi Corps faction.`);
  }

  private denshaRevealCandidates(actor: string, trait: string): CardInstance[] {
    const needle = trait.toLowerCase();
    const inPlay = Object.values(this.state.instances).filter(
      (card) =>
        (card.zone === "support" || card.zone === "innerCircle") &&
        this.effectiveBoldTraits(card).some((entry) => entry.toLowerCase().includes(needle)),
    );
    const saved = inPlay.map((card) => card.zone);
    for (const card of inPlay) this.moveZone(card, "removed");
    const candidates = this.hand(actor).filter((card) => {
      if (this.def(card).primaryType !== "character") return false;
      if (!this.effectiveBoldTraits(card).some((entry) => entry.toLowerCase().includes(needle))) return false;
      return this.identityAllows(this.def(card));
    });
    inPlay.forEach((card, index) => {
      this.moveZone(card, saved[index]!);
    });
    return candidates;
  }

  private promptDenshaReveal(
    actor: string,
    partial: Parameters<Engine["addConflict"]>[0],
    trait: string,
  ): void {
    const candidates = this.denshaRevealCandidates(actor, trait);
    if (candidates.length === 0) {
      throw new Error(`Reveal a hand character with ${trait} whom you could play.`);
    }
    if (candidates.length === 1) {
      const conflict = this.addConflict(partial);
      conflict.revealedCardId = candidates[0].id;
      this.log("public", `${this.name(actor)} reveals ${this.def(candidates[0]).name}.`);
      this.state.cursor += 1;
      this.promptConflict();
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "densha-reveal",
      optional: false,
      visibility: "public",
      prompt: `Reveal a ${trait} character from your hand.`,
      publicPrompt: `${this.name(actor)} is revealing a ${trait} character.`,
      options: candidates.map((card) => ({ id: card.id, label: this.def(card).name })),
      min: 1,
      max: 1,
      resume: { flow: "densha-reveal", partial },
    }));
  }

  private finishDenshaReveal(actor: string, option: string, pending: PendingChoice): void {
    const revealed = this.state.instances[option];
    if (!revealed || revealed.ownerSeat !== actor || revealed.zone !== "hand") {
      throw new Error("That reveal is not legal.");
    }
    const partial = pending.resume.partial as Parameters<Engine["addConflict"]>[0];
    const conflict = this.addConflict(partial);
    conflict.revealedCardId = revealed.id;
    this.log("public", `${this.name(actor)} reveals ${this.def(revealed).name}.`);
    this.state.cursor += 1;
    this.promptConflict();
  }

  private resolveDenshaWin(actor: string): void {
    const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict) throw new Error("There is no resolving conflict.");
    const needle = "ranger one";
    for (const card of Object.values(this.state.instances)) {
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      for (const trait of this.effectiveBoldTraits(card)) {
        if (trait.toLowerCase().includes(needle) && !card.suppressedBoldTraits.includes(trait)) {
          card.suppressedBoldTraits.push(trait);
          this.log("public", `${this.def(card).name} loses Ranger One text.`);
        }
      }
    }
    const revealedId = conflict.revealedCardId;
    const revealed = revealedId ? this.state.instances[revealedId] : undefined;
    if (revealed && revealed.zone === "hand" && revealed.ownerSeat === actor) {
      this.enterPlay(revealed, "support", actor, "putIntoPlay");
      this.log("public", `${this.name(actor)} plays ${this.def(revealed).name} for free.`);
    }
  }

  private resolveDenshaLose(actor: string): void {
    const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    const revealedId = conflict?.revealedCardId;
    const revealed = revealedId ? this.state.instances[revealedId] : undefined;
    if (revealed && revealed.zone === "hand" && revealed.ownerSeat === actor) {
      this.removeInstance(revealed, "discard");
      revealed.faceDown = false;
      this.log("public", `${this.def(revealed).name} is discarded (Den'sha failed).`);
    }
  }

  /** Track every new rotation, including action costs that bypass on-rotate triggers. */
  private markRotated(card: CardInstance): void {
    card.rotated = true;
    card.rotationSequence = this.state.nextSerial++;
  }

  /** Rotate a card and apply fleet-on-rotate influence (Ipsha Battleglobe). */
  private rotateCard(card: CardInstance, actor = card.controllerSeat): void {
    if (card.rotated) return;
    if (!this.canRotateCard(card, actor)) throw new Error("Unrest prevents rotating that location.");
    const rotateCost = this.hostRotateInfluenceCost(card);
    if (rotateCost > 0) {
      const paymentError = applyInfluence(faction(this.state, actor), rotateCost);
      if (paymentError) throw new Error(paymentError);
    }
    this.markRotated(card);
    const gain = this.behavior(card)?.fleet?.gainInfluenceWhenRotated;
    if (gain && gain > 0) {
      gainInfluence(this.state, faction(this.state, card.controllerSeat), gain);
      this.log("public", `${this.def(card).name} applies ${gain} influence.`);
    }
    this.applyHostDamageWhenRotated(card);
  }

  /** Personal Enemies: sum of attached aftermath rotate influence costs. */
  private hostRotateInfluenceCost(card: CardInstance): number {
    let cost = 0;
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      cost += this.behavior(attached)?.aftermath?.hostRotateInfluenceCost ?? 0;
    }
    return cost;
  }

  /** Hunted: sum of attached aftermath ready influence costs. */
  private hostReadyInfluenceCost(card: CardInstance): number {
    let cost = 0;
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      cost += this.behavior(attached)?.aftermath?.hostReadyInfluenceCost ?? 0;
      if (!this.hostTextBlanked(attached) && this.behavior(attached)?.aftermath?.hostReadyDoublePrintedCostAndDiscard) cost += this.def(card).printedCost === null ? Infinity : 2 * this.def(card).printedCost!;
    }
    return cost;
  }

  private discardPaidReadyAftermaths(host: CardInstance): void {
    this.withDiscardBatch(() => {
      for (const source of Object.values(this.state.instances)) if (source.attachedTo === host.id && this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.aftermath?.hostReadyDoublePrintedCostAndDiscard) this.removeInstance(source, "discard");
    });
  }

  /** Nowhere But Down: host may not gain printed/continuous ability increases. */
  private hostBlocksAbilityIncreases(card: CardInstance): boolean {
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      if (this.behavior(attached)?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing) return true;
    }
    return false;
  }

  /** Stim Addiction: attached aftermath deals damage each time the host rotates. */
  private applyHostDamageWhenRotated(card: CardInstance): void {
    const sources=Object.values(this.state.instances).filter(attached=>attached.attachedTo===card.id && !attached.neutralized && this.inPlay(attached) && (this.behavior(attached)?.aftermath?.hostDamageWhenRotated??0)>0);
    const amount=sources.reduce((sum,attached)=>sum+(this.behavior(attached)!.aftermath!.hostDamageWhenRotated??0),0);
    const prior=this.damageSourceId,refs=this.damageSourceRefs;
    this.damageSourceId=sources.length===1?sources[0].id:undefined;this.damageSourceRefs=sources.map(source=>({id:source.id,generation:source.entryGeneration}));
    try {if(amount>0)this.damage(card,amount,false);}finally{this.damageSourceId=prior;this.damageSourceRefs=refs;}
  }

  private resolveEndShadowWar(op: Extract<EffectOp, { op: "endShadowWar" }>): void {
    const named = new Set((op.includeNamed ?? ["Kosh Naranek", "Ambassador Kosh"]).map((n) => n.toLowerCase()));
    const excluded = new Set((op.excludeNamed ?? []).map((n) => n.toLowerCase()));
    const nameIncludes = (op.includeNameIncludes ?? []).map((n) => n.toLowerCase());
    const removeCharacters = op.removeShadowVorlonCharacters !== false;
    const removeLocations = op.removeShadowVorlonLocations !== false;
    const fleetDestination = op.fleetDestination ?? "discard";
    const ban = op.banRemovedFromReentry === true;

    for (const card of Object.values(this.state.instances)) {
      if (card.zone === "deck" || card.zone === "hand" || card.zone === "discard" || card.zone === "removed") continue;
      const definition = this.def(card);
      const name = definition.name.toLowerCase();
      if (excluded.has(name)) continue;
      const race = this.race(card);
      const isShadowVorlon = race === "Shadow" || race === "Vorlon";
      const isNamed = named.has(name) || nameIncludes.some((part) => name.includes(part));

      if (isNamed) {
        this.removeInstance(card, "removed");
        if (ban) this.banIdentity(definition);
        continue;
      }
      if (!isShadowVorlon) continue;
      if (definition.primaryType === "character" && removeCharacters) {
        this.removeInstance(card, "removed");
        if (ban) this.banIdentity(definition);
        continue;
      }
      if (definition.primaryType === "location" && removeLocations) {
        this.removeInstance(card, "removed");
        if (ban) this.banIdentity(definition);
        continue;
      }
      if (definition.primaryType === "fleet") {
        this.removeInstance(card, fleetDestination);
        if (ban) this.banIdentity(definition);
      }
    }
    for (const card of Object.values(this.state.instances)) {
      if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") continue;
      const isDrakh = this.race(card) === "Drakh";
      for (const mark of ["shadow", "vorlon"] as const) {
        if (op.purgeMarksExceptDrakh && isDrakh) continue;
        if (this.purgeMarkBlocked(mark)) continue;
        if ((card.marks[mark] ?? 0) > 0) card.marks[mark] = 0;
      }
      if (op.chaosOnDrakh && isDrakh) card.chaos += op.chaosOnDrakh;
    }
    this.state.shadowInfluence = 0;
    this.state.vorlonInfluence = 0;
    this.state.shadowWarHasBegun ||= this.state.shadowWar;
    this.state.shadowWar = false;
    this.state.shadowVorlonInfluenceLocked = true;
    this.log("public", "The Shadow War is over. Shadow and Vorlon influence cannot increase.");
  }

  private banIdentity(definition: CardDefinition): void {
    if (!this.state.bannedIdentityKeys.includes(definition.identityKey)) {
      this.state.bannedIdentityKeys.push(definition.identityKey);
    }
  }

  private cardRequiresShadowOrVorlonMarks(card: CardInstance): boolean {
    return this.definitionRequiresShadowOrVorlonMarks(card.definitionId, this.behavior(card));
  }

  private definitionRequiresShadowOrVorlonMarks(
    definitionId: string,
    behavior?: Behavior,
  ): boolean {
    const definition = this.deps.catalog.get(definitionId);
    if (!definition) return false;
    const text = `${definition.printedText} ${definition.effectiveTextByRuleset[this.state.manifest.rulesetId] ?? ""}`;
    if (/requires?\s+\d*\s*(shadow|vorlon)\s+marks?/i.test(text)) return true;
    const resolved = behavior ?? getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId]);
    if (resolved?.event?.marksRequired && /shadow|vorlon/i.test(text)) return true;
    const markGate =
      resolved?.conflict?.requireFactionMarks ??
      resolved?.character?.sponsorMarksRequired ??
      resolved?.group?.sponsorMarksRequired ??
      resolved?.enhancement?.sponsorMarksRequired ??
      resolved?.aftermath?.requireFactionMarks;
    if (markGate && (markGate.mark === "shadow" || markGate.mark === "vorlon")) return true;
    return false;
  }

  private initiatorPlayedSvMarkCardThisTurn(initiatorSeat: string, conflict: ConflictState): boolean {
    const turn = this.state.turn;
    for (const play of this.state.eventPlays) {
      if (play.reversed || play.playerSeat !== initiatorSeat) continue;
      if (play.turn !== undefined && play.turn !== turn) continue;
      if (this.definitionRequiresShadowOrVorlonMarks(play.definitionId)) return true;
    }
    for (const play of this.state.aftermathPlays) {
      if (play.reversed || play.playerSeat !== initiatorSeat) continue;
      if (play.turn !== undefined && play.turn !== turn) continue;
      if (this.definitionRequiresShadowOrVorlonMarks(play.definitionId)) return true;
    }
    for (const entry of this.state.conflicts) {
      if (entry.initiatorSeat !== initiatorSeat) continue;
      if (entry.declaredTurn !== undefined && entry.declaredTurn !== turn && entry.id !== conflict.id) {
        continue;
      }
      if (!entry.cardInstanceId) continue;
      const card = this.state.instances[entry.cardInstanceId];
      if (card && this.cardRequiresShadowOrVorlonMarks(card)) return true;
    }
    return false;
  }

  private beginDiscardSvMarkCards(seatIndex: number, afterPrompt: boolean): void {
    const seats = this.turnOrder();
    if (seatIndex >= seats.length) {
      // Only open aftermath when resuming after a prior prompt; otherwise let resolveNextConflict continue.
      if (afterPrompt) this.openAftermath();
      return;
    }
    const seatId = seats[seatIndex]!;
    const options = controlled(this.state, seatId)
      .filter((card) => this.cardRequiresShadowOrVorlonMarks(card))
      .map((card) => ({ id: card.id, label: `Discard ${this.def(card).name}` }));
    if (options.length === 0) {
      this.beginDiscardSvMarkCards(seatIndex + 1, afterPrompt);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "discard-sv-mark-cards",
      optional: true,
      visibility: "public",
      prompt: "Optionally discard cards that require Shadow or Vorlon Marks.",
      publicPrompt: `${this.name(seatId)} may discard mark-requiring cards.`,
      options: [...options, { id: "done", label: "Done" }],
      min: 1,
      max: Math.max(1, options.length),
      resume: { flow: "discard-sv-mark-cards", seatIndex },
    }));
  }

  private finishDiscardSvMarkCards(actor: string, optionIds: string[], pending: PendingChoice): void {
    const seatIndex = Number(pending.resume.seatIndex ?? 0);
    this.withDiscardBatch(() => {
      for (const id of optionIds) {
        if (id === "done") continue;
        const card = this.state.instances[id];
        if (!card || card.controllerSeat !== actor) continue;
        if (!this.cardRequiresShadowOrVorlonMarks(card)) continue;
        this.removeInstance(card, "discard");
        this.log("public", `${this.name(actor)} discards ${this.def(card).name}.`);
      }
    });
    this.beginDiscardSvMarkCards(seatIndex + 1, true);
  }

  private beginShadowAssaultWinChoice(actor: string, source: CardInstance): void {
    const conflict = this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict?.targetLocationId) throw new Error("Shadow Assault needs a location target.");
    const fleets = controlled(this.state, actor).filter(
      (card) =>
        this.def(card).primaryType === "fleet" &&
        !card.rotated &&
        !card.neutralized &&
        (card.zone === "support" || card.zone === "innerCircle"),
    );
    const options = [
      { id: "discard-location", label: "Discard the location" },
      ...fleets.map((fleet) => ({
        id: `war-capture:${fleet.id}`,
        label: `Rotate ${this.def(fleet).name}, start war, capture`,
      })),
      { id: "decline", label: "Decline the reward" },
    ];
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "shadow-assault-win",
      optional: true,
      visibility: "public",
      prompt: "Choose the Shadow Assault reward.",
      publicPrompt: `${this.name(actor)} is choosing a Shadow Assault reward.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "shadow-assault-win", conflictId: conflict.id, sourceId: source.id },
    }));
  }

  private finishShadowAssaultWin(actor: string, option: string, pending: PendingChoice): void {
    const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
    if (!conflict?.targetLocationId) throw new Error("Shadow Assault target missing.");
    const location = this.state.instances[conflict.targetLocationId];
    if (!location) throw new Error("Location missing.");
    if (option === "decline") {
      this.log("public", `${this.name(actor)} declines the Shadow Assault reward.`);
    } else if (option === "discard-location") {
      this.removeInstance(location, "discard");
      this.log("public", `${this.def(location).name} is discarded.`);
    } else if (option.startsWith("war-capture:")) {
      const fleetId = option.slice("war-capture:".length);
      const fleet = this.state.instances[fleetId];
      if (!fleet || fleet.controllerSeat !== actor) throw new Error("Choose a ready fleet you control.");
      this.rotateCard(fleet);
      const prior = location.controllerSeat;
      this.declareWar(actor, prior, "forced");
      this.transferControl(location, actor, {
        until: "permanent",
        asLocationCapture: true,
        captureMethod: "war",
        conflict,
      });
    } else {
      throw new Error("Illegal Shadow Assault choice.");
    }
    this.openAftermath();
  }

  private finishReturnConflictToHand(actor: string, option: string, pending: PendingChoice): void {
    const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
    const card = this.state.instances[String(pending.resume.instanceId)];
    if (!conflict || !card) throw new Error("That return choice is not legal.");
    if (option === "return") {
      this.moveZone(card, "hand");
      card.faceDown = false;
      card.controllerSeat = card.ownerSeat;
      card.attachedTo = null;
      this.log("public", `${this.def(card).name} returns to ${this.name(actor)}'s hand.`);
    } else {
      this.log("public", `${this.name(actor)} leaves ${this.def(card).name} in play.`);
    }
    this.openAftermath();
  }

  /** At a Standstill: rotate a ready Inner Circle character when declaring. */
  private warInitiationPayment(actor:string):number{
    if(effectiveInfluenceRating(this.state,faction(this.state,actor),this.deps.catalog)>this.effectiveBabylonInfluence())return 0;
    return Object.values(this.state.instances).filter(source=>this.inPlay(source) && !source.faceDown && !this.hostTextBlanked(source)).reduce((sum,source)=>sum+(this.behavior(source)?.enhancement?.warInitiationPaymentUnlessAboveBabylon??0),0);
  }
  private payStandstillInitiateCost(actor: string): void {
    const ambId = faction(this.state, actor).ambassadorInstanceId;
    const amb = ambId ? this.state.instances[ambId] : undefined;
    if (!amb) return;
    let gated = false;
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== amb.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      if (this.behavior(attached)?.aftermath?.hostFactionMustRotateIcToInitiate) {
        gated = true;
        break;
      }
    }
    if (!gated) return;
    const ready = controlled(this.state, actor, "innerCircle").filter(
      (card) =>
        !card.rotated &&
        !card.neutralized &&
        this.def(card).primaryType === "character",
    );
    if (ready.length === 0) {
      throw new Error("At a Standstill requires a ready Inner Circle character to rotate.");
    }
    const pick = ready.find((card) => card.id === amb.id) ?? ready[0];
    this.rotateCard(pick);
    this.log("public", `${this.name(actor)} rotates ${this.def(pick).name} (At a Standstill).`);
  }

  private supportingFleetLeadersBySeat(conflict: ConflictState): Map<string, CardInstance[]> {
    const bySeat = new Map<string, CardInstance[]>();
    const seen = new Set<string>();
    for (const commitment of conflict.commitments) {
      if (commitment.role !== "support") continue;
      if (seen.has(commitment.instanceId)) continue;
      seen.add(commitment.instanceId);
      const card = this.state.instances[commitment.instanceId];
      if (!card || this.def(card).primaryType !== "character") continue;
      if (!ledFleetIds(this.state,card).length) continue;
      const list = bySeat.get(card.controllerSeat) ?? [];
      list.push(card);
      bySeat.set(card.controllerSeat, list);
    }
    return bySeat;
  }

  private beginCasualtyReportsDiscard(actor: string): void {
    const conflict =
      this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict) throw new Error("Casualty Reports needs a resolving conflict.");
    const bySeat = this.supportingFleetLeadersBySeat(conflict);
    const pendingSeats: string[] = [];
    for (const [seatId, leaders] of bySeat) {
      if (leaders.length === 1) {
        this.removeInstance(leaders[0], "discard");
        leaders[0].faceDown = false;
        this.log("public", `${this.def(leaders[0]).name} is discarded (Casualty Reports).`);
      } else if (leaders.length > 1) {
        pendingSeats.push(seatId);
      }
    }
    if (pendingSeats.length === 0) return;
    this.promptCasualtyReportsSeat(conflict, pendingSeats, 0);
    void actor;
  }

  private promptCasualtyReportsSeat(conflict: ConflictState, seats: string[], index: number): void {
    if (index >= seats.length) return;
    const seatId = seats[index];
    const leaders = this.supportingFleetLeadersBySeat(conflict).get(seatId) ?? [];
    const remaining = leaders.filter((card) => card.zone === "support" || card.zone === "innerCircle");
    if (remaining.length === 0) {
      this.promptCasualtyReportsSeat(conflict, seats, index + 1);
      return;
    }
    if (remaining.length === 1) {
      this.removeInstance(remaining[0], "discard");
      remaining[0].faceDown = false;
      this.log("public", `${this.def(remaining[0]).name} is discarded (Casualty Reports).`);
      this.promptCasualtyReportsSeat(conflict, seats, index + 1);
      return;
    }
    this.prompt(
      this.choice({
        chooserSeat: seatId,
        kind: "casualty-reports-discard",
        optional: false,
        visibility: "public",
        prompt: "Choose a supporting fleet leader to discard.",
        publicPrompt: `${this.name(seatId)} must discard a fleet leader (Casualty Reports).`,
        options: remaining.map((card) => ({ id: card.id, label: this.def(card).name })),
        min: 1,
        max: 1,
        resume: {
          flow: "casualty-reports-discard",
          conflictId: conflict.id,
          seats,
          seatIndex: index,
        },
      }),
    );
  }

  private finishCasualtyReportsDiscard(actor: string, option: string, pending: PendingChoice): void {
    const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
    if (!conflict) throw new Error("Casualty Reports conflict missing.");
    const card = this.state.instances[option];
    if (!card || card.controllerSeat !== actor) throw new Error("Choose one of your fleet leaders.");
    this.removeInstance(card, "discard");
    card.faceDown = false;
    this.log("public", `${this.def(card).name} is discarded (Casualty Reports).`);
    const seats = (pending.resume.seats as string[]) ?? [];
    const index = Number(pending.resume.seatIndex ?? 0) + 1;
    this.promptCasualtyReportsSeat(conflict, seats, index);
    if (!this.state.pending) this.advanceAftermathRound();
  }

  private beginWellPublicized(actor: string, amount: number): void {
    const conflict =
      this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved");
    if (!conflict) throw new Error("Well Publicized needs a resolving conflict.");
    const media = controlled(this.state, actor).filter(
      (card) =>
        (card.zone === "support" || card.zone === "innerCircle") &&
        !card.rotated &&
        !card.neutralized &&
        this.def(card).primaryType === "character" &&
        this.effectiveBoldTraits(card).some((trait) => trait.toLowerCase().includes("media")),
    );
    if (media.length === 0) throw new Error("Well Publicized requires a ready Media character.");
    if (media.length === 1) {
      this.finishWellPublicized(actor, media[0].id, {
        resume: { conflictId: conflict.id, amount },
      } as PendingChoice);
      return;
    }
    this.prompt(
      this.choice({
        chooserSeat: actor,
        kind: "well-publicized-media",
        optional: false,
        visibility: "public",
        prompt: "Rotate a Media character.",
        publicPrompt: `${this.name(actor)} is rotating a Media character (Well Publicized).`,
        options: media.map((card) => ({ id: card.id, label: this.def(card).name })),
        min: 1,
        max: 1,
        resume: { flow: "well-publicized-media", conflictId: conflict.id, amount },
      }),
    );
  }

  private finishWellPublicized(actor: string, option: string, pending: PendingChoice): void {
    const conflict = this.state.conflicts.find((entry) => entry.id === pending.resume.conflictId);
    const media = this.state.instances[option];
    if (!conflict || !media || media.controllerSeat !== actor) {
      throw new Error("Choose a Media character you control.");
    }
    this.rotateCard(media);
    const amount = Number(pending.resume.amount ?? 1);
    faction(this.state, conflict.initiatorSeat).powerBonus += amount;
    this.recordBenefit({
      kind: "powerBonus",
      seatId: conflict.initiatorSeat,
      amount,
      conflictId: conflict.id,
    });
    this.log(
      "public",
      `${this.name(actor)} rotates ${this.def(media).name}; ${this.name(conflict.initiatorSeat)} gains +${amount} power.`,
    );
    if (pending.kind === "well-publicized-media") this.advanceAftermathRound();
  }

  /** Purge the Disloyal: pick another seat's supporting character of the actor race. */
  private beginPurgeDisloyalDiscard(actor: string): void {
    const race = faction(this.state, actor).race;
    const candidates = Object.values(this.state.instances).filter((card) => {
      if (card.zone !== "support") return false;
      if (card.controllerSeat === actor) return false;
      if (this.def(card).primaryType !== "character") return false;
      return this.race(card) === race;
    });
    if (candidates.length === 0) {
      this.log("public", `No supporting ${race} characters are available to discard.`);
      return;
    }
    if (candidates.length === 1) {
      this.removeInstance(candidates[0], "discard");
      candidates[0].faceDown = false;
      this.log("public", `${this.def(candidates[0]).name} is discarded (Purge the Disloyal).`);
      return;
    }
    this.prompt(
      this.choice({
        chooserSeat: actor,
        kind: "purge-disloyal-discard",
        optional: false,
        visibility: "public",
        prompt: `Choose a supporting ${race} character to discard.`,
        publicPrompt: `${this.name(actor)} is choosing a character to discard.`,
        options: candidates.map((card) => ({ id: card.id, label: this.def(card).name })),
        min: 1,
        max: 1,
        resume: { flow: "purge-disloyal-discard" },
      }),
    );
  }

  private finishPurgeDisloyalDiscard(actor: string, option: string, _pending: PendingChoice): void {
    const card = this.state.instances[option];
    const race = faction(this.state, actor).race;
    if (
      !card ||
      card.zone !== "support" ||
      card.controllerSeat === actor ||
      this.def(card).primaryType !== "character" ||
      this.race(card) !== race
    ) {
      throw new Error("That character is not a legal Purge the Disloyal target.");
    }
    this.removeInstance(card, "discard");
    card.faceDown = false;
    this.log("public", `${this.def(card).name} is discarded (Purge the Disloyal).`);
    this.openAftermath();
  }

  /** Loss of Support: discard a group controlled by the conflict target. */
  private beginDiscardTargetControlledGroup(actor: string, targets: string[]): void {
    const targetSeat = this.targetSeat(targets, actor);
    const candidates = Object.values(this.state.instances).filter((card) => {
      if (card.controllerSeat !== targetSeat) return false;
      if (card.zone !== "support" && card.zone !== "innerCircle") return false;
      return this.def(card).primaryType === "group";
    });
    if (candidates.length === 0) {
      this.log("public", `${this.name(targetSeat)} has no group to discard.`);
      return;
    }
    if (candidates.length === 1) {
      this.removeInstance(candidates[0], "discard");
      candidates[0].faceDown = false;
      this.log("public", `${this.def(candidates[0]).name} is discarded (Loss of Support).`);
      return;
    }
    this.prompt(
      this.choice({
        chooserSeat: actor,
        kind: "discard-target-group",
        optional: false,
        visibility: "public",
        prompt: `Choose a group controlled by ${this.name(targetSeat)} to discard.`,
        publicPrompt: `${this.name(actor)} is choosing a group to discard.`,
        options: candidates.map((card) => ({ id: card.id, label: this.def(card).name })),
        min: 1,
        max: 1,
        resume: { flow: "discard-target-group", targetSeat },
      }),
    );
  }

  private finishDiscardTargetControlledGroup(actor: string, option: string, pending: PendingChoice): void {
    const targetSeat = String(pending.resume.targetSeat ?? "");
    const card = this.state.instances[option];
    if (
      !card ||
      card.controllerSeat !== targetSeat ||
      (card.zone !== "support" && card.zone !== "innerCircle") ||
      this.def(card).primaryType !== "group"
    ) {
      throw new Error("That group is not a legal Loss of Support target.");
    }
    this.removeInstance(card, "discard");
    card.faceDown = false;
    this.log("public", `${this.def(card).name} is discarded (Loss of Support).`);
    this.openAftermath();
  }

  private beginPromote(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    const seat = faction(this.state, actor);
    if (!this.canPromote(seat, card)) throw new Error("That promotion is not legal.");
    const sponsors = this.legalSponsors(seat,"promote");
    if (this.activeAgenda(seat)?.characterEntryWithoutRotation) { this.finishPromote(actor, instanceId, "faction"); return; }
    if (sponsors.length !== 1) {
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "sponsor-pick",
        optional: false,
        visibility: "public",
        prompt: "Choose which Inner Circle character rotates to promote.",
        publicPrompt: `${this.name(actor)} is choosing a promotion sponsor.`,
        options: sponsors.map((sponsor) => ({ id: sponsor.id, label: this.def(sponsor).name })),
        min: 1,
        max: 1,
        resume: { flow: "sponsor-pick", mode: "promote", instanceId },
      }));
      return;
    }
    this.finishPromote(actor, instanceId, sponsors[0].id);
  }

  private finishPromote(actor: string, instanceId: string, sponsorId: string): void {
    const card = this.state.instances[instanceId];
    const seat = faction(this.state, actor);
    const sponsor = this.state.instances[sponsorId];
    const factionSponsor = sponsorId === "faction" && !!this.activeAgenda(seat)?.characterEntryWithoutRotation;
    if (!this.canPromote(seat, card) || (!factionSponsor && (!sponsor || !this.legalSponsors(seat,"promote").some(entry => entry.id === sponsor.id)))) throw new Error("That promotion is not legal.");
    const paymentError = applyInfluence(seat, this.promotionCost(seat, card));
    if (paymentError) throw new Error(paymentError);
    if (!factionSponsor) { if(this.actionBanned(sponsor,"promote"))throw new Error("That canceled promotion cannot repeat."); this.markRotated(sponsor); beginCardAction(this.state,sponsor,"promote"); }
    this.moveZone(card, "innerCircle");
    this.log("public", `${this.name(actor)} promotes ${this.def(card).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private build(actor: string, sponsorId?: string): void {
    const seat = faction(this.state, actor);
    if (!this.canBuild(seat)) throw new Error("Building is not legal.");
    const sponsors = this.legalSponsors(seat,"build");
    if (!sponsorId && sponsors.length > 1) {
      this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose a character to build influence.", publicPrompt: `${this.name(actor)} is choosing a builder.`, options: sponsors.map((source) => ({ id: source.id, label: this.def(source).name })), min: 1, max: 1, resume: { flow: "build-pick" } })); return;
    }
    const sponsor = sponsorId ? sponsors.find((source) => source.id === sponsorId) : sponsors[0];
    if (!sponsor) throw new Error("Choose a ready Inner Circle character.");
    const bonusAtMost = this.hostTextBlanked(sponsor) ? undefined : this.behavior(sponsor)?.character?.buildInfluenceBonusAtMost;
    const earnsBonus = bonusAtMost !== undefined && seat.influenceRating <= bonusAtMost;
    const paymentError = applyInfluence(seat, 3);
    if (paymentError) throw new Error(paymentError);
    if(this.actionBanned(sponsor,"build"))throw new Error("That canceled build cannot repeat.");
    this.markRotated(sponsor); beginCardAction(this.state,sponsor,"build");
    seat.influenceRating += 1;
    this.state.operations.push({ id: `op-${this.state.nextSerial++}`, kind: "buildInfluence", seatId: actor, amount: 1, reversible: false, reversed: false, irreversibility: "Building influence is protected." });
    if (earnsBonus) gainInfluence(this.state, seat, 1);
    this.log("public", `${this.name(actor)} builds influence to ${seat.influenceRating}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private heal(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    if (!this.canHeal(card) || card.controllerSeat !== actor) throw new Error("That healing is not legal.");
    this.rotateCard(card);
    beginCardAction(this.state,card,"heal");
    if (!card.neutralized) card.normalDamage = 0;
    else if (card.severeDamage > 0) card.severeDamage -= 1;
    else card.neutralized = false;
    faction(this.state, actor).healRotations.push(card.id);
    this.log("public", `${this.name(actor)} heals ${this.def(card).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private freeRepairSources(actor: string, target: CardInstance): CardInstance[] {
    if (!target || target.controllerSeat !== actor || !this.inPlay(target) || this.def(target).primaryType !== "fleet" || this.race(target) !== "Drakh" || target.rotated || target.neutralized || target.neutralizedAtTurn === this.state.turn || target.normalDamage <= 0 || this.fleetRepairBlocked(target) || !this.canRotateCard(target, actor)) return [];
    const cap = this.hostRepairMaxPerTurn(target);
    if (cap > 0 && (target.normalDamageRemovedThisTurn ?? 0) >= cap) return [];
    return controlled(this.state, actor).filter(source => {const spec = this.behavior(source)?.fleet?.freeSmallDrakhRepair;return spec && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && source.normalDamage === 0 && source.severeDamage === 0 && (this.def(target).printedAbilities.military ?? 0) + (target.printedDelta.military ?? 0) <= spec.printedMaximum;});
  }
  private freeRepair(actor: string, option: string): void {
    const [, targetId, sourceId] = option.split(":"), target = this.state.instances[targetId];
    const source = this.freeRepairSources(actor, target).find(source => source.id === sourceId);
    if (!source) throw new Error("That free fleet repair is not legal.");
    this.rotateCard(target, actor);
    this.applyOps(actor, source, [{op:"removeDamage",kind:"normal",amount:this.behavior(source)!.fleet!.freeSmallDrakhRepair!.amount,repair:true}], [target.id]);
    this.noteChance(actor, true); this.afterAction(actor, true);
  }
  private repair(actor: string, instanceId: string, chosenAmount?: number): void {
    const card = this.state.instances[instanceId];
    const seat = faction(this.state, actor);
    if (!this.canRepair(seat, card)) throw new Error("That repair is not legal.");
    const repairCap = this.hostRepairMaxPerTurn(card);
    const maximum = repairCap > 0 ? Math.min(Math.max(0, repairCap - (card.normalDamageRemovedThisTurn ?? 0)), card.normalDamage) : card.normalDamage;
    if (chosenAmount===undefined && maximum>1 && this.repairInfluenceCost(card,maximum)===0) {
      this.prompt(this.choice({chooserSeat:actor,kind:"amount",optional:false,visibility:"public",
        prompt:`How much normal damage should ${this.def(card).name} repair?`,publicPrompt:`${this.def(card).name} is choosing a repair amount.`,
        options:Array.from({length:maximum},(_,index)=>({id:String(index+1),label:`Repair ${index+1} normal damage (0 influence)`})),
        min:1,max:1,resume:{flow:"repair-amount",instanceId:card.id,generation:card.entryGeneration}}));return;
    }
    const amount=chosenAmount??maximum;
    if (!Number.isInteger(amount) || amount<=0 || amount>maximum) throw new Error("That repair amount is not legal.");
    const paymentError = applyInfluence(seat, this.repairInfluenceCost(card, amount));
    if (paymentError) throw new Error(paymentError);
    this.markRotated(card);
    beginCardAction(this.state,card,"repair");
    card.normalDamage -= amount;
    card.normalDamageRemovedThisTurn = (card.normalDamageRemovedThisTurn ?? 0) + amount;
    this.discardAftermathsOnHostFullyRepaired(card);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  /** Catastrophic Damage: sum of attached aftermath repair caps (0 = unrestricted). */
  private hostRepairMaxPerTurn(card: CardInstance): number {
    let cap = 0;
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      const amount = this.behavior(attached)?.aftermath?.hostRepairMaxPerTurn ?? 0;
      if (amount > 0) cap = cap === 0 ? amount : Math.min(cap, amount);
    }
    return cap;
  }

  private discardAftermathsOnHostFullyRepaired(card: CardInstance): void {
    if (card.normalDamage + card.severeDamage > 0) return;
    this.withDiscardBatch(() => {
      for (const attached of Object.values(this.state.instances)) {
        if (attached.attachedTo !== card.id) continue;
        if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
        if (!this.behavior(attached)?.aftermath?.discardWhenHostFullyRepaired) continue;
        this.removeInstance(attached, "discard");
        attached.faceDown = false;
        this.log("public", `${this.def(attached).name} is discarded (${this.def(card).name} fully repaired).`);
      }
    });
  }

  private lead(actor: string, characterId: string, fleetId: string): void {
    const character = this.state.instances[characterId];
    const fleet = this.state.instances[fleetId];
    if (!character || !fleet || character.controllerSeat !== actor || fleet.controllerSeat !== actor) throw new Error("Leadership needs your character and fleet.");
    if (!this.inPlay(character) || this.def(character).primaryType !== "character" || !this.inPlay(fleet) || this.def(fleet).primaryType !== "fleet" || fleet.neutralized ||
        !this.fleetLeaderAdmissionAllowed(character,fleet)) throw new Error("A character with Leadership must lead an unneutralized fleet in play.");
    if (character.rotated || character.neutralized || character.neutralizedAtTurn === this.state.turn) throw new Error("That character cannot lead.");
    if(!this.fleetLeaderAllowed(character,fleet))throw new Error("Only a teep may lead this fleet.");
    if (this.hostCannotLeadFleets(character)) throw new Error("That character cannot lead fleets.");
    if (this.chainOfCommandBlocksLead(character)) {
      throw new Error("A ready character with higher Leadership must lead first (Chain of Command).");
    }
    if (!this.fleetHasLeaderSpace(fleet,character)) throw new Error("That fleet has no room for another leader.");
    for (const conflict of this.state.conflicts.filter((entry) => entry.status === "initiated" && entry.commitments.some((commitment) => commitment.instanceId === fleet.id))) {
      if (!this.participationTextAllows(character, conflict,true)) throw new Error("That character cannot participate in the fleet's conflict.");
    }
    this.markRotated(character);
    if (!character.leaderOf) character.leaderOf = fleet.id;
    else (character.additionalLeaderOf ??= []).push(fleet.id);
    const action = beginCardAction(this.state, character, "lead"); action.leadingFleetId = fleet.id; action.leadingFleetGeneration = fleet.entryGeneration;
    character.sustainLeadership = true;
    for (const conflict of this.state.conflicts.filter((entry) => entry.status === "initiated")) {
      if (conflict.commitments.some((commitment) => commitment.instanceId === fleet.id)) {
        conflict.commitments.push({ instanceId: character.id, seatId: actor, sideSeat: actor, role: "leader", leadingFleetId: fleet.id, entryGeneration: character.entryGeneration, sourceAbility: "leadership", asAbility: "leadership" });
        this.applyParticipationEntry(conflict, character, true);
      }
    }
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private participate(actor: string, option: string, selectedSource?: AbilityName, selectedPermission?: { source: AbilityName; as: AbilityName; half?: boolean }): void {
    const [role, instanceId, conflictId] = option.split(":");
    const card = this.state.instances[instanceId];
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    if (!card || card.controllerSeat !== actor || !conflict || !this.canParticipate(card, conflict, role === "support" ? "support" : "oppose")) throw new Error("That participation is not legal.");
    const permissions = this.contextualParticipationOptions(card, conflict, role === "support" ? "support" : "oppose");
    const key = (permission: { source: AbilityName; as: AbilityName; half?: boolean }) => `${permission.as}:${permission.source}:${permission.half ? "half" : "full"}`;
    if (selectedPermission && !permissions.some(permission => key(permission) === key(selectedPermission))) throw new Error("That participation ability is no longer legal.");
    if (!selectedPermission && permissions.length > 1) {
      this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose the ability used to oppose this conflict.",
        publicPrompt: `${this.name(actor)} is choosing a participation ability.`, options: permissions.map(permission => ({ id: key(permission), label: `${permission.half ? "Half " : ""}${permission.source}${permission.as === permission.source ? "" : ` as ${permission.as}`}` })), min: 1, max: 1,
        resume: { flow: "participation-ability", instanceId: card.id, generation: card.entryGeneration, action: option } })); return;
    }
    let ability = selectedPermission ?? permissions[0] ?? this.participationAbility(card, conflict, role === "support" ? "support" : "oppose");
    const effective = conflict.type as AbilityName;
    if (!permissions.length && this.conversionSources(card, effective).length) {
      const options = this.abilityUseSources(card, effective, role === "support" ? "support" : "oppose", conflict);
      if (selectedSource && !options.includes(selectedSource)) throw new Error("That conversion is no longer legal.");
      if (!selectedSource && options.length > 1) { this.promptAbilityUse(actor, card, option, options); return; }
      ability = { source: selectedSource ?? options[0], as: effective };
    } else if (selectedSource) throw new Error("That conversion is no longer legal.");
    if (!this.abilityUseAllowed(card, ability.source, role === "support" ? "support" : "oppose", conflict, ability.as)) throw new Error("That ability cannot be used for this participation.");
    this.rotateCard(card);
    beginCardAction(this.state,card,role);
    conflict.commitments.push({
      instanceId: card.id,
      seatId: actor,
      sideSeat: role === "support" ? conflict.initiatorSeat : actor,
      role: role === "support" ? "support" : "oppose",
      sourceAbility: ability.source,
      asAbility: ability.as,
      ...(ability.half ? { halfContribution: true } : {}),
    });
    this.applyParticipationEntry(conflict, card, true);
    this.joinFleetLeaders(conflict, card);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private applyParticipationEntry(conflict: ConflictState, joining: CardInstance, rotated: boolean): void {
    const action = latestCardAction(this.state,joining);
    if (action) for(const entry of conflict.commitments.filter(entry=>entry.instanceId===joining.id && !entry.cardActionId)) entry.cardActionId=action.id;
    if (!(this.state.participationHistory ?? []).some(entry => entry.sourceId === joining.id && entry.generation === joining.entryGeneration && entry.turn === this.state.turn && entry.conflictId === conflict.id))
      (this.state.participationHistory ??= []).push({sourceId:joining.id,generation:joining.entryGeneration,turn:this.state.turn,conflictId:conflict.id});
    for (const entry of conflict.commitments.filter(entry => entry.instanceId === joining.id && entry.entryGeneration === undefined)) entry.entryGeneration = joining.entryGeneration;
    if (this.def(joining).primaryType === "fleet" && conflict.commitments.some(entry => entry.instanceId === joining.id && entry.role === "support")) (conflict.fleetSupportEntries ??= []).push({ id: joining.id, generation: joining.entryGeneration });
    if (this.behavior(joining)?.character?.onParticipateAmbassadorDamagePerDoom && !this.hostTextBlanked(joining)) {
      const ambassador = this.ambassadorCard(faction(this.state, joining.controllerSeat));
      if (ambassador) { this.addNormalDamage(ambassador, this.markTotal(joining, "doom"),joining.id); this.checkNeutralization(ambassador); }
    }
    if (rotated) { this.applyParticipateDamageAuras(conflict, joining); this.applyConflictTraitParticipateDamage(conflict, joining); }
  }

  private joinFleetLeaders(conflict: ConflictState, fleet: CardInstance): void {
    if (this.def(fleet).primaryType !== "fleet") return;
    for (const leader of Object.values(this.state.instances).filter(card => ledFleetIds(this.state, card).includes(fleet.id) && this.inPlay(card) && !card.neutralized)) {
      if (conflict.commitments.some(commitment => commitment.instanceId === leader.id && commitment.leadingFleetId === fleet.id)) continue;
      conflict.commitments.push({ instanceId: leader.id, seatId: leader.controllerSeat, sideSeat: leader.controllerSeat, role: "leader", leadingFleetId: fleet.id, entryGeneration: leader.entryGeneration, sourceAbility: "leadership", asAbility: "leadership" });
      this.applyParticipationEntry(conflict, leader, false);
    }
  }

  /** Genius Loci: damage new participants while an unneutralized source is already participating. */
  private applyParticipateDamageAuras(conflict: ConflictState, joining: CardInstance): void {
    for (const commitment of conflict.commitments) {
      if (commitment.instanceId === joining.id) continue;
      const source = this.state.instances[commitment.instanceId];
      if (!source || source.neutralized) continue;
      const amount = this.behavior(source)?.character?.damagePeersOnParticipate;
      if (!amount) continue;
      const type = this.def(joining).primaryType;
      if (type !== "character" && type !== "fleet") continue;
      this.addNormalDamage(joining, amount,source.id);
      this.checkNeutralization(joining);
    }
  }

  /** Death of a Planet: damage participants lacking a required boldface trait. */
  private applyConflictTraitParticipateDamage(conflict: ConflictState, joining: CardInstance): void {
    const card = conflict.cardInstanceId ? this.state.instances[conflict.cardInstanceId] : undefined;
    const gate = this.behavior(card)?.conflict?.damageParticipantsWithoutTrait;
    if (!gate) return;
    const type = this.def(joining).primaryType;
    if (type !== "character" && type !== "fleet") return;
    const trait = gate.trait.toLowerCase();
    const hasTrait = this.effectiveBoldTraits(joining).some((entry) => entry.toLowerCase().includes(trait));
    if (hasTrait) return;
    this.addNormalDamage(joining, gate.amount,card?.id);
    this.checkNeutralization(joining);
  }

  private attack(actor: string, option: string, selectedSource?: AbilityName, selectedEffective?: AbilityName, selectedDefense?:AbilityName): void {
    const [, attackerId, targetId, conflictId] = option.split(":");
    const attacker = this.state.instances[attackerId];
    if (attacker && this.actionBanned(attacker,"attack")) throw new Error("That canceled attack cannot repeat.");
    const target = this.state.instances[targetId];
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    const granted=conflictId === "granted", special=conflictId === "special" || granted, outside=conflictId === "outside" || special;
    if (!attacker || attacker.controllerSeat !== actor || !target || !(outside ? this.outsideAttackTargets(attacker,special,granted) : conflict ? this.attackTargets(attacker, conflict) : []).some(entry=>entry.id===target.id)) {
      throw new Error("That attack is not legal.");
    }
    const specialAbilities=special?this.specialAttackAbilities(attacker,target,granted):[];
    if(specialAbilities.length>1 && !selectedEffective){
      this.prompt(this.choice({chooserSeat:target.controllerSeat,kind:"list",optional:false,visibility:"public",prompt:"Choose the target's highest ability for this special attack.",publicPrompt:`${this.name(target.controllerSeat)} is choosing a tied highest ability.`,options:specialAbilities.map(ability=>({id:ability,label:ability})),min:1,max:1,resume:{flow:"special-attack-ability",action:option,attackerSeat:actor,attackerId:attacker.id,attackerGeneration:attacker.entryGeneration,targetId:target.id,targetGeneration:target.entryGeneration}}));return;
    }
    const effectiveOptions:AbilityName[] = outside ? (specialAbilities.length?specialAbilities:this.retaliationAttackAbilities(attacker,target)) : this.attackEffectiveAbilities(target, conflict!);
    if (selectedEffective && !effectiveOptions.includes(selectedEffective)) throw new Error("That attack ability is no longer legal.");
    if (!selectedEffective && effectiveOptions.length > 1) {
      const options = effectiveOptions.flatMap(effective => this.abilityUseSources(attacker, effective,"attack",undefined,target).map(source =>
        ({ id: `${effective}:${source}`, label: `Attack using ${source}${source === effective ? "" : ` as ${effective}`}` })));
      if (options.length > 1) {
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose the ability for this attack.",
          publicPrompt: `${this.name(actor)} is choosing an attack ability.`, options, min: 1, max: 1,
          resume: { flow: "attack-ability", action: option, attackerId: attacker.id, attackerGeneration: attacker.entryGeneration, targetId: target.id, targetGeneration: target.entryGeneration } })); return;
      }
      selectedEffective = options[0]?.id.split(":")[0] as AbilityName;
    }
    const effective = selectedEffective ?? effectiveOptions[0];
    const sources = this.abilityUseSources(attacker, effective,"attack",undefined,target);
    if (selectedSource && !sources.includes(selectedSource)) throw new Error("That attack ability is no longer legal.");
    if (!selectedSource && sources.length > 1) { this.promptAbilityUse(actor, attacker, option, sources, target,effective); return; }
    selectedSource ??= sources[0];
    const conversion=this.combatConversion(target,attacker);
    if(conversion?.as===effective){
      const defense=[...new Set([effective,...this.abilityUseSources(target,effective,"attack",undefined,attacker)])];
      if(selectedDefense && !defense.includes(selectedDefense))throw new Error("That return ability is no longer legal.");
      if(!selectedDefense){
        this.prompt(this.choice({chooserSeat:target.controllerSeat,kind:"list",optional:false,visibility:"public",prompt:"Choose the ability for return damage.",publicPrompt:`${this.name(target.controllerSeat)} is choosing a return ability.`,options:defense.map(source=>({id:source,label:`${source}${source===effective?"":` as ${effective}`}`})),min:1,max:1,resume:{flow:"combat-return-ability",action:option,attackerSeat:actor,attackerId:attacker.id,attackerGeneration:attacker.entryGeneration,targetId:target.id,targetGeneration:target.entryGeneration,selectedSource,selectedEffective:effective}}));return;
      }
    }else if(selectedDefense && selectedDefense!==effective && !this.abilityUseSources(target,effective,"attack",undefined,attacker).includes(selectedDefense))throw new Error("That return conversion changed.");
    const halfSource = this.optionalHalfFleetSource(target);
    if (halfSource) {
      this.prompt(this.choice({
        chooserSeat: halfSource.controllerSeat,
        kind: "optional-half-fleet",
        optional: false,
        visibility: "public",
        prompt: `Apply ${this.def(halfSource).name} to halve attack damage to ${this.def(target).name}?`,
        publicPrompt: `${this.name(halfSource.controllerSeat)} may apply half damage.`,
        options: [
          { id: `half:${halfSource.id}`, label: `Apply ${this.def(halfSource).name} (rotate)` },
          { id: "decline", label: "Decline" },
        ],
        min: 1,
        max: 1,
        resume: { flow: "optional-half-fleet", attackOption: option, attackerSeat: actor, selectedSource, selectedEffective: effective, ...(outside?{attackerGeneration:attacker.entryGeneration,targetGeneration:target.entryGeneration,halfSourceGeneration:halfSource.entryGeneration}:{}) },
      }));
      return;
    }
    this.beginAttackDamage(actor, option, false, selectedSource, effective,selectedDefense);
  }

  private optionalHalfFleetSource(target: CardInstance): CardInstance | undefined {
    if (this.def(target).primaryType !== "fleet") return undefined;
    const race = this.race(target);
    if (!race) return undefined;
    return Object.values(this.state.instances).find((card) => {
      if (card.rotated || card.neutralized) return false;
      if (card.zone !== "support" && card.zone !== "innerCircle") return false;
      return !this.hostTextBlanked(card) && this.behavior(card)?.character?.optionalHalfDamageAttackedFleetRace === race;
    });
  }

  private finishOptionalHalfFleet(actor: string, option: string, pending: PendingChoice): void {
    const attackOption = String(pending.resume.attackOption ?? "");
    const attackerSeat = String(pending.resume.attackerSeat ?? "");
    if(attackOption.endsWith(":outside")){
      const [,attackerId,targetId]=attackOption.split(":");
      if(this.state.instances[attackerId]?.entryGeneration!==pending.resume.attackerGeneration || this.state.instances[targetId]?.entryGeneration!==pending.resume.targetGeneration)throw new Error("The outside attack entries changed.");
    }
    let applyHalf = false;
    if (option.startsWith("half:")) {
      const sourceId = option.slice("half:".length);
      const source = this.state.instances[sourceId];
      if (!source || source.controllerSeat !== actor || source.rotated || source.neutralized) {
        throw new Error("That half-damage effect is not available.");
      }
      if(attackOption.endsWith(":outside")){
        const target=this.state.instances[attackOption.split(":")[2]];
        if(source.entryGeneration!==pending.resume.halfSourceGeneration || !this.inPlay(source) || this.hostTextBlanked(source) || this.behavior(source)?.character?.optionalHalfDamageAttackedFleetRace!==this.race(target))throw new Error("That damage protection changed.");
      }
      this.markRotated(source);
      applyHalf = true;
      this.log("public", `${this.def(source).name} halves the attack damage.`);
    }
    this.beginAttackDamage(attackerSeat, attackOption, applyHalf, pending.resume.selectedSource as AbilityName | undefined, pending.resume.selectedEffective as AbilityName | undefined);
  }

  private beginAttackDamage(actor: string, option: string, forceHalfOnTarget: boolean, selectedSource?: AbilityName, selectedEffective?: AbilityName, returnSource?:AbilityName): void {
    const [, attackerId, targetId, conflictId] = option.split(":");
    const attacker = this.state.instances[attackerId];
    if (attacker && this.actionBanned(attacker,"attack")) throw new Error("That canceled attack cannot repeat.");
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    const granted=conflictId==="granted", special=conflictId==="special" || granted, outside=conflictId==="outside" || special;
    if(outside && !this.outsideAttackTargets(attacker,special,granted).some(target=>target.id===targetId))throw new Error("That outside attack is no longer legal.");
    const commitment = conflict?.commitments.find((entry) => entry.instanceId === targetId && entry.role !== "leader");
    const ability = selectedEffective ?? commitment?.asAbility ?? (outside ? this.outsideAttackAbility(attacker,this.state.instances[targetId],special,granted)! : this.participationAbility(attacker, conflict!).source);
    const attacked = this.state.instances[targetId];
    const unrest = attacked && !this.hostTextBlanked(attacked) ? this.behavior(attacked)?.character?.attackerUnrestOnAttacked : 0;
    if (unrest) {
      const seat = faction(this.state, attacker.controllerSeat);
      const before = seat.unrest;
      seat.unrest = clampTension(seat.unrest + unrest);
      this.recordUnrestChange(seat.seatId, seat.unrest - before);
    }
    if(special){
      const spec=this.specialAttackSpec(attacker,granted);
      if(spec && this.specialAttackAbilities(attacker,attacked,granted).includes(ability)){
        const error=applyInfluence(faction(this.state,actor),spec.cost??0);if(error)throw new Error(error);
        if(spec.retaliation){const grant={generation:attacker.entryGeneration,ability,...(spec.retaliation==="target-faction"?{seat:attacked.controllerSeat}:{})};
          attacker.specialRetaliations??=[];if(!attacker.specialRetaliations.some(g=>g.generation===grant.generation && g.ability===grant.ability && g.seat===grant.seat))attacker.specialRetaliations.push(grant);}
      }
    }
    this.rotateCard(attacker);
    const attackAction=beginCardAction(this.state,attacker,"attack");
    for(const [card,opponent,source] of [[attacker,attacked,selectedSource],[attacked,attacker,returnSource]] as const){
      const conversion=this.combatConversion(card,opponent);
      if(conversion && conversion.as===ability && source===conversion.source && !(card.abilityConversions??[]).some(grant=>grant.source===source && grant.as===ability && grant.untilTurn===this.state.turn))(card.abilityConversions??=[]).push({source,as:ability,untilTurn:this.state.turn,cardActionId:attackAction.id});
    }

    if(conflict){
      conflict.commitments.push({ instanceId: attackerId, seatId: actor, sideSeat: actor, role: "attack", sourceAbility: selectedSource ?? ability, asAbility: ability });
      this.applyParticipationEntry(conflict, attacker, true);
      this.joinFleetLeaders(conflict, attacker);
    }
    if (attacker.neutralized) { this.noteChance(actor, true); this.afterAction(actor, true); return; }
    this.state.attackContext = { attackerId, targetId, conflictId, actor, attackOption: option, forceHalfOnTarget, returnSource, ...(outside?{outsideConflict:true,attackerGeneration:attacker.entryGeneration,targetGeneration:attacked.entryGeneration,attackAbility:ability,sourceAbility:selectedSource??ability,discardSpecialAttacker:special && this.specialAttackSpec(attacker,granted)?.discardAfterAttack}:{}) };
    if (this.anyContingencyMatches("preAttack")) {
      this.openResponses("preAttack");
      return;
    }
    this.resolveAttackDamage(actor, option, forceHalfOnTarget);
  }

  private appliesFirstStrike(card: CardInstance, opponent: CardInstance, wasAttacked: boolean): boolean {
    if (!this.hostTextBlanked(card) && (this.behavior(card)?.character?.firstStrike || this.behavior(card)?.fleet?.firstStrike)) return true;
    if (!wasAttacked || !this.activeHostEnhancements(card).some(effect => effect.hostFirstStrikeWhenLedByHigherLeadership)) return false;
    const hasLeader=(fleet:CardInstance)=>Object.values(this.state.instances).some(leader=>this.inPlay(leader) && !leader.neutralized && ledFleetIds(this.state,leader).includes(fleet.id));
    if (!hasLeader(card) || !hasLeader(opponent)) return false;
    const leadership = (fleet: CardInstance) => Object.values(this.state.instances).filter(leader => ledFleetIds(this.state, leader).includes(fleet.id) && this.inPlay(leader)).reduce((highest, leader) => Math.max(highest,currentAbility(this.state, leader, this.def(leader), "leadership", this.deps.catalog)), 0);
    return leadership(card) > leadership(opponent);
  }

  private resolveAttackDamage(actor: string, option: string, forceHalfOnTarget: boolean, stage: AttackDamageStage = "initial"): void {
    const [, attackerId, targetId, conflictId] = option.split(":");
    const attacker = this.state.instances[attackerId];
    if (attacker && this.actionBanned(attacker,"attack")) throw new Error("That canceled attack cannot repeat.");
    const target = this.state.instances[targetId];
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    const granted=conflictId==="granted", special=conflictId==="special" || granted, outside=conflictId==="outside" || special, context=this.state.attackContext;
    if (!attacker || !target || (!conflict && !outside)) throw new Error("That attack is not legal.");
    if(outside && (!context?.outsideConflict || context.attackerGeneration!==attacker.entryGeneration || context.targetGeneration!==target.entryGeneration || !this.inPlay(attacker) || !this.inPlay(target))){this.state.attackContext=null;this.noteChance(actor,true);this.afterAction(actor,true);return;}
    const targetCommitment = conflict?.commitments.find((commitment) => commitment.instanceId === target.id && commitment.role !== "leader") ?? (outside ? {sourceAbility:context!.attackAbility!,asAbility:context!.attackAbility!,halfContribution:false} : undefined);
    const attackAbility = outside ? context!.attackAbility! : [...conflict!.commitments].reverse().find(entry => entry.instanceId === attacker.id && entry.role === "attack")?.asAbility ?? targetCommitment?.asAbility ?? this.participationAbility(attacker, conflict!).source;
    const reaction = this.state.attackContext;
    if (stage === "initial") {
      const proposals=[this.attackDamageProposal(target,attacker,this.fleetPreludeDamage(target,attacker),attackAbility,false,false),this.attackDamageProposal(attacker,target,this.fleetPreludeDamage(attacker,target),attackAbility,true,false)];
      for(const proposal of proposals)proposal.ignoreResistance=true;
      this.state.attackDamageBatch={actor,option,forceHalfOnTarget,nextStage:"exchange",attackerGeneration:attacker.entryGeneration,targetGeneration:target.entryGeneration,proposals,index:0,rotations:[]};
      this.continueAttackDamageBatch();return;
    }
    const strengths = () => {
      let outgoingAttack =
        this.outgoingDamage(attacker, outside ? context!.sourceAbility! : [...conflict!.commitments].reverse().find(entry => entry.instanceId === attacker.id && entry.role === "attack")?.sourceAbility ?? attackAbility) +
        this.strifeAttackDamage(attacker) +
        this.attackOutgoingBonus(attacker);
      outgoingAttack+=this.agendaFleetAttackBonus(attacker,target);
      outgoingAttack += this.activeHostEnhancements(attacker).reduce((sum, effect) => sum + (effect.hostAttackOutgoingBonus ?? 0), 0);
      const perTeep = this.hostTextBlanked(attacker) ? 0 : this.behavior(attacker)?.character?.attackBonusPerTeepNeutralizedThisTurn ?? 0;
      if (perTeep) outgoingAttack += perTeep * Object.values(this.state.instances).filter(other => other.controllerSeat === attacker.controllerSeat && this.inPlay(other) && this.def(other).primaryType === "character" &&
        other.neutralizedAtTurn === this.state.turn && (other.neutralizedAtGeneration === undefined || other.neutralizedAtGeneration === other.entryGeneration) &&
        preDamageAbility(this.state, other, this.def(other), "psi", this.deps.catalog) > 0).length;
      if (this.def(attacker).primaryType === "character" && this.controllerHasWastelands(attacker.controllerSeat)) {
        outgoingAttack += this.markTotal(attacker, "conspiracy");
      }
      let outgoingReturn = targetCommitment
        ? (targetCommitment.halfContribution ? Math.ceil(this.outgoingDamage(target, reaction?.returnSource??targetCommitment.sourceAbility) / 2) : this.outgoingDamage(target, reaction?.returnSource??targetCommitment.sourceAbility)) +
          this.strifeAttackDamage(target) +
          this.attackOutgoingBonus(target)
        : 0;
      if (
        targetCommitment &&
        this.def(target).primaryType === "character" &&
        this.controllerHasWastelands(target.controllerSeat)
      ) {
        outgoingReturn += target.marks.conspiracy ?? 0;
      }

      if (reaction?.entrap) outgoingAttack = Math.max(0, (this.def(attacker).printedAbilities.military ?? 0) - attacker.normalDamage);
      outgoingAttack += (reaction?.attackBonus ?? 0) + this.characterAttackModifier(attacker, target, attackAbility, true, "outgoing");
      if (targetCommitment) outgoingReturn += this.characterAttackModifier(target, attacker, attackAbility, false, "outgoing");
      if (reaction?.revenge) outgoingReturn += Math.ceil(this.outgoingDamage(target, "psi") / 2);
      if (reaction?.preventDamage) outgoingAttack = outgoingReturn = 0;
      return { attack: outgoingAttack, returned: outgoingReturn };
    };
    if (stage !== "finish" && !attacker.neutralized && !target.neutralized && this.inPlay(attacker) && this.inPlay(target)) {
      const initial = strengths();
      const hitTarget = () => this.attackDamageProposal(attacker, target, reaction?.preventDamage ? 0 : initial.attack, attackAbility, true, forceHalfOnTarget);
      const hitAttacker = () => this.attackDamageProposal(target, attacker, initial.returned, attackAbility, false, false);
      const attackerFirst = this.appliesFirstStrike(attacker, target, false), targetFirst = this.appliesFirstStrike(target, attacker, true);
      let proposals: DamageProposal[], nextStage: AttackDamageStage = "finish";
      if (stage === "return-from-target") proposals = [hitAttacker()];
      else if (stage === "return-from-attacker") proposals = [hitTarget()];
      else if (attackerFirst && !targetFirst) { proposals = [hitTarget()]; nextStage = "return-from-target"; }
      else if (targetFirst && !attackerFirst) { proposals = [hitAttacker()]; nextStage = "return-from-attacker"; }
      else proposals = [hitTarget(), hitAttacker()];
      this.state.attackDamageBatch = {actor, option, forceHalfOnTarget, nextStage, attackerGeneration: attacker.entryGeneration, targetGeneration: target.entryGeneration, proposals, index: 0, rotations: []};
      this.continueAttackDamageBatch();
      return;
    }
    this.checkNeutralization(target);
    this.checkNeutralization(attacker);
    for (const survivor of [attacker, target]) {
      const gain = this.hostTextBlanked(survivor) ? undefined : this.behavior(survivor)?.character?.afterSurvivingAttackAbility;
      if (gain && !this.hostBlocksAbilityIncreases(survivor) && !survivor.neutralized && (survivor.zone === "support" || survivor.zone === "innerCircle")) {
        survivor.continuous.push({ sourceId: survivor.id, ability: gain.ability, amount: gain.amount, until: "permanent", createsPsi: false });
      }
    }
    this.applyBruderRemoval(attacker, target);
    if(outside && context?.discardSpecialAttacker)this.removeInstance(attacker,"discard");
    this.noteChance(actor, true);
    this.state.attackContext = { attackerId: attacker.id, targetId: target.id, conflictId: conflict?.id ?? "outside", ...(outside?{outsideConflict:true}:{}) };
    if (this.anyContingencyMatches("postAttack")) {
      this.defer(actor, true);
      this.openResponses("postAttack");
      return;
    }
    this.state.attackContext = null;
    if (this.promptSquadronTransferIfNeeded(target) || this.promptSquadronTransferIfNeeded(attacker)) {
      this.defer(actor, true);
      return;
    }
    this.afterAction(actor, true);
  }

  private attackDamageProposal(source: CardInstance, target: CardInstance, amount: number, ability: AbilityName, wasAttacked: boolean, forceHalf: boolean): DamageProposal {
    return {id: `damage-${this.state.nextSerial++}`, sourceId: source.id, sourceGeneration: source.entryGeneration,
      originalTargetId: target.id, originalTargetGeneration: target.entryGeneration, recipientId: target.id, recipientGeneration: target.entryGeneration,
      kind: "normal", amount, attack: true, attackAbility: ability, wasAttacked, forceHalf, redirected: false, reduction: 0, declinedSeats: [], usedProtections: []};
  }

  private ignoreFirstAttackPoints(card:CardInstance,amount:number):number{
    return Math.max(0,amount-(this.hostTextBlanked(card)?0:this.behavior(card)?.fleet?.ignoreAttackDamagePoints??0));
  }
  private attackPacketAmount(proposal:DamageProposal,recipient:CardInstance,source?:CardInstance):number{
    const amount=proposal.attack && !proposal.ignoreResistance ? this.resist(recipient,proposal.amount,proposal.attackAbility,proposal.forceHalf && !proposal.redirected,source,proposal.wasAttacked && !proposal.redirected) : proposal.amount;
    return Math.max(0,(proposal.attack?this.ignoreFirstAttackPoints(recipient,amount):amount)-proposal.reduction);
  }
  private damageProtectionOptions(proposal: DamageProposal): Array<{id: string; source: CardInstance; recipient: CardInstance; rotate: CardInstance}> {
    const recipient = this.state.instances[proposal.recipientId], opponent = proposal.sourceId ? this.state.instances[proposal.sourceId] : undefined;
    if (!recipient || recipient.entryGeneration !== proposal.recipientGeneration || !this.inPlay(recipient) || (recipient.neutralized && proposal.kind === "normal") ||
        (proposal.sourceId !== null && (!opponent || opponent.entryGeneration !== proposal.sourceGeneration)) || proposal.amount <= 0) return [];
    const pendingDamage = this.attackPacketAmount(proposal,recipient,opponent);
    if (pendingDamage <= 0) return [];
    const batch = this.state.attackDamageBatch;
    const ready = (card: CardInstance) => this.inPlay(card) && !card.rotated && !card.neutralized && this.canRotateCard(card) &&
      !batch?.rotations.some(ref => ref.id === card.id && ref.generation === card.entryGeneration) &&
      spendable(faction(this.state, card.controllerSeat)) >= this.hostRotateInfluenceCost(card) +
        (batch?.rotations.filter(ref => ref.seatId === card.controllerSeat).reduce((sum,ref)=>sum+ref.cost,0) ?? 0);
    const result: Array<{id: string; source: CardInstance; recipient: CardInstance; rotate: CardInstance}> = [];
    for (const source of Object.values(this.state.instances)) {
      const spec = this.hostTextBlanked(source) ? undefined : this.behavior(source)?.character?.damageProtection;
      if (!spec || !this.inPlay(source) || source.neutralized || proposal.declinedSeats.includes(source.controllerSeat) ||
          proposal.usedProtections.includes(`${source.id}:${source.entryGeneration}`)) continue;
      if (spec.kind === "reduce") {
        if (this.def(recipient).primaryType !== "character" || this.race(recipient) !== spec.targetRace ||
            (spec.scope === "attacked" && (!proposal.attack || !proposal.wasAttacked || proposal.redirected)) || !ready(source)) continue;
        result.push({id: `${source.id}|${recipient.id}`, source, recipient, rotate: source});
      } else if (proposal.attack && proposal.wasAttacked && !proposal.redirected && spec.kind === "redirect-to-self") {
        if (this.def(recipient).primaryType !== "character" || !spec.targetNames.includes(this.def(recipient).name) || source.id === recipient.id || !ready(source)) continue;
        result.push({id: `${source.id}|${source.id}`, source, recipient: source, rotate: source});
      } else if (proposal.attack && proposal.wasAttacked && !proposal.redirected && spec.kind === "redirect-to-led-fleet") {
        if (this.def(recipient).primaryType !== "fleet" || this.race(recipient) !== spec.targetRace) continue;
        for (const id of ledFleetIds(this.state,source)) {
          const fleet = this.state.instances[id];
          if (!fleet || fleet.id === recipient.id || fleet.controllerSeat !== source.controllerSeat || this.def(fleet).primaryType !== "fleet" || !ready(fleet)) continue;
          result.push({id: `${source.id}|${fleet.id}`, source, recipient: fleet, rotate: fleet});
        }
      }
    }
    return result;
  }

  private continueAttackDamageBatch(): void {
    const batch = this.state.attackDamageBatch;
    if (!batch) throw new Error("No attack damage is waiting.");
    while (batch.index < batch.proposals.length) {
      const proposal = batch.proposals[batch.index], options = this.damageProtectionOptions(proposal);
      if (options.length) {
        const chooser = this.turnOrder().find(seat => options.some(option => option.source.controllerSeat === seat))!;
        const choices = options.filter(option => option.source.controllerSeat === chooser);
        this.prompt(this.choice({chooserSeat: chooser, kind: "list", optional: true, visibility: "public",
          prompt: `Protect ${this.def(this.state.instances[proposal.recipientId]).name} from damage?`, publicPrompt: `${this.name(chooser)} may protect a damage recipient.`,
          options: [{id:"decline",label:"Do not use protection"}, ...choices.map(option=>({id:option.id,label: this.behavior(option.source)!.character!.damageProtection!.kind === "reduce" ? `Rotate ${this.def(option.source).name} to reduce damage` : `Take damage with ${this.def(option.recipient).name}`}))], min:1,max:1,
          resume:{flow:"damage-protection",proposalId:proposal.id,guards:choices.map(option=>({id:option.id,sourceGeneration:option.source.entryGeneration,recipientGeneration:option.recipient.entryGeneration}))}}));
        return;
      }
      batch.index++;
    }
    // Compute every packet before applying any. Return damage never uses the replacement recipient's ability.
    const amounts = batch.proposals.map(proposal => {
      const recipient = this.state.instances[proposal.recipientId], source = proposal.sourceId ? this.state.instances[proposal.sourceId] : undefined;
      if (!recipient || recipient.entryGeneration !== proposal.recipientGeneration || !this.inPlay(recipient) || !source || source.entryGeneration !== proposal.sourceGeneration) return 0;
      return this.attackPacketAmount(proposal,recipient,source);
    });
    const bypass=this.bypassDamageProtection;this.bypassDamageProtection=true;
    try {for (let i=0;i<batch.proposals.length;i++) if (amounts[i]>0) this.addNormalDamage(this.state.instances[batch.proposals[i].recipientId],amounts[i]);}
    finally {this.bypassDamageProtection=bypass;}
    for (const ref of batch.rotations) {
      const card=this.state.instances[ref.id];
      if (card?.entryGeneration===ref.generation && this.inPlay(card)) this.rotateCard(card,ref.seatId);
    }
    for (const proposal of batch.proposals) {
      const card = this.state.instances[proposal.recipientId];
      if (card?.entryGeneration === proposal.recipientGeneration && this.inPlay(card)) {
        const wasNeutralized=card.neutralized;
        this.checkNeutralization(card);
        const source=proposal.sourceId?this.state.instances[proposal.sourceId]:undefined,conflict=this.state.conflicts.find(c=>c.id===this.state.attackContext?.conflictId);
        if(!wasNeutralized && card.neutralized && card.zone==="support" && this.def(card).primaryType==="character" && proposal.attack && amounts[batch.proposals.indexOf(proposal)]>0 && source && source.controllerSeat!==card.controllerSeat && conflict)
          (conflict.attackNeutralizations??=[]).push({victimId:card.id,victimGeneration:card.entryGeneration,seatId:card.controllerSeat,attackerId:source.id,attackerGeneration:source.entryGeneration,attackerSeat:source.controllerSeat});
      }
    }
    delete this.state.attackDamageBatch;
    const [,attackerId,targetId]=batch.option.split(":"),attacker=this.state.instances[attackerId],target=this.state.instances[targetId];
    if (!attacker || !target || attacker.entryGeneration!==batch.attackerGeneration || target.entryGeneration!==batch.targetGeneration) {
      this.state.attackContext=null;this.noteChance(batch.actor,true);this.afterAction(batch.actor,true);return;
    }
    this.resolveAttackDamage(batch.actor,batch.option,batch.forceHalfOnTarget,batch.nextStage);
  }

  private finishDamageProtection(actor: string, pending: PendingChoice, optionId: string): void {
    const batch=this.state.attackDamageBatch, proposal=batch?.proposals[batch.index];
    if (!batch || !proposal || proposal.id!==pending.resume.proposalId) throw new Error("That damage proposal is no longer current.");
    if (optionId === "decline") proposal.declinedSeats.push(actor);
    else {
      const guard=(pending.resume.guards as Array<{id:string;sourceGeneration:number;recipientGeneration:number}>).find(entry=>entry.id===optionId);
      const option=this.damageProtectionOptions(proposal).find(entry=>entry.id===optionId && entry.source.controllerSeat===actor);
      if (!guard || !option || option.source.entryGeneration!==guard.sourceGeneration || option.recipient.entryGeneration!==guard.recipientGeneration) throw new Error("That protection is no longer legal.");
      const spec=this.behavior(option.source)!.character!.damageProtection!;
      if (spec.kind === "reduce") proposal.reduction+=spec.amount;
      else {proposal.recipientId=option.recipient.id;proposal.recipientGeneration=option.recipient.entryGeneration;proposal.redirected=true;}
      proposal.usedProtections.push(`${option.source.id}:${option.source.entryGeneration}`);
      batch.rotations.push({id:option.rotate.id,generation:option.rotate.entryGeneration,seatId:option.rotate.controllerSeat,cost:this.hostRotateInfluenceCost(option.rotate)});
    }
    this.continueAttackDamageBatch();
  }

  /** Bruder: when this character attacks and neutralizes a Neutral teep, remove that teep from the game. */
  private applyBruderRemoval(attacker: CardInstance, target: CardInstance): void {
    if (!target.neutralized) return;
    if (!this.behavior(attacker)?.character?.removeNeutralizedNeutralTeepFromGame) return;
    const definition = this.def(target);
    if (definition.primaryType !== "character") return;
    if (this.race(target) !== "Neutral") return;
    if ((definition.printedAbilities.psi ?? 0) <= 0) return;
    this.removeInstance(target, "removed");
    this.log("public", `${this.def(target).name} is removed from the game.`);
  }

  private anyContingencyMatches(trigger: string): boolean {
    return Object.values(this.state.instances).some(
      (card) => card.faceDown && card.attachedTo && this.contingencyMatchesTrigger(card, trigger),
    );
  }

  private controllerHasWastelands(seatId: string): boolean {
    return controlled(this.state, seatId).some((card) => {
      if (card.zone !== "support" && card.zone !== "innerCircle") return false;
      return Boolean(this.behavior(card)?.enhancement?.wastelands);
    });
  }

  private promptSquadronTransferIfNeeded(fleet: CardInstance): boolean {
    if (!fleet.neutralized || this.def(fleet).primaryType !== "fleet") return false;
    if (this.state.pending) return false;
    const squadrons = Object.values(this.state.instances).filter(
      (card) => card.attachedTo === fleet.id && this.behavior(card)?.enhancement?.squadron && (card.zone === "support" || card.zone === "innerCircle"),
    );
    if (squadrons.length === 0) return false;
    const seatId = fleet.controllerSeat;
    const carriers = controlled(this.state, seatId).filter((card) => {
      if (card.id === fleet.id || card.neutralized || card.rotated) return false;
      if (card.zone !== "support" && card.zone !== "innerCircle") return false;
      return Boolean(this.behavior(card)?.fleet?.carrierGroup);
    });
    if (carriers.length === 0) return false;
    const sharedConflicts = this.state.conflicts.filter(
      (conflict) =>
        conflict.status === "initiated" &&
        conflict.commitments.some((commitment) => commitment.instanceId === fleet.id) &&
        carriers.some((carrier) => conflict.commitments.some((commitment) => commitment.instanceId === carrier.id)),
    );
    if (sharedConflicts.length === 0) return false;
    const eligibleCarriers = carriers.filter((carrier) =>
      sharedConflicts.some((conflict) => conflict.commitments.some((commitment) => commitment.instanceId === carrier.id)),
    );
    const options = [
      { id: "decline", label: "Decline squadron transfer" },
      ...eligibleCarriers.map((carrier) => ({
        id: `transfer-squadrons:${fleet.id}:${carrier.id}`,
        label: `Transfer squadrons to ${this.def(carrier).name}`,
      })),
    ];
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "transfer-squadrons",
      optional: true,
      visibility: "public",
      prompt: "A co-participating fleet was neutralized. Transfer squadron enhancements to Carrier Group?",
      publicPrompt: `${this.name(seatId)} may transfer squadron enhancements.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "transfer-squadrons", fromFleet: fleet.id },
    }));
    return true;
  }

  private finishTransferSquadrons(actor: string, option: string, pending: PendingChoice): void {
    if (option === "decline") return;
    if (!option.startsWith("transfer-squadrons:")) throw new Error("Illegal squadron transfer choice.");
    const [, fromId, carrierId] = option.split(":");
    const from = this.state.instances[fromId];
    const carrier = this.state.instances[carrierId];
    if (!from || !carrier || from.controllerSeat !== actor || carrier.controllerSeat !== actor) {
      throw new Error("That squadron transfer is not legal.");
    }
    if (!this.behavior(carrier)?.fleet?.carrierGroup) throw new Error("Target must be a Carrier Group.");
    for (const squadron of Object.values(this.state.instances).filter(
      (card) => card.attachedTo === from.id && this.behavior(card)?.enhancement?.squadron,
    )) {
      squadron.attachedTo = carrier.id;
    }
    this.log("public", `Squadron enhancements transfer from ${this.def(from).name} to ${this.def(carrier).name}.`);
    void pending;
  }

  private bid(actor: string, instanceId: string): void {
    const seat = faction(this.state, actor);
    const paymentError = applyInfluence(seat, 1);
    if (paymentError) throw new Error(paymentError);
    seat.mercenaryBids[instanceId] = (seat.mercenaryBids[instanceId] ?? 0) + 1;
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private sponsorDrakh(actor: string, instanceId: string): void {
    const seat = faction(this.state, actor);
    const card = this.mustControlHand(actor, instanceId);
    if (seat.drakh) throw new Error("This faction already has a Drakh ambassador.");
    if (!this.def(card).subtypes.includes("Drakh")) throw new Error("That is not a Drakh ambassador.");
    const sponsor = this.legalSponsors(seat)[0];
    if (!sponsor) throw new Error("A ready Inner Circle character must sponsor it.");
    const paymentError = applyInfluence(seat, Math.max(0,(this.def(card).printedCost ?? 0) + this.shadowCardSurcharge(seat, this.def(card)) - (seat.bankedSponsorshipDiscount ?? 0)));
    if (paymentError) throw new Error(paymentError);
    this.markRotated(sponsor);
    this.enterPlay(card, "innerCircle", actor, "sponsor");
    seat.drakh = true;
    seat.designations.push("drakh");
    this.assignAmbassador(actor, card);
    this.log("public", `${this.name(actor)} installs a Drakh ambassador. Original race ${seat.originalRace} remains.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private revealAgenda(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    const behavior = this.behavior(card);
    if (!card || card.controllerSeat !== actor || !behavior?.agenda) throw new Error("That agenda cannot be revealed.");
    if (behavior.agenda.requireMark) {
      const ambassador = this.ambassadorCard(faction(this.state, actor));
      if ((ambassador?.marks[behavior.agenda.requireMark] ?? 0) < 1) {
        this.moveZone(card, "discard");
        card.faceDown = false;
        this.log("public", `${this.def(card).name} is discarded because its reveal requirement failed.`);
        this.noteChance(actor, true);
        this.afterAction(actor, true);
        return;
      }
    }
    card.faceDown = false;
    if (behavior.agenda.onReveal) this.applyOps(actor, card, behavior.agenda.onReveal, []);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private placeContingency(actor: string, instanceId: string): void {
    const card = this.mustControlHand(actor, instanceId);
    const behavior = this.behavior(card)?.contingency;
    if (!behavior) throw new Error("That card is not a contingency.");
    const hosts = this.contingencyHosts(actor, card, behavior);
    if (hosts.length === 0) throw new Error("There is no legal host for that contingency.");
    if (hosts.length === 1) {
      this.finishPlaceContingency(actor, instanceId, hosts[0].id);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "attach-contingency",
      optional: false,
      visibility: "public",
      prompt: `Choose a host for ${this.def(card).name}.`,
      publicPrompt: `${this.name(actor)} is placing a contingency.`,
      options: hosts.map((host) => ({ id: host.id, label: this.def(host).name })),
      min: 1,
      max: 1,
      resume: { flow: "attach-contingency", instanceId },
    }));
  }

  private finishPlaceContingency(actor: string, instanceId: string, hostId: string): void {
    const card = this.mustControlHand(actor, instanceId);
    const behavior = this.behavior(card)?.contingency;
    if (!behavior) throw new Error("That card is not a contingency.");
    const host = this.state.instances[hostId];
    if (!host || !this.contingencyHosts(actor, card, behavior).some((entry) => entry.id === hostId)) {
      throw new Error("That host is not legal for the contingency.");
    }
    this.payShadowCardSurcharge(actor, card);
    this.moveZone(card, "support");
    card.faceDown = true;
    card.attachedTo = host.id;
    card.controllerSeat = actor;
    this.log("public", `${this.name(actor)} places a contingency under ${this.def(host).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private contingencyHosts(actor: string, card: CardInstance, behavior: ContingencyBehavior): CardInstance[] {
    const attachTo: ContingencyAttachTo =
      behavior.attachTo ??
      this.inferContingencyAttach(this.def(card).subtypes) ??
      "any";
    const ambassadorId = faction(this.state, actor).ambassadorInstanceId;
    return controlled(this.state, actor).filter((host) => {
      if (!this.hostTextBlanked(host) && this.behavior(host)?.character?.cannotHostContingency) return false;
      if (host.zone !== "innerCircle" && host.zone !== "support" && host.zone !== "agenda") return false;
      if (host.id === card.id) return false;
      const type = this.def(host).primaryType;
      if (attachTo !== "any" && type !== attachTo) return false;
      if (behavior.requiresConflictCard && type !== "conflict") return false;
      if (behavior.requireHostAmbassador && host.id !== ambassadorId) return false;
      if (behavior.requireHostTeep && (this.def(host).printedAbilities.psi ?? 0) <= 0) return false;
      if (behavior.requireHostTrait) {
        const needle = behavior.requireHostTrait.toLowerCase();
        if (!this.effectiveBoldTraits(host).some((trait) => trait.toLowerCase().includes(needle))) return false;
      }
      return true;
    });
  }

  private inferContingencyAttach(subtypes: readonly string[]): ContingencyAttachTo | null {
    const lower = subtypes.map((entry) => entry.toLowerCase());
    if (lower.some((entry) => entry.includes("character"))) return "character";
    if (lower.some((entry) => entry.includes("fleet"))) return "fleet";
    if (lower.some((entry) => entry.includes("location"))) return "location";
    if (lower.some((entry) => entry.includes("conflict"))) return "conflict";
    if (lower.some((entry) => entry.includes("enhancement"))) return "enhancement";
    if (lower.some((entry) => entry.includes("agenda"))) return "agenda";
    return null;
  }

  private openResponses(trigger: string): void {
    this.state.triggerSerial += 1;
    this.state.revealedThisTrigger = [];
    this.state.responseQueue = this.turnOrder();
    this.state.responseIndex = 0;
    this.promptResponse(trigger);
  }

  private contingencyMatchesTrigger(card: CardInstance, trigger: string): boolean {
    const behavior = this.behavior(card)?.contingency;
    if (!behavior) return false;
    if (trigger === "discardRetrieve" && this.state.pendingDiscardRetrieval) {
      return behavior.trigger === "discardRetrieve" && (!behavior.requireRetrieverHasDoomMark ||
        this.factionMarkTotal(faction(this.state, this.state.pendingDiscardRetrieval.seatId), "doom") > 0);
    }
    if (trigger === "characterSponsored") return behavior.trigger === "characterSponsored";
    if (trigger === "preAttack") {
      const ctx = this.state.attackContext;
      if (!ctx?.attackOption || !card.attachedTo) return false;
      const hostId = behavior.trigger === "hostAboutToAttack" ? ctx.attackerId : ctx.targetId;
      if (behavior.trigger !== "hostAboutToAttack" && behavior.trigger !== "hostAboutToBeAttacked") return false;
      if (card.attachedTo !== hostId) return false;
      const attacker = this.state.instances[ctx.attackerId];
      const target = this.state.instances[ctx.targetId];
      const conflict = this.state.conflicts.find((entry) => entry.id === ctx.conflictId);
      const ability = conflict?.commitments.find((entry) => entry.instanceId === target.id && entry.role !== "leader")?.asAbility;
      if (behavior.requireAttackAbilityNotPsi && ability === "psi") return false;
      if (behavior.requireAttackerRaceTensionAtMost !== undefined) {
        const from = this.race(attacker);
        const to = faction(this.state, target.controllerSeat).race;
        if (!from || (this.state.tensions[tensionKey(from, to)] ?? 2) > behavior.requireAttackerRaceTensionAtMost) return false;
      }
      if (behavior.requireHostWithoutWeapon && Object.values(this.state.instances).some((entry) =>
        entry.attachedTo === hostId && (entry.zone === "support" || entry.zone === "innerCircle") &&
        this.def(entry).primaryType === "enhancement" && this.def(entry).boldTraits.some((trait) => /^weapon\.?$/i.test(trait)))) return false;
      return true;
    }
    if (trigger === "postAttack") {
      const ctx = this.state.attackContext;
      if (!ctx || !card.attachedTo) return false;
      const target = this.state.instances[ctx.targetId];
      const attacker = this.state.instances[ctx.attackerId];
      if (behavior.trigger === "hostAttacked" && card.attachedTo === ctx.targetId) return true;
      if (behavior.trigger === "hostAttackedAndNeutralized" && card.attachedTo === ctx.targetId) {
        if (!target?.neutralized) return false;
        if (behavior.requireAttackerNotNeutralized && attacker?.neutralized) return false;
        return true;
      }
      if (behavior.trigger === "hostNeutralizesAttackTarget" && card.attachedTo === ctx.attackerId) {
        return Boolean(target?.neutralized);
      }
      return false;
    }
    return behavior.trigger === trigger;
  }

  private defer(actor: string, substantive: boolean, type: "after-action" | "after-mercenary" = "after-action"): void {
    this.state.resumeStack.push({ type, actor, substantive });
  }

  private reconcileSourceAllowances(): void {
    const sources=Object.values(this.state.instances).filter(source=>this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.additionalInfluencePerTurn && (!this.behavior(source)?.enhancement?.attachTo || Boolean(source.attachedTo && this.inPlay(this.state.instances[source.attachedTo]))));
    const recipients=(source:CardInstance)=>source.isaEnhancementRelay || source.enhancedFactionSeat ? this.factionEnhancementTargets(source) : [source.attachedTo?this.state.instances[source.attachedTo].controllerSeat:source.controllerSeat];
    for(const seat of this.state.factions)for(const grant of [...(seat.scheduledInfluence??[])]){
      if(!grant.sourceId || grant.turn!==this.state.turn)continue;
      const source=sources.find(source=>source.id===grant.sourceId && source.entryGeneration===grant.sourceGeneration),remaining=grant.remaining??grant.amount;
      const targets=source?recipients(source):[];
      if(!source || !targets.length || (source.isaEnhancementRelay && !targets.includes(seat.seatId))){if(!grant.suspended){seat.temporaryInfluence=Math.max(0,seat.temporaryInfluence-remaining);grant.suspended=true;}continue;}
      const destination=faction(this.state,source.isaEnhancementRelay?seat.seatId:targets[0]);
      if(destination.seatId!==seat.seatId){if(!grant.suspended)seat.temporaryInfluence=Math.max(0,seat.temporaryInfluence-remaining);seat.scheduledInfluence=seat.scheduledInfluence!.filter(other=>other!==grant);(destination.scheduledInfluence??=[]).push(grant);destination.temporaryInfluence+=remaining;grant.suspended=false;}
      else if(grant.suspended){seat.temporaryInfluence+=remaining;grant.suspended=false;}
    }
    for(const source of sources)for(const target of recipients(source)){
      const seat=faction(this.state,target);if(seat.scheduledInfluence?.some(grant=>grant.sourceId===source.id && grant.sourceGeneration===source.entryGeneration && grant.turn===this.state.turn))continue;
      const amount=this.behavior(source)!.enhancement!.additionalInfluencePerTurn!;
      (seat.scheduledInfluence??=[]).push({id:`allowance-${this.state.nextSerial++}`,sourceId:source.id,sourceGeneration:source.entryGeneration,turn:this.state.turn,amount,remaining:amount,activated:true});seat.temporaryInfluence+=amount;
    }
  }
  private pump(): void {
    for (let guard = 0; guard < 5000; guard += 1) {
      if (this.state.status === "finished") return;
      this.recordBabylonMilestone();
      this.reconcileDrakhEnhancementCustody();
      this.reconcileFleetLeaderEligibility();
      this.reconcileDirectRating();
      this.reconcileSourceAllowances();
      const controlTargets = new Set((this.state.actionControls ?? []).filter(effect=>effect.turn===this.state.turn).map(effect=>effect.targetId));
      for (const targetId of controlTargets) {
        const target=this.state.instances[targetId]; if(!target || !this.inPlay(target))continue;
        const controls=this.state.actionControls!.filter(effect=>effect.targetId===targetId && effect.generation===target.entryGeneration && effect.turn===this.state.turn);
        if(!controls.length)continue;
        const last=controls[controls.length-1]; if(target.controllerSeat!==last.appliedSeat)continue;
        const desired=controls.filter(effect=>actionActive(this.state,effect.actionId)).at(-1)?.seat ?? controls[0].priorSeat;
        if(desired!==target.controllerSeat)this.transferControl(target,desired,{});
        target.controlUntilEotPriorSeat=desired===controls[0].priorSeat ? null : controls[0].priorSeat;
        last.appliedSeat=desired;
      }
      for(const source of Object.values(this.state.instances)) {
        const fleet=this.hostTextBlanked(source)?undefined:this.behavior(source)?.fleet;
        if(this.inPlay(source) && (fleet?.discardUnlessIsaMember&&!this.activeIsaMembers().includes(source.controllerSeat) || fleet?.discardBelowBabylonInfluence!==undefined&&this.effectiveBabylonInfluence()<fleet.discardBelowBabylonInfluence)){this.removeInstance(source,"discard");continue;}
        const fragile=this.behavior(source)?.character?.discardIfShadowWarOrControllerMarks;
        if (fragile && this.inPlay(source) && !this.hostTextBlanked(source) && (this.state.shadowWar || this.factionMarkTotal(faction(this.state,source.controllerSeat),"shadow")>0 || this.factionMarkTotal(faction(this.state,source.controllerSeat),"vorlon")>0)) { this.removeInstance(source,"discard"); continue; }
        const mark=this.behavior(source)?.group?.discardIfControllerHasMark;
        if(mark && this.inPlay(source) && !this.hostTextBlanked(source) && this.factionMarkTotal(faction(this.state,source.controllerSeat),mark)>0)this.removeInstance(source,"discard");
      }
      for (const source of Object.values(this.state.instances)) {
        if (source.sustainedAbility?.spec.whileRotated && ((!source.rotated && !this.state.sourceActions?.some(action=>action.boost?.id===source.sustainedAbility?.id && action.preserved && !action.canceled)) || source.neutralized || !this.inPlay(source))) this.stopSustainedAbility(source);
      }
      for (const card of Object.values(this.state.instances)) if (this.inPlay(card) && card.neutralized && !this.hostTextBlanked(card) && this.behavior(card)?.location?.removeWhenNeutralized) { this.banIdentity(this.def(card)); this.removeInstance(card, "removed"); }
      for (const source of Object.values(this.state.instances)) {
        const unrestThreshold = this.behavior(source)?.enhancement?.discardAtTargetUnrestAtMost;
        if (unrestThreshold !== undefined && this.inPlay(source) && !this.hostTextBlanked(source) && this.factionEnhancementTargets(source).some(seat=>faction(this.state,seat).unrest<=unrestThreshold)) this.removeInstance(source, "discard");
        const effect = this.behavior(source)?.enhancement?.blockFleetRepair;
        if (effect && this.inPlay(source) && !this.hostTextBlanked(source) && this.factionEnhancementTargets(source).some(seat=>controlled(this.state,seat).filter(card=>this.inPlay(card) && this.def(card).primaryType==="location" && this.race(card)===faction(this.state,seat).race).length>=effect.discardAtLoyalLocations)) this.removeInstance(source, "discard");
      }
      const hasLocationDefense = Object.values(this.state.instances).some(source => this.behavior(source)?.location?.controlledFleetMilitaryOnDefense || this.behavior(source)?.agenda?.fleetMilitaryWhenControllerTargeted);
      const hasTargetedAbility = Object.values(this.state.instances).some(source => this.behavior(source)?.enhancement?.hostAbilityWhenFactionTargeted);
      const hasNewAura=Object.values(this.state.instances).some(source=>this.behavior(source)?.group?.countedCharacterAuras || this.behavior(source)?.group?.psiPerMarkAura || this.behavior(source)?.group?.opposingCharacterBonusAgainstMarkedSupporter || this.behavior(source)?.enhancement?.characterTraitAura);
      const hasReadyAura = Object.values(this.state.instances).some((source) => ((source.zone === "support" || source.zone === "innerCircle") && this.behavior(source)?.character?.readyCharacterAbilityAura) || this.behavior(source)?.group?.characterAbilityAuras?.length || this.behavior(source)?.group?.abilityAura);
      // Live-count bonuses and ability auras can change after any action.
      for (const card of Object.values(this.state.instances)) {
        if (card.zone !== "support" && card.zone !== "innerCircle") continue;
        const character = this.behavior(card)?.character;
        if (character?.doubleAbilityWhile || hasNewAura || hasTargetedAbility || hasReadyAura || (hasLocationDefense && this.def(card).primaryType === "fleet") || character?.countedAbilityModifiers?.length || character?.abilityPerBabylonInfluence || character?.abilityPerInnerCircle || character?.abilityPerMarksInPlay || this.behavior(card)?.fleet?.militaryIfNamedInPlay || this.behavior(card)?.fleet?.militaryWhileLedByMark || this.behavior(card)?.fleet?.militaryForBabylonOutcome || this.behavior(card)?.fleet?.militaryPerIsaMember) this.checkNeutralization(card);
      }
      if(this.promptRangersTransfer() && !this.state.isaFleetTransfer)continue;
      this.promptMandatoryFleetOpposition();
      const pending = this.state.pending;
      if (pending) {
        const auto = this.autoOption(pending);
        if (!auto) return;
        this.state.pending = null;
        this.log(pending.visibility === "chooser" ? "chooser" : "public", "A determined choice was resolved automatically.", pending.chooserSeat);
        this.resolveOption(pending.chooserSeat, pending, [auto]);
        continue;
      }
      const next = this.state.resumeStack.pop();
      if (!next) {
        if (
          this.state.lab === true &&
          this.state.labInstalled === true &&
          this.state.labBooted !== true &&
          this.state.status === "playing" &&
          this.state.phase === "action" &&
          !this.state.pending &&
          this.state.responseQueue.length === 0
        ) {
          this.state.labBooted = true;
          this.promptAction(false);
          continue;
        }
        return;
      }
      if (next.type === "after-mercenary") this.afterMercenary();
      else this.afterAction(next.actor, next.substantive);
    }
    throw new Error("Execution guard stopped an unbounded rules loop.");
  }

  private promptResponse(trigger: string): void {
    if (this.state.responseIndex >= this.state.responseQueue.length) {
      this.finishResponseWindow(trigger);
      return;
    }
    const seatId = this.state.responseQueue[this.state.responseIndex];
    const options = [{ id: "decline", label: "Decline to reveal" }];
    for (const card of Object.values(this.state.instances)) {
      if (card.controllerSeat !== seatId || !card.faceDown || !card.attachedTo) continue;
      if (!this.contingencyMatchesTrigger(card, trigger)) continue;
      if (this.state.revealedThisTrigger.includes(card.definitionId)) continue;
      options.push({ id: `reveal:${card.id}`, label: `Reveal ${this.def(card).name}` });
    }
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "response",
      optional: true,
      visibility: options.length > 1 ? "chooser" : "public",
      prompt: "You may reveal a contingency.",
      publicPrompt: "A response window is open.",
      options: options.length > 1 ? options : [{ id: "decline", label: "Continue" }],
      min: 1,
      max: 1,
      resume: { flow: "response", trigger },
    }));
  }

  private finishResponseWindow(trigger: string): void {
    this.state.responseQueue = [];
    if (trigger === "discardRetrieve" && this.state.pendingDiscardRetrieval) {
      const picked = this.state.instances[this.state.pendingDiscardRetrieval.cardId];
      if (picked?.zone === "discard" && (this.state.pendingDiscardRetrieval.generation===undefined || picked.entryGeneration===this.state.pendingDiscardRetrieval.generation) && (this.state.pendingDiscardRetrieval.ownerSeat===undefined || picked.ownerSeat===this.state.pendingDiscardRetrieval.ownerSeat)) {
        this.moveZone(picked, "hand"); picked.faceDown = true; picked.controllerSeat = picked.ownerSeat;
        picked.attachedTo = null; picked.secretKey = `hand-${picked.id}-${this.state.nextSerial++}`;
      }
      delete this.state.pendingDiscardRetrieval;
      return;
    }
    if (trigger === "preAttack" && this.state.attackContext) {
      const ctx = this.state.attackContext;
      this.resolveAttackDamage(ctx.actor!, ctx.attackOption!, ctx.forceHalfOnTarget ?? false);
      return;
    }
    if (trigger === "postAttack" && this.state.attackContext) {
      const { attackerId, targetId } = this.state.attackContext;
      const target = this.state.instances[targetId];
      const attacker = this.state.instances[attackerId];
    if (attacker && this.actionBanned(attacker,"attack")) throw new Error("That canceled attack cannot repeat.");
      this.state.attackContext = null;
      if (target && this.promptSquadronTransferIfNeeded(target)) return;
      if (attacker && this.promptSquadronTransferIfNeeded(attacker)) return;
    } else if (trigger !== "postAttack") {
      this.state.attackContext = null;
    }
  }

  private resolveResponse(actor: string, option: string, trigger: string): void {
    if (option.startsWith("reveal:")) {
      const card = this.state.instances[option.slice(7)];
      if (!card || card.controllerSeat !== actor) throw new Error("That contingency cannot be revealed.");
      if (!this.contingencyMatchesTrigger(card, trigger)) throw new Error("That contingency cannot be revealed now.");
      if (this.state.revealedThisTrigger.includes(card.definitionId)) throw new Error("That contingency already answered this occurrence.");
      this.state.revealedThisTrigger.push(card.definitionId);
      const behavior = this.behavior(card)?.contingency;
      const hostId = card.attachedTo;
      card.faceDown = false;
      this.moveZone(card, "discard");
      card.attachedTo = null;
      const targets = this.contingencyRevealTargets(behavior, hostId);
      this.applyOps(actor, card, behavior?.ops ?? [], targets);
      this.log("public", `${this.name(actor)} reveals ${this.def(card).name}.`);
    }
    if (option.startsWith("reveal:")) {
      this.promptResponse(trigger);
      return;
    }
    this.state.responseIndex += 1;
    if (this.state.responseIndex >= this.state.responseQueue.length) {
      this.finishResponseWindow(trigger);
      return;
    }
    this.promptResponse(trigger);
  }

  private contingencyRevealTargets(
    behavior: ContingencyBehavior | undefined,
    hostId: string | null,
  ): string[] {
    if (!behavior) return [];
    if (behavior.trigger === "hostNeutralizesAttackTarget" && this.state.attackContext) {
      return [this.state.attackContext.targetId];
    }
    if (hostId) return [hostId];
    return [];
  }

  private searchCostCharacterReady(actor: string, card: CardInstance): boolean {
    return card.controllerSeat === actor && this.inPlay(card) && this.def(card).primaryType === "character" &&
      !card.rotated && !card.neutralized && card.neutralizedAtTurn !== this.state.turn;
  }

  private eventStrengthConflictLegal(event: NonNullable<Behavior["event"]>, conflict: ConflictState): boolean {
    return conflict.status === "initiated" && (!event.conflictType || conflict.type === event.conflictType) && !(conflict.multiSide && event.conflictStrength?.mode === "oppose");
  }

  private isTeep(card:CardInstance):boolean{return this.def(card).primaryType==="character" && preDamageAbility(this.state,{...card,neutralized:false},this.def(card),"psi",this.deps.catalog)>0;}
  private rotationComparisonLegal(event:NonNullable<Behavior["event"]>,payer:CardInstance,target:CardInstance):boolean{
    const spec=event.rotationTargetComparison;if(!spec)return true;
    return Boolean(target && this.inPlay(target) && !target.rotated && !target.neutralized && this.canRotateCard(target,target.controllerSeat) && currentAbility(this.state,target,this.def(target),spec.target,this.deps.catalog)<currentAbility(this.state,payer,this.def(payer),spec.source,this.deps.catalog));
  }
  private abilityActionPlans(actor:string):Array<{id:string;payer:CardInstance;source?:CardInstance;spec:AbilityActionSpec;target?:{id:string;generation:number}}>{
    const plans:Array<{id:string;payer:CardInstance;source?:CardInstance;spec:AbilityActionSpec;target?:{id:string;generation:number}}>=[];
    const ready=(card:CardInstance)=>card.controllerSeat===actor && this.searchCostCharacterReady(actor,card) && card.neutralizedAtTurn!==this.state.turn && spendable(faction(this.state,actor))>=this.hostRotateInfluenceCost(card);
    for(const grant of this.state.grantedAbilityActions??[])if(grant.seatId===actor && grant.turn===this.state.turn)for(const payer of controlled(this.state,actor))if(ready(payer) && !this.actionBanned(payer,`activate:${grant.id}`) && (!grant.spec.teepPayer || this.isTeep(payer)))plans.push({id:grant.id,payer,spec:grant.spec,target:grant.target});
    for(const source of Object.values(this.state.instances)){
      const spec=this.behavior(source)?.enhancement?.hostAbilityAction,payer=this.state.instances[source.attachedTo??""];
      if(spec && this.inPlay(source) && !this.hostTextBlanked(source) && payer && ready(payer) && !this.actionBanned(payer,`activate:host-${source.id}-${source.entryGeneration}`))plans.push({id:`host-${source.id}-${source.entryGeneration}`,payer,source,spec});
    }
    return plans;
  }
  private abilityActionTargets(plan:ReturnType<Engine["abilityActionPlans"]>[number]):CardInstance[]{
    return Object.values(this.state.instances).filter(target=>{
      if(!this.inPlay(target) || this.def(target).primaryType!=="character" || target.neutralized)return false;
      if(plan.target && (target.id!==plan.target.id || target.entryGeneration!==plan.target.generation))return false;
      if(plan.spec.effect==="rotate" && target.rotated)return false;
      const compare=plan.spec.compare;if(!compare)return true;
      const value=compare.target==="highest"?Math.max(...ABILITIES.map(a=>currentAbility(this.state,target,this.def(target),a,this.deps.catalog))):currentAbility(this.state,target,this.def(target),compare.target,this.deps.catalog);
      return (!compare.targetPositive || value>0) && value<currentAbility(this.state,plan.payer,this.def(plan.payer),compare.source,this.deps.catalog);
    });
  }
  private beginAbilityAction(actor:string,id:string,payerId:string):void{
    const plan=this.abilityActionPlans(actor).find(p=>p.id===id && p.payer.id===payerId);if(!plan)throw new Error("That granted action is unavailable.");
    const targets=this.abilityActionTargets(plan);if(!targets.length)throw new Error("No legal target for that action.");
    this.prompt(this.choice({chooserSeat:actor,kind:"ability-permission-target",optional:false,visibility:"public",prompt:"Choose the target for this character's action.",publicPrompt:`${this.name(actor)} is choosing an action target.`,options:targets.map(t=>({id:t.id,label:this.def(t).name})),min:1,max:1,resume:{flow:"ability-permission-target",grantId:id,payerId,payerGeneration:plan.payer.entryGeneration,sourceGeneration:plan.source?.entryGeneration,entries:Object.fromEntries(targets.map(t=>[t.id,t.entryGeneration]))}}));
  }
  private finishAbilityAction(actor:string,plan:ReturnType<Engine["abilityActionPlans"]>[number],targetId:string):void{
    if(!this.abilityActionTargets(plan).some(t=>t.id===targetId))throw new Error("That ability target is no longer legal.");
    this.rotateCard(plan.payer,actor);
    const action=beginCardAction(this.state,plan.payer,`activate:${plan.id}`),previous=this.currentSourceActionId;this.currentSourceActionId=action.id;
    try {this.applyOps(actor,plan.payer,plan.spec.effect==="damage"?[{op:"dealDamage",amount:1,attack:false}]:[{op:"rotateTargetIfReady"}],[targetId]);}
    finally {this.currentSourceActionId=previous;}
    this.noteChance(actor,true);this.afterAction(actor,true);
  }

  private eventRotationCandidates(actor: string, event: NonNullable<Behavior["event"]>): CardInstance[] {
    if(event.rotationSelectionOnly)return controlled(this.state,actor).filter(card=>this.inPlay(card) && this.def(card).primaryType==="character" && this.isTeep(card));
    if (event.rotateControlledLocation) return controlled(this.state, actor).filter(card => this.inPlay(card) && this.def(card).primaryType === "location" && !card.rotated && !card.neutralized && this.canRotateCard(card, actor));
    if (event.rotateControlledCharacter) {
      const spec = event.rotateControlledCharacter;
      return Object.values(this.state.instances).filter(card => this.searchCostCharacterReady(actor, card) &&
        (!spec.ambassador || faction(this.state, actor).ambassadorInstanceId === card.id) &&
        (!spec.abilityAbove || currentAbility(this.state,card,this.def(card),spec.abilityAbove.ability,this.deps.catalog)>spec.abilityAbove.value) &&
        (!spec.trait || (!this.hostTextBlanked(card) && this.effectiveBoldTraits(card).some(trait => trait.toLowerCase().includes(spec.trait!.toLowerCase())))) &&
        (!spec.mark || this.markTotal(card, spec.mark) >= (spec.marks ?? 1)));
    }
    if (event.rotateControlledMinPsi !== undefined) return Object.values(this.state.instances).filter(card => this.searchCostCharacterReady(actor, card) && currentAbility(this.state, card, this.def(card), "psi", this.deps.catalog) >= event.rotateControlledMinPsi!);
    return this.searchRotationCandidates(actor, (event.rotateAmbassadorAndTrait ?? event.rotateControlledTrait)!, Boolean(event.rotateAmbassadorAndTrait));
  }

  private searchRotationCandidates(actor: string, trait: string, excludeAmbassador = true): CardInstance[] {
    return Object.values(this.state.instances).filter((entry) => (!excludeAmbassador || entry.id !== faction(this.state, actor).ambassadorInstanceId) &&
      this.searchCostCharacterReady(actor, entry) &&
      this.effectiveBoldTraits(entry).some((text) => text.toLowerCase().includes(trait.toLowerCase())));
  }

  private matchesDeckSearch(card: CardInstance, filter: DeckSearchFilter): boolean {
    const definition = this.def(card);
    if(filter==="character-enhancement")return definition.primaryType==="enhancement" && definition.subtypes.some(type=>type.toLowerCase()==="character");
    if (filter === "location" || filter === "contingency" || filter === "character") return definition.primaryType === filter;
    if (filter === "conspiracy-requirement") {
      // An explicit printed requirement, not an effect mentioning other cards' requirements.
      const text = definition.effectiveTextByRuleset[this.state.manifest.rulesetId] ?? "";
      return /(?:^|[.!?]\s*)requires?\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+conspiracy\s+marks?\b/i.test(text);
    }
    const traits = definition.boldTraits.join(" ");
    if (filter === "brakiri-ambassador") return definition.primaryType === "character" && /\bBrakiri Ambassador\b/i.test(traits);
    return (definition.primaryType === "character" || definition.primaryType === "fleet") && /\bBrakiri\b/i.test(traits);
  }

  private openFilteredSearch(actor: string, op: Extract<EffectOp, { op: "filteredDeckSearch" }>): void {
    const matches = this.deck(actor).filter((card) => this.matchesDeckSearch(card, op.filter));
    if (op.selection === "first" || matches.length === 0) {
      this.finishFilteredSearch(actor, matches.slice(0, op.count).map((card) => card.id));
      return;
    }
    this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "chooser",
      prompt: "Choose a matching card from your deck.", publicPrompt: `${this.name(actor)} is searching their deck.`,
      options: matches.map((card) => ({ id: card.id, label: this.def(card).name })), min: 1, max: 1,
      resume: { flow: "filtered-deck-search", filter: op.filter, ids: matches.map((card) => card.id) } }));
  }

  private finishFilteredSearch(actor: string, ids: string[]): void {
    for (const id of ids) {
      const card = this.state.instances[id]; this.moveZone(card, "hand"); card.faceDown = true;
      card.secretKey = `hand-${actor}-${this.state.nextSerial++}`;
    }
    const selected = new Set(ids);
    const rest = this.deck(actor).filter((card) => !selected.has(card.id)).map((card) => card.id);
    const shuffled = makeRng(this.state).shuffle(rest, `filtered-search:${actor}`);
    this.state.deckOrder[actor] = shuffled;
    shuffled.forEach((id, index) => {
      const card = this.state.instances[id]; this.moveZone(card, "deck"); card.faceDown = true;
      card.secretKey = `deck-${actor}-${this.state.nextSerial++}-${index}`;
    });
    this.log("public", `${this.name(actor)} takes ${ids.length} card(s) into hand and shuffles their deck.`);
  }

  private openSearch(actor: string, count: number): void {
    const deck = this.deck(actor);
    const looked = deck.slice(0, Math.min(count, deck.length));
    for (const card of looked) card.secretKey = `seen-${card.id}-${this.state.triggerSerial}`;
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "search",
      optional: true,
      visibility: "chooser",
      prompt: "Choose one looked-at card, or leave them.",
      publicPrompt: `${this.name(actor)} is looking at cards.`,
      options: [{ id: "none", label: "Leave them" }, ...looked.map((card) => ({ id: card.id, label: this.def(card).name }))],
      min: 1,
      max: 1,
      resume: { flow: "search", ids: looked.map((card) => card.id) },
    }));
  }

  private finishSearch(actor: string, option: string, pending: PendingChoice): void {
    const ids = (pending.resume.ids as string[]) ?? [];
    if (option !== "none") {
      const card = this.state.instances[option];
      if (!ids.includes(option) || !card) throw new Error("That card was not in the search.");
      this.moveZone(card, "hand");
      card.faceDown = true;
    }
    const left = ids.filter((id) => id !== option);
    const rest = this.deck(actor).map((card) => card.id).filter((id) => !left.includes(id) && id !== option);
    const shuffled = makeRng(this.state).shuffle([...left, ...rest], `reshuffle:${actor}`);
    this.state.deckOrder[actor] = shuffled;
    shuffled.forEach((id, index) => {
      const card = this.state.instances[id];
      this.moveZone(card, "deck");
      card.faceDown = true;
      card.secretKey = `deck-${actor}-${this.state.nextSerial++}-${index}`;
    });
    this.log("public", `${this.name(actor)} finishes a search.`);
  }

  private linkCouncilVoteOperations(effect: NonNullable<MatchState["councilVoteEffect"]>, start: number): void {
    const operations=this.state.operations.slice(start);
    if(effect.aftermathPlayId)for(const operation of operations)operation.aftermathPlayId ??= effect.aftermathPlayId;
    const ids=operations.map(op=>op.id);
    const record=effect.aftermathPlayId ? this.state.aftermathPlays.find(play=>play.id===effect.aftermathPlayId) : this.state.eventPlays.find(play=>play.id===effect.eventPlayId);
    if(record)record.operationIds=[...new Set([...record.operationIds,...ids])];
  }

  private resolveCouncilVote(yes: number, no: number, yesSeats: string[]): void {
    const effect=this.state.councilVoteEffect!;
    const source=this.state.instances[effect.sourceId];
    const actions=[...(effect.spec.always ?? []),...(yes>no?effect.spec.pass:effect.spec.fail)];
    const start=this.state.operations.length, previousRecording=this.recordingEventEffects, previousAftermath=this.aftermathPlayContextId;
    this.recordingEventEffects=true;this.aftermathPlayContextId=effect.aftermathPlayId ?? null;
    let discard=0, drew=false;
    try {
      for(const action of actions){
        if(action.kind==="babylon"){
          const amount=action.amount*(action.perVote==="yes"?yes:action.perVote==="no"?no:1);
          this.applyOps(effect.actorSeat,source,[amount>=0?{op:"gainBabylonInfluence",amount}:{op:"loseBabylonInfluence",amount:-amount}],[]);
        } else if(action.kind==="forceInfluence"){
          const amount=action.amount*(action.perYes?yes:1);
          this.applyOps(effect.actorSeat,source,[amount<0?{op:"loseShadowInfluence",amount:-amount}:{op:"gainShadowInfluence",amount},amount<0?{op:"loseVorlonInfluence",amount:-amount}:{op:"gainVorlonInfluence",amount}],[]);
        } else if(action.kind==="readyPayment"){
          this.applyOps(effect.actorSeat,source,[{op:"scheduleReadyPayment",amount:action.amount,timing:action.timing}],[`seat:${action.who==="actor"?effect.actorSeat:effect.targetSeat}`]);
        } else if(action.kind==="conflictStrength"){
          const conflict=this.state.conflicts.find(c=>c.id===effect.targetId && c.status==="initiated" && !c.multiSide);
          if(conflict)this.applyOps(effect.actorSeat,source,[{op:"conflictStrength",role:action.role,amount:action.amount==="babylon"?this.state.babylon5Influence:no,sideSeat:action.role==="support"?conflict.initiatorSeat:undefined}],[conflict.id]);
        } else if(action.kind==="tensions"){
          const changeStart=this.state.changeLog.length;
          for(const [key,before] of Object.entries(this.state.tensions)){
            if(action.amount<0 && before<=action.minimum)continue;
            const after=this.setTension(key,action.amount<0?Math.min(before,Math.max(action.minimum,before+action.amount)):before+action.amount);
            this.recordTensionChange(key,after-before);
          }
          for(const change of this.state.changeLog.slice(changeStart))this.recordBenefit({kind:"directedChange",seatId:effect.actorSeat,amount:change.amount,ruleEffectId:change.id});
        } else if(action.kind==="ambassadorMark"){
          const ambassador=this.ambassadorCard(faction(this.state,effect.actorSeat));
          if(ambassador)this.applyOps(effect.actorSeat,source,[{op:"addMark",mark:action.mark,amount:action.amount}],[ambassador.id]);
        } else if(action.kind==="drawYesVoters"){
          for(const seat of yesSeats){const before=this.hand(seat).length;this.applyOps(seat,source,[{op:"drawCards",amount:action.amount}],[]);drew ||= this.hand(seat).length>before;}
        } else if(action.kind==="discardActor")discard+=action.amount;
        else {
          const seat=action.kind==="actorInfluence"?effect.actorSeat:effect.targetSeat;
          this.applyOps(seat,source,[action.amount>=0?{op:"gainInfluence",amount:action.amount}:{op:"loseInfluence",amount:-action.amount}],[]);
        }
      }
    }finally{this.recordingEventEffects=previousRecording;this.aftermathPlayContextId=previousAftermath;}
    this.linkCouncilVoteOperations(effect,start);
    if(drew){const record=this.state.eventPlays.find(play=>play.id===effect.eventPlayId);if(record)record.irreversibleReason="Cards drawn after a vote reveal private information (REV03).";}
    const hand=this.hand(effect.actorSeat).filter(card=>card.id!==source.id), count=Math.min(discard,hand.length);
    if(count){this.prompt(this.choice({chooserSeat:effect.actorSeat,kind:"hand-discard",optional:false,visibility:"chooser",prompt:`Choose ${count} cards to discard.`,publicPrompt:`${this.name(effect.actorSeat)} is choosing cards to discard.`,options:hand.map(card=>({id:card.id,label:this.def(card).name})),min:count,max:count,resume:{flow:"council-discard",entries:Object.fromEntries(hand.map(card=>[card.id,card.entryGeneration]))}}));return;}
    this.state.councilVoteEffect=undefined;
    if(effect.aftermathPlayId && this.state.aftermathPlays.some(play=>play.id===effect.aftermathPlayId))this.advanceAftermathRound();
  }

  private openVote(actor: string): void {
    const isa = this.state.isa.exists;
    const voters = isa
      ? this.state.isa.members.filter((seatId) => activeFactions(this.state).some((seat) => seat.seatId === seatId))
      : activeFactions(this.state).filter((seat) => COUNCIL.has(seat.race) && (!this.state.councilVoteEffect || (!seat.homeFaction && Boolean(this.ambassadorCard(seat))))).map((seat) => seat.seatId);
    const human = activeFactions(this.state).find((seat) => seat.race === "Human")?.seatId;
    const chair = this.state.councilVoteEffect?.chair ?? (isa ? this.state.isa.founderSeat ?? actor : human ?? actor);
    const order = voters.includes(chair) ? [chair, ...voters.filter((seatId) => seatId !== chair)] : [...voters];
    this.askVote(order, 0, {}, isa, false, false);
  }

  /** Secrets of Success: every active seat votes once at weight 1. */
  private openPlayerVote(actor: string): void {
    const order = activeFactions(this.state).map((seat) => seat.seatId);
    const chair = order.includes(actor) ? actor : order[0];
    const sorted = order.includes(chair) ? [chair, ...order.filter((seatId) => seatId !== chair)] : order;
    this.askVote(sorted, 0, {}, false, false, true);
  }

  private askVote(
    order: string[],
    index: number,
    votes: Record<string, string>,
    isa: boolean,
    league: boolean,
    playerVote = false,
    ordered = false,
  ): void {
    if (index >= order.length) {
      this.finishVoteTally(votes, isa, order, league, playerVote);
      return;
    }
    const effect=this.state.councilVoteEffect;
    if(effect && !playerVote && !ordered && index<order.length-1){
      this.prompt(this.choice({chooserSeat:effect.chair,kind:"list",optional:false,visibility:"public",prompt:"Choose who votes next.",publicPrompt:`${this.name(effect.chair)} is ordering the vote.`,options:order.slice(index).map(id=>({id,label:effect.ballotSeats?.[id] ? `${this.name(effect.ballotSeats[id])}: ${this.def(this.state.instances[id]).name}` : this.name(id)})),min:1,max:1,resume:{flow:"council-vote-order",order,index,votes,isa,league}}));return;
    }
    const seatId = effect?.ballotSeats?.[order[index]] ?? order[index];
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "vote",
      optional: false,
      visibility: "public",
      prompt: playerVote
        ? "Player vote: yes, no, or abstain."
        : league
          ? "League tie-break: yes, no, or abstain."
          : isa
            ? "ISA vote: yes, no, or abstain."
            : "Council vote: yes, no, or abstain.",
      publicPrompt: `${this.name(seatId)} is voting.`,
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
        { id: "abstain", label: "Abstain" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "vote", order, index, votes, isa, league, playerVote },
    }));
  }

  private finishVote(actor: string, option: string, pending: PendingChoice): void {
    const votes = { ...(pending.resume.votes as Record<string, string>) };
    const order = pending.resume.order as string[];
    votes[order[Number(pending.resume.index)]] = option;
    const index = Number(pending.resume.index) + 1;
    this.askVote(
      order,
      index,
      votes,
      Boolean(pending.resume.isa),
      Boolean(pending.resume.league),
      Boolean(pending.resume.playerVote),
    );
  }

  private finishVoteTally(
    votes: Record<string, string>,
    isa: boolean,
    order: string[],
    league = false,
    playerVote = false,
  ): void {
    let yes = 0;
    let no = 0;
    for (const seatId of order) {
      const weight = isa || league || playerVote ? 1 : 1 + (faction(this.state, seatId).voteWeight ?? 0);
      if (votes[seatId] === "yes") yes += weight;
      if (votes[seatId] === "no") no += weight;
    }
    if (!isa && !league && !playerVote && yes === no) {
      if(this.state.councilVoteEffect){
        const effect=this.state.councilVoteEffect;effect.councilYes=yes;effect.councilNo=no;effect.yesSeats=order.filter(id=>votes[id]==="yes");
        const ambassadors=activeFactions(this.state).some(seat=>seat.race==="Non-Aligned") ? Object.values(this.state.instances).filter(card=>this.inPlay(card) && this.def(card).primaryType==="character" && this.race(card)==="Non-Aligned" && this.effectiveBoldTraits(card).includes("Species Ambassador") && !faction(this.state,card.controllerSeat).eliminated) : [];
        if(ambassadors.length){effect.ballotSeats=Object.fromEntries(ambassadors.map(card=>[card.id,card.controllerSeat]));this.askVote(ambassadors.map(card=>card.id),0,{},false,true,false);return;}
      }
      const leagueSeats = activeFactions(this.state).filter((seat) => seat.race === "Non-Aligned" && this.hasSpeciesAmbassador(seat.seatId));
      if (!this.state.councilVoteEffect && leagueSeats.length > 0) {
        this.askVote(leagueSeats.map((seat) => seat.seatId), 0, {}, false, true, false);
        return;
      }
    }
    if(this.state.councilVoteEffect && !playerVote){
      const effect=this.state.councilVoteEffect;
      const yesSeats=[...new Set([...effect.yesSeats,...order.filter(id=>votes[id]==="yes").map(id=>effect.ballotSeats?.[id] ?? id)])];
      const totalYes=league ? (effect.councilYes ?? 0)+(yes>no?1:0) : yes;
      const totalNo=league ? (effect.councilNo ?? 0)+(no>yes?1:0) : no;
      this.log("public",totalYes>totalNo?"The measure passes.":"The measure fails.");
      this.resolveCouncilVote(totalYes,totalNo,yesSeats);return;
    }
    if (league && yes === no) this.log("public", "The League tie vote abstains.");
    else this.log("public", yes > no ? "The measure passes." : "The measure fails.");
    if (playerVote) {
      const effect = this.state.playerVoteEffect;
      this.state.playerVoteEffect = null;
      if (effect?.kind === "takeOutsideIntoHand" && yes > no) {
        const outside = this.state.instances[effect.outsideId];
        if (outside && outside.zone === "outside" && outside.ownerSeat === effect.actorSeat) {
          this.moveZone(outside, "hand");
          outside.faceDown = true;
          outside.secretKey = `hand-${outside.id}-${this.state.nextSerial++}`;
          this.log("public", `${this.name(effect.actorSeat)} takes ${this.def(outside).name} into hand.`);
        }
      }
    }
  }

  private queueChaos(actor: string): void {
    const seat = faction(this.state, actor);
    if (!seat.drakh) return;
    const sources = controlled(this.state, actor).filter((card) => card.chaos > 0);
    const destinations = controlled(this.state, actor).filter((card) => this.def(card).subtypes.includes("Drakh") || this.def(card).boldTraits.includes("Drakh"));
    if (sources.length === 0 || destinations.length === 0) return;
    const options = sources.flatMap((source) => destinations.filter((dest) => dest.id !== source.id).map((dest) => ({ id: `${source.id}:${dest.id}`, label: `Move Chaos from ${this.def(source).name} to ${this.def(dest).name}` })));
    if (options.length === 0) return;
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "chaos",
      optional: false,
      visibility: "public",
      prompt: "Move Chaos from one card to one Drakh card.",
      publicPrompt: `${this.name(actor)} is moving Chaos.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "chaos" },
    }));
  }

  private finishChaos(actor: string, option: string): void {
    const [fromId, toId] = option.split(":");
    const from = this.state.instances[fromId];
    const to = this.state.instances[toId];
    if (!from || !to || from.chaos < 1) throw new Error("That Chaos movement is not legal.");
    from.chaos -= 1;
    to.chaos += 1;
  }

  private damage(card: CardInstance, amount: number, attack: boolean, sourceId = this.damageSourceId, record = false): void {
    const applied = attack ? this.ignoreFirstAttackPoints(card,this.resist(card, amount)) : amount;
    const before=card.normalDamage;this.addNormalDamage(card, applied,sourceId);
    if(record)this.recordBenefit({kind:"damage",seatId:card.controllerSeat,amount:card.normalDamage-before,targetInstanceId:card.id,targetEntryGeneration:card.entryGeneration});
    this.checkNeutralization(card);
  }

  private factionHasDoomMark(seatId: string): boolean {
    return Object.values(this.state.instances).some(
      (card) =>
        card.controllerSeat === seatId &&
        (card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda") &&
        (card.marks.doom ?? 0) > 0,
    );
  }

  private participantHalfDamageSeats(conflict: Pick<ConflictState, "id" | "participantHalfDamageSeats">): string[] {
    return [...new Set([...conflict.participantHalfDamageSeats,...(this.state.actionGrants ?? []).filter(grant=>grant.kind==="participantHalfDamage" && grant.targetId===conflict.id && grant.turn===this.state.turn && actionActive(this.state,grant.actionId)).map(grant=>grant.seatId!)])];
  }

  private participantHalfDamageApplies(card: CardInstance): boolean {
    if (this.def(card).primaryType !== "character") return false;
    return this.state.conflicts.some(
      (conflict) =>
        conflict.status === "initiated" &&
        this.participantHalfDamageSeats(conflict).includes(card.controllerSeat) &&
        conflict.commitments.some((commitment) => commitment.instanceId === card.id && commitment.role !== "leader"),
    );
  }

  private resist(card: CardInstance, amount: number, attackAbility?: AbilityName, forceHalf = false, opponent?: CardInstance, wasAttacked = false): number {
    if (!wasAttacked && opponent && !this.hostTextBlanked(card) && this.behavior(card)?.character?.noReturnDamageWhenAttackingDoomCharacter && this.def(opponent).primaryType === "character" && this.markTotal(opponent, "doom") > 0) return 0;
    if (this.hasCombatRestriction(card, "no-attack-damage") || (opponent && this.hasCombatRestriction(opponent, "no-attack-damage")) || (wasAttacked && this.hasCombatRestriction(card, "no-damage-when-attacked"))) return 0;
    if (this.def(card).damageResistance) return 0;
    let remaining = amount;
    if (wasAttacked && opponent && !this.hostTextBlanked(card)) {
      const marks = this.behavior(card)?.fleet?.extraDamageWhenAttackedPerLeaderMarks;
      if (marks && this.def(opponent).primaryType === "fleet") {
        for (const leader of Object.values(this.state.instances).filter((entry) => ledFleetIds(this.state, entry).includes(opponent.id) && (entry.zone === "support" || entry.zone === "innerCircle"))) {
          remaining += marks.reduce((sum, mark) => sum + this.markTotal(leader, mark), 0);
        }
      }
    }
    const filter = card.halfDamageAbilityFilterUntilEot;
    const permanentHalf = Boolean(this.behavior(card)?.fleet?.halfDamageWhenAttacked);
    let enhancementHalf = false;
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      const enhancement = this.behavior(attached)?.enhancement;
      if (!enhancement?.hostHalfDamageWhenAttacked) continue;
      if (enhancement.hostHalfDamageRequiresNoFactionDoom && this.factionHasDoomMark(card.controllerSeat)) continue;
      enhancementHalf = true;
    }
    const halfApplies =
      forceHalf ||
      permanentHalf ||
      enhancementHalf ||
      this.participantHalfDamageApplies(card) ||
      ((actionGrantAmount(this.state,card,"halfDamage",attackAbility)>0) || (card.halfDamageWhenAttackedUntilEot &&
        (!filter || !attackAbility || filter === attackAbility)));
    if (halfApplies) remaining = Math.ceil(remaining / 2);
    if(opponent && this.state.attackContext?.targetId===card.id && elderFleetAssaultActive(this.state,opponent,this.deps.catalog))return remaining;
    remaining = Math.max(0, remaining - ((card.attackDamageResistUntilEot ?? 0)+actionGrantAmount(this.state,card,"resistance")));
    const permanentResist =
      (this.hostTextBlanked(card) ? 0 : (this.behavior(card)?.character?.attackDamageResist ?? 0) + (this.behavior(card)?.fleet?.attackDamageResist ?? 0)) +
      this.ledFleetAttackDamageResist(card) +
      this.monkAttackDamageResist(card) + this.coParticipantFleetResistance(card) + this.dynamicAttackResistance(card,wasAttacked,opponent);
    const badgeResist = this.activeHostEnhancements(card).reduce((sum, effect) => sum + (effect.hostAttackResistPerInnerCircleTrait ? controlled(this.state, card.controllerSeat, "innerCircle").filter(member => this.def(member).primaryType === "character" && !this.hostTextBlanked(member) && hasCharacterTrait(member, this.def(member), effect.hostAttackResistPerInnerCircleTrait!,this.state,this.deps.catalog)).length : 0), 0);
    remaining = Math.max(0, remaining - badgeResist - tableCharacterResistance(this.state,card,this.deps.catalog));
    remaining = Math.max(0, remaining - permanentResist - this.characterAttackModifier(card, opponent, attackAbility, !wasAttacked, "resist"));
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      const resist = this.behavior(attached)?.aftermath?.hostAttackDamageResist ?? 0;
      remaining = Math.max(0, remaining - resist);
    }
    const perEnhancement = this.behavior(card)?.fleet?.attackDamageResistPerEnhancement ?? 0;
    if (perEnhancement > 0) {
      let enhancementCount = 0;
      for (const attached of Object.values(this.state.instances)) {
        if (attached.attachedTo !== card.id) continue;
        if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
        if (this.def(attached).primaryType !== "enhancement") continue;
        enhancementCount += 1;
      }
      remaining = Math.max(0, remaining - perEnhancement * enhancementCount);
    }
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      const reduction = this.behavior(attached)?.enhancement?.hostAttackDamageReduction ?? 0;
      remaining = Math.max(0, remaining - reduction);
    }
    const cap = wasAttacked && attackAbility !== "psi" && !this.hostTextBlanked(card)
      ? this.behavior(card)?.character?.maxDamageWhenAttackedExceptPsi : undefined;
    return cap === undefined ? remaining : Math.min(remaining, cap);
  }

  /** Resume the same accepted pure command from a private checkpoint and an authenticated decision trace.
   * Earlier deterministic effects reconstruct the identical prefix; only the unfinished suffix advances.
   * Event receipts, randomness and Unique history are produced by their original handlers, never undone.
   */
  private finishDamageCommandProtection(actor: string, pending: PendingChoice, optionId: string): void {
    const frame=this.state.damageCommandContinuation;
    if(!frame || pending.resume.packetKey!==frame.packetKey)throw new Error("That damage continuation is no longer current.");
    const option=optionId==="decline"?undefined:this.damageProtectionOptions(frame.packet).find(entry=>entry.id===optionId && entry.source.controllerSeat===actor);
    const guard=(pending.resume.guards as Array<{id:string;sourceGeneration:number;recipientGeneration:number}>).find(entry=>entry.id===optionId);
    if(optionId!=="decline" && (!option || !guard || option.source.entryGeneration!==guard.sourceGeneration || option.recipient.entryGeneration!==guard.recipientGeneration))throw new Error("That damage protection is no longer legal.");
    frame.answers.push({packetKey:frame.packetKey,chooser:actor,optionId,...(option?{sourceGeneration:option.source.entryGeneration,recipientGeneration:option.recipient.entryGeneration}:{})});
    this.replayRuleCommand(frame);
  }

  private replayRuleCommand(frame: CommandDecisionFrame): never {
    const transport={version:this.state.version,receipts:this.state.receipts};
    this.state=structuredClone(frame.checkpoint);this.replayingCommand=frame;
    this.damageAnswerCursor=0;this.damagePacketSerial=0;this.discardAnswerCursor=0;this.discardBatchSerial=0;
    try {
      const error=this.executeCommandBody(frame.actor,frame.command);if(error)throw new Error(error.message);
      if(this.damageAnswerCursor!==frame.answers.length || this.discardAnswerCursor!==(frame.discardAnswers?.length??0))throw new Error("The rule decision trace no longer matches this command.");
    } finally {this.state.version=transport.version;this.state.receipts={...this.state.receipts,...transport.receipts};}
    throw new RuleCommandSettled();
  }

  private protectCommandDamage(card: CardInstance, amount: number, kind: "normal" | "severe", sourceId = this.damageSourceId): number {
    if(this.bypassDamageProtection || amount<=0)return amount;
    const source=sourceId?this.state.instances[sourceId]:undefined;
    const packet:DamageProposal={id:`command-damage-${this.damagePacketSerial++}`,sourceId:source?.id??null,sourceGeneration:source?.entryGeneration??null,sourceRefs:this.damageSourceRefs??(source?[{id:source.id,generation:source.entryGeneration}]:[]),
      originalTargetId:card.id,originalTargetGeneration:card.entryGeneration,recipientId:card.id,recipientGeneration:card.entryGeneration,
      kind,amount,attack:false,wasAttacked:false,forceHalf:false,redirected:false,reduction:0,declinedSeats:[],usedProtections:[]};
    const packetKey=`${packet.id}:${card.id}:${card.entryGeneration}:${kind}:${amount}:${packet.sourceId??"none"}`;
    while(true){
      const options=this.damageProtectionOptions(packet);if(!options.length)return Math.max(0,amount-packet.reduction);
      const chooser=this.turnOrder().find(seat=>options.some(option=>option.source.controllerSeat===seat))!;
      const choices=options.filter(option=>option.source.controllerSeat===chooser);
      const answer=this.replayingCommand?.answers[this.damageAnswerCursor];
      if(answer){
        if(answer.packetKey!==packetKey || answer.chooser!==chooser)throw new Error("The damage continuation diverged.");
        this.damageAnswerCursor++;
        // Reconstruct the decision nonce and active chooser from the accepted prefix as well.
        this.state.nextSerial++;this.state.activeSeat=chooser;
        if(answer.optionId==="decline"){packet.declinedSeats.push(chooser);continue;}
        const selected=choices.find(option=>option.id===answer.optionId);
        if(!selected || selected.source.entryGeneration!==answer.sourceGeneration || selected.recipient.entryGeneration!==answer.recipientGeneration)throw new Error("The selected protection changed.");
        const spec=this.behavior(selected.source)!.character!.damageProtection!;
        if(spec.kind!=="reduce")throw new Error("Non-attack damage requires a damage reduction.");
        packet.usedProtections.push(`${selected.source.id}:${selected.source.entryGeneration}`);
        packet.reduction+=spec.amount;
        this.rotateCard(selected.rotate,chooser);
        continue;
      }
      if(!this.commandCheckpoint || !this.executingCommand)throw new Error("Damage protection needs an authoritative command.");
      const frame:DamageCommandContinuation=this.replayingCommand
        ? {...this.replayingCommand,packet,packetKey}
        : {checkpoint:this.commandCheckpoint,actor:this.executingCommand.actor,command:this.executingCommand.command,answers:[],packet,packetKey};
      frame.unsettledDiscardIds=this.discardBatch?[...this.discardBatch]:undefined;
      this.state.damageCommandContinuation=frame;
      this.prompt(this.choice({chooserSeat:chooser,kind:"list",optional:true,visibility:"public",prompt:`Reduce ${kind} damage to ${this.def(card).name}?`,publicPrompt:`${this.name(chooser)} may reduce damage.`,
        options:[{id:"decline",label:"Do not use protection"},...choices.map(option=>({id:option.id,label:`Rotate ${this.def(option.source).name} to reduce damage`}))],min:1,max:1,
        resume:{flow:"damage-command-protection",packetKey,guards:choices.map(option=>({id:option.id,sourceGeneration:option.source.entryGeneration,recipientGeneration:option.recipient.entryGeneration}))}}));
      throw new RuleCommandPaused();
    }
  }

  private addSevereDamage(card: CardInstance, amount: number, sourceId = this.damageSourceId): void {
    if(amount>0)card.severeDamage+=this.protectCommandDamage(card,amount,"severe",sourceId);
  }

  private addNormalDamage(card: CardInstance, amount: number, sourceId = this.damageSourceId): void {
    if (amount <= 0) return;
    if (card.neutralized) return;
    amount=this.protectCommandDamage(card,amount,"normal",sourceId);
    if(amount<=0)return;
    card.normalDamage += amount;
    card.lastNormalDamageTurn = this.state.turn;
  }

  private markNeutralized(card: CardInstance): void {
    if (card.neutralized) return;
    const extra = this.hostTextBlanked(card) ? 0 : (this.behavior(card)?.character?.extraSevereOnNeutralization ?? 0);
    card.neutralized = true;
    card.neutralizedAtTurn = this.state.turn;
    card.neutralizedAtGeneration = card.entryGeneration;
    card.neutralizedAtSequence = this.state.sequence;
    if (this.def(card).primaryType === "character") for (const conflict of this.state.conflicts) {
      if ((conflict.status === "initiated" || (conflict.status === "resolved" && this.currentResolving()?.id === conflict.id)) && conflict.commitments.some(entry => entry.instanceId === card.id && (entry.entryGeneration === undefined || entry.entryGeneration === card.entryGeneration))) (conflict.neutralizedCharacterEntries ??= []).push({ id: card.id, generation: card.entryGeneration, seatId: card.controllerSeat, multiple: this.def(card).identityClass === "multiple" });
    }
    this.addSevereDamage(card,extra,card.id);
    for (const source of Object.values(this.state.instances)) {
      const action = this.sustainedActions(source).find(action=>action.spec.neutralizeSourceWithTarget && action.targets.some(ref=>ref.id===card.id && ref.generation===card.entryGeneration));
      if (source.neutralized || !this.inPlay(source) || action?.generation !== source.entryGeneration ||
          !action.spec.neutralizeSourceWithTarget || !action.targets.some(ref => ref.id === card.id && ref.generation === card.entryGeneration)) continue;
      this.markNeutralized(source);
      this.neutralizeFleetLeaders(source);
    }
    if (this.inPlay(card) && !this.hostTextBlanked(card) && this.behavior(card)?.location?.removeWhenNeutralized) { this.banIdentity(this.def(card)); this.removeInstance(card, "removed"); }
  }

  private checkNeutralization(card: CardInstance): void {
    if (card.ignoreNormalDamageUntilEot || actionGrantAmount(this.state,card,"ignoreDamage") > 0) return;
    if (card.neutralized || card.zone === "deck" || card.zone === "hand" || card.zone === "discard") return;
    const definition = this.def(card);
    let threshold = greatestPreDamage(this.state, card, definition, this.deps.catalog);
    for (const source of Object.values(this.state.instances)) {
      if (source.attachedTo !== card.id || !this.inPlay(source) || source.neutralized || this.hostTextBlanked(source)) continue;
      threshold -= this.behavior(source)?.aftermath?.hostNeutralizationReduction ?? 0;
      if (source.aftermathDevelopment?.hostGeneration === card.entryGeneration) threshold -= source.aftermathDevelopment.thresholdReduction ?? 0;
    }
    threshold = Math.max(0, threshold);
    if (card.normalDamage >= 1 && card.normalDamage >= threshold) {
      const excess = Math.max(0, card.normalDamage - threshold);
      card.normalDamage = 0;
      card.severeDamage += excess;
      this.markNeutralized(card);
      card.neutralizedAtTurn = this.state.turn;
      if (definition.primaryType === "fleet") {
        this.neutralizeFleetLeaders(card);
      }
      if (definition.primaryType === "location") {
        for (const conflict of this.state.conflicts) {
          if (conflict.status !== "initiated" && conflict.status !== "resolved") continue;
          if (!conflict.locationsNeutralizedIds.includes(card.id)) {
            conflict.locationsNeutralizedIds.push(card.id);
          }
        }
      }
    }
  }

  private activeHostEnhancements(host: CardInstance): NonNullable<Behavior["enhancement"]>[] {
    return Object.values(this.state.instances).filter((source) => source.attachedTo === host.id &&
      !source.neutralized && (source.zone === "support" || source.zone === "innerCircle") && !this.hostTextBlanked(source))
      .flatMap((source) => this.behavior(source)?.enhancement ? [this.behavior(source)!.enhancement!] : []);
  }

  private neutralizeFleetLeaders(fleet: CardInstance): void {
    if (this.activeHostEnhancements(fleet).some((effect) => effect.protectsFleetLeaders)) return;
    for (const leader of Object.values(this.state.instances).filter((other) => ledFleetIds(this.state, other).includes(fleet.id))) {
      if(actionGrantAmount(this.state,leader,"protectLeader")>0)continue;
      this.markNeutralized(leader);
      leader.neutralizedAtTurn = this.state.turn;
    }
  }

  private strifeAttackDamage(card:CardInstance):number {
    const attacker=this.state.attackContext && this.state.instances[this.state.attackContext.attackerId];
    if(attacker && this.state.attackContext?.targetId===card.id && elderFleetAssaultActive(this.state,attacker,this.deps.catalog))return 0;
    return actionGrantAmount(this.state,card,"suppressStrife")>0?0:2*this.markTotal(card,"strife");
  }

  private agendaFleetAttackBonus(attacker:CardInstance,target:CardInstance):number{
    if(this.def(attacker).primaryType!=="fleet" || this.def(target).primaryType!=="fleet")return 0;
    return controlled(this.state,attacker.controllerSeat,"agenda").reduce((sum,source)=>{
      const bonus=!source.faceDown&&!this.hostTextBlanked(source)?this.behavior(source)?.agenda?.fleetOutgoingAgainstRaces:undefined;
      return sum+(bonus?.races.includes(this.race(target)??"")?bonus.amount:0);
    },0);
  }
  private attackOutgoingBonus(card: CardInstance): number {
    return (card.attackOutgoingBonusUntilEot ?? 0) + actionGrantAmount(this.state,card,"outgoing");
  }

  private outgoingDamage(card: CardInstance, ability: AbilityName): number {
    if (card.neutralized) return 0;
    let total = currentAbility(this.state, card, this.def(card), ability, this.deps.catalog);
    const perFleet = this.hostTextBlanked(card) ? 0 : this.behavior(card)?.fleet?.attackBonusPerOtherFleetNeutralizedThisTurn ?? 0;
    if (perFleet) total += perFleet * Object.values(this.state.instances).filter(other => other.id !== card.id && other.controllerSeat === card.controllerSeat && this.inPlay(other) && this.def(other).primaryType === "fleet" && other.neutralizedAtTurn === this.state.turn && (other.neutralizedAtGeneration === undefined || other.neutralizedAtGeneration === other.entryGeneration)).length;
    for (const enhancement of this.activeHostEnhancements(card)) {
      const bonus = enhancement.hostAttackOutgoingPerMark;
      if (bonus) total += (card.marks[bonus.mark] ?? 0) * bonus.amount;
    }
    return total;
  }

  private instancePsiCorps(card:CardInstance):boolean {
    return this.psiCorpsCard(this.def(card)) || this.effectiveBoldTraits(card).some(trait=>/psi corps/i.test(trait));
  }

  private psiCorpsCard(definition:CardDefinition):boolean {
    return definition.printedRace==="Psi Corps" || definition.boldTraits.some(trait=>/psi corps/i.test(trait)) || Boolean(getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.group?.psiCorpsCard || getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.fleet?.psiCorpsCard || getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.enhancement?.psiCorpsCard);
  }

  private ownFactionPolicy(seat: FactionState,key:"sponsorPsiCorpsWithDestiny"|"sponsorForeignGroups"):boolean {
    return Object.values(this.state.instances).some(source=>this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.[key] && this.factionEnhancementTargets(source).includes(seat.seatId));
  }

  private sponsorshipConspiracy(seat:FactionState,definition:CardDefinition):number {
    return this.factionMarkTotal(seat,"conspiracy")+(this.psiCorpsCard(definition) && this.ownFactionPolicy(seat,"sponsorPsiCorpsWithDestiny") ? this.factionMarkTotal(seat,"destiny") : 0);
  }

  private workingRaceChoices(source:CardInstance,host:CardInstance):string[] {
    return ["Human","Narn","Minbari","Centauri","Non-Aligned","Vorlon","Drakh"].filter(race=>race!==faction(this.state,host.controllerSeat).race && !Object.values(this.state.instances).some(other=>other.id!==source.id && this.inPlay(other) && other.attachedTo===host.id && this.def(other).identityKey===this.def(source).identityKey && other.chosenSponsorshipRace===race));
  }

  private workingSponsorDiscount(seat:FactionState,definition:CardDefinition,sponsorId?:string):number {
    if(definition.primaryType!=="character")return 0;
    return Object.values(this.state.instances).filter(source=>this.inPlay(source) && !this.hostTextBlanked(source) && source.chosenSponsorshipRace===definition.printedRace && this.behavior(source)?.enhancement?.ambassadorRaceSponsorship && source.attachedTo===seat.ambassadorInstanceId && (!sponsorId || sponsorId===source.attachedTo)).reduce((sum,source)=>sum+this.behavior(source)!.enhancement!.ambassadorRaceSponsorship!.discount,0);
  }

  private reconcileDirectRating():void {
    for(const seat of this.state.factions){
      const desired=controlled(this.state,seat.seatId).filter(source=>this.inPlay(source) && !this.hostTextBlanked(source)).reduce((sum,source)=>sum+(this.behavior(source)?.character?.directInfluenceRatingBonus??0),0)+Object.values(this.state.instances).filter(source=>this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && source.attachedTo && this.state.instances[source.attachedTo]?.controllerSeat===seat.seatId && this.inPlay(this.state.instances[source.attachedTo])).reduce((sum,source)=>sum+(this.behavior(source)?.enhancement?.hostControllerInfluence??0),0);
      const delta=desired-(seat.directRatingBonusApplied??0);
      if(delta){seat.influenceRating=Math.max(3,seat.influenceRating+delta);seat.appliedInfluence=Math.min(seat.appliedInfluence,seat.influenceRating);}
      seat.directRatingBonusApplied=desired;
    }
  }

  private factionMarkTotal(seat: FactionState, mark: MarkName): number {
    return factionMarkCount(this.state, seat, mark, this.deps.catalog);
  }

  private sponsorQuotaAllows(actor:string,card:CardInstance):boolean{
    const limit=getBehavior(this.def(card).behaviorRefsByRuleset[this.state.manifest.rulesetId])?.group?.sponsorLimitPerSeat;
    return limit===undefined || Object.values(this.state.instances).filter(other=>other.id!==card.id && this.inPlay(other) && other.sponsoredBySeat===actor && this.def(other).identityKey===this.def(card).identityKey).length<limit;
  }
  private canSponsor(seat: FactionState, card: CardInstance, freeAgenda = false, requirementsOnly = false): boolean {
    if (!this.flagshipControlAllowed(card,seat.seatId)) return false;
    if ((card.zone !== "hand" && !(freeAgenda && card.zone === "deck")) || card.ownerSeat !== seat.seatId) return false;
    const definition = this.def(card);
    if(!this.sponsorQuotaAllows(seat.seatId,card))return false;
    if(this.rangersFleetPermission(seat,definition))return this.identityAllows(definition) && typeof this.sponsorCost(seat,definition)==="number" && this.sponsorshipSponsors(seat,card).some(source=>this.sponsorAffordable(seat,card,source));
    if (definition.primaryType === "event" || definition.primaryType === "conflict" || definition.primaryType === "aftermath" || definition.primaryType === "contingency") return false;
    if (
      definition.primaryType === "character" &&
      this.state.forbidCharacterSponsorUntilTurn !== null &&
      this.state.turn <= this.state.forbidCharacterSponsorUntilTurn
    ) {
      return false;
    }
    if (definition.startingAmbassador) return false;
    if (definition.primaryType === "agenda") {
      const old = controlled(this.state, seat.seatId, "agenda")[0];
      if (old && this.behavior(old)?.agenda?.major && !this.behavior(card)?.agenda?.major) return false;
    }
    if (definition.boldTraits.some(trait => /ranger/i.test(trait)) && this.factionHasMark(seat, "shadow")) return false;
    if (this.behavior(card)?.location?.racialHomeworld) {
      if (definition.printedRace !== seat.race) return false;
    }
    if (this.behavior(card)?.enhancement?.attachTo &&
        !Object.values(this.state.instances).some((host) => this.enhancementAttachmentLegal(card, host))) return false;
    const costEffect = this.behavior(card)?.enhancement?.factionCost;
    if ((this.behavior(card)?.enhancement?.targetFaction || costEffect?.scope === "target" || this.behavior(card)?.enhancement?.factionBuildLimit !== undefined || this.behavior(card)?.enhancement?.blocksStandardVictoryAtUnrest !== undefined || this.behavior(card)?.enhancement?.paidDrawCost === "hand-groups-of-four" || this.behavior(card)?.enhancement?.requiresConflictWinToCheckVictory || this.behavior(card)?.enhancement?.blockFleetRepair) && this.legalFactionEnhancementTargets(card).length === 0 && this.legalIsaEnhancementHosts(card).length === 0) return false;
    if ((costEffect?.scope === "global" || this.behavior(card)?.enhancement?.global) && Object.values(this.state.instances).some((other) => other.id !== card.id &&
        this.inPlay(other) && this.def(other).identityKey === definition.identityKey)) return false;
    const minimumPower=this.behavior(card)?.agenda?.sponsorMinimumPower;
    if(minimumPower!==undefined && powerOf(seat,this.state,this.deps.catalog)<minimumPower)return false;
    if(this.behavior(card)?.enhancement?.requireIsaSponsor && !this.activeIsaMembers().includes(seat.seatId))return false;
    const agendaGate=this.behavior(card)?.agenda?.forbidSponsorFactionMark;
    if (agendaGate && this.factionMarkTotal(seat,agendaGate)>0) return false;
    const characterBehavior = this.behavior(card)?.character;
    if (characterBehavior?.cannotSponsor || characterBehavior?.mustReplaceNamed || characterBehavior?.forbidSponsorRaces?.includes(seat.race)) return false;
    const raceNeed = characterBehavior?.sponsorMinRaceFactions;
    if (raceNeed && this.sponsorshipRaceFactionCount(seat.seatId,raceNeed.race) < raceNeed.count) return false;
    const sponsorMarks = this.behavior(card)?.fleet?.sponsorMarksRequired ?? characterBehavior?.sponsorMarksRequired ?? this.behavior(card)?.group?.sponsorMarksRequired ?? this.behavior(card)?.enhancement?.sponsorMarksRequired;
    if (sponsorMarks) {
      const need = sponsorMarks;
      if ((need.mark==="conspiracy" ? this.sponsorshipConspiracy(seat,definition) : this.factionMarkTotal(seat, need.mark)) < need.amount) return false;
    }
    if (characterBehavior?.sponsorIntoFactionWithMarks) {
      const need = characterBehavior.sponsorIntoFactionWithMarks;
      const any = this.state.factions.some(
        (entry) => !entry.eliminated && this.factionMarkTotal(entry, need.mark) > 0,
      );
      if (!any) return false;
    }
    if (definition.subtypes.includes("Drakh") && !(requirementsOnly && seat.drakh)) return false;
    if (this.sponsorCost(seat, definition) === "illegal") return false;
    if (!this.identityAllows(definition)) return false;
    if(!seat.psiCorps && !getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.group?.sponsorOutsideCorpsQuota && this.psiCorpsCard(definition) && controlled(this.state,seat.seatId).filter(source=>this.inPlay(source) && this.instancePsiCorps(source)).length>=this.sponsorshipConspiracy(seat,definition))return false;
    if (seat.psiCorps && !characterBehavior?.sponsorAsNeutral && !this.psiCorpsCard(definition) && definition.printedRace && definition.printedRace !== "Psi Corps" && definition.printedRace !== "Neutral") {
      const allowed = this.factionMarkTotal(seat,"conspiracy");
      if (this.restrictedCount(seat) >= allowed) return false;
    }
    if (definition.marksGranted.shadow && this.factionHasMark(seat, "vorlon")) return false;
    if (definition.marksGranted.vorlon && this.factionHasMark(seat, "shadow")) return false;
    if(requirementsOnly)return true;
    if (freeAgenda && definition.primaryType === "agenda") return true;
    const cost = this.sponsorCost(seat, definition);
    if (typeof cost === "number" && spendable(seat) < this.sponsorPayable(seat,definition,cost) && !this.sponsorshipSponsors(seat, card).some(source => this.enhancementSponsorLegal(card, source) && this.sponsorAffordable(seat, card, source))) return false;
    const factionCost=this.sponsorCost(seat,definition,card.sponsorshipHostId,"faction");
    return (this.factionMaySponsor(seat, card) && typeof factionCost==="number" && spendable(seat)>=this.sponsorPayable(seat,definition,factionCost)) || this.sponsorshipSponsors(seat, card).some(sponsor => this.enhancementSponsorLegal(card, sponsor) && this.sponsorAffordable(seat, card, sponsor));
  }

  private inPlay(card: CardInstance): boolean {
    return card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda";
  }

  private victoryCheckBlocked(seat: FactionState): boolean {
    return Object.values(this.state.instances).some(source => this.inPlay(source) && !this.hostTextBlanked(source) && this.factionEnhancementTargets(source).includes(seat.seatId) && this.behavior(source)?.enhancement?.requiresConflictWinToCheckVictory) && !this.state.conflicts.some(conflict => conflict.status === "resolved" && conflict.initiatorSeat === seat.seatId && conflict.won === true);
  }

  private standardVictoryBlocked(seat: FactionState): boolean {
    if(controlled(this.state,seat.seatId,"agenda").some(source=>!source.faceDown && this.behavior(source)?.agenda?.major))return true;
    return Object.values(this.state.instances).some(source => this.inPlay(source) && this.factionEnhancementTargets(source).includes(seat.seatId) && !this.hostTextBlanked(source) &&
      this.behavior(source)?.enhancement?.blocksStandardVictoryAtUnrest !== undefined && seat.unrest >= this.behavior(source)!.enhancement!.blocksStandardVictoryAtUnrest!);
  }

  private factionEnhancementTargets(source:CardInstance):string[]{
    return factionEnhancementSeats(this.state,source,{textActive:card=>!this.hostTextBlanked(card),identity:card=>this.def(card).identityKey,defaultTarget:card=>this.behavior(card)?.enhancement?.controlledFleetsMilitaryWhile?card.controllerSeat:undefined});
  }
  private rangersFleetPermission(seat:FactionState,definition:CardDefinition):boolean{return babylon5Fleet(definition) && this.activeIsaMembers().includes(seat.seatId) && activeRangers(this.state,this.deps.catalog);}
  private rangersTransferCandidate(){
    const rangers=activeRangers(this.state,this.deps.catalog),members=this.activeIsaMembers();
    for(const fleet of Object.values(this.state.instances)){
      if(!this.inPlay(fleet) || this.def(fleet).primaryType!=="fleet" || members.includes(fleet.controllerSeat))continue;
      const discardIfNoRecipient=!this.hostTextBlanked(fleet) && Boolean(this.behavior(fleet)?.fleet?.requireIsaControllerOrTransferDiscard);
      if(!discardIfNoRecipient && !(rangers && babylon5Fleet(this.def(fleet))))continue;
      const targets=members.filter(member=>this.flagshipControlAllowed(fleet,member));
      if(targets.length || discardIfNoRecipient)return {fleet,targets};
    }
    return undefined;
  }
  private promptRangersTransfer():boolean{
    if(this.state.isaFleetTransfer || this.state.damageCommandContinuation || this.state.discardCommandContinuation)return false;
    const candidate=this.rangersTransferCandidate();if(!candidate)return false;
    const {fleet,targets}=candidate;
    if(!targets.length){this.removeInstance(fleet,"discard");return true;}
    this.state.isaFleetTransfer={fleetId:fleet.id,generation:fleet.entryGeneration,priorPending:this.state.pending};
    this.prompt(this.choice({chooserSeat:fleet.controllerSeat,kind:"list",optional:false,visibility:"public",prompt:`Choose an ISA member to receive ${this.def(fleet).name}.`,publicPrompt:`${this.name(fleet.controllerSeat)} must transfer a Babylon 5 fleet.`,options:targets.map(id=>({id,label:this.name(id)})),min:1,max:1,resume:{flow:"rangers-transfer"}}));return true;
  }
  private isaDeclarationRestriction(actor:string,type:string,behaviorId:string,targetSeat?:string|null,targetCardId?:string|null):boolean{
    if(type!=="military" || !this.activeIsaMembers().includes(actor))return false;
    const target=targetSeat??(targetCardId?this.state.instances[targetCardId]?.controllerSeat:undefined);
    return Boolean(target&&this.activeIsaMembers().includes(target) || conflictCanChangeBabylon({behaviorId},"lose"));
  }
  private isaOverrideSource(actor:string):CardInstance|undefined{
    return Object.values(this.state.instances).find(source=>source.controllerSeat===actor && this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.fleet?.overrideIsaMilitaryDeclarations && this.activeIsaMembers().includes(actor) && this.effectiveBabylonInfluence()>=6);
  }
  private isaDeclarationAllowed(actor:string,type:string,behaviorId:string,targetSeat?:string|null,targetCardId?:string|null):boolean{
    return !this.isaDeclarationRestriction(actor,type,behaviorId,targetSeat,targetCardId) || Boolean(this.isaOverrideSource(actor) && this.state.babylon5Influence>=1);
  }
  private finalizeIsaDeclaration(conflict:ConflictState):void{
    if(conflict.isaDeclarationChecked)return;
    if(this.isaDeclarationRestriction(conflict.initiatorSeat,conflict.type,conflict.behaviorId,conflict.targetFactionSeat,conflict.targetCardId??conflict.targetLocationId)){
      const source=this.isaOverrideSource(conflict.initiatorSeat);
      if(!source || this.state.babylon5Influence<1)throw new Error("The ISA prohibits that Military declaration.");
      this.state.babylon5Influence--;conflict.isaOverridePayment={sourceId:source.id,generation:source.entryGeneration,amount:1};
      this.log("public","Babylon 5 loses 1 influence for an Alliance Superfleet Military declaration override.");
    }
    conflict.isaDeclarationChecked=true;
  }
  private canDeclareAgainstFirstOnes(actor:string,source:CardInstance):boolean{
    return source.controllerSeat===actor && source.zone==="agenda" && !source.faceDown && !this.hostTextBlanked(source) && Boolean(this.behavior(source)?.agenda?.declareAgainstFirstOnes) && Boolean(this.state.shadowWar || this.state.shadowWarHasBegun || this.state.shadowVorlonInfluenceLocked) && this.factionMarkTotal(faction(this.state,actor),"shadow")===0 && this.factionMarkTotal(faction(this.state,actor),"vorlon")===0;
  }
  private canTransferToBabylon(actor:string,source:CardInstance):boolean{
    const amount=this.behavior(source)?.agenda?.transferInfluenceToBabylonPerTurn;
    return Boolean(amount && source.controllerSeat===actor && source.zone==="agenda" && !source.faceDown && !source.neutralized && !this.hostTextBlanked(source) && !this.activeTurnRules("block-transfers").length && faction(this.state,actor).influenceRating-amount>=3 && !(this.state.babylonTransferUsage??[]).some(use=>use.seatId===actor && use.turn===this.state.turn && use.identityKey===this.def(source).identityKey));
  }
  private hasTensionOppositionDuty(actor:string):boolean{
    if(this.boggedDown(actor))return false;
    return controlled(this.state,actor).some(source=>this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.character?.mustOpposeTensionRaisingConflict && this.state.conflicts.some(c=>!c.multiSide && conflictCanRaiseTensions(c) && this.canParticipate(source,c,"oppose")));
  }
  private lowerTensionSupportOptions(actor:string,source:CardInstance):Array<{id:string;conflict:ConflictState;sideSeat:string}>{
    if(!this.inPlay(source) || this.hostTextBlanked(source) || !this.behavior(source)?.fleet?.anyPlayerSupportLowerTension)return [];
    return this.state.conflicts.flatMap(conflict=>{
      if(!conflictCanLowerTensions(conflict) || !this.canParticipate(source,conflict,"support",actor) || !this.abilityUseAllowed(source,"military","support",conflict,"military"))return [];
      return (conflict.multiSide?this.turnOrder():[conflict.initiatorSeat]).map(sideSeat=>({id:`${conflict.id}|${sideSeat}`,conflict,sideSeat}));
    });
  }
  private mandatoryOppositionConflicts(source:CardInstance):ConflictState[]{
    if(!this.inPlay(source) || this.hostTextBlanked(source) || !this.behavior(source)?.fleet?.mustOpposeMilitaryLocation)return [];
    return this.state.conflicts.filter(c=>c.type==="military" && Boolean(c.targetLocationId || (c.targetCardId && this.state.instances[c.targetCardId] && this.def(this.state.instances[c.targetCardId]).primaryType==="location")) && this.canParticipate(source,c,"oppose") && this.abilityUseAllowed(source,"military","oppose",c,"military"));
  }
  private promptMandatoryFleetOpposition():boolean{
    if(this.state.mandatoryFleetOpposition || this.state.isaFleetTransfer || this.state.damageCommandContinuation || this.state.discardCommandContinuation || this.state.attackDamageBatch)return false;
    for(const source of Object.values(this.state.instances)){
      const conflicts=this.mandatoryOppositionConflicts(source);if(!conflicts.length)continue;
      this.state.mandatoryFleetOpposition={fleetId:source.id,generation:source.entryGeneration,priorPending:this.state.pending};
      this.prompt(this.choice({chooserSeat:source.controllerSeat,kind:"list",optional:false,visibility:"public",prompt:`Choose a location conflict for ${this.def(source).name} to oppose.`,publicPrompt:`${this.def(source).name} must oppose a location conflict.`,options:conflicts.map(c=>({id:c.id,label:!c.faceDown && c.cardInstanceId?this.def(this.state.instances[c.cardInstanceId]).name:`Military location conflict ${c.id}`})),min:1,max:1,resume:{flow:"mandatory-fleet-opposition"}}));return true;
    }return false;
  }
  private isaRepairMaximum(source:CardInstance):number{
    const cap=this.hostRepairMaxPerTurn(source),remaining=cap>0?Math.max(0,cap-(source.normalDamageRemovedThisTurn??0)):Infinity;
    return Math.min(source.normalDamage,this.behavior(source)?.fleet?.isaAmbassadorRepair??0,remaining);
  }
  private canIsaAmbassadorRepair(actor:string,source:CardInstance):boolean{
    const ambassador=this.ambassadorCard(faction(this.state,actor));
    return this.activeIsaMembers().includes(actor) && this.inPlay(source) && !this.hostTextBlanked(source) && this.isaRepairMaximum(source)>0 && !this.fleetRepairBlocked(source) && Boolean(ambassador && this.inPlay(ambassador) && !ambassador.rotated && !ambassador.neutralized && ambassador.neutralizedAtTurn!==this.state.turn && !this.actionBanned(ambassador,"isa-repair") && this.canRotateCard(ambassador) && spendable(faction(this.state,actor))>=this.hostRotateInfluenceCost(ambassador));
  }
  private activeIsaMembers():string[]{return this.state.isa.exists ? activeFactions(this.state).filter(seat=>this.state.isa.members.includes(seat.seatId)).map(seat=>seat.seatId) : [];}
  private sponsorTextApplication(definition:CardDefinition):number{return (getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.enhancement?.sponsorApplicationPerIsaMember??0)*this.activeIsaMembers().length;}
  private characterSponsorAllowance(seat:FactionState,definition:CardDefinition):number{return definition.primaryType==="character"?(seat.scheduledInfluence??[]).filter(g=>g.turn===this.state.turn && g.activated && g.purpose==="character-sponsor").reduce((sum,g)=>sum+(g.remaining??g.amount),0):0;}
  private sponsorPayable(seat:FactionState,definition:CardDefinition,quoted:number):number{
    const text=this.sponsorTextApplication(definition);return Math.max(0,quoted-text-(definition.primaryType==="agenda"?0:seat.sponsorDiscount)-this.characterSponsorAllowance(seat,definition))+text;
  }
  private isaTradeAdmission():boolean{
    const members=this.activeIsaMembers();return this.state.relations.some(relation=>relation.kind==="free-trade" && relation.parties.length===2 && relation.parties.every(seat=>members.includes(seat)));
  }
  private legalIsaEnhancementHosts(source:CardInstance):CardInstance[]{
    const effect=this.behavior(source)?.enhancement,definition=this.def(source);
    if(!effect || !definition.subtypes.some(type=>type.toLowerCase()==="faction") || effect.targetSelfFaction || effect.targetFactionRace || (definition.printedRace && definition.printedRace!=="Neutral") || !this.state.isa.exists)return [];
    const members=this.legalFactionEnhancementTargets(source,true).filter(seat=>this.state.isa.members.includes(seat));
    if(!members.length)return [];
    return Object.values(this.state.instances).filter(host=>this.inPlay(host) && !host.faceDown && !this.hostTextBlanked(host) && this.behavior(host)?.enhancement?.shareFactionEnhancementsWithIsa && !Object.values(this.state.instances).some(other=>other.id!==source.id && this.inPlay(other) && other.attachedTo===host.id && this.def(other).identityKey===definition.identityKey));
  }
  private legalFactionEnhancementTargets(source: CardInstance,ignoreCopies=false): string[] {
    return activeFactions(this.state).filter((seat) => (!this.behavior(source)?.enhancement?.targetSelfFaction || seat.seatId===source.controllerSeat) && (!this.behavior(source)?.enhancement?.targetFactionRace || seat.race === this.behavior(source)?.enhancement?.targetFactionRace) && (!this.behavior(source)?.enhancement?.blockFleetRepair || controlled(this.state, seat.seatId).filter(card => this.inPlay(card) && this.def(card).primaryType === "location").length < this.behavior(source)!.enhancement!.blockFleetRepair!.sponsorBelowLocations) && (ignoreCopies || !Object.values(this.state.instances).some((other) =>
      other.id !== source.id && this.inPlay(other) && this.factionEnhancementTargets(other).includes(seat.seatId) &&
      this.def(other).identityKey === this.def(source).identityKey))).map((seat) => seat.seatId);
  }

  /** Melat ignores capture suppression, but not independent text blanking. */
  private locationCostTextActive(source: CardInstance): boolean {
    const effect = this.behavior(source)?.location?.characterSponsorDiscount;
    return !cardTextBlanked(this.state, effect?.usableWhileCaptured && source.capturedFromSeat && source.suppressedUntilTurn === null ? { ...source, suppressed: false } : source, this.deps.catalog);
  }

  private factionCostDelta(seat: FactionState, definition: CardDefinition, promotion = false, race = definition.printedRace): number {
    let delta = !promotion && definition.primaryType === "character" && (!race || race === "Neutral") ? 2 * this.activeConflictPolicies("neutral-sponsor-cost").length : 0;
    const agenda = this.activeAgenda(seat);
    const controlledCards = controlled(this.state, seat.seatId).filter(card => this.inPlay(card));
    if (!promotion && definition.primaryType === "fleet" && agenda?.fleetDiscountWhenNone && !controlledCards.some(card => this.def(card).primaryType === "fleet")) delta -= agenda.fleetDiscountWhenNone;
    if (definition.primaryType === "character") {
      const ambassador = this.ambassadorCard(seat);
      if (!promotion && agenda?.characterDiscountPerAmbassadorMark && ambassador && this.inPlay(ambassador)) delta -= this.markTotal(ambassador, agenda.characterDiscountPerAmbassadorMark);
      if (agenda?.characterDiscountAtMost && controlledCards.filter(card => this.def(card).primaryType === "character").length <= agenda.characterDiscountAtMost.count) delta -= agenda.characterDiscountAtMost.amount;
      if (!promotion && agenda?.sponsorCharacterAbilityThreshold && Object.values(definition.printedAbilities).some(value => value >= agenda.sponsorCharacterAbilityThreshold!.ability)) delta -= agenda.sponsorCharacterAbilityThreshold.amount;
    }
    if (!promotion && definition.primaryType === "enhancement") {
      const stations = Object.values(this.state.instances).filter(source => this.inPlay(source) && this.behavior(source)?.enhancement?.researchStationDiscount);
      const count = stations.filter(source => source.controllerSeat === seat.seatId).length;
      const active = stations.filter(source => !this.hostTextBlanked(source) && source.attachedTo && this.state.instances[source.attachedTo]?.controllerSeat === seat.seatId && this.inPlay(this.state.instances[source.attachedTo])).length;
      delta -= count * active;
    }
    if (!promotion) for (const source of controlled(this.state, seat.seatId)) {
      const effect = this.behavior(source)?.group?.sponsorDiscountRaceFleetOrLeader;
      if (effect && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && race === effect.race &&
          (definition.primaryType === "fleet" || (definition.primaryType === "character" && (definition.printedAbilities.leadership ?? 0) > 0))) delta -= effect.amount;
    }
    for (const source of controlled(this.state, seat.seatId)) {
      const location = this.behavior(source)?.location;
      if (!location || !this.inPlay(source) || source.neutralized || !this.locationCostTextActive(source)) continue;
      if (promotion) delta -= location.promotionDiscount ?? 0;
      else if (definition.primaryType === "character" && location.characterSponsorDiscount) {
        const effect = location.characterSponsorDiscount;
        const raceAmbassadorInPlay = race && race !== "Neutral" && this.state.factions.some(entry => {
          const ambassador = this.ambassadorCard(entry);
          return ambassador && this.inPlay(ambassador) && this.race(ambassador) === race;
        });
        if (!effect.unlessRaceAmbassadorInPlay || !raceAmbassadorInPlay) delta -= effect.amount;
      }
    }
    if (!promotion && definition.primaryType==="group") for (const source of controlled(this.state,seat.seatId)) {
      const discount=this.behavior(source)?.character?.sponsorGroupTraitDiscount;
      if(discount && this.inPlay(source) && !this.hostTextBlanked(source) && definition.boldTraits.some(trait=>trait.toLowerCase().includes(discount.trait.toLowerCase()))) delta-=discount.amount;
    }
    if (!promotion) for (const source of controlled(this.state, seat.seatId)) {
      const discount = this.behavior(source)?.group?.sponsorDiscountTrait;
      if (!discount || !this.inPlay(source) || source.neutralized || this.hostTextBlanked(source)) continue;
      if (definition.boldTraits.some(trait => trait.toLowerCase().includes(discount.trait.toLowerCase()))) delta -= discount.amount;
    }
    for (const source of Object.values(this.state.instances)) {
      if (!this.inPlay(source) || this.hostTextBlanked(source)) continue;
      const effect = this.behavior(source)?.enhancement?.factionCost;
      if (!effect || (promotion && !effect.promotion)) continue;
      if (effect.scope === "target" && !this.factionEnhancementTargets(source).includes(seat.seatId)) continue;
      if (effect.minUnrest !== undefined && seat.unrest < effect.minUnrest) continue;
      if (effect.atWar && !this.atWar(seat.seatId)) continue;
      if (effect.ownRace && race !== seat.race) continue;
      if (effect.neutralOnly && race && race !== "Neutral") continue;
      if (effect.cardType === "fleet-or-leader") {
        if (definition.primaryType !== "fleet" && !(definition.primaryType === "character" && (definition.printedAbilities.leadership ?? 0) >= 2)) continue;
      } else if (definition.primaryType !== effect.cardType) continue;
      delta += effect.amount ?? 0;
      if (effect.perUnrest) delta += seat.unrest;
      for (const mark of effect.perFactionMarks ?? []) delta += this.factionMarkTotal(seat, mark);
    }
    if (!promotion) for (const source of controlled(this.state,seat.seatId)) {
      const discount=this.behavior(source)?.character?.sponsorDiscountWhileLeading;
      if (!discount || !this.inPlay(source) || this.hostTextBlanked(source) || !((definition.primaryType==="fleet" && race===discount.fleetRace) || (definition.primaryType==="character" && definition.boldTraits.some(trait=>trait.toLowerCase().includes(discount.characterTrait.toLowerCase()))))) continue;
      const fleets=ledFleetIds(this.state,source).map(id=>this.state.instances[id]);
      delta-=fleets.some(fleet=>discount.namedLeading.names.includes(this.def(fleet).name)) ? discount.namedLeading.amount : fleets.length ? discount.leading : discount.normal;
    }
    return delta;
  }

  private sponsorshipRaceFactionCount(actor: string, race: string | null): number {
    let count = activeFactions(this.state).filter(entry => entry.race === race).length;
    for (const source of controlled(this.state, actor)) {
      if (!this.inPlay(source) || this.hostTextBlanked(source)) continue;
      const override = this.behavior(source)?.character?.sponsorAsRaceFactionCount;
      if (override?.race === race) count = Math.max(count, override.count);
    }
    return count;
  }

  private payShadowCardSurcharge(actor: string, card: CardInstance): void {
    const seat = faction(this.state, actor), error = applyInfluence(seat, this.shadowCardSurcharge(seat, this.def(card)));
    if (error) throw new Error(error);
  }

  private shadowCardSurcharge(seat: FactionState, definition: CardDefinition): number {
    const resolved = getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId]);
    const gate = resolved?.event?.requireFactionMarks ?? resolved?.conflict?.requireFactionMarks ?? resolved?.character?.sponsorMarksRequired ?? resolved?.group?.sponsorMarksRequired ?? resolved?.enhancement?.sponsorMarksRequired ?? resolved?.aftermath?.requireFactionMarks;
    const requiresShadow = (gate?.mark === "shadow" && gate.amount > 0) || resolved?.event?.purgeMarkCost === "shadow";
    if (!requiresShadow) return 0;
    return 2 * seat.unrest * Object.values(this.state.instances).filter(source => this.inPlay(source) && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.shadowRequirementUnrestSurcharge).length;
  }

  private sponsorCost(seat: FactionState, definition: CardDefinition, hostId?: string, sponsorId?: string): number | "illegal" {
    const neutralSponsor = getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.character?.sponsorAsNeutral;
    const cost=this.sponsorBaseCost(seat,neutralSponsor ? {...definition, printedRace:"Neutral"} : definition,hostId,sponsorId);
    const locationDiscount=definition.primaryType==="location"?this.activeTurnRules("location-sponsorship").reduce((sum,e)=>sum+(e.actorSeat===seat.seatId?2:1),0):0;
    const typed = (seat.typedSponsorshipDiscounts ?? []).filter(grant => grant.turn === this.state.turn && this.typedSponsorshipMatches(definition, grant)).reduce((sum, grant) => sum + grant.amount, 0);
    const construction = this.constructionSources(seat.seatId, definition).reduce((sum, source) => sum + (source.constructionTokens ?? 0) * this.behavior(source)!.constructionDiscount!.amount, 0);
    return typeof cost==="number" ? Math.max(0,cost-locationDiscount-(seat.bankedSponsorshipDiscount ?? 0)-typed-construction-this.assistantSponsorshipDiscount(seat, sponsorId))+this.sponsorTextApplication(definition) : cost;
  }

  private typedSponsorshipMatches(definition: CardDefinition, grant: {trait?:string;race?:string}): boolean {
    return definition.primaryType === "character" && (!grant.race || definition.printedRace===grant.race) && (!grant.trait || definition.boldTraits.some(text => text.toLowerCase().includes(grant.trait!.toLowerCase())));
  }

  private constructionSources(actor: string, definition: CardDefinition): CardInstance[] {
    return controlled(this.state, actor).filter(source => this.inPlay(source) && !this.hostTextBlanked(source) &&
      this.behavior(source)?.constructionDiscount && (!this.behavior(source)!.constructionDiscount!.fleetsOnly || definition.primaryType === "fleet"));
  }

  private sponsorBaseCost(seat: FactionState, definition: CardDefinition, hostId?: string, sponsorId?: string): number | "illegal" {
    const cardBehavior = getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId]);
    if(cardBehavior?.enhancement?.drakhSponsorshipOnly && !seat.drakh)return "illegal";
    if (definition.printedCost === null && !cardBehavior?.enhancement?.sponsorCostPerPlayer) return "illegal";
    const override=cardBehavior?.character?.sponsorBaseCostForRaces;
    const printedBase = override?.races.includes(seat.race) ? override.cost : cardBehavior?.enhancement?.sponsorCostPerPlayer ? activeFactions(this.state).length : definition.printedCost!;
    const ambassador=this.ambassadorCard(seat),half=cardBehavior?.group?.halfCostWithPsiCopAmbassador && ambassador && hasCharacterTrait(ambassador,this.def(ambassador),"Psi Cop",this.state,this.deps.catalog);
    const baseCost=half?Math.ceil(printedBase/2):printedBase;
    if(this.rangersFleetPermission(seat,definition))return Math.max(0,baseCost+this.factionCostDelta(seat,definition)+this.shadowCardSurcharge(seat,definition));
    const fleetBehavior = cardBehavior?.fleet;
    if(fleetBehavior?.sponsorRequireIsaMember && !this.activeIsaMembers().includes(seat.seatId))return "illegal";
    if(fleetBehavior?.sponsorOtherBabylonFleets && Object.values(this.state.instances).filter(card=>this.inPlay(card)&&babylon5Fleet(this.def(card))).length<fleetBehavior.sponsorOtherBabylonFleets)return "illegal";
    if(fleetBehavior?.sponsorAfterShadowWarAndNamedEntry &&
      (!(this.state.shadowWar || this.state.shadowWarHasBegun || this.state.shadowVorlonInfluenceLocked) || !this.state.everEnteredNames.some(name=>name.toLowerCase()===fleetBehavior.sponsorAfterShadowWarAndNamedEntry!.toLowerCase())))return "illegal";
    if (fleetBehavior?.sponsorMinSameRaceFactions !== undefined &&
        this.sponsorshipRaceFactionCount(seat.seatId, definition.printedRace) < fleetBehavior.sponsorMinSameRaceFactions) return "illegal";
    if (fleetBehavior?.sponsorRequireIsaOrVorlonMarks !== undefined) {
      const member = this.state.isa.exists && this.state.isa.members.includes(seat.seatId);
      const marks = controlled(this.state, seat.seatId).filter((card) => card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda")
        .reduce((sum, card) => sum + (card.marks.vorlon ?? 0), 0);
      if (!member && marks < fleetBehavior.sponsorRequireIsaOrVorlonMarks) return "illegal";
    }
    if (fleetBehavior?.sponsorRequireTensionTowardOtherRace !== undefined) {
      const need = fleetBehavior.sponsorRequireTensionTowardOtherRace;
      const fromRace = seat.race;
      const ok = this.state.factions.some((other) => {
        if (other.seatId === seat.seatId || other.race === fromRace) return false;
        return (this.state.tensions[tensionKey(fromRace, other.race)] ?? 2) >= need;
      });
      if (!ok) return "illegal";
    }
    if (fleetBehavior?.sponsorAnyRaceAtDoubleCost) {
      const race = definition.printedRace;
      const matching =
        !race ||
        race === "Neutral" ||
        race === seat.race ||
        (race === "Non-Aligned" && seat.race === "Non-Aligned");
      return Math.max(0, (matching ? baseCost : baseCost * 2) + this.factionCostDelta(seat, definition) + this.shadowCardSurcharge(seat, definition));
    }
    if (fleetBehavior?.sponsorAnyFaction) {
      return Math.max(0, baseCost + this.factionCostDelta(seat, definition) + this.shadowCardSurcharge(seat, definition));
    }
    if(cardBehavior?.character?.sponsorAtNormalCostIfDrakh && seat.drakh)return Math.max(0,baseCost+this.factionCostDelta(seat,definition)+this.shadowCardSurcharge(seat,definition));
    if (cardBehavior?.character?.sponsorAtNormalCostIfIsa && this.state.isa.exists && this.state.isa.members.includes(seat.seatId)) return Math.max(0, baseCost + this.factionCostDelta(seat, definition) + this.shadowCardSurcharge(seat, definition));
    if (cardBehavior?.character?.sponsorAnyFaction) {
      return Math.max(0, baseCost + this.factionCostDelta(seat, definition) + this.shadowCardSurcharge(seat, definition));
    }
    const foreignGroup=definition.primaryType==="group" && definition.raceRestricted && definition.printedRace && definition.printedRace!=="Neutral" && definition.printedRace!==seat.race;
    if(foreignGroup && this.ownFactionPolicy(seat,"sponsorForeignGroups")) {
      if(sponsorId && (!this.state.instances[sponsorId] || (this.def(this.state.instances[sponsorId]).primaryType!=="character" && !(!this.hostTextBlanked(this.state.instances[sponsorId]) && this.behavior(this.state.instances[sponsorId])?.group?.sponsorAsInnerCircle)) || this.race(this.state.instances[sponsorId])!==definition.printedRace))return "illegal";
      return Math.max(0,baseCost*2+this.factionCostDelta(seat,definition)+this.shadowCardSurcharge(seat,definition));
    }
    if (definition.primaryType !== "character" && definition.raceRestricted && definition.printedRace && definition.printedRace !== seat.race && definition.printedRace !== "Neutral" && !(definition.primaryType === "enhancement" && this.legalSponsors(seat,"sponsor").some(sponsor => this.race(sponsor) === definition.printedRace || this.enhancementUniversalRace(sponsor)))) return "illegal";
    let cost = baseCost;
    if (definition.primaryType === "enhancement" && controlled(this.state, seat.seatId).some(source => this.inPlay(source) && this.behavior(source)?.location?.halveEnhancementSponsorCost && this.locationCostTextActive(source))) cost = Math.ceil(cost / 2);
    if (fleetBehavior?.discountPerInnerCircleSpecies) {
      const species = new Set(controlled(this.state, seat.seatId, "innerCircle").filter(card => this.def(card).primaryType === "character" && this.race(card) === "Non-Aligned").flatMap(card => this.def(card).species));
      cost -= Math.floor(species.size / fleetBehavior.discountPerInnerCircleSpecies);
    }
    if (fleetBehavior?.sponsorDiscountPerControlledTrait) {
      const discount = fleetBehavior.sponsorDiscountPerControlledTrait;
      cost -= discount.amount * controlled(this.state, seat.seatId).filter(card => this.inPlay(card) &&
        this.effectiveBoldTraits(card).some(trait => trait.replace(/\.$/, "").toLowerCase() === discount.trait.toLowerCase())).length;
    }
    if (definition.primaryType === "character" && definition.printedRace && definition.printedRace !== "Neutral" && definition.printedRace !== seat.race && definition.printedRace !== "Psi Corps") {
      cost = baseCost * 2;
    }
    if (definition.primaryType === "character" && (definition.printedAbilities.leadership ?? 0) > 0) {
      for (const group of controlled(this.state, seat.seatId)) {
        if (group.zone !== "support" && group.zone !== "innerCircle") continue;
        if (group.neutralized) continue;
        const discount = this.behavior(group)?.group?.sponsorDiscountLeadershipCharacters ?? 0;
        cost -= discount;
      }
    }
    const character = cardBehavior?.character;
    if (character?.sponsorDiscountPerFactionMark) {
      const mark = character.sponsorDiscountPerFactionMark;
      const count = controlled(this.state, seat.seatId).filter((card) => card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda")
        .reduce((sum, card) => sum + (card.marks[mark] ?? 0), 0);
      cost -= count;
    }
    if (character?.sponsorDiscountOwnUnrestRace === seat.race) cost -= seat.unrest;
    let hostDiscount = 0;
    if (cardBehavior?.enhancement?.attachTo === "character") {
      const source = this.hand(seat.seatId).find(entry => entry.definitionId === definition.id);
      if (source) hostDiscount = Math.max(0, ...Object.values(this.state.instances).filter(host => (!hostId || host.id === hostId) && this.enhancementAttachmentLegal(source, host)).map(host => this.enhancementHostDiscount(seat.seatId, host)));
    }
    const hostDiscountSpec=cardBehavior?.enhancement?.namedHostSponsorDiscount;
    if(hostDiscountSpec){
      const source=this.hand(seat.seatId).find(entry=>entry.definitionId===definition.id);
      if(source && Object.values(this.state.instances).some(host=>(!hostId || host.id===hostId) && hostDiscountSpec.names.includes(this.def(host).name) && this.enhancementAttachmentLegal(source,host))) hostDiscount+=hostDiscountSpec.amount;
    }
    const namedDiscount = sponsorId ? (this.state.instances[sponsorId] ? this.namedSponsorDiscount(this.state.instances[sponsorId], definition) : 0) : Math.max(0, ...controlled(this.state, seat.seatId, "innerCircle").map(source => this.namedSponsorDiscount(source, definition)));
    const traitDiscount=cardBehavior?.group?.sponsorByTraitDiscount;
    const matchingSponsor=(source:CardInstance)=>source.zone==="innerCircle" && !source.rotated && !source.neutralized && source.neutralizedAtTurn!==this.state.turn && hasCharacterTrait(source,this.def(source),traitDiscount!.trait,this.state,this.deps.catalog);
    const wifeDiscount=traitDiscount && (sponsorId ? Boolean(this.state.instances[sponsorId] && matchingSponsor(this.state.instances[sponsorId])) : controlled(this.state,seat.seatId).some(matchingSponsor)) ? traitDiscount.amount : 0;
    return Math.max(0, cost + this.factionCostDelta(seat, definition) + this.shadowCardSurcharge(seat, definition) - hostDiscount - namedDiscount - wifeDiscount - this.workingSponsorDiscount(seat,definition,sponsorId));
  }

  private fleetPreludeDamage(host: CardInstance, opponent: CardInstance): number {
    if(this.def(host).primaryType==="character" && this.def(opponent).primaryType==="character")return this.activeHostEnhancements(host).reduce((sum,effect)=>sum+(effect.opponentCharacterDamageBeforeAttack??0),0);
    if (this.def(opponent).primaryType !== "fleet") return 0;
    return this.activeHostEnhancements(host).reduce((sum, effect) => sum + (effect.opponentFleetDamageBeforeAttack ?? 0), 0) +
      (!this.hostTextBlanked(host) && this.behavior(host)?.fleet?.sponsorModeChoice && host.fleetMode === "pre-attack" ? 1 : 0);
  }

  private coParticipantFleetResistance(fleet: CardInstance): number {
    if (this.def(fleet).primaryType !== "fleet") return 0;
    let amount = 0;
    for (const source of Object.values(this.state.instances)) {
      const spec = this.behavior(source)?.fleet?.coParticipantFleetResistance;
      if (!spec || !this.inPlay(source) || this.hostTextBlanked(source) || source.controllerSeat !== fleet.controllerSeat || this.race(fleet) !== spec.race) continue;
      if (this.state.conflicts.some(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflict.type === spec.conflictType &&
        conflict.commitments.some(entry => entry.instanceId === source.id && (entry.role === "support" || entry.role === "oppose") && actionActive(this.state, entry.cardActionId) && (entry.entryGeneration === undefined || entry.entryGeneration === source.entryGeneration)) &&
        conflict.commitments.some(entry => entry.instanceId === fleet.id && actionActive(this.state, entry.cardActionId) && (entry.entryGeneration === undefined || entry.entryGeneration === fleet.entryGeneration)))) amount += spec.amount;
    }
    return amount;
  }

  private reconcileFleetLeaderEligibility():void {
    for(const leader of Object.values(this.state.instances))for(const id of ledFleetIds(this.state,leader)){
      const fleet=this.state.instances[id];
      if(!fleet || !this.inPlay(fleet) || this.fleetLeaderAllowed(leader,fleet))continue;
      for(const action of this.state.sourceActions??[])if(action.sourceId===leader.id && action.generation===leader.entryGeneration && action.leadingFleetId===id)action.stopped=true;
      if(leader.leaderOf===id)leader.leaderOf=null;
      leader.additionalLeaderOf=leader.additionalLeaderOf?.filter(other=>other!==id);
      this.checkNeutralization(fleet);
    }
  }

  private fleetHasLeaderSpace(fleet: CardInstance, candidate: CardInstance): boolean {
    const leaders=Object.values(this.state.instances).filter(card=>ledFleetIds(this.state,card).includes(fleet.id));
    const capacity=this.activeHostEnhancements(fleet).reduce((maximum,effect)=>Math.max(maximum,effect.maxFleetLeaders??1),1);
    return !leaders.some(card=>card.id===candidate.id) && leaders.length<capacity;
  }

  private fleetLeaderAdmissionAllowed(leader: CardInstance, fleet: CardInstance): boolean {
    return currentAbility(this.state,leader,this.def(leader),"leadership",this.deps.catalog)>0 ||
      (preDamageAbility(this.state,leader,this.def(leader),"psi",this.deps.catalog)>0 &&
       this.activeHostEnhancements(fleet).some(effect=>effect.hostAllowsTeepLeader));
  }

  private fleetLeaderAllowed(leader:CardInstance,fleet:CardInstance):boolean {
    return this.hostTextBlanked(fleet) || !this.behavior(fleet)?.fleet?.leaderMustBeTeep || preDamageAbility(this.state,leader,this.def(leader),"psi",this.deps.catalog)>0;
  }

  private dangerousGameBonus(card:CardInstance,conflict:ConflictState):number {
    if(!this.inPlay(card) || card.neutralized || conflict.status==="canceled")return 0;
    const commitment=conflict.commitments.find(c=>c.instanceId===card.id && c.role==="oppose" && (c.entryGeneration===undefined || c.entryGeneration===card.entryGeneration) && actionActive(this.state,c.cardActionId));
    if(!commitment)return 0;
    return this.activeConflictPolicies("dangerous-game").filter(effect=>effect.conflictId===conflict.id).length*Math.max(0,faction(this.state,conflict.initiatorSeat).unrest-1);
  }

  private dynamicAttackResistance(card:CardInstance,wasAttacked:boolean,opponent?:CardInstance):number {
    let result=0;
    if(!this.hostTextBlanked(card)){
      const fleetResistance=this.behavior(card)?.fleet?.attackResistanceAgainstFleetRaces;
      if(fleetResistance && opponent && this.def(opponent).primaryType==="fleet" && fleetResistance.races.includes(this.race(opponent)??""))result+=fleetResistance.amount;
      const perOpponent=this.behavior(card)?.character?.attackResistPerOpponentMark;
      if(perOpponent && opponent)result+=perOpponent.amount*this.markTotal(opponent,perOpponent.mark);
      const toward=this.behavior(card)?.character?.attackResistMaxTensionTowardRace;
      if(toward)result+=Math.max(0,...activeFactions(this.state).filter(seat=>seat.race!==toward).map(seat=>this.state.tensions[tensionKey(seat.race,toward)]??2));
      const mark=this.behavior(card)?.fleet?.attackResistPerLeaderMark;
      if(mark)result+=Object.values(this.state.instances).filter(leader=>this.inPlay(leader) && !leader.neutralized && ledFleetIds(this.state,leader).includes(card.id)).reduce((sum,leader)=>sum+this.markTotal(leader,mark),0);
    }
    if(wasAttacked)for(const conflict of this.state.conflicts)result+=this.dangerousGameBonus(card,conflict);
    const participating=this.state.conflicts.some(conflict=>conflict.status!=="canceled" && this.conflictIsBabylon4(conflict) && conflict.commitments.some(c=>c.instanceId===card.id && (c.entryGeneration===undefined || c.entryGeneration===card.entryGeneration) && actionActive(this.state,c.cardActionId)));
    if(participating)for(const source of Object.values(this.state.instances)){
      if(source.attachedTo!==card.id || !this.inPlay(source) || this.hostTextBlanked(source) || !this.behavior(source)?.enhancement?.hostResistPerFactionCopyInBabylon4)continue;
      result+=Object.values(this.state.instances).filter(copy=>this.inPlay(copy) && this.def(copy).identityKey===this.def(source).identityKey && copy.attachedTo && this.state.instances[copy.attachedTo] && this.inPlay(this.state.instances[copy.attachedTo]) && this.state.instances[copy.attachedTo].controllerSeat===card.controllerSeat).length;
    }
    return result;
  }

  private ledFleetAttackDamageResist(fleet: CardInstance): number {
    if (this.def(fleet).primaryType !== "fleet") return 0;
    let total = 0;
    for (const leader of Object.values(this.state.instances)) {
      if (!ledFleetIds(this.state, leader).includes(fleet.id)) continue;
      if (leader.neutralized || (leader.zone !== "support" && leader.zone !== "innerCircle")) continue;
      if(this.hostTextBlanked(leader))continue;
      total += this.behavior(leader)?.character?.ledFleetAttackDamageResist ?? 0;
      const perMark=this.behavior(leader)?.character?.ledFleetResistPerMark;
      if(perMark)total+=this.markTotal(leader,perMark);
    }
    return total;
  }

  private monkAttackDamageResist(card: CardInstance, attackAbility?: AbilityName): number {
    if (this.def(card).primaryType !== "character") return 0;
    let total = 0;
    const activeConflictType = this.state.conflicts.find(
      (entry) => entry.status === "initiated" || entry.status === "resolved",
    )?.type;
    for (const source of Object.values(this.state.instances)) {
      if (source.neutralized || (source.zone !== "support" && source.zone !== "innerCircle")) continue;
      if (!this.hostTextBlanked(source) && hasCharacterTrait(card, this.def(card), "Senator",this.state,this.deps.catalog)) total += this.behavior(source)?.group?.senatorAttackDamageResist ?? 0;
      if (source.controllerSeat !== card.controllerSeat) continue;
      const aura =
        this.behavior(source)?.group?.controlledCharactersAttackDamageResist ??
        this.behavior(source)?.enhancement?.controlledCharactersAttackDamageResist;
      if (!aura) continue;
      if (aura.requireNoMark && this.markTotal(card, aura.requireNoMark) > 0) continue;
      if (aura.duringConflictType && aura.duringConflictType !== activeConflictType) continue;
      total += aura.amount;
    }
    void attackAbility;
    return total;
  }

  /** Forced Impairment: host text is blank while a blanking enhancement remains attached. */
  private hostTextBlanked(card: CardInstance): boolean {
    return cardTextBlanked(this.state, card, this.deps.catalog);
  }

  /** News of Defeat: a fleet of this seat was neutralized or left play while committed. */
  private factionLostFleetInConflict(seatId: string, conflict: ConflictState): boolean {
    return conflict.commitments.some((commitment) => {
      if (commitment.seatId !== seatId && commitment.sideSeat !== seatId) return false;
      const fleet = this.state.instances[commitment.instanceId];
      if (!fleet) return true;
      if (this.def(fleet).primaryType !== "fleet") return false;
      if (fleet.neutralized) return true;
      return fleet.zone !== "support" && fleet.zone !== "innerCircle";
    });
  }

  private groupAmbassadorMarks(card: CardInstance, mark: MarkName): number {
    if (faction(this.state, card.controllerSeat).ambassadorInstanceId !== card.id) return 0;
    return Object.values(this.state.instances).filter(source => this.inPlay(source) && source.controllerSeat === card.controllerSeat &&
      this.behavior(source)?.group?.ambassadorGrantsPrintedMarks && !this.hostTextBlanked(source)).reduce((sum, source) => sum + (this.def(source).printedMarks[mark] ?? 0), 0);
  }

  private visibleAppliedMarks(card: CardInstance): CardInstance["marks"] {
    const marks = { ...card.marks };
    for (const mark of ["strife", "shadow", "vorlon", "destiny", "doom", "conspiracy"] as const) {
      const amount = Object.values(this.state.instances).filter(source => source.attachedTo === card.id && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source)).reduce((sum, source) => sum + (this.behavior(source)?.enhancement?.hostMarks?.[mark] ?? 0), 0) + conditionalAttachedMarkTotal(this.state, card, mark, this.deps.catalog) + this.groupAmbassadorMarks(card, mark) + (card.temporaryMarkGrants ?? []).filter(grant => grant.mark === mark && grant.turn >= this.state.turn).reduce((sum, grant) => sum + grant.amount, 0);
      if (amount) marks[mark] = (marks[mark] ?? 0) + Math.max(0, amount - (card.purgedAttachedMarks?.[mark] ?? 0));
      const contextual = contextualMarkTotal(this.state, card, mark, source => !this.hostTextBlanked(source), this.deps.catalog);
      if (contextual) marks[mark] = (marks[mark] ?? 0) + contextual;
    }
    return marks;
  }

  private attachedMarkTotal(card: CardInstance, mark: MarkName, raw = false): number {
    let total = conditionalAttachedMarkTotal(this.state, card, mark, this.deps.catalog) + this.groupAmbassadorMarks(card, mark) + (card.temporaryMarkGrants ?? []).filter(grant => grant.mark === mark && grant.turn >= this.state.turn).reduce((sum, grant) => sum + grant.amount, 0);
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id || !this.inPlay(attached) || attached.neutralized) continue;
      if (this.behavior(attached)?.symbolicMarks) continue;
      if ((this.behavior(attached)?.enhancement?.hostGrantsPrintedMarks || this.behavior(attached)?.enhancement?.hostMarks) && this.hostTextBlanked(attached)) continue;
      total += (this.behavior(attached)?.enhancement?.hostMarks?.[mark] ?? 0) + (attached.marks[mark] ?? 0) + (this.behavior(attached)?.enhancement?.hostMarkWhileParticipatingUsing?.mark === mark ? 0 : (this.def(attached).printedMarks[mark] ?? 0));
      total += (attached.temporaryMarkGrants ?? []).filter(grant => grant.mark === mark && grant.turn >= this.state.turn).reduce((sum, grant) => sum + grant.amount, 0);
    }
    return raw ? total : Math.max(0, total - (card.purgedAttachedMarks?.[mark] ?? 0));
  }

  private reconcileAttachedMarkPurges(): void {
    for (const card of Object.values(this.state.instances)) {
      if (!card.purgedAttachedMarks) continue;
      for (const mark of Object.keys(card.purgedAttachedMarks) as MarkName[]) card.purgedAttachedMarks[mark] = Math.min(card.purgedAttachedMarks[mark] ?? 0, this.attachedMarkTotal(card, mark, true));
    }
  }

  private markTotal(card: CardInstance, mark: MarkName): number {
    return contextualMarkTotal(this.state, card, mark, source => !this.hostTextBlanked(source), this.deps.catalog) + (card.marks[mark] ?? 0) + (this.behavior(card)?.symbolicMarks || this.behavior(card)?.group?.entryCharacterMarks || this.behavior(card)?.group?.ambassadorGrantsPrintedMarks || this.behavior(card)?.enhancement?.hostMarkWhileParticipatingUsing?.mark === mark ? 0 : Math.max(0, (this.def(card).printedMarks[mark] ?? 0) - (card.purgedPrintedMarks?.[mark] ?? 0))) + this.attachedMarkTotal(card, mark);
  }

  /** Stored Babylon 5 influence plus continuous enhancement bonuses still in play. */
  private effectiveBabylonInfluence(): number {
    return effectiveBabylonInfluence(this.state, this.deps.catalog);
  }

  private promotionCost(seat: FactionState, card: CardInstance): number {
    const definition = this.def(card);
    const base = definition.printedCost ?? 0;
    const race = this.race(card);
    const racial = race && race !== "Neutral" && race !== seat.race ? base * 2 : base;
    let cost = racial + controlled(this.state, seat.seatId, "innerCircle").length;
    const ignoredTraits = new Set(controlled(this.state, seat.seatId).filter(source => this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source))
      .map(source => this.behavior(source)?.group?.promotionIgnoreInnerCircleTrait).filter((trait): trait is string => Boolean(trait)));
    for (const trait of ignoredTraits) {
      const hasTrait = (entry: CardInstance) => this.effectiveBoldTraits(entry).some(value => value.toLowerCase().includes(trait.toLowerCase()));
      if (hasTrait(card)) cost -= controlled(this.state, seat.seatId, "innerCircle").filter(other => other.id !== card.id && hasTrait(other)).length;
    }
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      const discount = this.behavior(attached)?.aftermath?.hostPromoteDiscount ?? 0;
      cost -= discount;
    }
    return Math.max(0, cost + this.factionCostDelta(seat, definition, true, this.race(card)));
  }

  private canPromote(seat: FactionState, card: CardInstance | undefined): boolean {
    if (!card || card.zone !== "support" || this.def(card).primaryType !== "character") return false;
    if (card.neutralized || card.rotated) return false;
    if (!this.hostTextBlanked(card) && this.behavior(card)?.character?.cannotPromote) return false;
    if (this.hostHasAftermathFlag(card, "hostCannotPromote")) return false;
    if (spendable(seat) < this.promotionCost(seat, card)) return false;
    return !!this.activeAgenda(seat)?.characterEntryWithoutRotation || this.legalSponsors(seat,"promote").length > 0;
  }

  private hostHasAftermathFlag(
    card: CardInstance,
    flag:
      | "hostCannotPromote"
      | "hostCannotAttack"
      | "hostCannotParticipateInControllerInitiated"
      | "hostCannotParticipate"
      | "hostLedFleetsCannotAttack"
      | "hostLedFleetsBlockedInControllerInitiated",
  ): boolean {
    for (const attached of Object.values(this.state.instances)) {
      if (attached.attachedTo !== card.id) continue;
      if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
      if (this.behavior(attached)?.aftermath?.[flag]) return true;
    }
    return false;
  }

  private canBuild(seat: FactionState): boolean {
    const limits = Object.values(this.state.instances).filter(source => this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && this.factionEnhancementTargets(source).includes(seat.seatId)).map(source => this.behavior(source)?.enhancement?.factionBuildLimit ?? 10);
    return seat.influenceRating < Math.min(10, ...limits) && spendable(seat) >= 3 && this.legalSponsors(seat,"build").length > 0;
  }

  private canHeal(card: CardInstance | undefined): boolean {
    if (!card) return false;
    if (card.neutralizedAtTurn === this.state.turn) return false;
    if (card.rotated) return false;
    if (card.cannotHealUntilTurn === this.state.turn) return false;
    const rotateCost = this.hostRotateInfluenceCost(card);
    if (rotateCost > 0 && spendable(faction(this.state, card.controllerSeat)) < rotateCost) return false;
    if (!card.neutralized && card.normalDamage > 0 && (card.zone === "innerCircle" || card.zone === "support") && this.def(card).primaryType === "character") return true;
    if (card.neutralized && card.zone === "innerCircle") return true;
    return false;
  }

  private repairInfluenceCost(card: CardInstance, amount: number): number {
    return this.activeHostEnhancements(card).some(effect => effect.hostRepairsWithoutInfluence) ? 0 : amount;
  }

  private canRepair(seat: FactionState, card: CardInstance): boolean {
    const type = this.def(card).primaryType;
    if (this.fleetRepairBlocked(card) || !this.canRotateCard(card, seat.seatId)) return false;
    if ((type !== "fleet" && type !== "location") || card.neutralized || card.rotated || card.normalDamage <= 0) {
      return false;
    }
    const repairCap = this.hostRepairMaxPerTurn(card);
    const amount = repairCap > 0 ? Math.min(Math.max(0, repairCap - (card.normalDamageRemovedThisTurn ?? 0)), card.normalDamage) : card.normalDamage;
    return amount > 0 && spendable(seat) >= this.repairInfluenceCost(card, amount);
  }

  /** R1 glossary You/Your / C49: conflict targets the player, race, faction, or a controlled card. */
  private conflictTargetsController(conflict: ConflictState, seatId: string): boolean {
    if (conflict.targetFactionSeat === seatId) return true;
    if (conflict.targetLocationId) {
      const location = this.state.instances[conflict.targetLocationId];
      if (location?.controllerSeat === seatId) return true;
    }
    if (conflict.targetCardId) {
      const target = this.state.instances[conflict.targetCardId];
      if (target && !target.uncontrolledGlobal && target.controllerSeat === seatId) return true;
    }
    return false;
  }

  private effectiveBoldTraits(card: CardInstance): string[] {
    return effectiveTraits(this.state, card, this.def(card), this.deps.catalog);
  }

  private participationTextAllows(card: CardInstance, conflict: ConflictState, joiningAsLeader=false): boolean {
    const participants = [card, ...Object.values(this.state.instances).filter((leader) => ledFleetIds(this.state, leader).includes(card.id) && !leader.neutralized)];
    if(participants.some(participant=>this.activeParticipationEffects().some(effect=>effect.kind==="block-entry" && effect.conflictId===conflict.id && effect.targetId===participant.id && effect.generation===participant.entryGeneration)))return false;
    const activeEntries=conflict.commitments.filter(entry=>{const member=this.state.instances[entry.instanceId];return member && this.inPlay(member) && (entry.entryGeneration===undefined || entry.entryGeneration===member.entryGeneration) && (entry.role!=="leader" || (entry.leadingFleetId ? ledFleetIds(this.state,member).includes(entry.leadingFleetId) : ledFleetIds(this.state,member).some(id=>conflict.commitments.some(other=>other.instanceId===id && other.role!=="leader")))) && actionActive(this.state,entry.cardActionId);});
    for(const source of Object.values(this.state.instances)){
      const cap=this.behavior(source)?.enhancement?.participantCapAtUnrest;
      if(!cap || !this.inPlay(source) || source.neutralized || this.hostTextBlanked(source))continue;
      const existing=new Set(activeEntries.map(entry=>entry.instanceId));
      for(const seatId of new Set(participants.map(participant=>participant.controllerSeat))){
        if(faction(this.state,seatId).unrest<cap.unrest)continue;
        const current=[...existing].filter(id=>this.state.instances[id].controllerSeat===seatId).length;
        const extra=participants.filter(participant=>participant.controllerSeat===seatId && !existing.has(participant.id)).length;
        if(current>=cap.cap || current+extra>cap.cap)return false;
      }
    }
    const gnebPresent=activeEntries.some(entry=>{const member=this.state.instances[entry.instanceId];return !this.hostTextBlanked(member) && this.behavior(member)?.character?.blockNarnFleetLeaders;});
    for(const participant of participants){
      if(!this.hostTextBlanked(participant) && this.behavior(participant)?.character?.blockNarnFleetLeaders && activeEntries.some(entry=>{
        const fleet=this.state.instances[entry.instanceId];
        return this.def(fleet).primaryType==="fleet" && entry.role!=="leader" && Object.values(this.state.instances).some(leader=>this.race(leader)==="Narn" && ledFleetIds(this.state,leader).includes(fleet.id));
      }))return false;
      const leader=joiningAsLeader || participant.id!==card.id;
      if(gnebPresent && leader && this.race(participant)==="Narn" && !activeEntries.some(entry=>entry.instanceId===participant.id && entry.role==="leader"))return false;
    }
    if (participants.some(participant => participant.participationGuards?.some(guard => guard.turn === this.state.turn && guard.generation === participant.entryGeneration) && this.state.participationHistory?.some(entry => entry.sourceId === participant.id && entry.generation === participant.entryGeneration && entry.turn === this.state.turn && entry.conflictId === conflict.id))) return false;
    if (this.activeConflictPolicies("exclude-neutral").some(effect => effect.conflictId === conflict.id) && participants.some(participant => !this.race(participant) || this.race(participant) === "Neutral")) return false;
    return participants.every((participant) => !this.behavior(participant)?.character?.participationRequiresOwnOrTargetedConflict ||
      this.hostTextBlanked(participant) || conflict.initiatorSeat === participant.controllerSeat || this.conflictTargetsController(conflict, participant.controllerSeat));
  }

  private canParticipate(card: CardInstance, conflict: ConflictState, role: "support" | "oppose", rotationPayer=card.controllerSeat): boolean {
    if (this.actionBanned(card,role) || !this.participationTextAllows(card, conflict) || !this.canRotateCard(card)) return false;
    if (card.zone !== "support" && card.zone !== "innerCircle") return false;
    if (!this.hostTextBlanked(card)) {
      if(this.behavior(card)?.character?.participationAvoidPsiCorps){
        const target=conflict.targetCardId?this.state.instances[conflict.targetCardId]:undefined;
        if(role==="oppose" && faction(this.state,conflict.initiatorSeat).psiCorps)return false;
        if(role==="support" && ((conflict.targetFactionSeat && faction(this.state,conflict.targetFactionSeat).psiCorps) || (target && (conflict.targetCardGeneration===undefined || target.entryGeneration===conflict.targetCardGeneration) && this.instancePsiCorps(target))))return false;
      }
      if (role === "support" && this.behavior(card)?.fleet?.cannotSupport) return false;
      if (role === "support" && this.state.shadowWar && this.behavior(card)?.fleet?.cannotSupportDuringShadowWar) return false;
      if (role === "support" && this.behavior(card)?.fleet?.cannotSupportOrAttackInfluenceLoss && this.conflictCanLoseInfluence(conflict,this.turnOrder()))return false;
      if (role === "support" && conflict.initiatorSeat === card.controllerSeat && this.behavior(card)?.character?.supportOwnConflictRequiresPriorCharacter &&
          !conflict.commitments.some((entry) => entry.instanceId !== card.id && this.state.instances[entry.instanceId] && this.def(this.state.instances[entry.instanceId]).primaryType === "character")) return false;
      if (this.behavior(card)?.fleet?.participationRequiresPriorFleetSameRole &&
          !conflict.commitments.some((entry) => entry.instanceId !== card.id && entry.role === role && this.state.instances[entry.instanceId] && (this.state.instances[entry.instanceId].zone === "support" || this.state.instances[entry.instanceId].zone === "innerCircle") && this.def(this.state.instances[entry.instanceId]).primaryType === "fleet")) return false;
    }
    if (card.rotated || card.neutralized || card.neutralizedAtTurn === this.state.turn) return false;
    if (conflict.status !== "initiated") return false;
    const rotateCost = this.hostRotateInfluenceCost(card);
    if (rotateCost > 0 && spendable(faction(this.state, rotationPayer)) < rotateCost) return false;
    if (this.hostHasAftermathFlag(card, "hostCannotParticipate")) return false;
    if (
      conflict.initiatorSeat === card.controllerSeat &&
      this.hostHasAftermathFlag(card, "hostCannotParticipateInControllerInitiated")
    ) {
      return false;
    }
    const definition = this.def(card);
    const conflictBehavior = getBehavior(conflict.behaviorId);
    if (conflictBehavior?.conflict?.participationRequireBoldTrait) {
      const need = conflictBehavior.conflict.participationRequireBoldTrait.toLowerCase();
      if (!this.effectiveBoldTraits(card).some((trait) => trait.toLowerCase().includes(need))) return false;
    }
    if (conflictBehavior?.conflict?.participationRequireActorRaceFleets) {
      if (definition.primaryType !== "fleet") return false;
      const initiatorRace = faction(this.state, conflict.initiatorSeat).race;
      if (definition.printedRace !== initiatorRace) return false;
    }
    const fleetBehavior = this.behavior(card)?.fleet;
    if (fleetBehavior?.homeDefenseOnly && !this.hostTextBlanked(card)) {
      const atWar = fleetBehavior.homeDefenseUnlessAtWar && this.atWar(card.controllerSeat);
      const lifted = this.activeHostEnhancements(card).some(effect => effect.liftHomeDefenseRestriction);
      if (!atWar && !lifted && !this.conflictTargetsController(conflict, card.controllerSeat)) return false;
    }
    if (definition.primaryType === "fleet" && this.warleaderReadyLockBlocks(card)) return false;
    if (definition.primaryType === "fleet" && conflict.initiatorSeat === card.controllerSeat) {
      const leader = Object.values(this.state.instances).find((entry) => ledFleetIds(this.state, entry).includes(card.id));
      if (leader && this.hostHasAftermathFlag(leader, "hostLedFleetsBlockedInControllerInitiated")) {
        return false;
      }
    }
    if (definition.primaryType === "character" && conflict.type === "military") {
      // Characters have no Military; they may join only via an alternate ability (C17 / half-Psi oppose).
      const alts = [
        ...conflict.alternateParticipationAbilities,
        ...(role === "oppose" ? this.oppositionAbilities(conflict) : []),
      ];
      const halfAs = !this.hostTextBlanked(card) ? this.behavior(card)?.character?.useHalfAbilityAs : undefined;
      const halfCoversMilitary = Boolean(halfAs?.as.includes("military"));
      if (!alts.some((ability) => ability !== "military") && !halfCoversMilitary && !this.conversionSources(card, "military").length &&
          !(role === "oppose" && !this.hostTextBlanked(card) && this.behavior(card)?.character?.opposingMilitaryWithPsi)) return false;
    }
    if (definition.primaryType === "location" && role === "support") return false;
    if (definition.primaryType === "location") {
      const locationBehavior = this.behavior(card)?.location;
      if (locationBehavior?.opposeControllerFactionOrCards) {
        if (!this.conflictTargetsController(conflict, card.controllerSeat)) return false;
      } else if (conflict.targetLocationId !== card.id) {
        return false;
      }
    }
    if (this.contextualParticipationOptions(card, conflict, role).length) return true;
    const chosen = this.participationAbility(card, conflict, role);
    if (!ABILITIES.includes(chosen.source) || !this.abilityUseAllowed(card, chosen.source, role, conflict, chosen.as)) return false;
    return currentAbility(this.state, card, definition, chosen.source, this.deps.catalog) > 0;
  }

  /** True conversion is distinct from non-standard conflict participation (C17). */
  private conversionSources(card: CardInstance, effective: AbilityName): AbilityName[] {
    const grants = (card.abilityConversions ?? []).filter(grant => grant.untilTurn >= this.state.turn && actionActive(this.state, grant.cardActionId));
    const inherent = this.hostTextBlanked(card) ? [] : this.behavior(card)?.character?.abilityConversions ?? [];
    return [...new Set([...grants, ...inherent].filter(grant => grant.as === effective).map(grant => grant.source))];
  }

  /** R2 p62:e6: permission to use another ability does not lift a source-ability prohibition. */
  private abilityUseAllowed(card: CardInstance, source: AbilityName, role: "attack" | "support" | "oppose", conflict?: ConflictState, effective: AbilityName = source): boolean {
    if(this.participationAbilityBanned(card,conflict,role,source,effective,true))return false;
    const restriction = this.hostTextBlanked(card) ? undefined : this.behavior(card)?.character?.abilityUseOnlyToOppose;
    return !restriction || (source !== restriction.ability && effective !== restriction.ability) || (role === "oppose" && conflict?.type === restriction.conflictType);
  }

  private combatConversion(card:CardInstance,opponent?:CardInstance):{source:AbilityName;as:AbilityName}|undefined {
    const spec=!this.hostTextBlanked(card)?this.behavior(card)?.character?.combatConversionAgainstTeep:undefined;
    return spec && opponent && this.def(opponent).primaryType==="character" && preDamageAbility(this.state,opponent,this.def(opponent),"psi",this.deps.catalog)>0 ? spec : undefined;
  }

  private abilityUseSources(card: CardInstance, effective: AbilityName, role: "attack" | "support" | "oppose" = "attack", conflict?: ConflictState, opponent?:CardInstance): AbilityName[] {
    const combat=role==="attack"?this.combatConversion(card,opponent):undefined;
    return [...new Set([effective, ...this.conversionSources(card, effective),...(combat?.as===effective?[combat.source]:[])])]
      .filter(source => this.abilityUseAllowed(card, source, role, conflict, effective) && currentAbility(this.state, card, this.def(card), source, this.deps.catalog) > 0);
  }

  private promptAbilityUse(actor: string, card: CardInstance, action: string, sources: AbilityName[], target?: CardInstance,selectedEffective?:AbilityName): void {
    this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public",
      prompt: "Choose the ability to use.", publicPrompt: this.name(actor) + " is choosing an ability.",
      options: sources.map(source => ({ id: source, label: source + " (" + currentAbility(this.state, card, this.def(card), source, this.deps.catalog) + ")" })),
      min: 1, max: 1, resume: { flow: "character-ability-use", mode: target ? "attack" : "participate", action, instanceId: card.id, generation: card.entryGeneration,
        targetId: target?.id, targetGeneration: target?.entryGeneration,selectedEffective } }));
  }

  private attachedParticipationAbilities(card: CardInstance, conflict: ConflictState): AbilityName[] {
    return Object.values(this.state.instances).flatMap(source => {
      const permission = this.behavior(source)?.aftermath?.hostParticipation;
      return permission && permission.conflictType === conflict.type && source.attachedTo === card.id && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) ? [permission.ability] : [];
    });
  }

  private oppositionAbilities(conflict:ConflictState):AbilityName[]{
    return [...new Set([...(conflict.alternateOppositionAbilities??[]),...(this.state.actionGrants??[]).filter(grant=>grant.kind==="oppositionAbility" && grant.targetId===conflict.id && grant.turn===this.state.turn && grant.ability && actionActive(this.state,grant.actionId)).map(grant=>grant.ability!)])];
  }

  private bodyguardHalfPsi(card:CardInstance,conflict:ConflictState,role:"support"|"oppose"):boolean {
    if(role!=="oppose" || !this.activeHostEnhancements(card).some(effect=>effect.halfPsiOppositionForCharacterTarget===conflict.type))return false;
    const target=conflict.targetCardId?this.state.instances[conflict.targetCardId]:undefined;
    return !!target && this.inPlay(target) && target.controllerSeat===card.controllerSeat && this.def(target).primaryType==="character" &&
      (conflict.targetCardGeneration===undefined || conflict.targetCardGeneration===target.entryGeneration) && currentAbility(this.state,card,this.def(card),"psi",this.deps.catalog)>0;
  }

  private contextualParticipationOptions(card: CardInstance, conflict: ConflictState, role: "support" | "oppose"): Array<{ source: AbilityName; as: AbilityName; half?: boolean }> {
    if(role==="support" && !this.hostTextBlanked(card) && this.behavior(card)?.fleet?.anyPlayerSupportLowerTension && conflictCanLowerTensions(conflict))return this.abilityUseAllowed(card,"military",role,conflict,"military")?[{source:"military",as:"military"}]:[];
    if(this.bodyguardHalfPsi(card,conflict,role)){
      const fallback=conflict.type as AbilityName;
      const options:Array<{source:AbilityName;as:AbilityName;half?:boolean}>=[];
      for(const source of [fallback,...conflict.alternateParticipationAbilities,...this.oppositionAbilities(conflict)])if(ABILITIES.includes(source) && currentAbility(this.state,card,this.def(card),source,this.deps.catalog)>0)options.push({source,as:source,...((conflict.halfAlternateOppositionAbilities??[]).includes(source)?{half:true}:{})});
      for(const source of this.conversionSources(card,fallback))if(currentAbility(this.state,card,this.def(card),source,this.deps.catalog)>0)options.push({source,as:fallback});
      options.push({source:"psi",as:fallback,half:true});
      return options.filter(option=>this.abilityUseAllowed(card,option.source,role,conflict,option.as)).filter((option,index,all)=>all.findIndex(other=>other.source===option.source && other.as===option.as && !!other.half===!!option.half)===index);
    }
    const attached = this.attachedParticipationAbilities(card,conflict);
    if (attached.length) {
      const fallback = conflict.type as AbilityName;
      const native = [fallback,...conflict.alternateParticipationAbilities,...(role === "oppose" ? this.oppositionAbilities(conflict) : []),...attached].filter(ability => ABILITIES.includes(ability) && currentAbility(this.state,card,this.def(card),ability,this.deps.catalog)>0).map(source=>({source,as:source}));
      const converted = this.conversionSources(card,fallback).filter(source=>currentAbility(this.state,card,this.def(card),source,this.deps.catalog)>0).map(source=>({source,as:fallback}));
      return [...native,...converted].filter(option=>this.abilityUseAllowed(card,option.source,role,conflict,option.as)).filter((option,index,all)=>all.findIndex(other=>other.source===option.source && other.as===option.as)===index);
    }
    if (role !== "oppose" || conflict.type !== "military" || this.hostTextBlanked(card) || !this.behavior(card)?.character?.opposingMilitaryWithPsi) return [];
    const options: Array<{ source: AbilityName; as: AbilityName; half?: boolean }> = [];
    if (currentAbility(this.state, card, this.def(card), "psi", this.deps.catalog) > 0) options.push({ source: "psi", as: "psi" });
    for (const source of [...conflict.alternateParticipationAbilities, ...this.oppositionAbilities(conflict)] as AbilityName[]) {
      if (!ABILITIES.includes(source) || source === "psi" || currentAbility(this.state, card, this.def(card), source, this.deps.catalog) <= 0) continue;
      options.push({ source, as: source, ...((conflict.halfAlternateOppositionAbilities ?? []).includes(source) ? { half: true } : {}) });
    }
    for (const source of this.conversionSources(card, "military")) if (currentAbility(this.state, card, this.def(card), source, this.deps.catalog) > 0) options.push({ source, as: "military" });
    return options.filter(option=>this.abilityUseAllowed(card,option.source,role,conflict,option.as)).filter((option, index) => options.findIndex(other => other.source === option.source && other.as === option.as && other.half === option.half) === index);
  }

  private participationAbility(
    card: CardInstance,
    conflict: ConflictState,
    role: "support" | "oppose" = "support",
  ): { source: AbilityName; as: AbilityName; half?: boolean } {
    const fallback = (["diplomacy", "intrigue", "psi", "military", "leadership"] as const).includes(conflict.type as AbilityName)
      ? (conflict.type as AbilityName)
      : "diplomacy";
    const available = (ability: AbilityName) => this.abilityUseAllowed(card, ability, role, conflict) && currentAbility(this.state, card, this.def(card), ability, this.deps.catalog) > 0;
    const requested = this.state.currentArgs.sourceAbility as AbilityName | undefined;
    if(this.bodyguardHalfPsi(card,conflict,role) && available("psi") && (requested==="psi" || !available(fallback)))return {source:"psi",as:fallback,half:true};
    const permission = this.attachedParticipationAbilities(card,conflict).find(ability => available(ability) && (requested === ability || !available(fallback)));
    if (permission) return {source:permission,as:permission};
    if (role === "oppose" && fallback === "military" && !this.hostTextBlanked(card) && this.behavior(card)?.character?.opposingMilitaryWithPsi &&
        (!requested || requested === "psi") && available("psi")) return { source: "psi", as: "psi" };
    const converted = this.conversionSources(card, fallback).find(source => (!requested || source === requested) && available(source) && this.abilityUseAllowed(card,source,role,conflict,fallback));
    if (converted && (requested === converted || !available(fallback))) return { source: converted, as: fallback };
    const fleetAlternate = this.fleetMilitaryParticipationPermission(card,conflict);
    if (fleetAlternate && (!requested || requested === "military")) return { source: "military", as: "military" };
    const asRequested = this.state.currentArgs.asAbility as AbilityName | undefined;
    const halfAs =
      !this.hostTextBlanked(card) ? this.behavior(card)?.character?.useHalfAbilityAs : undefined;
    const halfAsApplies = Boolean(halfAs && halfAs.as.includes(fallback));
    if (requested && ABILITIES.includes(requested)) {
      const oppositionAlts = this.oppositionAbilities(conflict);
      const allowed =
        requested === fallback ||
        conflict.alternateParticipationAbilities.includes(requested) ||
        (role === "oppose" && oppositionAlts.includes(requested)) ||
        (halfAsApplies && halfAs!.source === requested);
      if (allowed) {
        const half =
          (halfAsApplies && halfAs!.source === requested) ||
          (role === "oppose" && (conflict.halfAlternateOppositionAbilities ?? []).includes(requested));
        return {
          source: requested,
          as:
            halfAsApplies && halfAs!.source === requested
              ? fallback
              : asRequested && ABILITIES.includes(asRequested)
                ? asRequested
                : requested,
          ...(half ? { half: true } : {}),
        };
      }
    }
    if (available(fallback)) {
      return { source: fallback, as: fallback };
    }
    if (
      halfAsApplies &&
      available(halfAs!.source)
    ) {
      return { source: halfAs!.source, as: fallback, half: true };
    }
    const alternates = [
      ...conflict.alternateParticipationAbilities,
      ...(role === "oppose" ? this.oppositionAbilities(conflict) : []),
    ];
    for (const alternate of alternates) {
      if (available(alternate)) {
        const half =
          role === "oppose" && (conflict.halfAlternateOppositionAbilities ?? []).includes(alternate);
        return { source: alternate, as: alternate, ...(half ? { half: true } : {}) };
      }
    }
    return { source: fallback, as: fallback };
  }

  /** Warleader's Fleet: while ready, other Minbari fleets (except named exceptions) cannot participate. */
  private warleaderReadyLockBlocks(fleet: CardInstance): boolean {
    const definition = this.def(fleet);
    for (const other of controlled(this.state, fleet.controllerSeat)) {
      if (other.id === fleet.id) continue;
      if (other.rotated || other.neutralized) continue;
      if (other.zone !== "support" && other.zone !== "innerCircle") continue;
      const lock = this.behavior(other)?.fleet?.whileReadyBlocksOtherRacialFleets;
      if (!lock) continue;
      if (definition.printedRace !== lock.race) continue;
      if (lock.exceptNames.includes(definition.name)) continue;
      return true;
    }
    return false;
  }

  private hasCombatRestriction(card: CardInstance, kind: CombatRestriction): boolean {
    return (card.combatRestrictions ?? []).some(effect => effect.kind === kind && effect.generation === card.entryGeneration && effect.untilTurn >= this.state.turn);
  }

  private cannotDeclareAttack(card: CardInstance, conflict?: ConflictState): boolean {
    if (this.hasCombatRestriction(card, "no-attack")) return true;
    if(conflict && !this.hostTextBlanked(card) && this.behavior(card)?.fleet?.cannotSupportOrAttackInfluenceLoss && this.conflictCanLoseInfluence(conflict,this.turnOrder()))return true;
    if (conflict && !this.participationTextAllows(card, conflict)) return true;
    if (
      this.state.cannotAttackUntilTurn !== null &&
      this.state.turn <= this.state.cannotAttackUntilTurn
    ) {
      return true;
    }
    if (!this.hostTextBlanked(card) && (this.behavior(card)?.character?.cannotAttack || this.behavior(card)?.fleet?.cannotAttack)) return true;
    if (this.hostHasAftermathFlag(card, "hostCannotAttack")) return true;
    if (this.def(card).primaryType === "fleet") {
      const leader = Object.values(this.state.instances).find((entry) => ledFleetIds(this.state, entry).includes(card.id));
      if (leader && this.hostHasAftermathFlag(leader, "hostLedFleetsCannotAttack")) return true;
      if (
        leader &&
        conflict &&
        conflict.initiatorSeat === card.controllerSeat &&
        this.hostHasAftermathFlag(leader, "hostLedFleetsBlockedInControllerInitiated")
      ) {
        return true;
      }
    }
    return false;
  }

  private cannotBeAttacked(card: CardInstance, attacker?: CardInstance): boolean {
    if(attacker && !this.hostTextBlanked(attacker) && this.behavior(attacker)?.character?.cannotAttackPsiCorps && this.instancePsiCorps(card))return true;
    if (!this.hostTextBlanked(card)) {
      if (this.behavior(card)?.fleet?.cannotBeAttacked) return true;
      const trait = this.behavior(card)?.character?.onlyAttackedByTrait;
      if (trait && (!attacker || !hasCharacterTrait(attacker, this.def(attacker), trait, this.state, this.deps.catalog))) return true;
    }
    if (card.cannotBeAttackedUntilEot || this.hasCombatRestriction(card, "no-being-attacked")) return true;
    if (this.activeHostEnhancements(card).some(effect => effect.hostCannotBeAttackedExceptPsiParticipation) && !this.state.conflicts.some(conflict =>
      (conflict.status === "initiated" || conflict.status === "resolved") && conflict.type === "psi" && conflict.commitments.some(commitment => commitment.instanceId === card.id))) return true;
    return Boolean(this.behavior(card)?.character?.cannotBeAttacked);
  }

  private attackEffectiveAbilities(target: CardInstance, conflict: ConflictState): AbilityName[] {
    const entry = conflict.commitments.find(entry => entry.instanceId === target.id && entry.role !== "leader" && (entry.entryGeneration === undefined || entry.entryGeneration === target.entryGeneration));
    if (!entry) return [];
    if (conflict.type === "military" && entry.role === "oppose" && entry.sourceAbility === "psi" && entry.asAbility === "psi" &&
      !this.hostTextBlanked(target) && this.behavior(target)?.character?.opposingMilitaryWithPsi) return ["psi", "leadership"];
    return [entry.asAbility];
  }

  private retaliationAttackAbilities(attacker:CardInstance,target:CardInstance):AbilityName[] {
    const baseline=this.outsideAttackAbility(attacker,target);
    const grants=this.def(attacker).primaryType==="character" && this.def(target).primaryType==="character" ? (target.specialRetaliations??[]).filter(grant=>grant.generation===target.entryGeneration && (!grant.seat || grant.seat===attacker.controllerSeat)).map(grant=>grant.ability):[];
    return [...new Set([...(baseline?[baseline]:[]),...grants])].filter(ability=>this.abilityUseSources(attacker,ability,"attack",undefined,target).length>0);
  }

  private specialAttackSpec(attacker:CardInstance,granted=false) {
    const inherent=!this.hostTextBlanked(attacker)?this.behavior(attacker)?.character?.specialAttack:undefined;
    if(!granted && inherent)return inherent;
    const grant=attacker.grantedSpecialAttack;
    if(grant && grant.generation===attacker.entryGeneration && grant.untilTurn>=this.state.turn)return grant.spec;
  }

  private specialAttackAbilities(attacker:CardInstance,target:CardInstance,granted=false):AbilityName[] {
    if(this.def(attacker).primaryType!=="character" || this.def(target).primaryType!=="character")return [];
    const spec=this.specialAttackSpec(attacker,granted);
    if(!spec || (spec.targetRaces && !spec.targetRaces.includes(this.race(target)??"Neutral")) || (spec.targetMark && this.markTotal(target,spec.targetMark)<=0) ||
       (spec.targetTeep && preDamageAbility(this.state,target,this.def(target),"psi",this.deps.catalog)<=0))return [];
    if(spec.ability!=="target-highest")return [spec.ability];
    const abilities:AbilityName[]=["diplomacy","intrigue","leadership","psi","military"];
    const greatest=Math.max(...abilities.map(a=>currentAbility(this.state,target,this.def(target),a,this.deps.catalog)));
    return abilities.filter(a=>currentAbility(this.state,target,this.def(target),a,this.deps.catalog)===greatest);
  }

  private outsideAttackAbility(attacker:CardInstance,target:CardInstance,special=false,granted=false):AbilityName|undefined {
    const type=this.def(attacker).primaryType,targetType=this.def(target).primaryType;
    if(type==="character" && targetType==="character"){
      if(special){
        const abilities=this.specialAttackAbilities(attacker,target,granted);
        if(spendable(faction(this.state,attacker.controllerSeat))<(this.specialAttackSpec(attacker,granted)?.cost??0))return;
        return abilities.find(ability=>this.abilityUseSources(attacker,ability,"attack",undefined,target).length>0);
      }
      const permission=!this.hostTextBlanked(attacker)?this.behavior(attacker)?.character?.outsideAttackRace:undefined;
      if(permission && this.race(target)===permission.race && (!permission.requireTargetPositiveAbility || currentAbility(this.state,target,this.def(target),permission.ability,this.deps.catalog)>0))return permission.ability;
      return target.specialRetaliations?.find(grant=>grant.generation===target.entryGeneration && (!grant.seat || grant.seat===attacker.controllerSeat) && this.abilityUseSources(attacker,grant.ability).length>0)?.ability;
    }
    if(special)return;
    if(type!=="fleet" || targetType!=="fleet" || this.blockedMilitary(attacker.controllerSeat,target.controllerSeat))return;
    const owner=faction(this.state,attacker.controllerSeat),targetOwner=faction(this.state,target.controllerSeat),targetRace=this.race(target),attackerRace=this.race(attacker);
    if(this.activeTurnRules("open-season").length && this.racesAtWar(attackerRace,targetRace))return "military";
    const threshold=!this.hostTextBlanked(attacker)?this.behavior(attacker)?.fleet?.outsideAttackAtTension:undefined;
    if(threshold!==undefined && targetRace && targetRace!==owner.race && this.state.tensions[tensionKey(owner.race,targetRace)]===threshold)return "military";
    const reciprocal=!this.hostTextBlanked(target)?this.behavior(target)?.fleet?.outsideAttackAtTension:undefined;
    if(reciprocal!==undefined && attackerRace && attackerRace!==targetOwner.race && this.state.tensions[tensionKey(targetOwner.race,attackerRace)]===reciprocal)return "military";
    if(Object.values(this.state.instances).some(leader=>this.inPlay(leader) && !leader.neutralized && !this.hostTextBlanked(leader) && this.behavior(leader)?.character?.ledFleetsMayBeAttackedOutsideConflict && ledFleetIds(this.state,leader).includes(target.id)))return "military";
  }

  private racesAtWar(first:string|null,second:string|null):boolean {
    if(!first || !second)return false;
    const seats=activeFactions(this.state);
    return this.state.relations.some(relation=>{
      if(relation.kind!=="war")return false;
      const parties=seats.filter(seat=>relation.parties.includes(seat.seatId));
      return parties.some(left=>left.race===first && parties.some(right=>right.seatId!==left.seatId && right.race===second));
    });
  }

  private outsideAttackTargets(attacker: CardInstance,special=false,granted=false): CardInstance[] {
    if(!this.inPlay(attacker) || attacker.rotated || attacker.neutralized || attacker.neutralizedAtTurn===this.state.turn || this.actionBanned(attacker,"attack") || this.cannotDeclareAttack(attacker))return [];
    return Object.values(this.state.instances).filter(target=>{
      if(!this.inPlay(target) || target.controllerSeat===attacker.controllerSeat || target.neutralized || this.cannotBeAttacked(target,attacker))return false;
      if(this.hasCombatRestriction(target,"no-large-fleet-attackers") && this.def(attacker).primaryType==="fleet" && (this.def(attacker).printedAbilities.military??0)>=5)return false;
      if(!this.hostTextBlanked(target) && this.behavior(target)?.character?.cannotBeAttackedByDoomCharacters && this.def(attacker).primaryType==="character" && this.markTotal(attacker,"doom")>0)return false;
      const restricted=!this.hostTextBlanked(attacker)?this.behavior(attacker)?.character?.cannotAttackMundaneRace:undefined;
      if(restricted && this.race(target)===restricted && this.def(target).primaryType==="character" && preDamageAbility(this.state,target,this.def(target),"psi",this.deps.catalog)<=0)return false;
      const ability=this.outsideAttackAbility(attacker,target,special,granted);
      return ability!==undefined && this.abilityUseSources(attacker,ability,"attack",undefined,target).length>0;
    });
  }

  private attackTargets(attacker: CardInstance, conflict: ConflictState): CardInstance[] {
    if (attacker.zone !== "support" && attacker.zone !== "innerCircle") return [];
    if (attacker.rotated || attacker.neutralized || attacker.neutralizedAtTurn === this.state.turn) return [];
    if (this.cannotDeclareAttack(attacker, conflict)) return [];
    if (conflict.status !== "initiated") return [];
    return conflict.commitments
      .filter((commitment) => commitment.role !== "leader" && commitment.seatId !== attacker.controllerSeat)
      .filter(commitment => commitment.entryGeneration === undefined || this.state.instances[commitment.instanceId]?.entryGeneration === commitment.entryGeneration)
      .map((commitment) => this.state.instances[commitment.instanceId])
      .filter((target) => target && (target.zone === "support" || target.zone === "innerCircle") && !target.neutralized && target.controllerSeat !== attacker.controllerSeat)
      .filter((target) => !this.cannotBeAttacked(target, attacker))
      .filter(target => !(this.activeHostEnhancements(attacker).some(effect => effect.hostCannotAttackOwnRaceInConflict) && this.def(target).primaryType === "character" && this.race(target) && this.race(target) !== "Neutral" && this.race(target) === this.race(attacker)))
      .filter((target) => {
        if (!this.hostTextBlanked(target) && this.behavior(target)?.character?.cannotBeAttackedByDoomCharacters && this.def(attacker).primaryType === "character" && this.markTotal(attacker, "doom") > 0) return false;
        if (this.hasCombatRestriction(target, "no-large-fleet-attackers") && this.def(attacker).primaryType === "fleet" && (this.def(attacker).printedAbilities.military ?? 0) >= 5) return false;

        const restrictedRace = this.behavior(attacker)?.character?.cannotAttackMundaneRace;
        if (!restrictedRace || this.hostTextBlanked(attacker) || this.def(target).primaryType !== "character" || this.race(target) !== restrictedRace) return true;
        // R1 Teep / Mundane: judge possession of Psi when fully healed, not its damage-reduced value.
        return preDamageAbility(this.state, target, this.def(target), "psi", this.deps.catalog) > 0;
      })
      .filter((target) => {
        return this.attackEffectiveAbilities(target, conflict).some(ability => this.abilityUseSources(attacker, ability,"attack",undefined,target).length > 0);
      });
  }

  private participantFleets(conflict: ConflictState): CardInstance[] {
    const ids = new Set(
      conflict.commitments
        .filter((commitment) => commitment.role === "support" || commitment.role === "oppose" || commitment.role === "attack")
        .map((commitment) => commitment.instanceId),
    );
    return [...ids]
      .map((id) => this.state.instances[id])
      .filter((card): card is CardInstance => Boolean(card) && this.def(card).primaryType === "fleet");
  }

  private aftermathTargets(...args: Parameters<Engine["unprotectedAftermathTargets"]>): string[] {
    const [actor, conflict, , , effect] = args;
    return this.unprotectedAftermathTargets(...args).filter(id => {
      if (this.aftermathProtected(this.targetSeat([id], actor))) return false;
      const host = this.state.instances[id];
      if (!effect || !host) return true;
      if (effect.requireTargetTraitsAny && !effect.requireTargetTraitsAny.some(trait => this.effectiveBoldTraits(host).some(text => text.toLowerCase().includes(trait.toLowerCase())))) return false;
      if (effect.requireTargetOwnController && host.controllerSeat !== actor) return false;
      if (effect.immediatePerTarget && this.state.aftermathPlays.some(play => play.conflictId === conflict.id && play.targets.includes(id) && this.deps.catalog.get(play.definitionId)?.behaviorRefsByRuleset[this.state.manifest.rulesetId] && getBehavior(this.deps.catalog.get(play.definitionId)!.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.aftermath === effect)) return false;
      if ((effect.requireTargetDestiny || effect.requireTargetAmbassador || effect.requireLedParticipantFleet || effect.requireMatchingSupportedTraits || effect.ops.some(op => op.op === "promoteReversibly")) && !this.inPlay(host)) return false;
      if (effect.requireTargetSupportingRow && host.zone !== "support") return false;
      if (effect.requireTargetAmbassador && faction(this.state, actor).ambassadorInstanceId !== id) return false;
      if (effect.requireTargetDestiny && this.markTotal(host, "destiny") < effect.requireTargetDestiny) return false;
      if (effect.chooseAbilityPerSupportingFaction && !ABILITIES.some(ability => currentAbility(this.state, host, this.def(host), ability, this.deps.catalog) > 0)) return false;
      if (effect.requireLedParticipantFleet && this.ledParticipantCommitments(host, conflict).length === 0) return false;
      if (effect.ops.some(op => op.op === "promoteReversibly") && ((!this.hostTextBlanked(host) && this.behavior(host)?.character?.cannotPromote) || this.hostHasAftermathFlag(host, "hostCannotPromote"))) return false;
      if (effect.requireMatchingSupportedTraits) {
        const traits = conflict.initiatingCardTraits ?? (conflict.cardInstanceId ? this.effectiveBoldTraits(this.state.instances[conflict.cardInstanceId]) : []);
        if (!effect.requireMatchingSupportedTraits.some(trait => traits.some(t => t.toLowerCase().includes(trait.toLowerCase())) && this.effectiveBoldTraits(host).some(t => t.toLowerCase().includes(trait.toLowerCase())))) return false;
      }
      if (effect.uniquePerHost && Object.values(this.state.instances).some(source => source.attachedTo === id && this.inPlay(source) && this.behavior(source)?.aftermath === effect)) return false;
      return true;
    });
  }

  private ledParticipantCommitments(host: CardInstance, conflict: ConflictState) {
    const fleets = new Set(conflict.commitments.filter(entry => entry.instanceId === host.id && entry.role === "leader" && (entry.entryGeneration === undefined || entry.entryGeneration === host.entryGeneration)).map(entry => entry.leadingFleetId));
    return conflict.commitments.filter(entry => fleets.has(entry.instanceId) && entry.role !== "leader");
  }

  private unprotectedAftermathTargets(
    actor: string,
    conflict: ConflictState,
    target: NonNullable<AftermathBehavior["target"]>,
    requireBoldTrait?: string,
    aftermath?: AftermathBehavior,
  ): string[] {
    if (target === "initiator-agenda") return controlled(this.state,conflict.initiatorSeat,"agenda").map(card=>card.id);
    if (target === "none") return [];
    if (aftermath?.requireAssistedParticipatingAmbassador) return Object.values(this.state.instances).filter(card => this.dedicatedAssistantTarget(card, conflict) && (!aftermath.uniquePerHost || !Object.values(this.state.instances).some(source => source.attachedTo === card.id && this.inPlay(source) && this.behavior(source)?.aftermath === aftermath))).map(card => card.id);
    if (aftermath?.targetAllControlledCharacters) return controlled(this.state, actor).filter(card => this.inPlay(card) && this.def(card).primaryType === "character" && (!aftermath.requireTargetSupportingRow || card.zone === "support") && (!aftermath.forbidTargetNeutralized || !card.neutralized) && (this.hostTextBlanked(card) || !this.behavior(card)?.character?.cannotPromote) && !this.hostHasAftermathFlag(card, "hostCannotPromote") && (!aftermath.requireTitleWords || aftermath.requireTitleWords.some(word => this.def(card).name.split(/[^a-z]+/i).some(part => part.toLowerCase() === word.toLowerCase())))).map(card => card.id);
    if (target === "any-ambassador") {
      return activeFactions(this.state)
        .map((entry) => (entry.ambassadorInstanceId ? this.state.instances[entry.ambassadorInstanceId] : undefined))
        .filter((card): card is CardInstance => Boolean(card) && (card.zone === "support" || card.zone === "innerCircle"))
        .filter((card) => {
          if (aftermath?.requireTargetFactionUnrest) {
            const unrest = faction(this.state, card.controllerSeat).unrest;
            if (unrest < aftermath.requireTargetFactionUnrest.min || unrest > aftermath.requireTargetFactionUnrest.max) {
              return false;
            }
          }
          if (aftermath?.requireTargetHomeFactionAmbassador) {
            const seatRace = faction(this.state, card.controllerSeat).race;
            if (!this.race(card) || this.race(card) !== seatRace) return false;
          }
          return true;
        })
        .map((card) => card.id);
    }
    if (target === "any-inner-circle") {
      return Object.values(this.state.instances)
        .filter((card) => {
          if (card.zone !== "innerCircle") return false;
          if (this.def(card).primaryType !== "character") return false;
          if (aftermath?.requireNotAmbassador) {
            const ambId = faction(this.state, card.controllerSeat).ambassadorInstanceId;
            if (card.id === ambId) return false;
          }
          if (aftermath?.requireTargetOtherRaceThanFaction) {
            const seatRace = faction(this.state, card.controllerSeat).race;
            if (!this.race(card) || this.race(card) === seatRace) return false;
          }
          return true;
        })
        .map((card) => card.id);
    }
    if (target === "initiator-faction") return [`seat:${conflict.initiatorSeat}`];
    if (target === "aftermath-on-controlled") {
      return Object.values(this.state.instances)
        .filter((card) => {
          if (card.zone !== "support" && card.zone !== "innerCircle") return false;
          if (this.def(card).primaryType !== "aftermath") return false;
          if (!card.attachedTo) return false;
          const host = this.state.instances[card.attachedTo];
          return Boolean(host && host.controllerSeat === actor);
        })
        .map((card) => card.id);
    }
    if (target === "aftermath-on-other") {
      return Object.values(this.state.instances)
        .filter((card) => {
          if (card.zone !== "support" && card.zone !== "innerCircle") return false;
          if (this.def(card).primaryType !== "aftermath") return false;
          if (!card.attachedTo) return false;
          const host = this.state.instances[card.attachedTo];
          return Boolean(host && host.controllerSeat !== actor);
        })
        .map((card) => card.id);
    }
    if (target === "any-participant") {
      const seen = new Set<string>();
      const ids: string[] = [];
      for (const commitment of conflict.commitments) {
        if ((commitment.role === "leader" && !aftermath?.allowParticipantLeaders) || seen.has(commitment.instanceId)) continue;
        seen.add(commitment.instanceId);
        const card = this.state.instances[commitment.instanceId];
        if (!card || !this.inPlay(card) || !(aftermath?.participantTypes ?? ["character"]).includes(this.def(card).primaryType) || (aftermath?.validateTargetEntries && commitment.entryGeneration !== undefined && card.entryGeneration !== commitment.entryGeneration)) continue;
        if (aftermath?.uniquePerHost && Object.values(this.state.instances).some(source => source.attachedTo === card.id && this.inPlay(source) && this.behavior(source)?.aftermath === aftermath)) continue;
        if (aftermath?.requireTargetInitiatorFaction && card.controllerSeat !== conflict.initiatorSeat) continue;
        if (aftermath?.requireTargetSupporting && commitment.role !== "support") continue;
        if (aftermath?.requireTargetNeutralized && !card.neutralized) continue;
        if (aftermath?.requireTargetInnerCircle && card.zone !== "innerCircle") continue;
        if (aftermath?.requireTargetOwnController && card.controllerSeat !== actor) continue;
        if (aftermath?.requireTargetOtherController && card.controllerSeat === actor) continue;
        if (aftermath?.requireTargetDamaged && card.normalDamage + card.severeDamage <= 0) continue;
        if (aftermath?.requireNotAmbassador) {
          const ambId = faction(this.state, card.controllerSeat).ambassadorInstanceId;
          if (card.id === ambId) continue;
        }
        if (aftermath?.requireTargetMark && this.markTotal(card, aftermath.requireTargetMark) <= 0) continue;
        if (aftermath?.requireTargetMarksAmong) {
          let total = 0;
          for (const mark of aftermath.requireTargetMarksAmong.marks) {
            total += this.markTotal(card, mark);
          }
          if (total < aftermath.requireTargetMarksAmong.amount) continue;
        }
        if (aftermath?.requireTargetPrintedRace && this.race(card) !== aftermath.requireTargetPrintedRace) {
          continue;
        }
        if (aftermath?.requireTargetMundane && (this.def(card).printedAbilities.psi ?? 0) > 0) continue;
        if (aftermath?.requireTargetLedAttackingFleet) {
          const attackingFleetIds = new Set(
            conflict.commitments.filter((entry) => entry.role === "attack").map((entry) => entry.instanceId),
          );
          if (!ledFleetIds(this.state, card).some(id => attackingFleetIds.has(id))) continue;
        }
        if (aftermath?.ops.some((op) => op.op === "swapAbilitiesFocusEfforts")) {
          const hasReducible = ABILITIES.some(
            (ability) => currentAbility(this.state, card, this.def(card), ability, this.deps.catalog) >= 2,
          );
          if (!hasReducible) continue;
        }
        if (aftermath?.requireTargetPrintedPsi && (this.def(card).printedAbilities.psi ?? 0) <= 0) continue;
        if (aftermath?.requireAbilityUsed) {
          const used = commitment.asAbility ?? commitment.sourceAbility;
          if (used !== aftermath.requireAbilityUsed) continue;
        }
        if (requireBoldTrait) {
          const traits = this.def(card).boldTraits.join(" ");
          if (!traits.toLowerCase().includes(requireBoldTrait.toLowerCase())) continue;
        }
        if (aftermath?.ops.some((op) => op.op === "purgeChosenMarkFromTarget")) {
          const hasMark = (["conspiracy", "destiny", "doom", "strife", "shadow", "vorlon"] as const).some(
            (mark) => this.markTotal(card, mark) > 0,
          );
          if (!hasMark) continue;
        }
        if (
          aftermath?.ops.some(
            (op) =>
              (op.op === "printedAllAbilitiesPerTargetMarks" || op.op === "purgeAllMarksFromTarget") &&
              op.mark === "doom",
          )
        ) {
          if (this.markTotal(card, "doom") <= 0) continue;
        }
        ids.push(card.id);
      }
      return ids;
    }
    if (target === "any-faction") {
      return activeFactions(this.state).map((entry) => `seat:${entry.seatId}`);
    }
    if (target === "other-faction") {
      return activeFactions(this.state)
        .filter((entry) => {
          if (entry.seatId === actor) return false;
          if (aftermath?.requireTargetFactionUnrest) {
            if (
              entry.unrest < aftermath.requireTargetFactionUnrest.min ||
              entry.unrest > aftermath.requireTargetFactionUnrest.max
            ) {
              return false;
            }
          }
          if (aftermath?.requireTargetNonMajorAgenda) {
            const agenda = controlled(this.state, entry.seatId, "agenda")[0];
            if (!agenda || this.behavior(agenda)?.agenda?.major) return false;
          }
          if (aftermath?.requireTargetLostFleetInConflict && !this.factionLostFleetInConflict(entry.seatId, conflict)) {
            return false;
          }
          return true;
        })
        .map((entry) => `seat:${entry.seatId}`);
    }
    if (target === "own-supporting-with-mark") {
      const mark = aftermath?.requireTargetMark;
      if (!mark) return [];
      return conflict.commitments
        .filter((commitment) => commitment.seatId === actor && commitment.role === "support")
        .map((commitment) => this.state.instances[commitment.instanceId])
        .filter((card): card is CardInstance => Boolean(card))
        .filter((card) => this.def(card).primaryType === "character")
        .filter((card) => (card.marks[mark] ?? 0) > 0)
        .map((card) => card.id);
    }
    if (target === "own-ambassador") {
      const ambassador = this.ambassadorCard(faction(this.state, actor));
      return ambassador ? [ambassador.id] : [];
    }
    if (target === "damaged-fleet") {
      const fleets = conflict.commitments
        .map((commitment) => this.state.instances[commitment.instanceId])
        .filter((card): card is CardInstance => Boolean(card))
        .filter((card) => this.def(card).primaryType === "fleet" && card.normalDamage + card.severeDamage > 0);
      const ids = [...new Set(fleets.map((card) => card.id))];
      return aftermath?.remainsInPlay ? ids : ids.slice(0, 1);
    }
    if (target === "participant-fleet") {
      const actorRace = faction(this.state, actor).race;
      const fleets = this.participantFleets(conflict).filter((fleet) => {
        if (!this.inPlay(fleet)) return false;
        if (aftermath?.requireTargetSupportedElderConflict && !this.state.conflicts.some(c => (c.status === "initiated" || c.status === "resolved") && ["shadow", "vorlon"].includes(getBehavior(c.behaviorId)?.conflict?.requireFactionMarks?.mark ?? "") && (c.commitments.some(entry => entry.instanceId === fleet.id && entry.role === "support" && (entry.entryGeneration === undefined || entry.entryGeneration === fleet.entryGeneration)) || c.fleetSupportEntries?.some(entry => entry.id === fleet.id && entry.generation === fleet.entryGeneration)))) return false;
        if (aftermath?.requireTargetOtherController && fleet.controllerSeat === actor) return false;
        if (aftermath?.requireTargetRaceMatchActor && this.race(fleet) !== actorRace) return false;
        if (aftermath?.requireTargetMilitaryExact !== undefined) {
          const military = currentAbility(this.state, fleet, this.def(fleet), "military", this.deps.catalog);
          if (military !== aftermath.requireTargetMilitaryExact) return false;
        }
        if (aftermath?.requireTargetNeutralized && !fleet.neutralized) return false;
        if (aftermath?.requireTargetDamageAtLeastHalfMilitary) {
          const base = this.def(fleet).printedAbilities.military ?? 0;
          const damage = fleet.normalDamage + fleet.severeDamage;
          if (base <= 0 || damage * 2 < base) return false;
        }
        return true;
      });
      const ids = fleets.map((card) => card.id);
      if (
        aftermath?.requireTargetNeutralized ||
        aftermath?.requireTargetDamageAtLeastHalfMilitary ||
        aftermath?.ops.some((op) => op.op === "rescueNeutralizedFleetLeader" || op.op === "discardTarget")
      ) {
        return ids;
      }
      return ids.slice(0, 1);
    }
    if (target === "participant") {
      const mine = conflict.commitments
        .filter((commitment) => commitment.seatId === actor && commitment.role !== "leader")
        .filter((commitment) => {
          const card = this.state.instances[commitment.instanceId];
          if (!card || this.def(card).primaryType !== "character") return false;
          if (requireBoldTrait) {
            const traits = this.def(card).boldTraits.join(" ");
            if (!traits.toLowerCase().includes(requireBoldTrait.toLowerCase())) return false;
          }
          if (aftermath?.requireAbilityUsedNotHighest) {
            const used = commitment.asAbility ?? commitment.sourceAbility;
            const usedVal = currentAbility(this.state, card, this.def(card), used, this.deps.catalog);
            const highest = Math.max(
              ...ABILITIES.map((ability) =>
                currentAbility(this.state, card, this.def(card), ability, this.deps.catalog),
              ),
            );
            if (usedVal >= highest) return false;
          }
          return true;
        })
        .map((commitment) => commitment.instanceId);
      return mine.slice(0, 1);
    }
    if (target === "character" && aftermath?.requireTargetInLocationVictimFaction) {
      const victimSeats = this.locationVictimSeats(conflict);
      return Object.values(this.state.instances)
        .filter((card) => {
          if (card.zone !== "support" && card.zone !== "innerCircle") return false;
          if (this.def(card).primaryType !== "character") return false;
          return victimSeats.has(card.controllerSeat);
        })
        .map((card) => card.id);
    }
    // character: prefer own ambassador (D02 faction default), else any controlled character
    const ambassador = this.ambassadorCard(faction(this.state, actor));
    if (ambassador) return [ambassador.id];
    return this.targetsFor(actor, "controlled-character").slice(0, 1).map((card) => card.id);
  }

  /** Babylon 4 Conflict cycle: the named card or any printing whose text labels itself as such. */
  private conflictIsBabylon4(conflict: ConflictState): boolean {
    if (conflict.behaviorId === "conflict.babylon-4") return true;
    const card = conflict.cardInstanceId ? this.state.instances[conflict.cardInstanceId] : undefined;
    if (!card) return false;
    const definition = this.def(card);
    if (definition.name.toLowerCase() === "babylon 4") return true;
    const text = (
      definition.effectiveTextByRuleset[this.state.manifest.rulesetId] ??
      definition.printedText ??
      ""
    ).toLowerCase();
    return text.includes("babylon 4 conflict");
  }

  /** Seats that lost a captured location or controlled a location neutralized this conflict. */
  private locationVictimSeats(conflict: ConflictState): Set<string> {
    const seats = new Set<string>();
    for (const id of conflict.locationsCapturedIds) {
      const location = this.state.instances[id];
      if (location?.capturedFromSeat) seats.add(location.capturedFromSeat);
    }
    for (const id of conflict.locationsNeutralizedIds) {
      const location = this.state.instances[id];
      if (location) seats.add(location.controllerSeat);
    }
    return seats;
  }

  /** Total support/attack contribution from one seat toward a conflict. */
  private factionConflictSupport(conflict: ConflictState, seatId: string): number {
    let total = 0;
    for (const commitment of conflict.commitments) {
      if (commitment.seatId !== seatId) continue;
      if (commitment.role !== "support" && commitment.role !== "attack") continue;
      total += this.contribution(commitment, conflict);
    }
    return total;
  }

  private attackMarkChoices(actor:string, conflict:ConflictState, spec:NonNullable<AftermathBehavior["attackMark"]>):Array<{id:string;label:string;generation?:number;targetId?:string}> {
    if(spec==="opposing-player")return [...new Set(conflict.commitments.filter(c=>c.role==="oppose" && this.state.instances[c.instanceId] && this.def(this.state.instances[c.instanceId]).primaryType==="character").map(c=>c.seatId))].map(id=>({id:`seat:${id}`,label:this.name(id)}));
    return [...new Map((conflict.attackNeutralizations??[]).filter(e=>e.seatId===actor && e.attackerSeat!==actor && this.state.instances[e.attackerId]).map(e=>[`${e.attackerId}:${e.attackerGeneration}`,{id:`entry:${e.attackerId}:${e.attackerGeneration}`,targetId:e.attackerId,generation:e.attackerGeneration,label:this.def(this.state.instances[e.attackerId]).name}])).values()];
  }

  private aftermathLegal(seatId: string, card: CardInstance | undefined, conflict: ConflictState): boolean {
    if (!card || card.zone !== "hand" || card.ownerSeat !== seatId) return false;
    const behavior = this.behavior(card)?.aftermath;
    if (!behavior || conflict.status === "canceled" || conflict.won === null) return false;
    if (behavior.attackMark && !this.attackMarkChoices(seatId,conflict,behavior.attackMark).length) return false;
    if(behavior.failedMarginAtLeast!==undefined && (conflict.won!==false || (conflict.multiSide ? Math.max(0,...Object.entries(conflict.sides).filter(([seat])=>seat!==conflict.initiatorSeat).map(([,strength])=>strength)) : conflict.opposition)-conflict.support<behavior.failedMarginAtLeast))return false;
    if (this.aftermathProtected(seatId) && (!behavior.target || behavior.target === "none") && !behavior.ops.some(op => op.op === "offerDiscardedConflict")) return false;
    if (behavior.target && behavior.target !== "none" && this.aftermathTargets(seatId, conflict, behavior.target, behavior.requireBoldTrait, behavior).length === 0) return false;
    if (this.def(card).identityClass === "unique" && !this.identityAllows(this.def(card))) return false;
    if (this.def(card).identityClass === "limited" && !this.identityAllows(this.def(card))) return false;
    if (behavior.factionAftermath && Object.values(this.state.instances).some(other => this.inPlay(other) && this.factionEnhancementTargets(other).includes(seatId) && this.def(other).identityKey === this.def(card).identityKey)) return false;
    if (behavior.requireConflictTraitsAny && !behavior.requireConflictTraitsAny.some(trait => (conflict.initiatingCardTraits ?? (conflict.cardInstanceId && this.state.instances[conflict.cardInstanceId] ? this.effectiveBoldTraits(this.state.instances[conflict.cardInstanceId]) : [])).some(text => text.toLowerCase().includes(trait.toLowerCase())))) return false;
    if (behavior.requireOpposingCharacterNeutralized && !(conflict.neutralizedCharacterEntries ?? []).some(neutralized => conflict.commitments.some(entry => entry.instanceId === neutralized.id && entry.role === "oppose" && (entry.entryGeneration === undefined || entry.entryGeneration === neutralized.generation)))) return false;
    if (behavior.requireOpposable && conflict.multiSide) return false;
    if (behavior.requireBabylon4Conflict && !this.conflictIsBabylon4(conflict)) return false;
    if (behavior.requireShadowWarAndNoElderMarks && (!this.state.shadowWar || this.factionMarkTotal(faction(this.state, seatId), "shadow") > 0 || this.factionMarkTotal(faction(this.state, seatId), "vorlon") > 0)) return false;
    if (behavior.requireOwnMultipleNeutralizedInConflict && !(conflict.neutralizedCharacterEntries ?? []).some(entry => entry.seatId === seatId && entry.multiple)) return false;
    if (spendable(faction(this.state, seatId)) < this.shadowCardSurcharge(faction(this.state, seatId), this.def(card))) return false;
    const ignoreOutcome = this.state.phase === "resolution" && this.activeTurnRules("ignore-aftermath-outcome").length > 0;
    if (behavior.useSelectedFilter) {
      if (!conflict.selectedFilter) return false;
      if (conflict.selectedFilter.type !== conflict.type && conflict.selectedFilter.type !== "diplomacy") {
        // Selected type must match the filter, not automatically the conflict's original type.
      }
      if (conflict.type !== conflict.selectedFilter.type || (!ignoreOutcome && conflict.won !== conflict.selectedFilter.won)) return false;
    }
    if (!ignoreOutcome && behavior.needsWon !== null && conflict.won !== behavior.needsWon && !behavior.useSelectedFilter) return false;
    if (
      !behavior.useSelectedFilter &&
      behavior.needsWon === true &&
      conflict.initiatorSeat !== seatId &&
      !behavior.anyPlayerMayPlay &&
      !behavior.needsParticipant &&
      !behavior.requireInitiatorGainedInfluenceFromConflict
    ) {
      return false;
    }
    if (behavior.needsParticipant && !behavior.anyPlayerMayPlay) {
      const mine = conflict.commitments.filter((commitment) => commitment.seatId === seatId);
      if (mine.length === 0) return false;
      if (behavior.needsSupported && !mine.some((commitment) => commitment.role === "support")) return false;
    }
    if (behavior.requireOwnNonNeutralizedParticipantFleet) {
      const ownReady = this.participantFleets(conflict).some(
        (fleet) => fleet.controllerSeat === seatId && !fleet.neutralized,
      );
      if (!ownReady) return false;
    }
    if (behavior.requireLocationCapturedThisConflict && conflict.locationsCapturedIds.length === 0) {
      return false;
    }
    if (
      behavior.requireLocationCapturedOrNeutralizedThisConflict &&
      conflict.locationsCapturedIds.length === 0 &&
      conflict.locationsNeutralizedIds.length === 0
    ) {
      return false;
    }
    if (behavior.requireFactionMarks) {
      if (this.factionMarkTotal(faction(this.state, seatId), behavior.requireFactionMarks.mark) < behavior.requireFactionMarks.amount) {
        return false;
      }
    }
    if (behavior.requireMoreSupportThanInitiator) {
      const actorSupport = this.factionConflictSupport(conflict, seatId);
      const initiatorSupport = this.factionConflictSupport(conflict, conflict.initiatorSeat);
      if (actorSupport <= initiatorSupport) return false;
    }
    if (behavior.requireWar && !conflict.war) return false;
    if (behavior.conflictTypes.length > 0 && !behavior.conflictTypes.includes(conflict.type)) return false;
    if (behavior.requireConflictParticipantHasMark) {
      const mark = behavior.requireConflictParticipantHasMark;
      const found = conflict.commitments.some((commitment) => {
        const card = this.state.instances[commitment.instanceId];
        return Boolean(card && (card.marks[mark] ?? 0) > 0);
      });
      if (!found) return false;
    }
    if (behavior.requireNonInitiatorGainedInfluenceFromConflict) {
      const gained = this.state.operations.some(
        (entry) =>
          entry.kind === "gainInfluence" &&
          !entry.reversed &&
          entry.conflictId === conflict.id &&
          entry.seatId !== conflict.initiatorSeat,
      );
      if (!gained) return false;
    }
    if (behavior.requireInitiatorGainedInfluenceFromConflict) {
      const gained = this.state.operations.some(
        (entry) =>
          entry.kind === "gainInfluence" &&
          !entry.reversed &&
          entry.conflictId === conflict.id &&
          entry.seatId === conflict.initiatorSeat,
      );
      if (!gained) return false;
    }
    if (behavior.requireConflictTargetLostInfluence) {
      const targetSeat =
        conflict.targetFactionSeat ??
        (conflict.targetCardId ? this.state.instances[conflict.targetCardId]?.controllerSeat : undefined);
      if (!targetSeat) return false;
      const lost = this.state.operations.some(
        (entry) =>
          entry.kind === "loseInfluence" &&
          !entry.reversed &&
          entry.conflictId === conflict.id &&
          entry.seatId === targetSeat,
      );
      if (!lost) return false;
    }
    if (behavior.requireInitiatorPlayedSvMarkCardThisTurn) {
      if (!this.initiatorPlayedSvMarkCardThisTurn(conflict.initiatorSeat, conflict)) return false;
    }
    if (behavior.target === "participant-fleet") {
      const targets = this.aftermathTargets(
        seatId,
        conflict,
        "participant-fleet",
        behavior.requireBoldTrait,
        behavior,
      );
      if (targets.length === 0) return false;
    }
    if (behavior.target === "character" && behavior.requireTargetInLocationVictimFaction) {
      const targets = this.aftermathTargets(seatId, conflict, "character", behavior.requireBoldTrait, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "own-supporting-with-mark") {
      const targets = this.aftermathTargets(seatId, conflict, "own-supporting-with-mark", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "other-faction") {
      const targets = this.aftermathTargets(seatId, conflict, "other-faction", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "participant" && behavior.requireAbilityUsedNotHighest) {
      const targets = this.aftermathTargets(seatId, conflict, "participant", behavior.requireBoldTrait, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "any-participant") {
      const targets = this.aftermathTargets(seatId, conflict, "any-participant", behavior.requireBoldTrait, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "any-faction") {
      const targets = this.aftermathTargets(seatId, conflict, "any-faction", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "aftermath-on-controlled") {
      const targets = this.aftermathTargets(seatId, conflict, "aftermath-on-controlled", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "aftermath-on-other") {
      const targets = this.aftermathTargets(seatId, conflict, "aftermath-on-other", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "any-ambassador") {
      const targets = this.aftermathTargets(seatId, conflict, "any-ambassador", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.target === "any-inner-circle") {
      const targets = this.aftermathTargets(seatId, conflict, "any-inner-circle", undefined, behavior);
      if (targets.length === 0) return false;
    }
    if (behavior.ops.some((op) => op.op === "initiatorPowerBonusRotatingMedia")) {
      const media = controlled(this.state, seatId).some(
        (card) =>
          (card.zone === "support" || card.zone === "innerCircle") &&
          !card.rotated &&
          !card.neutralized &&
          this.def(card).primaryType === "character" &&
          this.effectiveBoldTraits(card).some((trait) => trait.toLowerCase().includes("media")),
      );
      if (!media) return false;
    }
    if (behavior.requireActorPsiCorps) {
      if (!faction(this.state, seatId).designations.includes("psi-corps")) return false;
    }
    if (behavior.requireActorFactionMarks) {
      if (
        this.factionMarkTotal(faction(this.state, seatId), behavior.requireActorFactionMarks.mark) <
        behavior.requireActorFactionMarks.amount
      ) {
        return false;
      }
    }
    if (behavior.requireConflictIsBabylon4 && !this.conflictIsBabylon4(conflict)) {
      return false;
    }
    const key = `${card.definitionId}:${conflict.id}`;
    if (behavior.immediate && !behavior.immediatePerTarget && conflict.immediateAftermaths.includes(key)) return false;
    return true;
  }

  private enhancementUniversalRace(card: CardInstance): boolean {
    return this.inPlay(card) && !this.hostTextBlanked(card) && Boolean(this.behavior(card)?.character?.enhancementUniversalRace);
  }

  private enhancementHostDiscount(actor: string, host: CardInstance): number {
    return host.controllerSeat === actor && this.inPlay(host) && !this.hostTextBlanked(host) ? this.behavior(host)?.character?.enhancementOnSelfDiscount ?? 0 : 0;
  }

  private enhancementSponsorLegal(source: CardInstance, sponsor: CardInstance): boolean {
    if(getBehavior(this.def(source).behaviorRefsByRuleset[this.state.manifest.rulesetId])?.enhancement?.drakhSponsorshipOnly && (this.def(sponsor).primaryType!=="character" || this.race(sponsor)!=="Drakh"))return false;
    const race = this.behavior(source)?.enhancement?.requireSponsorRace ?? (this.def(source).primaryType === "enhancement" && this.def(source).raceRestricted ? this.race(source) : null);
    const trait = this.behavior(source)?.enhancement?.requireSponsorTrait;
    if (trait && !this.effectiveBoldTraits(sponsor).some(text => text.toLowerCase().includes(trait.toLowerCase()))) return false;
    return !race || this.race(sponsor) === race || this.enhancementUniversalRace(sponsor);
  }

  private namedSponsorDiscount(source: CardInstance, definition: CardDefinition): number {
    const effect = this.behavior(source)?.character?.sponsorNamedWithoutRotation;
    return source.zone === "innerCircle" && !source.neutralized && source.neutralizedAtTurn !== this.state.turn && !this.hostTextBlanked(source) && definition.primaryType === "character" && definition.name === effect?.name ? effect.discount : 0;
  }

  private sponsorshipSponsors(seat: FactionState, card: CardInstance): CardInstance[] {
    return controlled(this.state, seat.seatId).filter(source => (source.zone === "innerCircle" ||
      (source.zone === "support" && !this.hostTextBlanked(source) && (this.behavior(source)?.group?.sponsorAsInnerCircle || (this.def(card).primaryType === "enhancement" && this.behavior(source)?.group?.sponsorEnhancements)))) &&
      !this.actionBanned(source,"sponsor") && !source.neutralized && source.neutralizedAtTurn !== this.state.turn && (!source.rotated || this.namedSponsorDiscount(source, this.def(card)) > 0));
  }

  private sponsorAffordable(seat: FactionState, card: CardInstance, source: CardInstance): boolean {
    const definition=this.def(card);
    if(definition.primaryType==="group" && definition.raceRestricted && definition.printedRace!==seat.race && definition.printedRace!=="Neutral" && this.ownFactionPolicy(seat,"sponsorForeignGroups") && ((this.def(source).primaryType!=="character" && !(!this.hostTextBlanked(source) && this.behavior(source)?.group?.sponsorAsInnerCircle)) || this.race(source)!==definition.printedRace))return false;
    const cost = this.sponsorCost(seat, definition, card.sponsorshipHostId, source.id);
    return typeof cost === "number" && spendable(seat) >= this.sponsorPayable(seat,definition,cost);
  }

  private markGainAllowed(host: CardInstance, mark: MarkName): boolean {
    return this.hostTextBlanked(host) || !this.behavior(host)?.character?.cannotGainMarks?.includes(mark);
  }

  private legalSponsors(seat: FactionState, action?: string): CardInstance[] {
    return controlled(this.state,seat.seatId).filter(card=>(card.zone==="innerCircle" || ((action==="promote" || action==="sponsor") && card.zone==="support" && !this.hostTextBlanked(card) && this.behavior(card)?.group?.sponsorAsInnerCircle)) && (!action || !this.actionBanned(card,action)) && !card.rotated && !card.neutralized && card.neutralizedAtTurn!==this.state.turn);
  }

  private flagshipControlAllowed(card: CardInstance, controller: string): boolean {
    const isFlagship=(entry:CardInstance)=>(this.def(entry).boldTraits??[]).some(trait=>/\bFlagship\b/i.test(trait));
    return !isFlagship(card) || !controlled(this.state,controller).some(other=>other.id!==card.id && this.inPlay(other) && isFlagship(other));
  }

  private identityAllows(definition: CardDefinition): boolean {
    const homeworld = getBehavior(definition.behaviorRefsByRuleset[this.state.manifest.rulesetId])?.location?.racialHomeworld;
    if (homeworld && Object.values(this.state.instances).some(other => this.inPlay(other) &&
        this.race(other) === definition.printedRace && this.behavior(other)?.location?.racialHomeworld)) return false;
    if (this.state.bannedIdentityKeys.includes(definition.identityKey)) return false;
    if (definition.identityClass === "unique" && this.state.usedUnique.includes(definition.identityKey)) return false;
    if (definition.personalityKey && this.state.removedPersonalities.includes(definition.personalityKey)) return false;
    if (definition.identityClass === "limited" || definition.identityClass === "unique") {
      const inPlay = Object.values(this.state.instances).some((card) => {
        if (card.zone === "deck" || card.zone === "hand" || card.zone === "discard" || card.zone === "removed" || card.zone === "submitted") return false;
        const other = this.def(card);
        return other.identityKey === definition.identityKey || (definition.personalityKey !== null && other.personalityKey === definition.personalityKey);
      });
      if (inPlay) return false;
    }
    return true;
  }

  private enterPlay(
    card: CardInstance,
    zone: CardInstance["zone"],
    controller: string,
    method: NonNullable<CardInstance["lastEntryMethod"]> = "putIntoPlay",
    sponsoringSeat = controller,
    sponsorInstanceId?: string,
  ): void {
    if(method==="sponsor" && !this.sponsorQuotaAllows(sponsoringSeat,card))throw new Error("This player already sponsored a live copy of this group.");
    const native=getBehavior(this.def(card).behaviorRefsByRuleset[this.state.manifest.rulesetId])?.enhancement;
    const entrySponsor=sponsorInstanceId?this.state.instances[sponsorInstanceId]:undefined;
    if(native?.drakhSponsorshipOnly && (method!=="sponsor" || !entrySponsor || !this.inPlay(entrySponsor) || this.def(entrySponsor).primaryType!=="character" || this.race(entrySponsor)!=="Drakh" || entrySponsor.controllerSeat!==sponsoringSeat || !faction(this.state,controller).drakh || !faction(this.state,sponsoringSeat).drakh))throw new Error("This Drakh enhancement must be sponsored by a Drakh faction.");
    if (!this.flagshipControlAllowed(card,controller)) throw new Error("You may only control one Flagship at a time.");
    if(method === "sponsor") {
      const seat = faction(this.state,sponsoringSeat), definition = this.def(card);
      seat.bankedSponsorshipDiscount = 0;
      seat.typedSponsorshipDiscounts = seat.typedSponsorshipDiscounts?.filter(grant => grant.turn === this.state.turn && !this.typedSponsorshipMatches(definition, grant));
      for (const source of this.constructionSources(sponsoringSeat, definition)) source.constructionTokens = 0;
    }
    this.moveZone(card, zone);
    card.controllerSeat = controller;
    card.uncontrolledGlobal=Boolean(this.behavior(card)?.enhancement?.global);
    card.faceDown = this.behavior(card)?.agenda?.hidden ?? false;
    card.rotated = false;
    card.neutralized = false;
    card.enhancedFactionSeat = undefined;
    card.isaEnhancementRelay=undefined;
    card.combatRestrictions = [];
    card.sustainedAbility = undefined;
    card.neutralizedAtGeneration = null;
    card.readySkips = undefined;
    card.entryGeneration += 1;
    card.normalDamage = 0;
    card.lastNormalDamageTurn = undefined;
    card.readySkips = undefined;
    card.severeDamage = 0;
    card.ignoreNormalDamageUntilEot = false;
    card.sponsorshipHostId = undefined; card.sponsorshipHostGeneration = undefined;
    card.purgedAttachedMarks = {};
    card.temporaryMarkGrants = [];
    card.contextualMarkGrants = [];
    card.purgedPrintedMarks = {};
    card.textSuppressions = [];
    card.continuous = [];
    card.abilityConversions = undefined;
    card.participationGuards = undefined;
    card.loyaltyRace = undefined;
    card.printedDelta = {};
    card.zeroed = false;
    card.lastEntryMethod = method;
    card.fleetMode = undefined;
    card.constructionTokens = undefined;
    if (method === "sponsor" && this.behavior(card)?.fleet?.sponsorModeChoice) {
      this.prompt(this.choice({ chooserSeat: controller, kind: "list", optional: false, visibility: "public",
        prompt: "Choose the ability for this sponsored fleet.", publicPrompt: `${this.name(controller)} is choosing a fleet ability.`,
        options: [{ id: "pre-attack", label: "Before attacks: 1 damage" },
          { id: "leadership", label: "Leaders: +2 Leadership" },
          { id: "opposition", label: "Opposing you: +4 at resolution" }], min: 1, max: 1,
        resume: { flow: "fleet-mode", instanceId: card.id, generation: card.entryGeneration, openResponses: false } }));
    }
    card.sponsoredAtTurn = method === "sponsor" ? this.state.turn : undefined;
    card.sponsoredBySeat = method === "sponsor" ? sponsoringSeat : undefined;
    card.chosenEffectRace=undefined;
    card.chosenAttackTargetLabel=undefined;
    if (this.def(card).primaryType === "location") {
      card.suppressed = false; card.suppressedUntilTurn = null;
      card.capturedFromSeat = null; card.captureMethod = null; card.suppressionClearedUntilEot = false;
    }
    const enteredName = this.def(card).name;
    if (!this.state.everEnteredNames.some((name) => name.toLowerCase() === enteredName.toLowerCase())) {
      this.state.everEnteredNames.push(enteredName);
    }
    if (this.def(card).identityClass === "unique") this.consumeUnique(card);
    this.issueEntryCharacterMarks(card);
    const characterBehavior = this.behavior(card)?.character;
    if (method === "sponsor" && characterBehavior?.onSponsoredLoyaltyToController && this.def(card).printedRace !== "Drakh") card.loyaltyRace = faction(this.state, controller).race;
    const onPut = characterBehavior?.onPutIntoPlay;
    if (onPut === "choose-keep-ability" && (method === "sponsor" || method === "putIntoPlay" || method === "returnToPlay" || method === "consultants")) {
      this.prompt(this.choice({
        chooserSeat: controller,
        kind: "list",
        optional: false,
        visibility: "public",
        prompt: "Name one ability for Tualakh Vit'lokh. Others become zero.",
        publicPrompt: `${this.name(controller)} is naming an ability.`,
        options: [
          { id: "diplomacy", label: "Diplomacy" },
          { id: "intrigue", label: "Intrigue" },
          { id: "leadership", label: "Leadership" },
        ],
        min: 1,
        max: 1,
        resume: { flow: "tualakh-ability", instanceId: card.id, openResponses: false },
      }));
    }
    if (method === "sponsor" && this.behavior(card)?.enhancement?.onSponsored?.length) this.applyOps(controller, card, this.behavior(card)!.enhancement!.onSponsored!, []);
    if (method === "sponsor" && this.behavior(card)?.group?.onSponsored?.length) this.applyOps(controller, card, this.behavior(card)!.group!.onSponsored!, []);
    if(characterBehavior?.removeNamedOnEntry){
      const names=characterBehavior.removeNamedOnEntry.map(name=>name.toLowerCase());
      for(const definition of this.deps.catalog.values())if(names.includes(definition.name.toLowerCase())){
        this.banIdentity(definition);
        if(definition.personalityKey && !this.state.removedPersonalities.includes(definition.personalityKey))this.state.removedPersonalities.push(definition.personalityKey);
      }
      for(const prior of Object.values(this.state.instances))if(prior.id!==card.id && this.inPlay(prior) && names.includes(this.def(prior).name.toLowerCase()))this.removeInstance(prior,"removed");
    }
    if (method === "sponsor" && characterBehavior?.onSponsored?.length) {
      const needRace = characterBehavior.onSponsoredRequireControllerRace;
      if (!needRace || faction(this.state, controller).race === needRace) {
        this.applyOps(controller, card, characterBehavior.onSponsored, []);
      }
    }
    if(method==="sponsor")this.otherLoyalCardSponsored(sponsoringSeat,card);
    if(this.behavior(card)?.group?.chooseEffectRaceOnEntry){
      const races=this.effectRaceChoices();this.prompt(this.choice({chooserSeat:controller,kind:"list",optional:false,visibility:"public",prompt:"Choose the race this group affects.",publicPrompt:`${this.name(controller)} is choosing a race.`,options:races.map(id=>({id,label:id})),min:1,max:1,resume:{flow:"group-effect-race",sourceId:card.id,generation:card.entryGeneration,sponsored:method==="sponsor"}}));
    }
  }

  private issueEntryCharacterMarks(entered: CardInstance): void {
    for (const source of Object.values(this.state.instances)) {
      const spec=this.behavior(source)?.group?.entryCharacterMarks;
      if(!spec || !this.inPlay(source) || this.hostTextBlanked(source))continue;
      const recipients=source.id===entered.id ? Object.values(this.state.instances) : [entered];
      for(const host of recipients)if(this.inPlay(host) && this.def(host).primaryType==="character" && this.race(host)===spec.race)
        addContextualMark(host,{id:`entry-mark:${source.id}:${source.entryGeneration}:${host.id}:${host.entryGeneration}`,mark:spec.mark,amount:spec.amount,source:{id:source.id,generation:source.entryGeneration}});
    }
    if(this.def(entered).primaryType==="character")for(const conflict of this.state.conflicts)for(const grant of conflict.participationMarkGrants??[])
      addContextualMark(entered,{...grant,participatingIn:conflict.id});
  }

  private returnToPlayFromDiscard(): void {
    for (const seat of activeFactions(this.state)) {
      const candidates = Object.values(this.state.instances).filter((card) => {
        if (card.ownerSeat !== seat.seatId || card.zone !== "discard") return false;
        if (this.def(card).primaryType !== "character") return false;
        if (this.def(card).identityClass === "limited") {
          const inPlay = Object.values(this.state.instances).some(
            (other) =>
              other.id !== card.id &&
              other.definitionId === card.definitionId &&
              (other.zone === "support" || other.zone === "innerCircle"),
          );
          if (inPlay) return false;
        }
        return true;
      });
      const pick = candidates[0];
      if (!pick) continue;
      this.retrievingCardId = pick.id;
      const blocked = this.tryDiscardRetrieveContingencies(seat.seatId);
      if (blocked || !this.state.instances[pick.id] || this.state.instances[pick.id]!.zone === "removed") {
        this.retrievingCardId = null;
        continue;
      }
      this.retrievingCardId = null;
      this.enterPlay(pick, "support", seat.seatId, "returnToPlay");
      pick.temporaryUntilEndOfTurn = true;
      this.log("public", `${this.name(seat.seatId)} returns ${this.def(pick).name} to play (Day of the Dead).`);
    }
  }

  /** Lost Opportunities: optional reveal when a Doom-marked faction retrieves from discard. */
  private tryDiscardRetrieveContingencies(retrieverSeat: string): boolean {
    const hasDoom = this.factionMarkTotal(faction(this.state, retrieverSeat), "doom") > 0;
    let removed = false;
    for (const card of Object.values(this.state.instances)) {
      if (!card.faceDown || !card.attachedTo) continue;
      const behavior = this.behavior(card)?.contingency;
      if (!behavior || behavior.trigger !== "discardRetrieve") continue;
      if (behavior.requireRetrieverHasDoomMark && !hasDoom) continue;
      // Auto-reveal mandatory for this contingency (no optional decline in v1).
      card.faceDown = false;
      this.applyOps(card.controllerSeat, card, behavior.ops, []);
      this.moveZone(card, "discard");
      card.attachedTo = null;
      removed = true;
      this.log("public", `${this.name(card.controllerSeat)} reveals ${this.def(card).name}.`);
    }
    return removed;
  }

  private consultantsStore(actor: string, groupId: string, cardId: string): void {
    const group = this.state.instances[groupId];
    const card = this.state.instances[cardId];
    if (!group || !this.behavior(group)?.group?.consultants || group.controllerSeat !== actor) {
      throw new Error("Consultants must be in play under your control.");
    }
    if (!card || card.ownerSeat !== actor || card.zone !== "hand") throw new Error("Store a Limited character from hand.");
    const definition = this.def(card);
    if (definition.primaryType !== "character" || definition.identityClass !== "limited") {
      throw new Error("Only Limited non-Unique characters may be stored on Consultants.");
    }
    this.moveZone(card, "outside");
    card.faceDown = true;
    card.storedOnInstanceId = group.id;
    group.storedInstanceIds.push(card.id);
    this.log("public", `${this.name(actor)} stores ${definition.name} on Consultants.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private consultantsDeploy(actor: string, storedId: string | undefined): void {
    const group = controlled(this.state, actor).find((card) => this.behavior(card)?.group?.consultants);
    if (!group) throw new Error("Consultants is not in play.");
    const stored = storedId ? this.state.instances[storedId] : undefined;
    if (!stored || !group.storedInstanceIds.includes(stored.id)) throw new Error("Choose a stored Limited character.");
    const definition = this.def(stored);
    if (definition.identityClass !== "limited") throw new Error("Consultants deploy only Limited non-Unique characters.");
    const cost = definition.printedCost;
    if (cost === null) throw new Error("That character has no printed cost.");
    const pay = Math.ceil(cost / 2);
    const seat = faction(this.state, actor);
    if (definition.raceRestricted && definition.printedRace && definition.printedRace !== seat.race) {
      throw new Error("You could not legally sponsor that character.");
    }
    if (Object.values(this.state.instances).some((other) => other.zone !== "outside" && other.zone !== "discard" && other.zone !== "deck" && other.zone !== "hand" && other.definitionId === stored.definitionId && definition.identityClass === "limited")) {
      throw new Error("That Limited character is already in play.");
    }
    const paymentError = applyInfluence(seat, pay);
    if (paymentError) throw new Error(paymentError);
    group.storedInstanceIds = group.storedInstanceIds.filter((id) => id !== stored.id);
    stored.storedOnInstanceId = null;
    this.enterPlay(stored, "support", actor, "consultants");
    stored.suppressed = true; // cannot attack while under Consultants deployment
    this.log("public", `${this.name(actor)} deploys ${definition.name} via Consultants (not sponsorship).`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private removableMarks(target: CardInstance): MarkName[] {
    const marks: MarkName[] = ["strife", "conspiracy", "doom", "destiny", "shadow", "vorlon"];
    return marks.filter(mark => this.markTotal(target, mark) > 0 && !this.purgeMarkBlocked(mark));
  }

  private unrestIncreasedSinceAction(actor: string, seatId: string): boolean {
    return this.state.changeLog.some((entry) => entry.kind === "unrest" && entry.unrestSeatId === seatId && entry.amount > 0 && !entry.reversed && (entry.turn ?? this.state.turn) === this.state.turn && entry.sequence > faction(this.state, actor).lastSubstantiveSequence);
  }

  private ambassadorSupporting(actor: string): boolean {
    const ambassador = this.ambassadorCard(faction(this.state, actor));
    return Boolean(ambassador && this.inPlay(ambassador) && ambassador.controllerSeat === actor && !ambassador.neutralized && this.state.conflicts.some(conflict => conflict.status === "initiated" && conflict.commitments.some(commitment => commitment.instanceId === ambassador.id && commitment.role === "support")));
  }

  private aftermathCopyCandidates(actor: string, source: CardInstance): CardInstance[] {
    return controlled(this.state,actor).filter(card => this.inPlay(card) && this.def(card).primaryType === "aftermath" && this.def(card).identityKey === this.def(source).identityKey);
  }

  private activatedChoiceHasTarget(actor:string,source:CardInstance,choice:ActivatedBehavior):boolean{
    if(source.rotated && !choice.allowRotated)return false;
    if(choice.target==="faction")return activeFactions(this.state).some(seat=>this.activatedTargetLegal(actor,source,choice,undefined,`seat:${seat.seatId}`));
    if(choice.target==="none")return this.activatedTargetLegal(actor,source,choice,undefined);
    if(choice.target==="conflict")return this.state.conflicts.some(c=>this.activatedTargetLegal(actor,source,choice,undefined,c.id));
    return Object.values(this.state.instances).some(target=>this.activatedTargetLegal(actor,source,choice,target));
  }
  private effectRaceChoices():string[]{return [...new Set([...this.deps.catalog.values()].map(def=>def.printedRace).filter((race):race is string=>Boolean(race)&&race!=="Neutral"))].sort();}
  private ownTensionRaces(actor:string):string[]{return [...new Set(activeFactions(this.state).map(seat=>seat.race))].filter(race=>race!==faction(this.state,actor).race);}
  private namedRotationCandidates(actor:string,source:CardInstance,activated:ActivatedBehavior):CardInstance[]{
    const cost=activated.rotateNamedCost;if(!cost)return [];
    return controlled(this.state,actor).filter(card=>card.id!==source.id && this.inPlay(card) && !card.rotated && !card.neutralized && card.neutralizedAtTurn!==this.state.turn && this.def(card).primaryType===cost.type && (!cost.name || this.def(card).name===cost.name) && (!cost.trait || this.effectiveBoldTraits(card).some(trait=>trait.toLowerCase().includes(cost.trait!.toLowerCase()))) && !this.actionBanned(card,"activate-cost") && this.canRotateCard(card,actor) && spendable(faction(this.state,actor))>=this.hostRotateInfluenceCost(card)+(activated.rotate?this.hostRotateInfluenceCost(source):0)+(activated.influenceCost??0));
  }
  private activatedTargetLegal(actor: string, source: CardInstance, activated: ActivatedBehavior, target: CardInstance | undefined, targetId = target?.id): boolean {
    if(activated.currentAbilityCost && spendable(faction(this.state,actor))<Math.ceil(currentAbility(this.state,source,this.def(source),activated.currentAbilityCost.ability,this.deps.catalog)/activated.currentAbilityCost.divisor))return false;
    if (activated.orderedDiscard) return this.orderedDiscardSourceLegal(actor, source, activated) && this.orderedDiscardCandidates(actor, activated, source).length > 0;
    if(activated.rotateNamedCost && !this.namedRotationCandidates(actor,source,activated).length)return false;
    if(activated.pickOwnTensionRace && !this.ownTensionRaces(actor).length)return false;
    if(activated.targetChosenEffectRace && (!target || !source.chosenEffectRace || this.race(target)!==source.chosenEffectRace))return false;
    if(activated.payTargetPrintedCostWithoutDiscount && (!target || this.def(target).printedCost===null || this.def(target).undefinedInfluenceCost || spendable(faction(this.state,actor))<this.def(target).printedCost!+(activated.influenceCost??0)+(activated.rotate?this.hostRotateInfluenceCost(source):0)))return false;
    const host=source.attachedTo?this.state.instances[source.attachedTo]:undefined;
    if (activated.targetAttachedHost && (!host || !target || host.id!==target.id || !this.inPlay(host))) return false;
    if (activated.requireHostAttackThisTurn && (!host || !(this.state.sourceActions??[]).some(action=>action.sourceId===host.id && action.generation===host.entryGeneration && action.turn===this.state.turn && action.key==="attack" && !action.canceled))) return false;
    if (activated.targetSharesHostConflict || activated.targetLocationOfHostConflict) {
      if (!host || !target || !this.inPlay(host) || !this.inPlay(target)) return false;
      const conflicts=this.state.conflicts.filter(conflict=>conflict.status==="initiated" && conflict.commitments.some(entry=>entry.instanceId===host.id && entry.role!=="leader" && (entry.entryGeneration===undefined || entry.entryGeneration===host.entryGeneration) && actionActive(this.state,entry.cardActionId)));
      if (activated.targetSharesHostConflict && !conflicts.some(conflict=>conflict.commitments.some(entry=>entry.instanceId===target.id && entry.role!=="leader" && (entry.entryGeneration===undefined || entry.entryGeneration===target.entryGeneration) && actionActive(this.state,entry.cardActionId)))) return false;
      if (activated.targetLocationOfHostConflict && (this.def(target).primaryType!=="location" || !conflicts.some(conflict=>conflict.targetLocationId===target.id))) return false;
    }
    if (activated.requireCrusadePile && !this.state.crusadeHostId[actor]) return false;
    if (activated.discardMatchingAftermaths && this.aftermathCopyCandidates(actor,source).length < activated.discardMatchingAftermaths) return false;
    if (activated.readyAction && (!target || !this.readyTargetLegal(actor, activated.readyAction, target) || spendable(faction(this.state, actor)) < (activated.influenceCost ?? 0) + this.readyActionCost(activated.readyAction, target))) return false;
    if (target && activated.targetTypes && !activated.targetTypes.includes(this.def(target).primaryType as "character"|"fleet")) return false;
    if(target && activated.forbidAmbassadorTarget && this.state.factions.some(seat=>seat.ambassadorInstanceId===target.id))return false;
    if (target && activated.currentAbilityTarget) {
      const gate=activated.currentAbilityTarget;
      const value=gate.target==="highest" ? Math.max(...ABILITIES.map(ability=>currentAbility(this.state,target,this.def(target),ability,this.deps.catalog))) : currentAbility(this.state,target,this.def(target),gate.target,this.deps.catalog);
      if (value >= currentAbility(this.state,source,this.def(source),gate.source,this.deps.catalog) ||
          (gate.ready && (target.rotated || target.neutralized)) ||
          (gate.nonAmbassador && this.state.factions.some(seat=>seat.ambassadorInstanceId===target.id))) return false;
    }
    if (target && activated.targetTypes && activated.targetPrintedRace && this.race(target)!==activated.targetPrintedRace) return false;
    if (target && activated.targetEnhancedFactionFleet && !this.factionEnhancementTargets(source).includes(target.controllerSeat)) return false;
    if (target && activated.targetFleetRaces && !activated.targetFleetRaces.includes(this.race(target) ?? "")) return false;
    if (target && activated.requireReadyLowerMilitaryTarget && (target.rotated || target.neutralized || !this.canRotateCard(target, actor) || currentAbility(this.state, target, this.def(target), "military", this.deps.catalog) >= currentAbility(this.state, source, this.def(source), "military", this.deps.catalog))) return false;
    if (activated.ops.some(op => op.op === "repairPerBaseMilitary") && (!target || target.neutralized || target.normalDamage <= 0 || this.fleetRepairBlocked(target))) return false;
    if (activated.requireAmbassadorSupporting && !this.ambassadorSupporting(actor)) return false;
    if (activated.requireLeadingFleet) {
      const fleet = this.state.instances[targetId && ledFleetIds(this.state,source).includes(targetId) ? targetId : ledFleetIds(this.state,source)[0]];
      if (!fleet || !this.inPlay(fleet) || fleet.neutralized || fleet.controllerSeat !== actor || this.def(fleet).primaryType !== "fleet") return false;
      if (activated.ops.some(op => op.op === "repairLedFleet") && this.fleetRepairBlocked(fleet)) return false;
    }
    if (activated.target === "none") return !target || (activated.ops.some(op=>op.op==="repairLedFleet") && ledFleetIds(this.state,source).includes(target.id));
    if(activated.requireTargetEventInfluenceGain || activated.oncePerTargetPerTurn){
      const recipient=target?.controllerSeat??targetId?.replace(/^seat:/,"");
      if(!recipient || (activated.requireTargetEventInfluenceGain && !this.gainedInfluenceFromEvent(recipient)) || (activated.oncePerTargetPerTurn && source.activationTargetUses?.some(use=>use.turn===this.state.turn && use.generation===source.entryGeneration && use.seatId===recipient)))return false;
    }
    if(activated.conflictInitiatorMarks){
      const conflict=this.state.conflicts.find(entry=>entry.id===targetId && entry.status==="initiated" && !entry.multiSide);
      if(!conflict || this.factionMarkTotal(faction(this.state,conflict.initiatorSeat),activated.conflictInitiatorMarks.mark)<activated.conflictInitiatorMarks.minimum)return false;
    }
    if (activated.target === "faction") return activeFactions(this.state).some(seat => seat.seatId === (target?.controllerSeat ?? targetId?.replace(/^seat:/, "")) && (activated.allowSelfFactionTarget || seat.seatId !== actor));
    if (activated.target === "conflict") return this.state.conflicts.some(conflict => conflict.id === targetId && conflict.status === "initiated" && (!activated.requireFactionInfluenceReward || conflictCanRewardFaction(this.state,conflict,actor)) && (!activated.conflictMustTargetController || this.conflictTargetsController(conflict,source.controllerSeat)) && (!activated.conflictType || conflict.type === activated.conflictType) && (!activated.conflictTypes || activated.conflictTypes.includes(conflict.type)) && (!activated.requireConflictBabylonLoss || conflictCanChangeBabylon(conflict,"lose")) && (!activated.oppositionPerInitiatorUnrest || !conflict.multiSide) && (!activated.requireInfluenceRewardRace || activeFactions(this.state).some(seat=>seat.race===activated.requireInfluenceRewardRace && conflictCanRewardFaction(this.state,conflict,seat.seatId))) && (!activated.supportStrengthAbility || ([conflict.type,...conflict.alternateParticipationAbilities].includes(activated.supportStrengthAbility) && this.abilityUseAllowed(source,activated.supportStrengthAbility,"support",conflict,activated.supportStrengthAbility))));
    if (!target || !this.inPlay(target)) return false;
    if (activated.ops.some(op => op.op === "removeNormalDamage" || (op.op === "removeDamage" && op.repair)) && this.fleetRepairBlocked(target)) return false;
    if (activated.variableInfluence && !this.variableTargetLegal(actor, activated.variableInfluence, target)) return false;
    if(activated.requireOpposingOwnConflict && !this.state.conflicts.some(conflict=>conflict.status==="initiated" && conflict.initiatorSeat===actor && conflict.type===activated.requireOpposingOwnConflict && conflict.commitments.some(entry=>entry.instanceId===target.id && entry.role==="oppose" && (entry.entryGeneration===undefined || entry.entryGeneration===target.entryGeneration) && actionActive(this.state,entry.cardActionId))))return false;
    if (activated.excludeSelf && target.id === source.id) return false;
    if (activated.requireTargetControlled && target.controllerSeat !== actor) return false;
    if (activated.requireTargetMultiple && this.def(target).identityClass !== "multiple") return false;
    if (activated.requireTargetTrait && !this.effectiveBoldTraits(target).some(trait => trait.toLowerCase().includes(activated.requireTargetTrait!.toLowerCase()))) return false;
    if (activated.forbidOwnTarget && target.controllerSeat === actor) return false;
    if (activated.requireTargetMark && this.markTotal(target, activated.requireTargetMark) < 1) return false;
    if (activated.targetParticipatingConflictType && !this.state.conflicts.some(conflict => conflict.status === "initiated" && conflict.type === activated.targetParticipatingConflictType && conflict.commitments.some(value => value.instanceId === target.id))) return false;
    if (activated.target === "any-in-play") return !(this.def(target).primaryType === "agenda" && target.faceDown);
    const boost = activated.sustainedBoost;
    if (boost) {
      if (this.def(target).primaryType !== (activated.target === "fleet" ? "fleet" : "character")) return false;
      if (boost.targetTrait && !this.effectiveBoldTraits(target).some(trait => trait.toLowerCase().includes(boost.targetTrait!.toLowerCase()))) return false;
      if (boost.kind === "sourcePsi" && currentAbility(this.state, { ...target, normalDamage: 0, severeDamage: 0, neutralized: false }, this.def(target), "psi", this.deps.catalog) <= 0) return false;
      if (boost.exclusiveTargetKey && Object.values(this.state.instances).some(other => {
        return other.id !== source.id && this.inPlay(other) && !other.neutralized && this.sustainedActions(other).some(action=>action.generation===other.entryGeneration && action.spec.exclusiveTargetKey===boost.exclusiveTargetKey && action.targets.some(ref=>ref.id===target.id && ref.generation===target.entryGeneration));
      })) return false;
      if (boost.requireIntrigueTarget && !this.state.conflicts.some(conflict => conflict.status === "initiated" && conflict.type === "intrigue" && conflict.targetCardId === target.id)) return false;
    }
    if (activated.requireDamagedNotNeutralizedThisTurn && (target.lastNormalDamageTurn !== this.state.turn || target.neutralized || target.neutralizedAtTurn === this.state.turn)) return false;
    if (activated.requireTargetCurrentAbility && currentAbility(this.state, target, this.def(target), activated.requireTargetCurrentAbility.ability, this.deps.catalog) !== activated.requireTargetCurrentAbility.equals) return false;
    if (activated.requireUndamagedTarget && (target.normalDamage > 0 || target.severeDamage > 0 || target.neutralized)) return false;
    if (activated.rotateTargetAndPurgeMark && (target.rotated || target.neutralized || target.neutralizedAtTurn === this.state.turn || this.removableMarks(target).length === 0)) return false;
    const type = this.def(target).primaryType;
    if (activated.target === "group") return type === "group";
    if (activated.target === "fleet-or-location") return (type === "fleet" || type === "location") && target.controllerSeat === actor;
    if (activated.target === "fleet") return type === "fleet" && (activated.fleetTargetAnyFaction || target.controllerSeat === actor) &&
      (!activated.targetPrintedRace || this.race(target) === activated.targetPrintedRace);
    if (activated.target === "character" || activated.target === "controlled-character") return type === "character" &&
      (activated.target !== "controlled-character" || target.controllerSeat === actor) && (!activated.targetPrintedRace || this.race(target) === activated.targetPrintedRace);
    return false;
  }

  private ongoingActionId(source: CardInstance): string | undefined {
    const action = this.state.sourceActions?.find(entry => entry.id === this.currentSourceActionId);
    return action?.sourceId === source.id && action.generation === source.entryGeneration ? action.id : undefined;
  }

  private startSustainedBoost(actor: string, source: CardInstance, activated: ActivatedBehavior, targetId: string | null): void {
    const spec = activated.sustainedBoost!;
    if (source.sustainedAbility?.spec.whileRotated && !this.state.sourceActions?.some(action=>action.boost?.id===source.sustainedAbility?.id && action.preserved && !action.canceled)) this.stopSustainedAbility(source);
    const targets = spec.actorAmbassador ? [this.ambassadorCard(faction(this.state, actor))!] : spec.allNamed ? Object.values(this.state.instances).filter(card => this.inPlay(card) && this.def(card).name === spec.allNamed) : [this.state.instances[targetId!]];
    const id = `sustained-ability-${this.state.nextSerial++}`;
    source.sustainedAbility = { id, generation: source.entryGeneration, spec, targets: targets.map(card => ({ id: card.id, generation: card.entryGeneration })) };
    const action = latestCardAction(this.state,source); if(action)action.boost = source.sustainedAbility;
    if(spec.kind==="suppressStrife"){
      if(!action)throw new Error("A sustained damage modifier requires an authoritative source action.");
      for(const target of targets)(this.state.actionGrants??=[]).push({actionId:action.id,targetId:target.id,generation:target.entryGeneration,turn:this.state.turn,kind:"suppressStrife",sustainActionId:id});
      return;
    }
    const amount = spec.kind === "sourceMilitary" ? currentAbility(this.state, source, this.def(source), "military", this.deps.catalog) : spec.kind === "sourcePsi" ? currentAbility(this.state, source, this.def(source), "psi", this.deps.catalog) : spec.amount!;
    for (const target of targets) {
      const targetAmount = spec.targetMarkAmount ? this.markTotal(target, spec.targetMarkAmount) : spec.targetHalfPsi ? roundUpFraction(currentAbility(this.state, target, this.def(target), "psi", this.deps.catalog), 2) : amount;
      const abilities: AbilityName[] = spec.kind === "nonzero" ? ["diplomacy", "intrigue", "psi", "leadership", "military"] : spec.kind === "all" ? ["diplomacy", "intrigue", "psi", "leadership"] : [spec.kind === "sourceMilitary" ? "military" : spec.kind === "sourcePsi" ? "psi" : spec.kind === "ability" ? spec.ability! : "intrigue"];
      for (const ability of abilities) {
        if (spec.kind === "nonzero" && currentAbility(this.state, target, this.def(target), ability, this.deps.catalog) <= 0) continue;
        if ((spec.abilityAmounts?.[ability] ?? targetAmount) <= 0 || this.hostBlocksAbilityIncreases(target)) continue;
        target.continuous.push({ family: spec.assistantPrintedBonus && ability === "diplomacy" ? "assistant-printed-bonus" : spec.assistant ? "assistant" : undefined, cardActionId: this.ongoingActionId(source), ability, amount: spec.abilityAmounts?.[ability] ?? targetAmount, until: spec.whileRotated ? "whileSourceRotated" : "endOfTurn", sourceId: source.id, sourceGeneration: source.entryGeneration, sustainActionId: id, createsPsi: false });
      }
    }
    if (spec.neutralizeSourceWithTarget && targets.some(target => target.neutralized)) {
      this.markNeutralized(source);
      this.neutralizeFleetLeaders(source);
    }
  }

  private sustainedActions(source: CardInstance): NonNullable<CardInstance["sustainedAbility"]>[] {
    const saved=(this.state.sourceActions ?? []).filter(action=>action.sourceId===source.id && action.generation===source.entryGeneration && action.boost && !action.canceled && !action.stopped && (!action.boost.spec.whileRotated || action.preserved || (source.rotated && source.rotationSequence===action.rotationSequence))).map(action=>action.boost!);
    if(source.sustainedAbility && (!source.sustainedAbility.spec.whileRotated || source.rotated) && !saved.some(boost=>boost.id===source.sustainedAbility!.id) && !this.state.sourceActions?.some(action=>action.boost?.id===source.sustainedAbility!.id && (action.canceled || action.stopped)))saved.push(source.sustainedAbility);
    return saved;
  }

  private canSustainAbility(source: CardInstance, candidate = source.sustainedAbility): boolean {
    const action = candidate;
    if (!action || action.generation !== source.entryGeneration || !source.rotated || source.neutralized || !this.inPlay(source) || (!action.spec.assistant && this.hostTextBlanked(source)) || this.state.sourceActions?.some(record=>record.boost?.id===action.id && (record.canceled || record.stopped))) return false;
    if(action.spec.kind==="suppressStrife")return action.targets.some(ref=>{
      const target=this.state.instances[ref.id];
      return target && this.inPlay(target) && target.entryGeneration===ref.generation && (this.state.actionGrants??[]).some(grant=>grant.sustainActionId===action.id && grant.targetId===target.id && grant.generation===target.entryGeneration && grant.turn>=this.state.turn && actionActive(this.state,grant.actionId));
    });
    if (action.spec.assistant) return action.targets.some(ref => { const target = this.state.instances[ref.id]; return target && this.inPlay(target) && target.entryGeneration === ref.generation && target.continuous.some(mod => mod.sustainActionId === action.id && mod.amount > 0); });
    const activated = activatedOf(this.behavior(source));
    if (!activated?.sustainedBoost || activated.influenceCost || activated.discardSelf || activated.printedPayment) return false;
    return action.targets.some(ref => {
      const target = this.state.instances[ref.id];
      return target && target.entryGeneration === ref.generation && this.inPlay(target) &&
        (action.spec.actorAmbassador ? faction(this.state, source.controllerSeat).ambassadorInstanceId === target.id && this.activatedTargetLegal(source.controllerSeat, source, activated, undefined) : action.spec.allNamed ? this.def(target).name === action.spec.allNamed : this.activatedTargetLegal(source.controllerSeat, source, activated, activated.requireTargetCurrentAbility ? { ...target, continuous: target.continuous.filter(mod => mod.sustainActionId !== action.id) } : target)) &&
        (Boolean(action.spec.exclusiveTargetKey) || target.continuous.some(mod => mod.sustainActionId === action.id && mod.amount > 0));
    });
  }

  private stopSustainedAbility(source: CardInstance): void {
    const id = source.sustainedAbility?.id;
    const record = this.state.sourceActions?.find(action=>action.boost?.id===id);
    if (record && !record.canceled) record.stopped = true;
    if (id && !record?.canceled) for (const target of Object.values(this.state.instances)) target.continuous = target.continuous.filter(mod => mod.sustainActionId !== id);
    source.sustainedAbility = undefined;
    for (const target of Object.values(this.state.instances)) this.checkNeutralization(target);
  }

  private canCycleHand(actor: string, source: CardInstance): boolean {
    return source.controllerSeat === actor && source.zone === "agenda" && !source.faceDown && !source.rotated && !source.neutralized && !this.hostTextBlanked(source) && !!this.behavior(source)?.agenda?.cycleHandCard && this.hand(actor).length > 0;
  }

  private beginCycleHand(actor: string, source: CardInstance): void {
    if (!this.canCycleHand(actor, source)) throw new Error("That agenda cannot cycle a card.");
    const entries = this.hand(actor).map(card => ({ id: card.id, generation: card.entryGeneration, key: card.secretKey }));
    this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "chooser", prompt: "Choose a card to put on the bottom of your deck.", publicPrompt: `${this.name(actor)} is choosing a hand card.`, options: entries.map(entry => ({ id: entry.id, label: this.def(this.state.instances[entry.id]).name })), min: 1, max: 1, resume: { flow: "agenda-cycle-hand", sourceId: source.id, sourceGeneration: source.entryGeneration, entries } }));
  }

  private finishCycleHand(actor: string, option: string, pending: PendingChoice): void {
    const source = this.state.instances[String(pending.resume.sourceId)], card = this.state.instances[option];
    const entries = pending.resume.entries as Array<{ id: string; generation: number; key: string }>;
    if (!source || source.entryGeneration !== pending.resume.sourceGeneration || !this.canCycleHand(actor, source) || !card || card.ownerSeat !== actor || card.zone !== "hand" || !entries.some(entry => entry.id === option && entry.generation === card.entryGeneration && entry.key === card.secretKey)) throw new Error("That hand card or agenda changed.");
    this.markRotated(source);
    this.moveZone(card, "deck"); card.entryGeneration += 1; card.faceDown = true; card.secretKey = `deck-${this.state.nextSerial++}`;
    this.state.deckOrder[actor] = [...(this.state.deckOrder[actor] ?? []).filter(id => id !== card.id), card.id];
    this.drawOne(actor, this.deck(actor));
    this.noteChance(actor, true); this.afterAction(actor, true);
  }

  private recoverySelection(actor:string,source:CardInstance,action:DiscardRecoveryAction):DiscardRecoveryPlan|undefined {
    if(action.kind!=="recover" || this.state.discardUnknown?.[actor]?.length)return undefined;
    const plan=prepareDiscardRecovery(this.state,actor,{selection:action.selection ?? "top",types:action.types,names:action.filter==="black-omega-fleet" ? ["Black Omega Auxiliary","Black Omega Fighters","Elite Black Omega"] : action.names},this.deps.catalog);
    if(!plan || (action.fromDiscard && plan.instanceId!==source.id))return undefined;
    if(action.filter==="unrestricted-military-conflict") {const conflict=this.behavior(this.state.instances[plan.instanceId])?.conflict;if(conflict?.conflictType!=="military" || !conflict.unrestrictedParticipation)return undefined;}
    return plan;
  }

  private recoveryMarkOptions(actor:string,source:CardInstance,action:DiscardRecoveryAction):Array<{id:string;label:string;generation:number}> {
    if(!action.purge)return [];
    const payers=action.purge.from==="source"?[source]:controlled(this.state,actor).filter(card=>this.inPlay(card) && this.def(card).primaryType==="character");
    return payers.flatMap(payer=>this.removableMarks(payer).filter(mark=>action.purge!.mark==="non-doom" ? mark!=="doom" : mark===action.purge!.mark).map(mark=>({id:`${payer.id}|${mark}`,label:`Purge ${mark} from ${this.def(payer).name}`,generation:payer.entryGeneration})));
  }

  private recoveryWarTargets(actor:string):string[] {
    return activeFactions(this.state).filter(other=>other.seatId!==actor && other.race!==faction(this.state,actor).race && this.state.tensions[tensionKey(faction(this.state,actor).race,other.race)]===5 && !this.racesAtWar(faction(this.state,actor).race,other.race)).map(other=>other.seatId);
  }

  private recoveryActionLegal(actor:string,source:CardInstance,action:DiscardRecoveryAction):boolean {
    const seat=faction(this.state,actor);
    if(action.fromDiscard ? source.ownerSeat!==actor || source.zone!=="discard" : source.controllerSeat!==actor || !this.inPlay(source) || source.faceDown || source.neutralized || source.neutralizedAtTurn===this.state.turn || this.hostTextBlanked(source))return false;
    if((action.rotate && (source.rotated || !this.canRotateCard(source,actor))) || this.actionBanned(source,`recovery:${action.id}`))return false;
    if(spendable(seat)<(action.influence ?? 0) || (action.loseInfluence && seat.influenceRating-action.loseInfluence<3) || (action.printedMilitary && (this.def(source).printedAbilities.military ?? 0)+(source.printedDelta.military ?? 0)<action.printedMilitary))return false;
    if(action.rotateAmbassador) {const ambassador=this.ambassadorCard(seat);if(!ambassador || ambassador.rotated || ambassador.neutralized || ambassador.neutralizedAtTurn===this.state.turn || !this.inPlay(ambassador))return false;}
    if(action.discardHand && this.hand(actor).length<action.discardHand)return false;
    if(action.purge && !this.recoveryMarkOptions(actor,source,action).length)return false;
    if(action.kind==="recover" && !this.recoverySelection(actor,source,action))return false;
    if(action.kind==="declare-war" && !this.recoveryWarTargets(actor).length)return false;
    return true;
  }

  private beginRecoveryAction(actor:string,sourceId:string,actionId:string):void {
    const source=this.state.instances[sourceId],action=this.behavior(source)?.discardRecoveryActions?.find(entry=>entry.id===actionId);
    if(!source || !action || !this.recoveryActionLegal(actor,source,action))throw new Error("That recovery action is unavailable.");
    const plan=action.kind==="recover"?this.recoverySelection(actor,source,action):undefined;
    const ambassador=action.rotateAmbassador?this.ambassadorCard(faction(this.state,actor)):undefined;
    const resume={flow:"discard-recovery-payment",sourceId,sourceGeneration:source.entryGeneration,actionId,plan,ambassadorId:ambassador?.id,ambassadorGeneration:ambassador?.entryGeneration};
    const marks=this.recoveryMarkOptions(actor,source,action);
    const hand=action.discardHand?this.hand(actor):[];
    const targets=action.kind==="declare-war"?this.recoveryWarTargets(actor):[];
    const options=action.purge?marks.map(({id,label})=>({id,label})):action.discardHand?hand.map(card=>({id:card.id,label:this.def(card).name})):targets.map(seat=>({id:seat,label:`Declare war against ${this.name(seat)}`}));
    if(!options.length){this.finishRecoveryAction(actor,this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Recovery",publicPrompt:"Recovery",options:[],min:0,max:0,resume}),[]);return;}
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:action.discardHand?"chooser":"public",prompt:action.label,publicPrompt:`${this.name(actor)} is choosing a payment or target for ${this.def(source).name}.`,options,min:action.discardHand ?? 1,max:action.discardHand ?? 1,resume:{...resume,marks,hand:hand.map(card=>({id:card.id,generation:card.entryGeneration,key:card.secretKey})),targets}}));
  }

  private finishRecoveryAction(actor:string,pending:PendingChoice,answers:string[]):void {
    const source=this.state.instances[String(pending.resume.sourceId)],action=this.behavior(source)?.discardRecoveryActions?.find(entry=>entry.id===pending.resume.actionId);
    if(!source || source.entryGeneration!==pending.resume.sourceGeneration || !action || !this.recoveryActionLegal(actor,source,action))throw new Error("That recovery source or payment changed.");
    const plan=pending.resume.plan as DiscardRecoveryPlan|undefined;
    const target=plan?validateDiscardRecovery(this.state,plan,this.deps.catalog):undefined;
    const current=action.kind==="recover"?this.recoverySelection(actor,source,action):undefined;
    if(action.kind==="recover" && (!target || current?.instanceId!==target.id))throw new Error("The eligible discard card changed.");
    const ambassador=action.rotateAmbassador?this.ambassadorCard(faction(this.state,actor)):undefined;
    if(action.rotateAmbassador && (ambassador?.id!==pending.resume.ambassadorId || ambassador?.entryGeneration!==pending.resume.ambassadorGeneration))throw new Error("The ambassador changed.");
    const markChoice=action.purge?this.recoveryMarkOptions(actor,source,action).find(option=>option.id===answers[0]):undefined;
    if(action.purge && (!markChoice || !(pending.resume.marks as Array<{id:string;generation:number}>).some(saved=>saved.id===markChoice.id && saved.generation===markChoice.generation)))throw new Error("That mark payment changed.");
    const discarded=action.discardHand?answers.map(id=>this.state.instances[id]):[];
    if(action.discardHand && (answers.length!==action.discardHand || new Set(answers).size!==answers.length || discarded.some(card=>!card || card.ownerSeat!==actor || card.zone!=="hand" || !(pending.resume.hand as Array<{id:string;generation:number;key:string}>).some(saved=>saved.id===card.id && saved.generation===card.entryGeneration && saved.key===card.secretKey))))throw new Error("Choose the required current hand cards.");
    if(action.kind==="declare-war" && (!(pending.resume.targets as string[]).includes(answers[0]) || !this.recoveryWarTargets(actor).includes(answers[0])))throw new Error("That war target changed.");
    if(action.influence){const error=applyInfluence(faction(this.state,actor),action.influence);if(error)throw new Error(error);}
    if(action.loseInfluence)loseInfluence(faction(this.state,actor),action.loseInfluence,3);
    if(action.printedMilitary)source.printedDelta.military=(source.printedDelta.military ?? 0)-action.printedMilitary;
    if(markChoice){const [id,mark]=markChoice.id.split("|");this.applyOps(actor,source,[{op:"purgeMark",mark:mark as MarkName,amount:1}],[id]);}
    if(action.rotate)this.rotateCard(source);
    if(ambassador)this.rotateCard(ambassador);
    beginCardAction(this.state,source,`recovery:${action.id}`);
    this.withDiscardBatch(()=>{for(const card of discarded)this.removeInstance(card,"discard");});
    if(action.kind==="grow-military")source.printedDelta.military=(source.printedDelta.military ?? 0)+1;
    if(action.kind==="declare-war")this.applyOps(actor,source,[{op:"declareWarState"}],[`seat:${answers[0]}`]);
    this.noteChance(actor,true);this.defer(actor,true);
    if(target){this.log("public",`${this.name(actor)} retrieves ${this.def(target).name} from discard.`);this.state.pendingDiscardRetrieval={cardId:target.id,seatId:actor,generation:target.entryGeneration,ownerSeat:target.ownerSeat};this.openResponses("discardRetrieve");}
    if(action.printedMilitary || action.kind==="grow-military")this.checkNeutralization(source);
  }

  private orderedDiscardSourceLegal(actor: string, source: CardInstance, activated: ActivatedBehavior): boolean {
    return Boolean(source && source.controllerSeat === actor && this.inPlay(source) && !this.hostTextBlanked(source) &&
      (!source.rotated || activated.allowRotated) && (!source.neutralized || activated.allowNeutralized) &&
      (source.neutralizedAtTurn !== this.state.turn || activated.allowNeutralized) && !this.actionBanned(source, "activate:default"));
  }

  private orderedDiscardCandidates(actor: string, activated: ActivatedBehavior, source?: CardInstance): CardInstance[] {
    const result: CardInstance[] = [];
    for (const seat of activeFactions(this.state)) {
      if ((activated.orderedDiscard === "bottom-to-deck") !== (seat.seatId === actor)) continue;
      if (this.state.discardUnknown?.[seat.seatId]?.length) continue;
      const pile = orderedDiscard(this.state, seat.seatId).map(id => this.state.instances[id]);
      const card = activated.orderedDiscard === "bottom-to-deck" ? pile[pile.length - 1] :
        activated.orderedDiscard === "borrow-character" ? pile.find(entry => this.def(entry).primaryType === "character") : pile[0];
      if (!card) continue;
      if (activated.orderedDiscard === "borrow-character") {
        // R2 2000-03-19: special sponsorship conditions are bypassed; must-replace is not.
        if (!this.identityAllows(this.def(card)) || this.behavior(card)?.character?.mustReplaceNamed || this.def(card).printedRace === "Drakh" || this.def(card).subtypes.includes("Drakh")) continue;
      }
      if (activated.orderedDiscard === "play-event" && (!source || this.def(card).primaryType !== "event" || !this.discardEventPreviewLegal(actor, source, card))) continue;
      result.push(card);
    }
    return result;
  }

  private promptOrderedDiscardEndReady(queue?: Array<{id:string;generation:number}>): void {
    const remaining = queue ?? Object.values(this.state.instances).filter(card => activatedOf(this.behavior(card))?.endReadyInfluenceCost !== undefined)
      .map(card => ({id:card.id,generation:card.entryGeneration}));
    while (remaining.length) {
      const source = this.state.instances[remaining[0].id], activated = activatedOf(this.behavior(source));
      if (source && source.entryGeneration === remaining[0].generation && activated && this.orderedDiscardSourceLegal(source.controllerSeat, source, activated) &&
          spendable(faction(this.state, source.controllerSeat)) >= activated.endReadyInfluenceCost! && this.orderedDiscardCandidates(source.controllerSeat, activated).length) {
        this.prompt(this.choice({chooserSeat:source.controllerSeat,kind:"list",optional:true,visibility:"public",prompt:"Rotate Blue Narn and apply 7 influence to move another player's top discard to the bottom of their deck?",publicPrompt:"Blue Narn may act at the end of the Ready Round.",options:[{id:"use",label:"Apply 7 influence and use Blue Narn"},{id:"decline",label:"Decline"}],min:1,max:1,resume:{flow:"ordered-discard-ready",queue:remaining}}));return;
      }
      remaining.shift();
    }
    this.leaveReady();
  }

  private beginOrderedDiscardAction(actor: string, source: CardInstance, readyQueue?: Array<{id:string;generation:number}>): void {
    const activated = activatedOf(this.behavior(source));
    if (!activated?.orderedDiscard || !this.orderedDiscardSourceLegal(actor, source, activated) ||
        (readyQueue && (source.entryGeneration !== readyQueue[0].generation || spendable(faction(this.state, actor)) < activated.endReadyInfluenceCost!))) throw new Error("That discard ability is unavailable.");
    const candidates = this.orderedDiscardCandidates(actor, activated, source);
    if (!candidates.length) throw new Error("No eligible ordered discard card.");
    this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose a discard card.",publicPrompt:`${this.name(actor)} is choosing a discard card.`,options:candidates.map(card=>({id:card.id,label:`${this.def(card).name} (${this.name(card.ownerSeat)})`})),min:1,max:1,
      resume:{flow:"ordered-discard-target",sourceId:source.id,sourceGeneration:source.entryGeneration,entries:candidates.map(card=>({id:card.id,generation:card.entryGeneration,owner:card.ownerSeat})),readyQueue}}));
  }

  private finishOrderedDiscardAction(actor: string, pending: PendingChoice, targetId: string): void {
    const source = this.state.instances[String(pending.resume.sourceId)], target = this.state.instances[targetId];
    const activated = activatedOf(this.behavior(source));
    const entries = pending.resume.entries as Array<{id:string;generation:number;owner:string}>;
    const readyQueue = pending.resume.readyQueue as Array<{id:string;generation:number}> | undefined;
    if (!source || source.entryGeneration !== pending.resume.sourceGeneration || !activated?.orderedDiscard || !this.orderedDiscardSourceLegal(actor, source, activated) ||
        !target || !entries.some(entry=>entry.id===target.id && entry.generation===target.entryGeneration && entry.owner===target.ownerSeat) || !this.orderedDiscardCandidates(actor, activated, source).some(card=>card.id===targetId)) throw new Error("That discard source or target changed.");
    if (activated.orderedDiscard === "play-event") {
      this.state.discardEventPlay = {actor,eventId:target.id,eventGeneration:target.entryGeneration,sourceId:source.id,sourceGeneration:source.entryGeneration,discardOwner:target.ownerSeat};
      this.commitDiscardEvent(actor, target);
      this.beginPlay(actor, target.id);return;
    }
    if (readyQueue) {const error=applyInfluence(faction(this.state,actor),activated.endReadyInfluenceCost!);if(error)throw new Error(error);}
    if (activated.rotate) this.rotateCard(source);
    if (!readyQueue) beginCardAction(this.state, source, "activate:default");
    if (activated.orderedDiscard === "borrow-character") {
      // A new entry has printed values, not the prior entry's marks, control or damage.
      const fresh = this.makeInstance(target.ownerSeat, target.definitionId, "hand");
      delete this.state.instances[fresh.id];
      const id=target.id,generation=target.entryGeneration;
      this.moveZone(target,"hand");
      for (const key of Object.keys(target)) delete (target as unknown as Record<string,unknown>)[key];
      Object.assign(target,fresh,{id,entryGeneration:generation,marks:{...this.def(fresh).printedMarks}});
      this.enterPlay(target,"support",actor,"returnToPlay");
      (this.state.borrowedDiscardCharacters ??= []).push({instanceId:id,generation:target.entryGeneration,turn:this.state.turn,ownerSeat:target.ownerSeat});
    } else this.concealInDeck(target.ownerSeat,[target.id]);
    this.log("public",`${this.def(source).name} retrieves ${this.def(target).name} from its owner's discard pile.`);
    if (readyQueue) this.promptOrderedDiscardEndReady(readyQueue.slice(1));
    else {this.noteChance(actor,true);this.defer(actor,true);}
  }

  private discardEventPermissionLegal(actor: string, card: CardInstance): boolean {
    const permission = this.state.discardEventPlay;
    if (!permission || permission.actor !== actor || permission.eventId !== card.id || permission.eventGeneration !== card.entryGeneration || permission.discardOwner !== card.ownerSeat) return false;
    if (permission.committed) return card.controllerSeat === actor && card.zone === "submitted";
    const source=this.state.instances[permission.sourceId],activated=activatedOf(this.behavior(source));
    return Boolean(source && source.entryGeneration===permission.sourceGeneration && activated?.orderedDiscard==="play-event" && this.orderedDiscardSourceLegal(actor,source,activated) && card.zone==="discard" && this.orderedDiscardCandidates(actor,activated).some(entry=>entry.id===card.id));
  }

  private discardEventPreviewLegal(actor: string, source: CardInstance, event: CardInstance): boolean {
    if ((this.def(event).printedRace === "Drakh" || this.def(event).subtypes.includes("Drakh")) && !faction(this.state,actor).drakh) return false;
    // Evaluate ordinary requirements after the ability's real discard payment, without
    // charging the live game or exposing a synthetic hand card to any observer.
    const preview = new Engine(this.state.matchId,this.state.manifest,[],1,this.deps,structuredClone(this.state));
    const selected=preview.state.instances[event.id];
    preview.moveZone(selected,"submitted");selected.controllerSeat=actor;
    preview.removeInstance(preview.state.instances[source.id],"discard");
    if (!preview.eventPlayLegal(actor,selected)) return false;
    const behavior=preview.behavior(selected)!.event!;
    const quotes=preview.targetsFor(actor,behavior.target).filter(target=>preview.eventCharacterTargetLegal(behavior,target) && preview.eventAdditionalTargetLegal(actor,behavior,target))
      .map(target=>preview.eventInfluenceCost(actor,selected,target.id));
    const cost=Math.min(preview.eventInfluenceCost(actor,selected,null),...quotes);
    return spendable(faction(preview.state,actor)) >= cost;
  }

  private commitDiscardEvent(actor: string, card: CardInstance): void {
    const permission=this.state.discardEventPlay;
    const source=permission ? this.state.instances[permission.sourceId] : undefined, activated=activatedOf(this.behavior(source));
    if (!permission || permission.actor!==actor || permission.eventId!==card.id || permission.eventGeneration!==card.entryGeneration ||
        !source || source.entryGeneration!==permission.sourceGeneration || !activated || !this.orderedDiscardSourceLegal(actor,source,activated) ||
        card.zone!=="discard" || orderedDiscard(this.state,card.ownerSeat)[0]!==card.id) throw new Error("The discard event permission changed.");
    // `submitted` is a transient play zone, never a fabricated card in anyone's hand.
    // Remove the selected event first: its original owner may also own Lhim/Dram.
    this.moveZone(card,"submitted");card.controllerSeat=actor;permission.committed=true;
    beginCardAction(this.state,source,"activate:default");
    this.removeInstance(source,"discard");
    this.log("public",`${this.name(actor)} discards ${this.def(source).name} to play ${this.def(card).name} from ${this.name(card.ownerSeat)}'s discard pile.`);
  }

  private beginActivate(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    const behavior = this.behavior(card);
    if (behavior?.agenda?.cycleHandCard) { this.beginCycleHand(actor, card); return; }
    if (!card || card.controllerSeat !== actor) throw new Error("That ability is not available.");
    if ((card.rotated && !(activatedOf(behavior)?.allowRotated || characterActivatedChoices(behavior).some(choice=>choice.allowRotated))) || (card.neutralized && !activatedOf(behavior)?.allowNeutralized)) throw new Error("That card cannot use its ability.");
    if ((behavior?.fleet?.activated || (activatedOf(behavior)?.validateTargets || activatedOf(behavior)?.requireRecentUnrestIncrease || characterActivatedChoices(behavior).some(choice => choice.validateTargets))) && ((card.neutralizedAtTurn === this.state.turn && !activatedOf(behavior)?.allowNeutralized) || this.hostTextBlanked(card) ||
        (card.zone !== "support" && card.zone !== "innerCircle" && !(card.zone==="agenda" && !card.faceDown && behavior?.agenda?.activated)))) throw new Error("That fleet cannot use its ability.");
    if (behavior?.character?.initiateConflictExtra) {
      this.beginInitiateConflictExtra(actor, instanceId);
      return;
    }
    const initial = activatedOf(behavior);
    if (initial?.discardMatchingAftermaths) {
      if (!this.activatedTargetLegal(actor,card,initial,undefined)) throw new Error("Not enough aftermath copies in play.");
      const copies = this.aftermathCopyCandidates(actor,card);
      this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:`Choose ${initial.discardMatchingAftermaths} aftermaths to discard.`,publicPrompt:`${this.name(actor)} is choosing aftermaths.`,options:copies.map(copy=>({id:copy.id,label:`${this.def(copy).name} on ${copy.attachedTo ? this.def(this.state.instances[copy.attachedTo]).name : this.name(actor)}`})),min:initial.discardMatchingAftermaths,max:initial.discardMatchingAftermaths,resume:{flow:"aftermath-copies",instanceId:card.id,generation:card.entryGeneration,generations:Object.fromEntries(copies.map(c=>[c.id,c.entryGeneration]))}}));return;
    }
    if (initial?.rotate && !this.canRotateCard(card, actor)) throw new Error("Unrest prevents rotating that location.");
    if (initial?.target === "none" && !this.activatedTargetLegal(actor, card, initial, undefined)) throw new Error("That ability is not legal.");
    const choices = characterActivatedChoices(behavior);
    if (choices.length > 1) {
      if((behavior?.group?.activatedChoices || choices.some(choice=>choice.currentAbilityCost || choice.opsTargetSelf)) && !choices.some(choice=>this.activatedChoiceHasTarget(actor,card,choice)))throw new Error("No legal group ability is available.");
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "activate-choice",
        optional: false,
        visibility: "public",
        prompt: `Choose an ability on ${this.def(card).name}.`,
        publicPrompt: `${this.name(actor)} is choosing an ability.`,
        options: choices.map((choice, index) => ({
          id: choice.choiceId ?? `choice:${index}`,
          label: choice.label ?? `Ability ${index + 1}`,
        })).filter((_, index) => (!card.rotated || choices[index].allowRotated) && spendable(faction(this.state, actor)) >= (choices[index].influenceCost ?? 0) && (!choices[index].requireCrusadePile || Boolean(this.state.crusadeHostId[actor])) && (!(behavior?.group?.activatedChoices || choices[index].currentAbilityCost || choices[index].opsTargetSelf) || this.activatedChoiceHasTarget(actor,card,choices[index])) && (!this.activeTurnRules("no-conflicts").length || !choices[index].ops.some(op => op.op === "generateConflict"))),
        min: 1,
        max: 1,
        resume: { flow: "activate-choice", instanceId, sourceGeneration: card.entryGeneration },
      }));
      return;
    }
    const activated = choices[0] ?? activatedOf(behavior);
    if (!activated) throw new Error("That ability is not available.");
    this.beginActivateWithChoice(actor, instanceId, activated.choiceId ?? "default", activated);
  }

  private beginActivateWithChoice(
    actor: string,
    instanceId: string,
    choiceKey: string,
    preselected?: ActivatedBehavior,
  ): void {
    const card = this.state.instances[instanceId];
    const behavior = this.behavior(card);
    const choices = characterActivatedChoices(behavior);
    const activated =
      preselected ??
      choices.find((choice, index) => (choice.choiceId ?? `choice:${index}`) === choiceKey) ??
      activatedOf(behavior);
    if (!card || !activated) throw new Error("That ability is not available.");
    if (activated.rotate && !this.canRotateCard(card, actor)) throw new Error("Unrest prevents rotating that location.");
    if (this.activeTurnRules("no-conflicts").length && activated.ops.some(op => op.op === "generateConflict")) throw new Error("No conflicts may be initiated this turn.");
    if(activated.target === "none" && activated.ops.some(op=>op.op==="repairLedFleet")) {
      const fleets=ledFleetIds(this.state,card).map(id=>this.state.instances[id]).filter(fleet=>!fleet.neutralized && fleet.controllerSeat===actor && !this.fleetRepairBlocked(fleet));
      if(!fleets.length)throw new Error("No led fleet can be repaired.");
      if(fleets.length===1){this.finishActivate(actor,instanceId,fleets[0].id);return;}
      this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose a led fleet to repair.",publicPrompt:"A player is choosing a led fleet.",options:fleets.map(fleet=>({id:fleet.id,label:this.def(fleet).name})),min:1,max:1,resume:{flow:"activate-led-fleet",instanceId,sourceGeneration:card.entryGeneration,targetGenerations:Object.fromEntries(fleets.map(fleet=>[fleet.id,fleet.entryGeneration]))}}));return;
    }
    if (activated.orderedDiscard) { this.beginOrderedDiscardAction(actor, card); return; }
    if (activated.target === "none") {
      this.finishActivate(actor, instanceId, null, undefined, undefined, activated);
      return;
    }
    let options: Array<{ id: string; label: string }> = [];
    if (activated.target === "any-in-play") {
      options = Object.values(this.state.instances).filter(target => this.activatedTargetLegal(actor, card, activated, target)).map(target => ({ id: target.id, label: this.def(target).name }));
    } else if (activated.target === "character" || activated.target === "controlled-character") {
      options = this.targetsFor(actor, activated.target === "controlled-character" ? "controlled-character" : "character")
        .filter((target) => {
          if ((activated.sustainedBoost || activated.validateTargets) && !this.activatedTargetLegal(actor, card, activated, target)) return false;
          if (activated.minTargetIntrigue !== undefined) {
            // Agent may target neutralized characters; use printed+delta intrigue (not currentAbility).
            if (baseAbility(target, this.def(target), "intrigue", this.state) < activated.minTargetIntrigue) return false;
          }
          if (activated.requireTeep) {
            // R1: teep = character whose Psi would be positive if fully healed.
            if ((this.def(target).printedAbilities.psi ?? 0) <= 0) return false;
          }
          if (activated.targetPrintedRace && this.race(target) !== activated.targetPrintedRace) {
            return false;
          }
          if (activated.maxTargetHighestAbility !== undefined) {
            const highest = greatestPreDamage(this.state, target, this.def(target), this.deps.catalog);
            if (highest > activated.maxTargetHighestAbility) return false;
          }
          if (activated.ops.some((op) => op.op === "rotateTarget") && (target.rotated || target.neutralized)) {
            return false;
          }
          return true;
        })
        .map((target) => ({ id: target.id, label: this.def(target).name }));
    } else if (activated.target === "fleet") {
      options = this.targetsFor(actor, "fleet")
        .filter((target) => activated.fleetTargetAnyFaction || target.controllerSeat === actor)
        .map((target) => ({ id: target.id, label: this.def(target).name }));
    } else if (activated.target === "fleet-or-location") {
      options = Object.values(this.state.instances).filter((target) => this.activatedTargetLegal(actor, card, activated, target))
        .map((target) => ({ id: target.id, label: this.def(target).name }));
    } else if (activated.target === "conflict") {
      options = this.state.conflicts
        .filter((conflict) => conflict.status === "initiated" && (!activated.conflictType || conflict.type === activated.conflictType) && (!activated.validateTargets || this.activatedTargetLegal(actor,card,activated,undefined,conflict.id)))
        .map((conflict) => ({ id: conflict.id, label: `${conflict.type} (${conflict.id})` }));
    } else if (activated.target === "faction") {
      options = this.turnOrder()
        .filter((seatId) => {
          if (!activated.allowSelfFactionTarget && seatId === actor) return false;
          if (activated.requireTargetDiscardNamed?.length) {
            const names = new Set(activated.requireTargetDiscardNamed.map((name) => name.toLowerCase()));
            const has = Object.values(this.state.instances).some(
              (entry) =>
                entry.zone === "discard" &&
                entry.ownerSeat === seatId &&
                names.has(this.def(entry).name.toLowerCase()),
            );
            if (!has) return false;
          }
          return true;
        })
        .map((seatId) => {
          const ambassador = this.ambassadorCard(faction(this.state, seatId));
          return {
            id: ambassador?.id ?? `seat:${seatId}`,
            label: this.name(seatId),
          };
        });
    } else if (activated.target === "group") {
      const actorRace = faction(this.state, actor).race;
      options = this.targetsFor(actor, "group")
        .filter((target) => {
          if (activated.requireOtherControllerRaceRestrictedGroup) {
            if (target.controllerSeat === actor) return false;
            const definition = this.def(target);
            if (!definition.raceRestricted || definition.printedRace !== actorRace) return false;
          }
          return true;
        })
        .map((target) => ({ id: target.id, label: this.def(target).name }));
    } else if (activated.target === "discard-location-other") {
      options = Object.values(this.state.instances)
        .filter(
          (entry) =>
            entry.zone === "discard" &&
            entry.ownerSeat !== actor &&
            this.def(entry).primaryType === "location" &&
            this.identityAllows(this.def(entry)) &&
            this.def(entry).printedCost !== null,
        )
        .map((entry) => ({ id: entry.id, label: this.def(entry).name }));
    } else if (activated.target === "captured-non-homeworld-location") {
      options = controlled(this.state, actor)
        .filter((entry) => {
          if (this.def(entry).primaryType !== "location") return false;
          if (!entry.capturedFromSeat) return false;
          const traits = this.def(entry).boldTraits.join(" ");
          if (this.behavior(entry)?.location?.racialHomeworld || /homeworld/i.test(traits) || /homeworld/i.test(this.def(entry).name)) return false;
          return true;
        })
        .map((entry) => ({ id: entry.id, label: this.def(entry).name }));
    }
    const choiceId = activated.choiceId ?? choiceKey;
    if (activated.requireRecentUnrestIncrease) options = options.filter((option) => this.unrestIncreasedSinceAction(actor, this.targetSeat([option.id], actor)));
    if (activated.validateTargets || behavior?.fleet?.activated) options = options.filter((option) => this.activatedTargetLegal(actor, card, activated, this.state.instances[option.id], option.id));
    if (options.length === 0) throw new Error("There is no legal target for that ability.");
    if (options.length === 1) {
      this.finishActivate(actor, instanceId, options[0].id, undefined, undefined, activated);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "target",
      optional: false,
      visibility: "public",
      prompt: "Choose a target for the ability.",
      publicPrompt: `${this.name(actor)} is choosing an ability target.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "activate-target", instanceId, choiceId, sourceGeneration: card.entryGeneration, targetGenerations: Object.fromEntries(options.filter(option => this.state.instances[option.id]).map(option => [option.id, this.state.instances[option.id].entryGeneration])) },
    }));
  }

  private crusadeDraw(actor: string, hostId: string): void {
    const host = this.state.instances[hostId];
    if (!host || host.controllerSeat !== actor || this.state.crusadeHostId[actor] !== host.id) {
      throw new Error("That Crusade enhancement is not available.");
    }
    if (host.rotated || host.neutralized) throw new Error("A Crusade must be ready to draw.");
    const order = this.state.crusadeOrder[actor] ?? [];
    if (order.length === 0) {
      // CRU03: empty Crusade pile is not ordinary deck exhaustion.
      this.log("public", `${this.name(actor)} finds the Crusade pile empty.`);
      this.markRotated(host);
      this.noteChance(actor, true);
      this.afterAction(actor, true);
      return;
    }
    const topId = order[0];
    const top = this.state.instances[topId];
    if (!top || top.zone !== "crusade") throw new Error("Crusade pile is corrupt.");
    this.state.crusadeOrder[actor] = order.slice(1);
    this.moveZone(top, "hand");
    top.faceDown = true;
    this.markRotated(host);
    this.log("public", `${this.name(actor)} draws from the Crusade pile.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private finishActivate(
    actor: string,
    instanceId: string,
    targetId: string | null,
    signedAmount?: number,
    destinationFactionSeat?: string,
    activatedOverride?: ActivatedBehavior,
    chosenMark?: MarkName,
    variableAmount?: number,
    strengthChoice?:{paid:number;role:"support"|"oppose";sideSeat?:string},
    namedRotation?:{id:string;generation:number},
  ): void {
    const card = this.state.instances[instanceId];
    const behavior = this.behavior(card);
    const activated = activatedOverride ?? activatedOf(behavior);
    if (!card || !activated) throw new Error("That ability is not available.");
    if (activated.rotate && !this.canRotateCard(card, actor)) throw new Error("Unrest prevents rotating that location.");
    if (behavior?.fleet?.activated || activated.validateTargets) {
      if (card.controllerSeat !== actor || (card.rotated && !activated.allowRotated) || card.neutralized || card.neutralizedAtTurn === this.state.turn || this.hostTextBlanked(card) ||
          (card.zone !== "support" && card.zone !== "innerCircle" && !(card.zone==="agenda" && !card.faceDown && behavior?.agenda?.activated))) throw new Error("That card cannot use its ability.");
      if (!this.activatedTargetLegal(actor, card, activated, targetId ? this.state.instances[targetId] : undefined, targetId ?? undefined)) throw new Error("Choose a legal target.");
    }
    if(activated.requireInfluenceRewardRace && targetId){
      const conflict=this.state.conflicts.find(c=>c.id===targetId)!;
      if(conflict.multiSide){
        const seats=activeFactions(this.state).map(f=>f.seatId);
        if(!strengthChoice){this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose the conflict side to support.",publicPrompt:`${this.name(actor)} is choosing a side.`,options:seats.map(id=>({id,label:this.name(id)})),min:1,max:1,resume:{flow:"activate-group-support-side",instanceId,generation:card.entryGeneration,targetId,choiceId:activated.choiceId}}));return;}
        if(!strengthChoice.sideSeat||!seats.includes(strengthChoice.sideSeat))throw new Error("Choose an active conflict side.");
      }
    }
    if (activated.requireRecentUnrestIncrease) {
      if (card.controllerSeat !== actor || card.rotated || card.neutralized || card.neutralizedAtTurn === this.state.turn || this.hostTextBlanked(card) || (card.zone !== "support" && card.zone !== "innerCircle")) throw new Error("That character cannot act.");
      if (!targetId || !this.unrestIncreasedSinceAction(actor, this.targetSeat([targetId], actor))) throw new Error("That unrest did not increase since your last action.");
    }
    if(activated.rotateNamedCost && !namedRotation){
      const candidates=this.namedRotationCandidates(actor,card,activated);if(!candidates.length)throw new Error("The additional rotation cost is unavailable.");
      this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:`Choose ${activated.rotateNamedCost.name ?? activated.rotateNamedCost.trait} to rotate.`,publicPrompt:`${this.name(actor)} is choosing an additional rotation cost.`,options:candidates.map(c=>({id:c.id,label:this.def(c).name})),min:1,max:1,resume:{flow:"activate-named-rotation",instanceId,generation:card.entryGeneration,targetId,targetGeneration:targetId?this.state.instances[targetId]?.entryGeneration:undefined,choiceId:activated.choiceId,entries:Object.fromEntries(candidates.map(c=>[c.id,c.entryGeneration]))}}));return;
    }
    if(namedRotation && !this.namedRotationCandidates(actor,card,activated).some(c=>c.id===namedRotation.id&&c.entryGeneration===namedRotation.generation))throw new Error("The additional rotation source changed.");
    if(activated.pickOwnTensionRace){
      const races=this.ownTensionRaces(actor);
      if(!destinationFactionSeat){this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose a race for your tension change.",publicPrompt:`${this.name(actor)} is choosing a tension destination.`,options:races.map(race=>({id:`race:${race}`,label:race})),min:1,max:1,resume:{flow:"activate-own-tension-race",instanceId,generation:card.entryGeneration}}));return;}
      if(!destinationFactionSeat.startsWith("race:") || !races.includes(destinationFactionSeat.slice(5)))throw new Error("That tension destination is not legal.");
    }
    if (activated.rotateTargetAndPurgeMark) {
      const target = this.state.instances[targetId ?? ""];
      if (!target) throw new Error("Choose a character.");
      const marks = this.removableMarks(target);
      if (!chosenMark) {
        this.prompt(this.choice({ chooserSeat: actor, kind: "list", optional: false, visibility: "public", prompt: "Choose one mark to remove.", publicPrompt: `${this.name(actor)} is choosing a mark to remove.`, options: marks.map((mark) => ({ id: mark, label: mark })), min: 1, max: 1, resume: { flow: "activate-purge-mark", instanceId, targetId } })); return;
      }
      if (!marks.includes(chosenMark)) throw new Error("That mark cannot be removed.");
    }
    if (activated.pickTensionDestinationFaction && !destinationFactionSeat && targetId) {
      const fromSeat = this.targetSeat([targetId], actor);
      const destinations = this.turnOrder().filter((seatId) => seatId !== fromSeat);
      if (destinations.length === 0) throw new Error("There is no legal destination faction.");
      if (destinations.length === 1) {
        this.finishActivate(actor, instanceId, targetId, signedAmount, destinations[0], activated);
        return;
      }
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "tension-destination",
        optional: false,
        visibility: "public",
        prompt: "Choose the faction that tension is directed toward.",
        publicPrompt: `${this.name(actor)} is choosing a tension destination.`,
        options: destinations.map((seatId) => ({
          id: `seat:${seatId}`,
          label: this.name(seatId),
        })),
        min: 1,
        max: 1,
        resume: {
          flow: "tension-destination",
          mode: "activate",
          instanceId,
          targetId: targetId ?? "",
        },
      }));
      return;
    }
    if (activated.signedDelta && signedAmount === undefined) {
      const base = activated.ops.find(
        (op) =>
          op.op === "adjustUnrest" ||
          op.op === "adjustTension" ||
          op.op === "adjustTensionBetweenFactions" || op.op === "adjustTensionFromTargetRace",
      );
      const magnitude = base && "amount" in base ? Math.abs(base.amount) : 1;
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "signed-delta",
        optional: false,
        visibility: "public",
        prompt: `Choose +${magnitude} or −${magnitude}.`,
        publicPrompt: `${this.name(actor)} is choosing a signed amount.`,
        options: [
          { id: `delta:+${magnitude}`, label: `+${magnitude}` },
          { id: `delta:-${magnitude}`, label: `−${magnitude}` },
        ],
        min: 1,
        max: 1,
        resume: {
          flow: "signed-delta",
          instanceId,
          targetId: targetId ?? "",
          mode: "activate",
          sourceGeneration: card.entryGeneration,
          destinationFactionSeat: destinationFactionSeat ?? "",
        },
      }));
      return;
    }
    if (activated.target === "discard-location-other") {
      const target = this.state.instances[targetId ?? ""];
      if (!target || target.zone !== "discard" || target.ownerSeat === actor || this.def(target).primaryType !== "location" || !this.identityAllows(this.def(target))) throw new Error("That discarded location cannot be sponsored.");
    }
    if(activated.paidConflictStrength){
      const conflict=this.state.conflicts.find(entry=>entry.id===targetId && entry.status==="initiated");
      if(!conflict)throw new Error("Choose an active conflict.");
      const maximum=Math.max(0,Math.floor(spendable(faction(this.state,actor))-(activated.influenceCost??0))),per=activated.paidConflictStrength.perPoint;
      const roles:Array<{role:"support"|"oppose";sideSeat?:string}>=conflict.multiSide?activeFactions(this.state).map(entry=>({role:"support",sideSeat:entry.seatId})):[{role:"support",sideSeat:conflict.initiatorSeat},{role:"oppose"}];
      if(!strengthChoice){
        this.prompt(this.choice({chooserSeat:actor,kind:"list",optional:false,visibility:"public",prompt:"Choose payment and conflict strength.",publicPrompt:`${this.name(actor)} is choosing payment and a side.`,options:roles.flatMap(side=>Array.from({length:maximum+1},(_,paid)=>({id:`${side.role}:${side.sideSeat?side.sideSeat+":" : ""}${paid}`,label:`Apply ${paid}: +${Math.floor(paid/per)} ${side.role}${side.sideSeat?` for ${this.name(side.sideSeat)}`:""}`}))),min:1,max:1,resume:{flow:"activated-conflict-strength",instanceId,generation:card.entryGeneration,conflictId:conflict.id}}));return;
      }
      if(!Number.isInteger(strengthChoice.paid) || strengthChoice.paid<0 || strengthChoice.paid>maximum || !roles.some(side=>side.role===strengthChoice.role && side.sideSeat===strengthChoice.sideSeat))throw new Error("That payment or side is no longer legal.");
      const error=applyInfluence(faction(this.state,actor),strengthChoice.paid);if(error)throw new Error(error);
    }
    if (activated.variableInfluence) {
      const target = targetId ? this.state.instances[targetId] : card;
      if (!target || !this.variableTargetLegal(actor, activated.variableInfluence, target)) throw new Error("Choose a legal target.");
      if (variableAmount === undefined) { this.promptVariableInfluence(actor, card, target, activated.variableInfluence, "activate", targetId); return; }
      this.validateVariableInfluence(actor, target, activated.variableInfluence, variableAmount);
      const error = applyInfluence(faction(this.state, actor), variableAmount); if (error) throw new Error(error);
    }
    if(activated.currentAbilityCost){const spec=activated.currentAbilityCost;const error=applyInfluence(faction(this.state,actor),Math.ceil(currentAbility(this.state,card,this.def(card),spec.ability,this.deps.catalog)/spec.divisor));if(error)throw new Error(error);}
    if (activated.influenceCost || activated.readyAction?.cost) {
      const paymentError = applyInfluence(faction(this.state, actor), (activated.influenceCost ?? 0) + (activated.readyAction && targetId ? this.readyActionCost(activated.readyAction, this.state.instances[targetId]) : 0));
      if (paymentError) throw new Error(paymentError);
    }
    if (activated.payTargetPrintedCost && targetId) {
      const target = this.state.instances[targetId];
      const cost = target ? this.def(target).printedCost : null;
      if (cost === null || cost === undefined) throw new Error("That target has no printed cost.");
      const paymentError = applyInfluence(faction(this.state, actor), Math.max(0,cost-(activated.payTargetPrintedCostWithoutDiscount?0:faction(this.state,actor).bankedSponsorshipDiscount ?? 0)));
      if (paymentError) throw new Error(paymentError);
    }
    if (activated.printedPayment) {
      const ability = activated.printedPayment.ability;
      const printed = (this.def(card).printedAbilities[ability] ?? 0) + (card.printedDelta[ability] ?? 0);
      if (printed < activated.printedPayment.amount) throw new Error("Printed ability payment is insufficient.");
      card.printedDelta[ability] = (card.printedDelta[ability] ?? 0) - activated.printedPayment.amount;
    }
    if (namedRotation) this.rotateCard(this.state.instances[namedRotation.id],actor);
    if (activated.rotate) this.rotateCard(card);
    if (this.actionBanned(card,`activate:${activated.choiceId ?? "default"}`)) throw new Error("That canceled ability cannot be repeated this turn.");
    const action = beginCardAction(this.state, card, `activate:${activated.choiceId ?? "default"}`);
    const previousActionId = this.currentSourceActionId;
    this.currentSourceActionId = action.id;
    try {
      if(activated.oncePerTargetPerTurn && targetId)(card.activationTargetUses??=[]).push({turn:this.state.turn,generation:card.entryGeneration,seatId:this.targetSeat([targetId],actor)});
      if(activated.fixedRewardSupport && targetId){
        const conflict=this.state.conflicts.find(c=>c.id===targetId)!;
        this.applyOps(actor,card,[{op:"conflictStrength",role:"support",sideSeat:conflict.multiSide?(strengthChoice?.sideSeat??actor):conflict.initiatorSeat,amount:activated.fixedRewardSupport}],[targetId]);
      }
      if(activated.oppositionPerInitiatorUnrest && targetId){const conflict=this.state.conflicts.find(c=>c.id===targetId)!;this.applyOps(actor,card,[{op:"conflictStrength",role:"oppose",amount:activated.oppositionPerInitiatorUnrest*faction(this.state,conflict.initiatorSeat).unrest}],[targetId]);}
      if(strengthChoice && activated.paidConflictStrength)this.applyOps(actor,card,[{op:"conflictStrength",role:strengthChoice.role,sideSeat:strengthChoice.sideSeat,amount:Math.floor(strengthChoice.paid/activated.paidConflictStrength.perPoint)}],[targetId!]);
      if (activated.sustainedBoost) this.startSustainedBoost(actor, card, activated, targetId);
      if (activated.rotateTargetAndPurgeMark && chosenMark && targetId) {
        this.rotateCard(this.state.instances[targetId]);
        this.applyOps(actor, card, [{ op: "purgeMark", mark: chosenMark, amount: 1 }], [targetId]);
      }
      if (behavior?.character?.replaceSheridanReborn) {
        this.replaceWithSheridanReborn(actor, card);
      } else {
        const ops =
          signedAmount === undefined
            ? activated.ops
            : activated.ops.map((op) =>
                (op.op === "adjustUnrest" && !activated.pickOwnTensionRace) ||
                op.op === "adjustTension" ||
                op.op === "adjustTensionBetweenFactions" || op.op === "adjustTensionFromTargetRace"
                  ? { ...op, amount: signedAmount }
                  : op,
              );
        const targets = activated.opsTargetSelf ? [card.id] : activated.pickOwnTensionRace ? [`seat:${actor}`] : targetId ? [targetId] : [];
        if (destinationFactionSeat) targets.push(destinationFactionSeat.startsWith("race:")?destinationFactionSeat:`seat:${destinationFactionSeat}`);
        this.applyOps(actor, card, [...ops, ...(activated.variableInfluence ? this.variableInfluenceOps(activated.variableInfluence, targetId ? this.state.instances[targetId] : card, variableAmount!) : [])], targets.length ? targets : activated.variableInfluence ? [card.id] : targets);
      }
      if (activated.discardSelf) {
        this.removeInstance(card, "discard");
      }
    } finally { this.currentSourceActionId = previousActionId; }
    this.log("public", `${this.name(actor)} uses ${this.def(card).name}'s ability.`);
    this.noteChance(actor, true);
    if (this.state.pending) this.defer(actor, true);
    else this.afterAction(actor, true);
  }

  private beginInitiateConflictExtra(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    if (!card || card.controllerSeat !== actor) throw new Error("That ability is not available.");
    const conflicts = this.hand(actor).filter((entry) => this.behavior(entry)?.conflict);
    if (conflicts.length === 0) throw new Error("Sheridan Reborn needs a conflict card in hand.");
    const prior = this.state.actionOrdinal[actor] ?? 0;
    const cost = 3 * prior;
    if (spendable(faction(this.state, actor)) < cost) throw new Error("Not enough influence for the additional conflict.");
    if (conflicts.length === 1) {
      this.finishInitiateConflictExtra(actor, instanceId, conflicts[0].id);
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "initiate-conflict-extra",
      optional: false,
      visibility: "public",
      prompt: "Choose a conflict card to initiate (additional conflict).",
      publicPrompt: `${this.name(actor)} is initiating an additional conflict.`,
      options: conflicts.map((entry) => ({ id: entry.id, label: this.def(entry).name })),
      min: 1,
      max: 1,
      resume: { flow: "initiate-conflict-extra", instanceId },
    }));
  }

  private finishInitiateConflictExtra(actor: string, instanceId: string, conflictCardId: string): void {
    const sheridan = this.state.instances[instanceId];
    const conflictCard = this.state.instances[conflictCardId];
    const behavior = this.behavior(conflictCard);
    if (!sheridan || !conflictCard || conflictCard.zone !== "hand" || conflictCard.ownerSeat !== actor || !behavior?.conflict) {
      throw new Error("That additional conflict is not legal.");
    }
    const prior = this.state.actionOrdinal[actor] ?? 0;
    const paymentError = applyInfluence(faction(this.state, actor), 3 * prior + this.shadowCardSurcharge(faction(this.state, actor), this.def(conflictCard)));
    if (paymentError) throw new Error(paymentError);
    this.markRotated(sheridan);
    this.moveZone(conflictCard, "support");
    conflictCard.faceDown = false;
    if (this.def(conflictCard).identityClass === "unique") this.consumeUnique(conflictCard);
    this.addConflict({
      origin: "card",
      initiatorSeat: actor,
      type: behavior.conflict.conflictType,
      cardInstanceId: conflictCard.id,
      behaviorId: behavior.id,
      faceDown: false,
      resolveFirst: behavior.conflict.resolveFirst,
      rewardMargin: behavior.conflict.rewardMargin,
      multiSide: behavior.conflict.multiSide,
      war: behavior.conflict.war,
      automaticOpposition: behavior.conflict.automaticOpposition,
      status: "initiated",
    });
    this.log("public", `${this.name(actor)} initiates an additional ${behavior.conflict.conflictType} conflict with ${this.def(sheridan).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private replaceWithSheridanReborn(actor: string, lorien: CardInstance): void {
    const seat = faction(this.state, actor);
    const ambassador = this.ambassadorCard(seat);
    if (!ambassador || this.def(ambassador).personalityKey !== "john-sheridan") {
      throw new Error("Lorien requires John Sheridan as your ambassador.");
    }
    const reborn = this.hand(actor).find((card) => card.definitionId === "published.sheridan-reborn");
    if (!reborn) throw new Error("Sheridan Reborn must be in your hand.");
    const marks = { ...ambassador.marks };
    const attachments = Object.values(this.state.instances).filter((card) => card.attachedTo === ambassador.id);
    // Same personality key: remove John without permanently barring the reborn printing.
    this.moveZone(ambassador, "removed");
    ambassador.attachedTo = null;
    ambassador.leaderOf = null; ambassador.additionalLeaderOf = undefined;
    this.enterPlay(reborn, "innerCircle", actor, "replace");
    reborn.marks = marks;
    for (const attached of attachments) {
      attached.attachedTo = reborn.id;
      this.moveZone(attached, "support");
    }
    this.assignAmbassador(actor, reborn);
    this.log("public", `${this.name(actor)} replaces John Sheridan with Sheridan Reborn (authorized transfer).`);
    void lorien;
  }

  private reverseEventPlay(actor: string, playId: string | undefined): void {
    const play = this.state.eventPlays.find((entry) => entry.id === playId);
    if (!play || play.reversed) throw new Error("That event play cannot be reversed.");
    const reason=this.eventIrreversibleReason(play);if (reason) throw new Error(reason);
    if (!this.eligibleReversiblePlays(actor).some((entry) => entry.id === play.id)) {
      throw new Error("That event was not played since your last act.");
    }
    for (const opId of play.operationIds) {
      const op = this.state.operations.find((entry) => entry.id === opId);
      if (!op || op.reversed || !op.reversible) continue;
      if (op.kind === "gainInfluence") {
        loseInfluence(faction(this.state, op.seatId), op.amount, 3);
        op.reversed = true;
      } else this.reverseBenefit(op);
    }
    const recipients = new Set(play.operationIds.flatMap((id) => {
      const target = this.state.operations.find((entry) => entry.id === id)?.targetInstanceId;
      return target ? [target] : [];
    }));
    for (const id of recipients) {
      const target = this.state.instances[id];
      if (target && (target.zone === "support" || target.zone === "innerCircle")) this.checkNeutralization(target);
    }
    play.reversed = true;
    const source=play.sourceInstanceId?this.state.instances[play.sourceInstanceId]:undefined;
    if(source && [...this.state.eventPlays].reverse().find(entry=>entry.sourceInstanceId===source.id)?.id===play.id && play.sourceEntryGeneration===source.entryGeneration && this.behavior(source)?.event?.staysUntilEndOfTurn && this.inPlay(source))this.removeInstance(source,"discard");
    this.log("public", `${this.name(actor)} reverses ${this.deps.catalog.get(play.definitionId)?.name ?? "an event"} (Not Meant to Be).`);
  }

  private consumeUnique(card: CardInstance): void {
    const identity = this.def(card).identityKey;
    if (!this.state.usedUnique.includes(identity)) {
      this.state.usedUnique.push(identity);
      this.state.operations.push({ id: `op-${this.state.nextSerial++}`, kind: "uniqueUse", seatId: card.ownerSeat, amount: 1, reversible: false, reversed: false, irreversibility: "Unique use remains after reversal." });
    }
  }

  private attachedDescendants(hostId:string):CardInstance[] {
    const result:CardInstance[]=[],seen=new Set([hostId]);
    const visit=(id:string)=>{for(const card of Object.values(this.state.instances))if(card.attachedTo===id && this.inPlay(card)){
      if(seen.has(card.id))throw new Error("Attachment cycle.");
      seen.add(card.id);result.push(card);visit(card.id);
    }};
    visit(hostId);return result;
  }

  private removeInstance(card: CardInstance, zone: "discard" | "removed"): void {
    if(zone==="discard" && card.zone==="agenda" && this.behavior(card)?.agenda?.major)return;
    this.withDiscardBatch(() => {
      const definition = this.def(card);
      const priorHost = card.attachedTo ? this.state.instances[card.attachedTo] : undefined;
      let dest = zone;
      if (
        dest === "discard" &&
        card.neutralized &&
        this.behavior(card)?.character?.cannotDiscardWhileNeutralized
      ) {
        throw new Error(`${definition.name} is not discarded when neutralized.`);
      }
      if (
        dest === "discard" &&
        (card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda") &&
        this.behavior(card)?.character?.removeFromGameWhenLeavingPlay
      ) {
        dest = "removed";
      }
      const wasLocation =
        definition.primaryType === "location" &&
        (card.zone === "support" || card.zone === "innerCircle");
      const locationId = card.id;
      if (definition.personalityKey && dest === "removed") this.state.removedPersonalities.push(definition.personalityKey);
      for (const link of this.state.grantLinks.filter((entry) => entry.sourceInstanceId === card.id)) {
        const host = this.ambassadorCard(faction(this.state, link.recipientSeat));
        if (host) host.marks[link.mark] = Math.max(0, (host.marks[link.mark] ?? 0) - link.amount);
      }
      this.state.grantLinks = this.state.grantLinks.filter((entry) => entry.sourceInstanceId !== card.id);
      for (const attached of this.attachedDescendants(card.id)) this.moveZone(attached, "discard");
      this.moveZone(card, dest);
      card.attachedTo = null;
      card.hostAbilitySelection = undefined;
      card.hostAbilitySnapshot = undefined;
      card.aftermathDevelopment = undefined;
      card.constructionTokens = undefined;
      card.linkedInstanceId = null;
      card.leaderOf = null; card.additionalLeaderOf = undefined;
      card.continuous = [];
      card.abilityConversions = undefined;
      card.participationGuards = undefined;
      card.loyaltyRace = undefined;
      card.printedDelta = {};
      card.enhancedFactionSeat = undefined;
      card.combatRestrictions = [];
      card.sustainedAbility = undefined;
      card.neutralizedAtGeneration = null;
      card.readySkips = undefined;
      card.entryGeneration += 1;
      this.reconcileAttachedMarkPurges();
      if (wasLocation) this.notifyLinkedLocationLeft(locationId);
      if (priorHost && this.inPlay(priorHost)) this.checkNeutralization(priorHost);
    });
  }

  private hostCannotLeadFleets(character: CardInstance): boolean {
    return Object.values(this.state.instances).some((card) => {
      if (card.attachedTo !== character.id) return false;
      if (card.neutralized || (card.zone !== "support" && card.zone !== "innerCircle")) return false;
      return Boolean(this.behavior(card)?.enhancement?.hostCannotLeadFleets);
    });
  }

  /** Chain of Command: ready higher-Leadership characters in the host faction block leading. */
  private chainOfCommandBlocksLead(character: CardInstance): boolean {
    const seatId = character.controllerSeat;
    const active = Object.values(this.state.instances).some((card) => {
      if (card.neutralized || (card.zone !== "support" && card.zone !== "innerCircle")) return false;
      if (!this.behavior(card)?.aftermath?.hostFactionLeadRequiresHighestReadyLeadership) return false;
      const host = card.attachedTo ? this.state.instances[card.attachedTo] : undefined;
      return Boolean(host && host.controllerSeat === seatId);
    });
    if (!active) return false;
    const myLead = currentAbility(this.state, character, this.def(character), "leadership", this.deps.catalog);
    return Object.values(this.state.instances).some((other) => {
      if (other.id === character.id) return false;
      if (other.controllerSeat !== seatId) return false;
      if (other.zone !== "support" && other.zone !== "innerCircle") return false;
      if (this.def(other).primaryType !== "character") return false;
      if (other.rotated || other.neutralized || other.neutralizedAtTurn === this.state.turn) return false;
      const lead = currentAbility(this.state, other, this.def(other), "leadership", this.deps.catalog);
      return lead > myLead;
    });
  }

  /** Seat of Power: discard host when the linked location is captured or leaves play. */
  private notifyLinkedLocationLeft(locationId: string): void {
    for (const enhancement of Object.values(this.state.instances)) {
      if (enhancement.linkedInstanceId !== locationId) continue;
      if (!this.behavior(enhancement)?.enhancement?.discardHostWhenLinkedLocationLeaves) continue;
      const hostId = enhancement.attachedTo;
      const host = hostId ? this.state.instances[hostId] : undefined;
      enhancement.linkedInstanceId = null;
      if (host && (host.zone === "support" || host.zone === "innerCircle")) {
        this.removeInstance(host, "discard");
        this.log("public", `${this.def(host).name} is discarded (linked location left play).`);
      }
    }
  }

  private replaceLimited(actor: string, targetId: string | undefined): void {
    const target = targetId ? this.state.instances[targetId] : undefined;
    if (!target || target.controllerSeat !== actor) throw new Error("Choose a character to replace.");
    const allowed = this.behavior(target)?.character?.replaceableByNames;
    const replacement = this.hand(actor).find((card) => {
      if (this.def(card).primaryType !== "character" || card.id === target.id) return false;
      if (this.canFreeReplace(target, card) || this.canNamedReplace(target, card)) return true;
      if (allowed?.length && !allowed.some((name) => name.toLowerCase() === this.def(card).name.toLowerCase())) {
        return false;
      }
      return !allowed?.length;
    });
    if (allowed?.length && !replacement) {
      throw new Error(`That character may only be replaced by ${allowed.join(" or ")}.`);
    }
    if (replacement) {
      this.finishReplace(actor, target.id, replacement.id, {
        free: Boolean(this.canFreeReplace(target, replacement)),
        transferMarks: Boolean(target.freeReplaceWithName),
      });
      return;
    }
    const personality = this.def(target).personalityKey;
    this.moveZone(target, "removed");
    if (personality) this.state.removedPersonalities.push(personality);
    this.withDiscardBatch(() => {
      for (const attached of Object.values(this.state.instances).filter((card) => card.attachedTo === target.id)) {
        for(const child of this.attachedDescendants(attached.id))this.moveZone(child,"discard");
        this.moveZone(attached, "discard");
        attached.attachedTo = null;
      }
    });
  }

  /** R1 p16: beneficiary may rotate its assistant even in another faction. */
  private canAssist(actor: string, source: CardInstance): boolean {
    const seat = faction(this.state, actor), ambassador = this.ambassadorCard(seat);
    if (this.def(source).primaryType !== "character" || !ambassador || !this.inPlay(ambassador) || !this.inPlay(source) || source.rotated || source.neutralized || source.neutralizedAtTurn === this.state.turn || this.actionBanned(source, "assist")) return false;
    const conditional=!this.hostTextBlanked(source) && this.behavior(source)?.character?.assistantIfAmbassadorTrait;
    if(conditional && source.controllerSeat===actor && hasCharacterTrait(ambassador,this.def(ambassador),conditional,this.state,this.deps.catalog))return true;
    return this.effectiveBoldTraits(source).some(trait => [...trait.matchAll(/(Human|Minbari|Centauri|Narn|Non-Aligned|Psi Corps|Drakh)( Home Faction)? Ambassador['’]s Assistant\b/gi)].some(match => {
      const race = match[1], home = Boolean(match[2]);
      if (home) return seat.homeFaction && race === seat.race;
      if (race === "Psi Corps") return seat.psiCorps;
      if (race !== seat.race) return false;
      return race === "Drakh" ? seat.drakh && this.race(ambassador) === "Drakh" : !seat.homeFaction && !seat.psiCorps;
    }));
  }

  private assist(actor: string, option: string): void {
    const [, sourceId, mode] = option.split(":"), source = this.state.instances[sourceId];
    if (!source || !this.canAssist(actor, source) || (mode !== "abilities" && mode !== "discount")) throw new Error("That assistant action is not legal.");
    const seat = faction(this.state, actor), target = this.ambassadorCard(seat)!;
    this.rotateCard(source);
    const action = beginCardAction(this.state, source, "assist");
    action.assistance = { ambassadorId: target.id, generation: target.entryGeneration, seatId: actor, mode };
    const dedicated = this.assistantImprovement(source);
    if (mode === "discount") (seat.assistantDiscounts ??= []).push({ ambassadorId: target.id, generation: target.entryGeneration, turn: this.state.turn, amount: dedicated, actionId: action.id });
    else {
      const printedBonus = dedicated === 1 && !this.hostTextBlanked(source) && Boolean(this.behavior(source)?.character?.assistantDiplomacyBonus);
      const diplomacy = printedBonus ? this.behavior(source)!.character!.assistantDiplomacyBonus! : dedicated;
      const previous = this.currentSourceActionId; this.currentSourceActionId = action.id;
      try { this.startSustainedBoost(actor, source, { rotate: true, target: "character", ops: [], sustainedBoost: { assistant: true, assistantPrintedBonus: printedBonus, kind: "all", amount: dedicated, abilityAmounts: { diplomacy, intrigue: dedicated, psi: 0, leadership: dedicated }, whileRotated: true } }, target.id); }
      finally { this.currentSourceActionId = previous; }
    }
    this.log("public", `${this.def(source).name} assists ${this.def(target).name} (${mode}).`);
    this.noteChance(actor, true); this.afterAction(actor, true);
  }

  private assistantImprovement(source: CardInstance): number {
    return Math.max(1, ...Object.values(this.state.instances).filter(card => card.attachedTo === source.id && this.inPlay(card) && !card.neutralized && !this.hostTextBlanked(card)).map(card => this.behavior(card)?.aftermath?.assistantAmount ?? 1));
  }

  /** "Cannot become" prevents a new designation; it does not expel an existing ambassador. */
  private canBecomeAmbassador(actor: string, card: CardInstance): boolean {
    return !Object.values(this.state.instances).some(source => source.attachedTo === card.id && source.controllerSeat === actor && this.inPlay(source) && !source.neutralized && !this.hostTextBlanked(source) && this.behavior(source)?.enhancement?.hostCannotBecomeAmbassador);
  }

  private assignAmbassador(actor: string, card: CardInstance): void {
    if (!this.canBecomeAmbassador(actor, card)) throw new Error("That character cannot become your ambassador.");
    faction(this.state, actor).ambassadorInstanceId = card.id;
  }

  private dedicatedAssistantTarget(card: CardInstance, conflict: ConflictState): boolean {
    if (!this.inPlay(card) || this.def(card).primaryType !== "character" || !this.effectiveBoldTraits(card).some(trait => /Ambassador['’]s Assistant/i.test(trait))) return false;
    return (this.state.sourceActions ?? []).some(action => {
      if (action.sourceId !== card.id || action.generation !== card.entryGeneration || action.turn !== this.state.turn || action.key !== "assist") return false;
      const refs = action.assistance ? [{ id: action.assistance.ambassadorId, generation: action.assistance.generation }] : action.boost?.spec.assistant ? action.boost.targets : [];
      return refs.some(ref => { const ambassador = this.state.instances[ref.id]; return ambassador && this.inPlay(ambassador) && ambassador.entryGeneration === ref.generation && conflict.commitments.some(entry => entry.instanceId === ref.id && (entry.entryGeneration === undefined || entry.entryGeneration === ref.generation)); });
    });
  }

  private assistantSponsorshipDiscount(seat: FactionState, sponsorId?: string): number {
    return (seat.assistantDiscounts ?? []).filter(grant => grant.turn === this.state.turn && sponsorId === seat.ambassadorInstanceId && grant.ambassadorId === sponsorId && this.state.instances[sponsorId!]?.entryGeneration === grant.generation && actionActive(this.state, grant.actionId)).reduce((sum, grant) => sum + grant.amount, 0);
  }

  private replacementIdentityAllows(target: CardInstance, replacement: CardInstance): boolean {
    const zone = target.zone;
    this.moveZone(target, "removed");
    try { return this.identityAllows(this.def(replacement)); }
    finally { this.moveZone(target, zone); }
  }

  private canFreeReplace(target: CardInstance, replacement: CardInstance): boolean {
    if (!target.freeReplaceWithName) return false;
    return this.def(replacement).name.toLowerCase() === target.freeReplaceWithName.toLowerCase();
  }

  private canNamedReplace(target: CardInstance, replacement: CardInstance): boolean {
    const forbiddenMark=this.behavior(replacement)?.character?.forbidReplaceFactionMark;
    if (forbiddenMark && this.factionMarkTotal(faction(this.state,target.controllerSeat),forbiddenMark)>0) return false;
    const fromHand = this.behavior(replacement)?.character?.canReplaceNamed;
    if (fromHand?.some((name) => name.toLowerCase() === this.def(target).name.toLowerCase())) return true;
    const fromTarget = this.behavior(target)?.character?.replaceableByNames;
    if (fromTarget?.some((name) => name.toLowerCase() === this.def(replacement).name.toLowerCase())) return true;
    return false;
  }

  private finishReplace(
    actor: string,
    targetId: string,
    replacementId: string,
    opts: { free: boolean; transferMarks: boolean },
  ): void {
    const target = this.state.instances[targetId];
    const replacement = this.state.instances[replacementId];
    if (!target || target.controllerSeat !== actor) throw new Error("Choose a character to replace.");
    if (!replacement || replacement.zone !== "hand" || replacement.ownerSeat !== actor) {
      throw new Error("Choose a replacement from your hand.");
    }
    if (opts.free) {
      if (!this.canFreeReplace(target, replacement)) throw new Error("That free replace is not available.");
    } else if (!this.canNamedReplace(target, replacement)) {
      throw new Error("That replace is not legal.");
    }
    if (!this.inPlay(target) || this.def(target).primaryType !== "character" || this.def(replacement).primaryType !== "character" || !this.replacementIdentityAllows(target, replacement)) throw new Error("That replacement cannot enter play.");
    const priorZone = target.zone, wasAmbassador = faction(this.state, actor).ambassadorInstanceId === target.id;
    const transferAttachments = this.behavior(replacement)?.character?.transferReplacementAttachments;
    const transferAll=this.behavior(replacement)?.character?.transferAllReplacementAttachments;
    const transferMarks=opts.transferMarks || this.behavior(replacement)?.character?.transferReplacementMarks;
    const attachments = Object.values(this.state.instances).filter(card => card.attachedTo === target.id && this.inPlay(card) && (transferAll || ["enhancement", "aftermath"].includes(this.def(card).primaryType)));
    const transferredMarks = transferMarks ? { ...target.marks } : {};
    const nativeMarks=Boolean(transferMarks || this.behavior(replacement)?.character?.transferNativeReplacementMarks);
    const transferredContextual=structuredClone((target.contextualMarkGrants??[]).filter(g=>
      (transferMarks && contextualMarkActive(this.state,target,g,source=>!this.hostTextBlanked(source),this.deps.catalog)) ||
      ((transferAttachments || transferAll) && g.source && attachments.some(a=>a.id===g.source!.id && a.entryGeneration===g.source!.generation))));
    const transferredTemporary=nativeMarks ? structuredClone(target.temporaryMarkGrants ?? []) : [];
    const transferredPurges=nativeMarks ? {...target.purgedAttachedMarks} : {};
    if(transferMarks && nativeMarks) for(const mark of ["destiny","doom","strife","conspiracy","shadow","vorlon"] as MarkName[])transferredMarks[mark]=(transferredMarks[mark] ?? 0)+Math.max(0,(this.def(target).printedMarks[mark] ?? 0)-(target.purgedPrintedMarks?.[mark] ?? 0));

    const ban = this.behavior(replacement)?.character?.onReplaceBanTarget;
    const personality = this.def(target).personalityKey;
    this.moveZone(target, "removed");
    target.freeReplaceWithName = null;
    if (personality) this.state.removedPersonalities.push(personality);
    if (ban) this.banIdentity(this.def(target));
    this.withDiscardBatch(() => {
      for (const attached of Object.values(this.state.instances).filter((card) => card.attachedTo === target.id)) {
        if((transferAttachments || transferAll) && attachments.includes(attached))continue;
        for(const child of this.attachedDescendants(attached.id))this.moveZone(child,"discard");
        this.moveZone(attached, "discard");
        attached.attachedTo = null;
      }
    });
    this.enterPlay(replacement, priorZone, actor, "replace");
    if (wasAmbassador) this.assignAmbassador(actor, replacement);
    (replacement.contextualMarkGrants??=[]).push(...transferredContextual.map(g=>({...g,originId:g.originId??g.id,id:`transferred:${replacement.id}:${replacement.entryGeneration}:${g.id}`,recipientGeneration:replacement.entryGeneration})));
    if(nativeMarks) {
      replacement.temporaryMarkGrants=transferredTemporary;

      replacement.purgedAttachedMarks=transferredPurges;
    }

    if (transferAttachments || transferAll) for (const attached of attachments) {
      this.moveZone(attached, "support");
      attached.attachedTo = replacement.id;
      if (attached.hostAbilitySelection) attached.hostAbilitySelection.hostGeneration = replacement.entryGeneration;
      if (attached.hostAbilitySnapshot) attached.hostAbilitySnapshot.hostGeneration = replacement.entryGeneration;
      if (attached.aftermathDevelopment) attached.aftermathDevelopment.hostGeneration = replacement.entryGeneration;
    }
    if (transferMarks) {
      for (const [mark, amount] of Object.entries(transferredMarks)) {
        if (!amount || !this.markGainAllowed(replacement, mark as MarkName)) continue;
        replacement.marks[mark as MarkName] = (replacement.marks[mark as MarkName] ?? 0) + amount;
      }
    }
    this.log("public", `${this.name(actor)} replaces ${this.def(target).name} with ${this.def(replacement).name}.`);
  }

  private finishSeatOppose(actor: string, enhancementId: string, conflictId: string): void {
    const enhancement = this.state.instances[enhancementId];
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    if (!enhancement || enhancement.controllerSeat !== actor || !conflict) {
      throw new Error("That opposition is not legal.");
    }
    if (enhancement.rotated || enhancement.neutralized) throw new Error("That enhancement cannot act.");
    if (!this.behavior(enhancement)?.enhancement?.opposeConflictTargetingHostWithLinkedMilitary) {
      throw new Error("That enhancement cannot oppose.");
    }
    const host = enhancement.attachedTo ? this.state.instances[enhancement.attachedTo] : undefined;
    const location = enhancement.linkedInstanceId ? this.state.instances[enhancement.linkedInstanceId] : undefined;
    if (!host || conflict.targetCardId !== host.id) throw new Error("That conflict does not target the host.");
    if (!location || location.controllerSeat !== actor) throw new Error("Linked location missing.");
    const military = currentAbility(this.state, location, this.def(location), "military", this.deps.catalog);
    this.markRotated(enhancement);
    conflict.opposition = (conflict.opposition ?? 0) + military;
    this.log(
      "public",
      `${this.name(actor)} applies ${military} opposition from ${this.def(location).name}.`,
    );
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private beginPsiInfluenceBid(actor: string, lytaId: string, amount: number): void {
    const lyta = this.state.instances[lytaId];
    if (!lyta || !this.behavior(lyta)?.character?.openPsiInfluenceBid) {
      throw new Error("That Psi bid is not available.");
    }
    if (amount <= 0 || amount % 2 !== 0) throw new Error("Apply an even amount of influence.");
    const paymentError = applyInfluence(faction(this.state, actor), amount);
    if (paymentError) throw new Error(paymentError);
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "psi-bid-sign",
      optional: false,
      visibility: "public",
      prompt: `Choose whether ${this.def(lyta).name} gains or loses ${amount / 2} Psi.`,
      publicPrompt: `${this.name(actor)} is adjusting Psi.`,
      options: [
        { id: "gain", label: `Gain ${amount / 2} Psi` },
        { id: "lose", label: `Lose ${amount / 2} Psi` },
      ],
      min: 1,
      max: 1,
      resume: { flow: "psi-bid-sign", instanceId: lytaId, amount },
    }));
  }

  private finishPsiInfluenceBid(actor: string, lytaId: string, amount: number, sign: string): void {
    const lyta = this.state.instances[lytaId];
    if (!lyta) throw new Error("Lyta is missing.");
    const delta = (sign === "lose" ? -1 : 1) * (amount / 2);
    lyta.continuous.push({
      ability: "psi",
      amount: delta,
      until: "endOfTurn",
      sourceId: lyta.id,
      createsPsi: true,
    });
    this.log(
      "public",
      `${this.name(actor)} applies ${amount} influence; ${this.def(lyta).name} ${delta >= 0 ? "gains" : "loses"} ${Math.abs(delta)} Psi.`,
    );
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private reverseGain(seat: FactionState): void {
    const gain = [...this.state.operations].reverse().find((op) => op.kind === "gainInfluence" && op.seatId === seat.seatId && op.reversible && !op.reversed);
    if (!gain) throw new Error("There is no reversible gain.");
    loseInfluence(seat, gain.amount, 3);
    gain.reversed = true;
    this.log("public", `${this.name(seat.seatId)} reverses an influence gain.`);
  }

  private reverseBuild(seat: FactionState): void {
    const build = [...this.state.operations].reverse().find((op) => op.kind === "buildInfluence" && op.seatId === seat.seatId && !op.reversed);
    if (!build) throw new Error("There is no build to examine.");
    this.log("public", "Building influence is not reversed.");
  }

  private giveMarks(seat: FactionState, marks: CardDefinition["marksGranted"], sourceId: string, ongoing: boolean): void {
    const host = this.ambassadorCard(seat);
    if (!host) return;
    for (const [mark, amount] of Object.entries(marks) as Array<[keyof typeof marks, number]>) {
      if (!amount || !this.markGainAllowed(host, mark)) continue;
      if (!this.markCompatible(seat, mark)) throw new Error("That mark source is incompatible with the faction.");
      host.marks[mark] = (host.marks[mark] ?? 0) + amount;
      if (ongoing) this.state.grantLinks.push({ sourceInstanceId: sourceId, mark, amount, recipientSeat: seat.seatId });
    }
  }

  private markCompatible(seat: FactionState, mark: string): boolean {
    if (mark === "shadow" && this.factionHasMark(seat, "vorlon")) return false;
    if (mark === "vorlon" && this.factionHasMark(seat, "shadow")) return false;
    return true;
  }

  private factionHasMark(seat: FactionState, mark: "shadow" | "vorlon"): boolean {
    return this.factionMarkTotal(seat, mark) > 0;
  }

  private conspiracyCount(seat: FactionState): number {
    const ambassador = this.ambassadorCard(seat);
    return ambassador?.marks.conspiracy ?? 0;
  }

  private restrictedCount(seat: FactionState): number {
    return controlled(this.state, seat.seatId).filter((card) => {
      const race = this.race(card);
      return race && race !== "Psi Corps" && race !== "Neutral" && !this.instancePsiCorps(card) && (card.zone === "support" || card.zone === "innerCircle");
    }).length;
  }

  private declareWar(fromSeat: string, toSeat: string, cause: "self" | "forced"): void {
    this.state.relations = this.state.relations.filter((relation) => !(relation.kind === "free-trade" && relation.parties.includes(fromSeat) && relation.parties.includes(toSeat)));
    this.addRelation("war", [fromSeat, toSeat]);
    if (cause === "self" && this.state.isa.exists && this.state.isa.members.includes(fromSeat) && this.state.isa.members.includes(toSeat)) {
      const race = faction(this.state, fromSeat).race;
      this.state.isa.members = this.state.isa.members.filter((seatId) => faction(this.state, seatId).race !== race);
      this.log("public", `${this.name(fromSeat)} is expelled from the ISA for starting a prohibited war.`);
    }
    this.log("public", `${this.name(fromSeat)} is at war with ${this.name(toSeat)} (${cause}).`);
  }

  private addRelation(kind: string, parties: string[]): void {
    this.state.relations.push({ id: `rel-${this.state.nextSerial++}`, kind, parties, duringCivilWar: this.state.civilWarRaces.length > 0 });
  }

  private atWar(seatId: string): boolean {
    return this.state.relations.some((relation) => relation.kind === "war" && relation.parties.includes(seatId));
  }

  /**
   * Non-aggression (ALT01): blocks Military only against a same-race faction whose
   * mutual tension is still ≤ 3. Civil war suspends the restriction.
   */
  private blockedMilitary(seatId: string, againstSeatId?: string | null): boolean {
    const seat = faction(this.state, seatId);
    if (this.state.civilWarRaces.includes(seat.race)) return false;
    const others = againstSeatId
      ? this.state.factions.filter((other) => other.seatId === againstSeatId)
      : this.state.factions.filter((other) => other.seatId !== seatId && other.race === seat.race);
    return others.some((other) => {
      if (other.seatId === seatId) return false;
      if (other.race !== seat.race) return false;
      return (this.state.tensions[tensionKey(seat.factionId, other.factionId)] ?? 2) <= 3;
    });
  }

  private warEnemySeats(seatId: string): string[] {
    return this.state.relations
      .filter((relation) => relation.kind === "war" && relation.parties.includes(seatId))
      .flatMap((relation) => relation.parties.filter((party) => party !== seatId));
  }

  private promptWarTarget(
    actor: string,
    partial: Omit<
      ConflictState,
      | "id"
      | "commitments"
      | "won"
      | "rewardThresholdMet"
      | "contested"
      | "support"
      | "opposition"
      | "sides"
      | "declarationOrder"
      | "immediateAftermaths"
      | "selectedFilter"
      | "status"
      | "targetLocationId"
      | "targetFactionSeat"
    > & { status?: ConflictState["status"] },
  ): void {
    const enemies = partial.war
      ? [...new Set(this.warEnemySeats(actor))]
      : this.state.factions.filter((entry) => entry.seatId !== actor && !entry.eliminated).map((entry) => entry.seatId);
    const options: Array<{ id: string; label: string }> = [];
    for (const enemy of enemies) {
      if (this.blockedMilitary(actor, enemy)) continue;
      if(!this.isaDeclarationAllowed(actor,partial.type,partial.behaviorId,enemy))continue;
      options.push({ id: `war-seat:${enemy}`, label: `Attack ${this.name(enemy)}${this.isaDeclarationRestriction(actor,partial.type,partial.behaviorId,enemy)?" (Babylon 5 loses 1 influence)":""}` });
      for (const location of Object.values(this.state.instances).filter(
        (card) =>
          card.controllerSeat === enemy &&
          this.def(card).primaryType === "location" &&
          (card.zone === "support" || card.zone === "innerCircle"),
      )) {
        options.push({ id: `war-loc:${location.id}`, label: `Attack ${this.def(location).name}${this.isaDeclarationRestriction(actor,partial.type,partial.behaviorId,enemy)?" (Babylon 5 loses 1 influence)":""}` });
      }
    }
    if (options.length === 0) {
      if (partial.cardInstanceId) {
        const card = this.state.instances[partial.cardInstanceId];
        if (card) {
          this.moveZone(card, "hand");
          card.faceDown = true;
        }
      }
      throw new Error("No legal Military target (non-aggression or no enemies).");
    }
    if (options.length === 1) {
      this.resolveWarTarget(actor, options[0].id, {
        resume: { flow: "war-target", conflictPartial: partial },
      } as PendingChoice);
      return;
    }
    this.prompt(
      this.choice({
        chooserSeat: actor,
        kind: "war-target",
        optional: false,
        visibility: "public",
        prompt: "Choose the war target.",
        publicPrompt: `${this.name(actor)} is choosing a war target.`,
        options,
        min: 1,
        max: 1,
        resume: { flow: "war-target", conflictPartial: partial },
      }),
    );
  }

  private resolveWarTarget(actor: string, option: string, pending: PendingChoice): void {
    const partial = pending.resume.conflictPartial as Parameters<Engine["addConflict"]>[0];
    let targetLocationId: string | null = null;
    let targetFactionSeat: string | null = null;
    if (option.startsWith("war-loc:")) {
      targetLocationId = option.slice("war-loc:".length);
      const location = this.state.instances[targetLocationId];
      targetFactionSeat = location?.controllerSeat ?? null;
    } else if (option.startsWith("war-seat:")) {
      targetFactionSeat = option.slice("war-seat:".length);
    }
    if (targetFactionSeat && this.blockedMilitary(actor, targetFactionSeat)) {
      throw new Error("Non-aggression prevents that Military conflict.");
    }
    const conflict = this.addConflict(partial);
    conflict.targetLocationId = targetLocationId;
    conflict.targetFactionSeat = targetFactionSeat;
    this.log(
      "public",
      `${this.name(actor)} declares war conflict against ${
        targetLocationId ? this.def(this.state.instances[targetLocationId]!).name : this.name(targetFactionSeat ?? actor)
      }.`,
    );
    this.state.cursor += 1;
    this.promptConflict();
  }

  private beginCivilWar(race: string): void {
    if (this.state.civilWarRaces.includes(race)) return;
    this.state.civilWarRaces.push(race);
    const members = this.state.factions.filter((seat) => seat.race === race);
    for (const seat of members) seat.unrest = clampTension(seat.unrest + 1);
    for (const seat of members) {
      for (const other of members) {
        if (seat.seatId === other.seatId) continue;
        this.addRelation("war", [seat.seatId, other.seatId]);
      }
    }
    this.log("public", `${race} enters civil war.`);
  }

  private endCivilWar(race: string): void {
    const members = this.state.factions.filter((seat) => seat.race === race);
    this.state.relations = this.state.relations.filter((relation) => !(relation.kind === "war" && relation.parties.every((seatId) => members.some((seat) => seat.seatId === seatId))));
    this.state.relations = this.state.relations.filter((relation) => !relation.duringCivilWar);
    for (const seat of members) seat.unrest = clampTension(seat.unrest - 1);
    if (members.length >= 2) {
      const [a, b] = members;
      for (const other of this.state.factions.filter((seat) => seat.race !== race)) {
        for (const direction of [other.race] as const) {
          const left = this.state.tensions[tensionKey(a.factionId, direction)] ?? this.state.tensions[tensionKey(race, direction)] ?? 2;
          const right = this.state.tensions[tensionKey(b.factionId, direction)] ?? this.state.tensions[tensionKey(race, direction)] ?? 2;
          this.setTension(tensionKey(race, direction), Math.ceil((left + right) / 2));
        }
      }
    }
    this.state.civilWarRaces = this.state.civilWarRaces.filter((entry) => entry !== race);
    this.log("public", `${race} civil war ends.`);
  }

  private capture(conflict: ConflictState): void {
    if (!conflict.targetLocationId) return;
    const location = this.state.instances[conflict.targetLocationId];
    if (!location) return;
    this.transferControl(location, conflict.initiatorSeat, {
      until: "permanent",
      asLocationCapture: true,
      captureMethod: "war",
      conflict,
    });
  }

  /**
   * Controller transfer (R1 glossary Controller; location capture R1 p. 25 / POL04).
   * Owner seat is unchanged so discards still go to the original owner's pile.
   */
  private transferControl(
    card: CardInstance,
    newController: string,
    opts: {
      until?: "permanent" | "endOfTurn";
      asLocationCapture?: boolean;
      captureMethod?: "war" | "effect" | null;
      conflict?: ConflictState;
    },
  ): void {
    if (!this.flagshipControlAllowed(card,newController)) throw new Error("You may only control one Flagship at a time.");
    const prior = card.controllerSeat;
    const until = opts.until ?? "permanent";
    if (until === "endOfTurn") {
      if (card.controlUntilEotPriorSeat === null) card.controlUntilEotPriorSeat = prior;
    } else {
      card.controlUntilEotPriorSeat = null;
    }
    card.controllerSeat = newController;
    if (opts.asLocationCapture) {
      card.capturedFromSeat = prior;
      card.captureMethod = opts.captureMethod ?? "effect";
      this.withDiscardBatch(() => {
        for (const attached of Object.values(this.state.instances).filter((entry) => entry.attachedTo === card.id)) {
          for(const child of this.attachedDescendants(attached.id))this.moveZone(child,"discard");
        this.moveZone(attached, "discard");
          attached.faceDown = false;
          attached.attachedTo = null;
        }
      });
      const printedRace = this.race(card);
      const controllerRace = faction(this.state, newController).race;
      // Recapture by a faction of the location's race restores inherent text (R1 p. 25 / civil-war note).
      // Imperialism: controller may use captured locations as if they were their own.
      const treatAsOwn = this.controllerTreatsCapturedAsOwn(newController);
      card.suppressed = Boolean(printedRace && printedRace !== controllerRace && !treatAsOwn);
      this.log("public", `${this.def(card).name} is captured from ${this.name(prior)}.`);
      if (opts.conflict && !opts.conflict.locationsCapturedIds.includes(card.id)) {
        opts.conflict.locationsCapturedIds.push(card.id);
      }
      this.notifyLocationCaptured(card, prior, newController);
      this.notifyLinkedLocationLeft(card.id);
      if (this.behavior(card)?.location?.discardIfCaptured) {
        this.removeInstance(card, "discard");
        this.log("public", `${this.def(card).name} is discarded after capture.`);
      }
    } else if (prior !== newController) {
      this.log("public", `${this.name(newController)} gains control of ${this.def(card).name}.`);
    }
  }

  private controllerTreatsCapturedAsOwn(seatId: string): boolean {
    return Object.values(this.state.instances).some((card) => {
      if (card.controllerSeat !== seatId || card.zone !== "agenda" || this.hostTextBlanked(card)) return false;
      return Boolean(this.behavior(card)?.agenda?.treatCapturedLocationsAsOwn);
    });
  }

  /** Protecting Your Race / Imperialism hooks after a location capture. */
  private notifyLocationCaptured(location: CardInstance, priorController: string, newController: string): void {
    const printedRace = this.race(location);
    for (const card of Object.values(this.state.instances)) {
      if (card.zone !== "support" && card.zone !== "innerCircle" && card.zone !== "agenda") continue;
      const behavior = this.behavior(card);
      const unrestHook = behavior?.enhancement?.locationCaptureUnrest;
      if (unrestHook && printedRace) {
        const priorRace = faction(this.state, priorController).race;
        const newRace = faction(this.state, newController).race;
        if (priorRace === printedRace) {
          const entry = faction(this.state, priorController);
          const before = entry.unrest;
          entry.unrest = clampTension(entry.unrest + unrestHook.onLoseControl);
          this.recordUnrestChange(priorController, entry.unrest - before);
        }
        if (newRace === printedRace) {
          const entry = faction(this.state, newController);
          const before = entry.unrest;
          entry.unrest = clampTension(entry.unrest + unrestHook.onRegainControl);
          this.recordUnrestChange(newController, entry.unrest - before);
        }
      }
      const agenda = behavior?.agenda;
      if (this.hostTextBlanked(card)) continue;
      if (agenda && card.controllerSeat === newController && agenda.onCaptureGainInfluence) {
        gainInfluence(this.state, faction(this.state, newController), agenda.onCaptureGainInfluence);
      }
      if (agenda && card.controllerSeat === priorController && agenda.onLoseCaptureLoseInfluence) {
        loseInfluence(faction(this.state, priorController), agenda.onLoseCaptureLoseInfluence, 3);
      }
    }
  }

  /** Uncontested war against a race (no location): loser loses 1 influence, winner gains 1 (POL03). */
  private applyWarFactionReward(conflict: ConflictState): void {
    if (!conflict.targetFactionSeat || !conflict.won) return;
    const loser = faction(this.state, conflict.targetFactionSeat);
    const winner = faction(this.state, conflict.initiatorSeat);
    const lost = Math.min(1, Math.max(0, loser.influenceRating - 3));
    if (lost > 0) {
      loser.influenceRating -= lost;
      gainInfluence(this.state, winner, lost, { conflictId: conflict.id });
      this.log("public", `${this.name(winner.seatId)} gains ${lost} influence from the uncontested war.`);
    }
  }

  private bumpWarTension(conflict: ConflictState): void {
    if (!conflict.targetFactionSeat) return;
    const from = faction(this.state, conflict.initiatorSeat).race;
    const to = faction(this.state, conflict.targetFactionSeat).race;
    const key = tensionKey(from, to);
    const before = this.state.tensions[key] ?? 2;
    this.setTension(key, before + 1);
    this.recordTensionChange(key, (this.state.tensions[key] ?? 2) - before);
  }

  private collectiveHeal(): void {
    for (const seat of this.state.factions) {
      const others = controlled(this.state, seat.seatId, "innerCircle").filter((card) => card.id !== seat.ambassadorInstanceId);
      if (others.length > 0 && others.every((card) => seat.healRotations.includes(card.id))) {
        const ambassador = this.ambassadorCard(seat);
        if (ambassador) {
          ambassador.normalDamage = 0;
          ambassador.severeDamage = 0;
          ambassador.neutralized = false;
        }
      }
    }
  }

  private highestBid(): { seatId: string | null; tie: boolean } {
    let best = 0;
    let winner: string | null = null;
    let tie = false;
    for (const seat of this.state.factions) {
      for (const amount of Object.values(seat.mercenaryBids)) {
        if (amount > best) {
          best = amount;
          winner = seat.seatId;
          tie = false;
        } else if (amount === best && amount > 0 && seat.seatId !== winner) tie = true;
      }
    }
    return { seatId: tie ? null : winner, tie };
  }

  private drawOne(actor: string, deck: CardInstance[]): void {
    const [next, ...rest] = deck;
    this.moveZone(next, "hand");
    next.faceDown = true;
    next.secretKey = `hand-${next.id}-${this.state.nextSerial++}`;
    this.state.deckOrder[actor] = rest.map((card) => card.id);
    rest.forEach((card, index) => {
      card.secretKey = `deck-${actor}-${index}-${this.state.nextSerial++}`;
    });
  }

  private deck(seatId: string): CardInstance[] {
    const order = this.state.deckOrder[seatId] ?? [];
    return order.map((id) => this.state.instances[id]).filter((card) => card && card.zone === "deck");
  }

  private hand(seatId: string): CardInstance[] {
    return Object.values(this.state.instances).filter((card) => card.ownerSeat === seatId && card.zone === "hand");
  }

  private mustControlHand(actor: string, instanceId: string): CardInstance {
    const card = this.state.instances[instanceId];
    if (card && this.discardEventPermissionLegal(actor, card)) return card;
    if (!card || card.ownerSeat !== actor || card.zone !== "hand") throw new Error("That card is not in your hand.");
    return card;
  }

  private targetsFor(actor: string, target: string): CardInstance[] {
    if (target === "none" || target === "faction" || target === "conflict") return [];
    const inPlay = Object.values(this.state.instances).filter(
      (card) => card.zone === "innerCircle" || card.zone === "support" || card.zone === "agenda",
    );
    if (target === "any-in-play") return inPlay;
    if (target === "character") return inPlay.filter((card) => this.def(card).primaryType === "character");
    if (target === "enhancement") return inPlay.filter(card => (this.def(card).primaryType === "enhancement" || Boolean(this.behavior(card)?.enhancement)) && !cardIrrevocable(this.state,card,this.deps.catalog));
    if (target === "fleet") return inPlay.filter((card) => this.def(card).primaryType === "fleet");
    if (target === "character-or-fleet") {
      return inPlay.filter((card) => {
        const type = this.def(card).primaryType;
        return type === "character" || type === "fleet";
      });
    }
    if (target === "controlled-character") {
      return inPlay.filter((card) => this.def(card).primaryType === "character" && card.controllerSeat === actor);
    }
    if (target === "supporting-character") {
      return inPlay.filter(
        (card) =>
          this.def(card).primaryType === "character" &&
          card.zone === "support" &&
          !card.rotated &&
          !card.neutralized,
      );
    }
    if (target === "location") return inPlay.filter((card) => this.def(card).primaryType === "location");
    if (target === "group") return inPlay.filter((card) => this.def(card).primaryType === "group");
    if (target === "outside") {
      return Object.values(this.state.instances).filter(
        (card) => card.ownerSeat === actor && card.zone === "outside" && !card.storedOnInstanceId,
      );
    }
    if (target === "discard-event") {
      return Object.values(this.state.instances).filter((card) => card.zone === "discard" && card.ownerSeat === actor && this.def(card).primaryType === "event");
    }
    if (target === "discard-character") {
      return Object.values(this.state.instances).filter(
        (card) => card.zone === "discard" && this.def(card).primaryType === "character" && card.ownerSeat === actor,
      );
    }
    return inPlay;
  }

  private targetSeat(targets: string[], actor: string): string {
    const raw = targets[0] ?? "";
    if (raw.startsWith("seat:")) return raw.slice("seat:".length);
    const card = raw ? this.state.instances[raw] : undefined;
    if (card?.controllerSeat) return card.controllerSeat;
    return this.turnOrder().find((seatId) => seatId !== actor) ?? actor;
  }

  private addConflict(
    partial: Omit<
      ConflictState,
      | "id"
      | "commitments"
      | "won"
      | "rewardThresholdMet"
      | "contested"
      | "support"
      | "opposition"
      | "sides"
      | "declarationOrder"
      | "immediateAftermaths"
      | "selectedFilter"
      | "status"
      | "targetLocationId"
      | "targetFactionSeat"
      | "targetCardId"
      | "participantHalfDamageSeats"
    > & {
      status?: ConflictState["status"];
      alternateParticipationAbilities?: ConflictState["alternateParticipationAbilities"];
      alternateOppositionAbilities?: ConflictState["alternateOppositionAbilities"];
      halfAlternateOppositionAbilities?: ConflictState["halfAlternateOppositionAbilities"];
    },
  ): ConflictState {
    if (this.activeTurnRules("no-conflicts").length) throw new Error("No conflicts may be initiated this turn.");
    if(partial.war){const error=applyInfluence(faction(this.state,partial.initiatorSeat),this.warInitiationPayment(partial.initiatorSeat));if(error)throw new Error(error);}
    const conflict: ConflictState = {
      initiatingCardTraits: partial.initiatingCardTraits ?? (partial.cardInstanceId && this.state.instances[partial.cardInstanceId] ? [...this.effectiveBoldTraits(this.state.instances[partial.cardInstanceId])] : []),
      id: `conflict-${this.state.nextSerial++}`,
      commitments: [],
      won: null,
      rewardThresholdMet: null,
      contested: null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: this.state.conflicts.length,
      immediateAftermaths: [],
      selectedFilter: null,
      status: partial.status ?? "declared",
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: partial.alternateParticipationAbilities ?? [],
      alternateOppositionAbilities: partial.alternateOppositionAbilities ?? [],
      halfAlternateOppositionAbilities: partial.halfAlternateOppositionAbilities ?? [],
      participantHalfDamageSeats: [],
      locationsCapturedIds: [],
      locationsNeutralizedIds: [],
      revealedCardId: null,
      declaredTurn: this.state.turn,
      discardSourceOnWin: partial.discardSourceOnWin,
      deckInspectionReward: partial.deckInspectionReward,
      origin: partial.origin,
      initiatorSeat: partial.initiatorSeat,
      type: partial.type,
      cardInstanceId: partial.cardInstanceId,
      elderTarget: partial.elderTarget,
      behaviorId: partial.behaviorId,
      faceDown: partial.faceDown,
      resolveFirst: partial.resolveFirst,
      rewardMargin: partial.rewardMargin,
      multiSide: partial.multiSide,
      war: partial.war,
      automaticOpposition: partial.automaticOpposition,
    };
    this.state.conflicts.push(conflict);
    if (conflict.status === "initiated") {this.finalizeIsaDeclaration(conflict);this.determineDeclarationConflict(conflict);this.applyInitiationSupport(conflict);}
    return conflict;
  }

  private makeInstance(owner: string, definitionId: string, zone: CardInstance["zone"]): CardInstance {
    const card: CardInstance = {
      id: `inst-${this.state.nextSerial++}`,
      definitionId,
      ownerSeat: owner,
      controllerSeat: owner,
      zone,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `secret-${this.state.nextSerial++}`,
      faceDown: zone === "deck" || zone === "hand",
      attachedTo: null,
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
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
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    this.state.instances[card.id] = card;
    if(zone === "discard")this.settleDiscardBatch([card.id]);
    return card;
  }

  private noteChance(actor: string, substantive: boolean): void {
    this.state.lastChanceSequence[actor] = this.state.sequence;
    if (substantive) {
      this.state.actionOrdinal[actor] = (this.state.actionOrdinal[actor] ?? 0) + 1;
      faction(this.state, actor).lastSubstantiveSequence = this.state.sequence;
    }
  }

  private recordTensionChange(key: string, amount: number): void {
    if (amount === 0) return;
    this.state.changeLog.push({
      id: `chg-${this.state.nextSerial++}`,
      kind: "tension",
      tensionKey: key,
      amount,
      sequence: this.state.sequence,
      reversed: false,
    });
  }

  private recordUnrestChange(seatId: string, amount: number): void {
    if (amount === 0) return;
    this.state.changeLog.push({
      id: `chg-${this.state.nextSerial++}`,
      kind: "unrest",
      unrestSeatId: seatId,
      turn: this.state.turn,
      amount,
      sequence: this.state.sequence,
      reversed: false,
    });
    this.discardAftermathsOnHostFactionUnrest(seatId);
  }

  /** Protests: discard attached aftermaths when the host faction's unrest drops below the threshold. */
  private discardAftermathsOnHostFactionUnrest(seatId: string): void {
    const unrest = faction(this.state, seatId).unrest;
    this.withDiscardBatch(() => {
      for (const card of Object.values(this.state.instances)) {
        if (card.zone !== "support" && card.zone !== "innerCircle") continue;
        const threshold = this.behavior(card)?.aftermath?.discardWhenHostFactionUnrestBelow;
        if (threshold === undefined) continue;
        const host = card.attachedTo ? this.state.instances[card.attachedTo] : undefined;
        if (!host || host.controllerSeat !== seatId) continue;
        if (unrest >= threshold) continue;
        this.removeInstance(card, "discard");
        card.faceDown = false;
        this.log("public", `${this.def(card).name} is discarded (unrest below ${threshold}).`);
      }
    });
  }

  private finishOrder(): void {
    return;
  }

  private finishMatchNoPlayers(): void {
    this.state.status = "finished";
    this.state.phase = "finished";
  }

  private someoneHolds(definitionId: string): boolean {
    return Object.values(this.state.instances).some((card) => card.definitionId === definitionId && card.zone === "hand");
  }

  private hasSpeciesAmbassador(seatId: string): boolean {
    return controlled(this.state, seatId, "innerCircle").some((card) => this.def(card).boldTraits.includes("Species Ambassador"));
  }

  private ambassadorCard(seat: FactionState): CardInstance | undefined {
    return seat.ambassadorInstanceId ? this.state.instances[seat.ambassadorInstanceId] : undefined;
  }

  private currentResolving(): ConflictState | undefined {
    const id = this.state.resolvingConflictId ?? this.state.resolutionQueue[Math.min(this.state.cursor, this.state.resolutionQueue.length - 1)];
    return this.state.conflicts.find((conflict) => conflict.id === id);
  }

  private turnOrder(): string[] {
    const base = this.state.initiative.length > 0 ? this.state.initiative : this.state.factions.map((seat) => seat.seatId);
    return base.filter((seatId) => activeFactions(this.state).some((seat) => seat.seatId === seatId));
  }

  private race(card: CardInstance): string | null { return effectiveRace(card, this.def(card),this.state,this.deps.catalog); }

  private def(card: CardInstance): CardDefinition {
    const definition = this.deps.catalog.get(card.definitionId);
    if (!definition) throw new Error(`Missing definition ${card.definitionId}.`);
    return card.convertedCardType ? {...definition,primaryType:card.convertedCardType,subtypes:["Global"]} : definition;
  }

  private behavior(card: CardInstance | undefined): Behavior | undefined {
    if (!card) return undefined;
    const id = this.def(card).behaviorRefsByRuleset[this.state.manifest.rulesetId];
    const original=getBehavior(id);
    const revealed=original?.conflict && [...this.state.conflicts].reverse().find(conflict=>conflict.cardInstanceId===card.id && conflict.declarationBlankedAtReveal!==undefined && (conflict.declarationSourceGeneration===undefined || conflict.declarationSourceGeneration===card.entryGeneration));
    const declarationBlanked=revealed ? revealed.declarationBlankedAtReveal : declarationBlanks(this.state,card,this.deps.catalog);
    if(original && declarationBlanked){
      if(original.agenda)return {id:original.id,agenda:{hidden:original.agenda.hidden,major:original.agenda.major,blocksStandardVictory:original.agenda.blocksStandardVictory}};
      if(original.conflict)return {id:original.id,conflict:{conflictType:original.conflict.conflictType,resolveFirst:false,rewardMargin:null,multiSide:false,war:original.conflict.war,automaticOpposition:0}};
    }
    return original;
  }

  private name(seatId: string): string {
    return this.state.factions.find((seat) => seat.seatId === seatId)?.displayName ?? seatId;
  }

  private log(visibility: "public" | "chooser", summary: string, seatId?: string): void {
    const event: PublicEvent = { sequence: ++this.state.sequence, type: visibility, summary, seatId, data: { visibility } };
    this.state.events.push(event);
  }

  project(recipient: string): SeatObservation {
    const you = recipient === "spectator" ? null : recipient;
    const inspected = (card: CardInstance): boolean => this.state.pending?.resume.flow === "hand-inspection" && this.state.pending.chooserSeat === you &&
      ((this.state.pending.resume.cards ?? []) as Array<{ id: string; key: string; generation: number }>).slice(Number(this.state.pending.resume.page ?? 0) * 3, Number(this.state.pending.resume.page ?? 0) * 3 + 3).some(entry => entry.id === card.id && entry.key === card.secretKey && entry.generation === card.entryGeneration && card.zone === (this.state.pending?.resume.zone ?? "hand"));
    const visible = (card: CardInstance): boolean => {
      if (card.zone === "deck") return inspected(card);
      if (card.zone === "submitted") return this.state.discardEventPlay?.eventId === card.id && Boolean(this.state.discardEventPlay.committed);
      if (card.zone === "hand") return card.ownerSeat === you || inspected(card);
      if (card.faceDown && card.attachedTo) return card.controllerSeat === you;
      if (card.faceDown && card.zone !== "discard") {
        const conflict = this.state.conflicts.find((entry) => entry.cardInstanceId === card.id);
        if (conflict?.faceDown) return conflict.initiatorSeat === you;
      }
      return card.zone === "innerCircle" || card.zone === "support" || card.zone === "discard" || card.zone === "removed" || card.zone === "agenda";
    };
    const toPublic = (card: CardInstance, reveal: boolean) => ({
      viewRef: reveal ? card.id : card.secretKey,
      definitionId: reveal ? card.definitionId : undefined,
      name: reveal ? this.def(card).name : undefined,
      primaryType: reveal ? this.def(card).primaryType : undefined,
      race: reveal ? this.race(card) : undefined,
      ownerSeat: card.ownerSeat,
      controllerSeat: card.controllerSeat,
      ...(card.uncontrolledGlobal ? {uncontrolledGlobal:true} : {}),
      zone: card.zone,
      rotated: card.rotated,
      neutralized: card.neutralized,
      normalDamage: reveal || !card.faceDown ? card.normalDamage : 0,
      severeDamage: reveal || !card.faceDown ? card.severeDamage : 0,
      ...((reveal || !card.faceDown) && card.chosenEffectRace ? {chosenEffectRace:card.chosenEffectRace} : {}),
      ...((reveal || !card.faceDown) && card.chosenAttackTargetLabel ? {chosenAttackTargetLabel:card.chosenAttackTargetLabel} : {}),
      ...((reveal || !card.faceDown) && card.constructionTokens !== undefined ? { constructionTokens: card.constructionTokens } : {}),
      ...((reveal || !card.faceDown) && card.chaos>0 ? {chaos:card.chaos}:{}),
      marks: reveal || !card.faceDown ? this.visibleAppliedMarks(card) : {},
      hidden: !reveal,
      enhancedFactionSeat: reveal ? card.enhancedFactionSeat : undefined,
      attachedTo: card.attachedTo ?? undefined,
      leaderOf: ledFleetIds(this.state,card)[0],
      leadingFleetIds: ledFleetIds(this.state,card).length ? ledFleetIds(this.state,card) : undefined,
      abilities: reveal ? Object.fromEntries((["diplomacy", "intrigue", "psi", "military", "leadership"] as const).map((ability) => [ability, currentAbility(this.state, card, this.def(card), ability, this.deps.catalog)])) : undefined,
      printedCost: reveal ? this.def(card).printedCost : undefined,
      text: reveal ? this.def(card).effectiveTextByRuleset[this.state.manifest.rulesetId] : undefined,
      errata: reveal ? this.def(card).id.startsWith("published.") : undefined,
    });
    const pending = this.state.pending;
    const chooser = pending?.chooserSeat === you;
    const decision = pending && (chooser || pending.visibility === "public")
      ? {
          decisionId: pending.decisionId,
          kind: pending.kind,
          optional: pending.optional,
          prompt: chooser ? pending.prompt : pending.publicPrompt,
          min: pending.min,
          max: pending.max,
          options: chooser || pending.visibility === "public" ? pending.options : [],
          chooserSeat: pending.chooserSeat,
        }
      : null;
    if (decision && pending && !chooser) {
      decision.options = [];
      decision.prompt = pending.publicPrompt;
    }
    return {
      recipient,
      manifest: this.state.manifest,
      version: this.state.version,
      turn: this.state.turn,
      phase: this.state.phase,
      substep: this.state.substep,
      initiative: this.state.initiative,
      activeSeat: this.state.activeSeat,
      factions: this.state.factions.map((seat) => ({
        seatId: seat.seatId,
        displayName: seat.displayName,
        race: seat.race,
        factionId: seat.factionId,
        influenceRating: seat.influenceRating,
        appliedInfluence: seat.appliedInfluence,
        temporaryInfluence: seat.temporaryInfluence,
        ...(seat.bankedSponsorshipDiscount ? {bankedSponsorshipDiscount:seat.bankedSponsorshipDiscount} : {}),
        scheduledInfluence: (seat.scheduledInfluence ?? []).map(grant => ({turn: grant.turn, amount: grant.amount, ...(grant.purpose?{purpose:grant.purpose,remaining:grant.remaining??grant.amount}:{}), ...(grant.markAtActivation?{markAtActivation:grant.markAtActivation}:{})})),
        ...((this.state.readyPayments ?? []).some(payment=>payment.seatId===seat.seatId) ? {readyPayments:this.state.readyPayments!.filter(payment=>payment.seatId===seat.seatId).map(({turn,timing,amount,perFreeTrade,perMark})=>({turn,timing,amount,perFreeTrade,perMark}))} : {}),
        availableInfluence: availableOrdinary(seat),
        power: powerOf(seat, this.state, this.deps.catalog),
        unrest: seat.unrest,
        ambassadorViewRef: seat.ambassadorInstanceId,
        innerCircle: controlled(this.state, seat.seatId, "innerCircle").length,
        eliminated: seat.eliminated,
        forfeitCause: seat.forfeitCause,
        designations: seat.designations,
      })),
      cards: Object.values(this.state.instances).filter((card) => visible(card) && (card.zone !== "hand" || inspected(card))).sort((a, b) => {
        const order = inspected(a) || inspected(b) ? ((this.state.pending?.resume.cards ?? []) as Array<{ id: string }>).map(entry => entry.id) : [];
        return order.indexOf(a.id) - order.indexOf(b.id);
      }).map((card) => toPublic(card, inspected(card) || !card.faceDown || card.controllerSeat === you || card.neutralized)),
      hand: you
        ? [...this.hand(you), ...Object.values(this.state.instances).filter((card) => card.ownerSeat === you && card.zone === "submitted" && this.state.discardEventPlay?.eventId !== card.id)].map((card) => toPublic(card, true))
        : [],
      opponentHandCounts: Object.fromEntries(this.state.factions.map((seat) => [seat.seatId, this.hand(seat.seatId).length])),
      deckCounts: Object.fromEntries(this.state.factions.map((seat) => [seat.seatId, this.deck(seat.seatId).length])),
      discardPiles:Object.fromEntries(this.state.factions.map(seat=>{
        const pile=this.state.discardOrder?.[seat.seatId]??[],actual=Object.values(this.state.instances).filter(card=>card.zone==="discard" && card.ownerSeat===seat.seatId);
        return [seat.seatId,{topToBottom:[...pile],complete:actual.length===pile.length && actual.every(card=>pile.includes(card.id)) && !(this.state.discardUnknown?.[seat.seatId]?.length)}];
      })),
      discardCounts: Object.fromEntries(this.state.factions.map((seat) => [seat.seatId, instancesCount(this.state, seat.seatId)])),
      conflicts: this.state.conflicts.map((conflict) => ({
        id: conflict.id,
        initiatorSeat: conflict.initiatorSeat,
        type: conflict.faceDown && conflict.initiatorSeat !== you ? "hidden" : conflict.type,
        faceDown: conflict.faceDown,
        name: conflict.faceDown && conflict.initiatorSeat !== you ? undefined : conflict.elderTarget?`Military against the ${conflict.elderTarget==="shadow"?"Shadows":"Vorlons"}`:conflict.type,
        elderTarget: conflict.faceDown && conflict.initiatorSeat !== you ? undefined : conflict.elderTarget,
        status: conflict.status,
        resolveFirst: conflict.resolveFirst,
        support: conflict.faceDown ? 0 : conflict.support,
        appliedStrength: conflict.faceDown ? [] : this.activeStrengthAdjustments(conflict).map(effect => ({ role: effect.role, amount: effect.amount, sideSeat: effect.sideSeat ?? null, sourceViewRef: effect.sourceInstanceId })),
        opposition: conflict.faceDown ? 0 : conflict.opposition,
        sides: conflict.faceDown ? {} : conflict.sides,
        won: conflict.won,
        rewardThresholdMet: conflict.rewardThresholdMet,
        contested: conflict.contested,
      })),
      tensions: Object.entries(this.state.tensions).map(([key, value]) => {
        const [from, to] = key.split("->");
        return { from, to, value };
      }),
      states: this.state.relations.map((relation) => ({ id: relation.id, kind: relation.kind, parties: relation.parties })),
      globals: {
        babylon5Influence: this.effectiveBabylonInfluence(),
        shadowInfluence: this.state.shadowInfluence,
        vorlonInfluence: this.state.vorlonInfluence,
        shadowWar: this.state.shadowWar,
        isaExists: this.state.isa.exists,
        isaFounder: this.state.isa.founderSeat,
        isaMembers: this.state.isa.members,
      },
      pending: pending
        ? { decisionId: pending.decisionId, chooserSeat: pending.chooserSeat, youAreChooser: Boolean(chooser), publicPrompt: pending.publicPrompt, decision: chooser ? decision : pending.visibility === "public" ? decision : null }
        : null,
      legalActions: [...(chooser && decision ? decision.options.map((option) => ({ id: option.id, label: option.label, explanation: option.label })) : []),...(you ? this.powerRestrictionActions(you) : [])],
      log: this.state.events.filter((event) => event.data?.visibility !== "chooser" || event.seatId === you),
      winners: this.state.winners,
      status: this.state.status,
    };
  }

  exportReplay(audience: "public" | "seat" | "audit"): ReplayExport {
    const events = this.state.events.filter((event) => audience === "audit" || event.data?.visibility !== "chooser");
    return {
      audience,
      manifestHash: this.state.manifest.manifestHash,
      schemaVersion: this.state.manifest.schemaVersion,
      events,
      finalVersion: this.state.version,
      winners: this.state.winners,
    };
  }
}

function instancesCount(state: MatchState, seatId: string): number {
  return Object.values(state.instances).filter((card) => card.ownerSeat === seatId && card.zone === "discard").length;
}

function semanticOption(kind: string, args: Record<string, unknown>): string | null {
  if (kind === "pass" || kind === "declineConflict") return kind === "declineConflict" ? "decline" : "pass";
  if (kind === "sponsor" || kind === "playEvent" || kind === "placeContingency" || kind === "promote" || kind === "heal" || kind === "repair" || kind === "bid") {
    const prefix = kind === "playEvent" ? "play" : kind === "placeContingency" ? "place" : kind === "bid" ? "bid" : kind;
    return `${prefix}:${String(args.instanceId)}`;
  }
  if (kind === "build") return "build";
  if (kind === "lead") return `lead:${args.characterId}:${args.fleetId}`;
  if (kind === "participate") return `${args.role}:${args.instanceId}:${args.conflictId}`;
  if (kind === "attack") return `attack:${args.attackerId}:${args.targetId}:${args.conflictId}`;
  if (kind === "submitChoice") return null;
  return null;
}

export function checkInvariants(state: MatchState): string[] {
  const problems: string[] = [];
  for (const seat of state.factions) {
    if (seat.influenceRating < 3) problems.push(`${seat.seatId} rating below 3`);
    if (seat.appliedInfluence < 0 || seat.appliedInfluence > seat.influenceRating) problems.push(`${seat.seatId} applied influence`);
    if (seat.temporaryInfluence < 0) problems.push(`${seat.seatId} temporary influence`);
    if (seat.unrest < 1 || seat.unrest > 5) problems.push(`${seat.seatId} unrest`);
  }
  if (state.babylon5Influence < 0 || state.shadowInfluence < 0 || state.vorlonInfluence < 0) problems.push("non-player influence");
  for (const value of Object.values(state.tensions)) {
    if (value < 1 || value > 5) problems.push("tension bounds");
  }
  const zones = new Map<string, number>();
  for (const card of Object.values(state.instances)) {
    zones.set(card.id, (zones.get(card.id) ?? 0) + 1);
    if (card.neutralized && card.normalDamage !== 0 && card.zone !== "discard") {
      // neutralized cards have consumed ordinary damage
    }
  }
  return problems;
}

export { baseAbility, preDamageAbility, currentAbility, availableOrdinary, powerOf, loseNonPlayer };
