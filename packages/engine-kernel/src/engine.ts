import type {
  AbilityName,
  CardDefinition,
  CommandResult,
  DeckList,
  FactionSetup,
  MatchCommand,
  PublicEvent,
  ReplayExport,
  SeatObservation,
} from "@b5/rules-api";
import { getBehavior, type Behavior, type EffectOp } from "@b5/card-behaviors";
import type { CardInstance, ConflictState, FactionState, MatchState, PendingChoice } from "./model";
import { activeFactions, createMatchState, tensionKey } from "./model";
import {
  applyInfluence,
  ABILITIES,
  availableOrdinary,
  baseAbility,
  clampTension,
  completedGroups,
  controlled,
  currentAbility,
  faction,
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

export interface EngineDeps {
  catalog: Map<string, CardDefinition>;
}

const COUNCIL = new Set(["Human", "Minbari", "Centauri", "Narn", "Vorlon"]);

export class Engine {
  state: MatchState;

  constructor(
    matchId: string,
    manifest: MatchState["manifest"],
    seats: FactionSetup[],
    seed: number,
    private deps: EngineDeps,
    existing?: MatchState,
  ) {
    this.state = existing ?? createMatchState(matchId, manifest, seats, seed);
  }

  snapshot(): MatchState {
    return structuredClone(this.state);
  }

  restore(snapshot: MatchState): void {
    this.state = structuredClone(snapshot);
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
    try {
      const error = this.dispatch(actorSeatId, command);
      if (error) return fail(error.code, error.message);
      this.pump();
      this.state.version += 1;
      const result: CommandResult = {
        ok: true,
        commandId: command.commandId,
        version: this.state.version,
        events: this.state.events.slice(-8),
      };
      this.state.receipts[command.commandId] = result;
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Command failed.";
      return fail("illegal", message);
    }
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
    ambassador.zone = "innerCircle";
    ambassador.faceDown = false;
    seat.ambassadorInstanceId = ambassador.id;
    for (const id of others) {
      const card = this.state.instances[id];
      card.zone = "hand";
      card.faceDown = true;
    }
    if (secondary && !others.includes(secondary.id) && secondary.id !== ambassador.id) {
      secondary.zone = "hand";
      secondary.faceDown = true;
    }
    const rest = Object.values(this.state.instances).filter((card) => card.ownerSeat === actor && card.zone === "submitted");
    const shuffled = makeRng(this.state).shuffle(rest, `shuffle:${actor}`);
    this.state.deckOrder[actor] = shuffled.map((card) => card.id);
    for (const card of shuffled) {
      card.zone = "deck";
      card.faceDown = true;
      card.secretKey = `secret-${this.state.nextSerial++}`;
    }
    this.state.openingsSelected[actor] = true;
    this.log("public", `${this.name(actor)} selected an opening.`);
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
    const option = optionIds[0] ?? "decline";
    const kind = String(pending.resume.flow ?? pending.kind);
    if (kind === "declare") return this.resolveDeclare(actor, option);
    if (kind === "war-target") return this.resolveWarTarget(actor, option, pending);
    if (kind === "action" || kind === "mercenary-action") return this.resolveAction(actor, option, kind === "mercenary-action");
    if (kind === "target") return this.resolveTarget(actor, option, pending);
    if (kind === "sponsor-pick") {
      if (pending.resume.mode === "promote") return this.finishPromote(actor, String(pending.resume.instanceId), option);
      return this.finishSponsor(actor, String(pending.resume.instanceId), option);
    }
    if (kind === "response") return this.resolveResponse(actor, option, String(pending.resume.trigger ?? ""));
    if (kind === "aftermath") return this.resolveAftermath(actor, option);
    if (kind === "sustain") return this.finishSustain(optionIds);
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
    throw new Error(`Unsupported decision ${kind}.`);
  }

  private prompt(choice: PendingChoice): void {
    this.state.pending = choice;
    this.state.activeSeat = choice.chooserSeat;
  }

  private autoOption(choice: PendingChoice): string | null {
    if (!choice.optional && choice.min === 1 && choice.options.length === 1) return choice.options[0].id;
    const prefs = this.state.preferences[choice.chooserSeat];
    if (choice.optional && prefs?.autoDeclineOptional) {
      const decline = choice.options.find((option) => ["decline", "pass", "none", "keep", "sustain:none"].includes(option.id));
      if (decline && !choice.options.some((option) => option.id.startsWith("reveal:"))) return decline.id;
    }
    return null;
  }

  private choice(partial: Omit<PendingChoice, "decisionId">): PendingChoice {
    return { ...partial, decisionId: `dec-${this.state.sequence}-${this.state.nextSerial++}` };
  }

  private promptConflict(): void {
    const seats = this.turnOrder();
    if (this.state.cursor >= seats.length) {
      this.revealConflicts();
      return;
    }
    const seatId = seats[this.state.cursor];
    const options = [{ id: "decline", label: "Decline to declare a conflict" }];
    for (const card of this.hand(seatId)) {
      const behavior = this.behavior(card);
      if (behavior?.conflict) options.push({ id: `declare:${card.id}`, label: `Declare ${this.def(card).name}` });
    }
    if (this.atWar(seatId)) options.push({ id: "declare-war", label: "Declare a Military war conflict" });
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
    const seat = faction(this.state, actor);
    if (seat.conflictDeclared) throw new Error("You already used your conflict declaration.");
    seat.conflictDeclared = true;
    if (option !== "decline") {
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
      card.zone = "support";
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
      if (this.def(card).identityClass === "unique") this.consumeUnique(card);
      if (behavior.conflict.war || behavior.conflict.conflictType === "military") {
        this.promptWarTarget(actor, partial);
        return;
      }
      this.addConflict(partial);
    }
    this.state.cursor += 1;
    this.promptConflict();
  }

  private revealConflicts(): void {
    const declared = this.state.conflicts.filter((conflict) => conflict.status === "declared").sort((a, b) => a.declarationOrder - b.declarationOrder);
    for (const conflict of declared) {
      conflict.faceDown = false;
      conflict.status = "initiated";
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
    this.promptAction(false);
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

  private actionOptions(seatId: string): Array<{ id: string; label: string }> {
    const options = [{ id: "pass", label: "Pass" }];
    const seat = faction(this.state, seatId);
    for (const card of this.hand(seatId)) {
      const definition = this.def(card);
      const behavior = this.behavior(card);
      if (this.canSponsor(seat, card)) {
        const cost = this.sponsorCost(seat, definition);
        options.push({ id: `sponsor:${card.id}`, label: `Sponsor ${definition.name} for ${cost === "illegal" ? "?" : cost} influence. Sponsor rotates.` });
      }
      if (behavior?.event) options.push({ id: `play:${card.id}`, label: `Play ${definition.name}. Influence ${behavior.event.influenceCost}.` });
      if (behavior?.contingency) options.push({ id: `place:${card.id}`, label: `Place ${definition.name} face down.` });
      if (definition.primaryType === "agenda" && !controlled(this.state, seatId, "agenda").length) {
        options.push({ id: `sponsor:${card.id}`, label: `Sponsor agenda ${definition.name}.` });
      }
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
      if (this.canRepair(seat, card)) options.push({ id: `repair:${card.id}`, label: `Repair ${this.def(card).name}.` });
      if (this.def(card).primaryType === "character" && !card.rotated && !card.neutralized && card.zone === "innerCircle") {
        for (const fleet of controlled(this.state, seatId, "support").filter((entry) => this.def(entry).primaryType === "fleet")) {
          if (!Object.values(this.state.instances).some((other) => other.leaderOf === fleet.id)) {
            options.push({ id: `lead:${card.id}:${fleet.id}`, label: `Lead ${this.def(fleet).name} with ${this.def(card).name}.` });
          }
        }
      }
    }
    for (const conflict of this.state.conflicts.filter((entry) => entry.status === "initiated")) {
      for (const card of controlled(this.state, seatId).filter((entry) => entry.zone === "innerCircle" || entry.zone === "support")) {
        if (!this.canParticipate(card, conflict, "support")) continue;
        options.push({ id: `support:${card.id}:${conflict.id}`, label: `Support conflict ${conflict.id} with ${this.def(card).name}.` });
        if (!conflict.multiSide) options.push({ id: `oppose:${card.id}:${conflict.id}`, label: `Oppose conflict ${conflict.id} with ${this.def(card).name}.` });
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
    if (agenda?.faceDown) options.push({ id: `reveal-agenda:${agenda.id}`, label: "Reveal your agenda." });
    return options;
  }

  private mercenaryOptions(seatId: string): Array<{ id: string; label: string }> {
    return this.actionOptions(seatId).filter((option) => option.id !== "bid" && !option.id.startsWith("bid:"));
  }

  private resolveAction(actor: string, option: string, mercenary: boolean): void {
    if (option === "pass") {
      this.noteChance(actor, false);
      this.defer(actor, false, mercenary ? "after-mercenary" : "after-action");
      this.queueChaos(actor);
      return;
    }
    if (option.startsWith("sponsor:")) return this.beginSponsor(actor, option.slice(8));
    if (option.startsWith("play:")) return this.beginPlay(actor, option.slice(5));
    if (option.startsWith("place:")) return this.placeContingency(actor, option.slice(6));
    if (option.startsWith("promote:")) return this.beginPromote(actor, option.slice(8));
    if (option === "build") return this.build(actor);
    if (option.startsWith("heal:")) return this.heal(actor, option.slice(5));
    if (option.startsWith("repair:")) return this.repair(actor, option.slice(7));
    if (option.startsWith("lead:")) {
      const [, characterId, fleetId] = option.split(":");
      return this.lead(actor, characterId, fleetId);
    }
    if (option.startsWith("support:") || option.startsWith("oppose:")) return this.participate(actor, option);
    if (option.startsWith("attack:")) return this.attack(actor, option);
    if (option.startsWith("bid:")) return this.bid(actor, option.slice(4));
    if (option.startsWith("drakh:")) return this.sponsorDrakh(actor, option.slice(6));
    if (option.startsWith("reveal-agenda:")) return this.revealAgenda(actor, option.slice(14));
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
      this.beginDraw();
      return;
    }
    const conflict = this.state.conflicts.find((entry) => entry.id === this.state.resolutionQueue[this.state.cursor]);
    if (!conflict || conflict.status === "canceled") {
      this.state.cursor += 1;
      this.resolveNextConflict();
      return;
    }
    this.scoreConflict(conflict);
    conflict.status = "resolved";
    this.log("public", `${conflict.type} conflict ${conflict.won ? "succeeds" : "fails"}.`);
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
    if (conflict.multiSide) {
      const sides: Record<string, number> = {};
      for (const commitment of conflict.commitments) {
        sides[commitment.sideSeat] = (sides[commitment.sideSeat] ?? 0) + this.contribution(commitment, conflict);
      }
      conflict.sides = sides;
      conflict.support = sides[conflict.initiatorSeat] ?? 0;
      conflict.opposition = 0;
      const best = Math.max(0, ...Object.values(sides));
      conflict.won = (sides[conflict.initiatorSeat] ?? 0) > 0 && (sides[conflict.initiatorSeat] ?? 0) >= best && Object.values(sides).filter((value) => value === best).length === 1;
      conflict.contested = Object.keys(sides).length > 1;
      conflict.rewardThresholdMet = conflict.won;
      return;
    }
    let support = 0;
    let opposition = conflict.automaticOpposition;
    let opposingParticipants = 0;
    for (const commitment of conflict.commitments) {
      const amount = this.contribution(commitment, conflict);
      if (commitment.role === "oppose") {
        opposition += amount;
        opposingParticipants += 1;
      } else if (commitment.role === "support" || commitment.role === "attack") {
        if (commitment.seatId === conflict.initiatorSeat || commitment.sideSeat === conflict.initiatorSeat) support += amount;
        else opposition += amount;
      }
    }
    conflict.support = support;
    conflict.opposition = opposition;
    conflict.contested =
      opposingParticipants > 0 ||
      conflict.commitments.some((commitment) => commitment.role === "attack" && commitment.seatId !== conflict.initiatorSeat);
    // Uncontested war: initiator succeeds without requiring committed force (POL03/POL04).
    if (conflict.war && !conflict.contested) {
      conflict.won = true;
      conflict.rewardThresholdMet = true;
    } else {
      conflict.won = support > opposition;
      const margin = support - opposition;
      conflict.rewardThresholdMet = conflict.won && (conflict.rewardMargin === null || margin >= conflict.rewardMargin);
    }
    if (conflict.war && conflict.won && !conflict.contested) {
      if (conflict.targetLocationId) this.capture(conflict);
      else if (conflict.targetFactionSeat) this.applyWarFactionReward(conflict);
    }
    if (conflict.war) this.bumpWarTension(conflict);
  }

  private contribution(commitment: ConflictState["commitments"][number], conflict: ConflictState): number {
    const card = this.state.instances[commitment.instanceId];
    if (!card || card.neutralized) return 0;
    let value = currentAbility(this.state, card, this.def(card), commitment.sourceAbility, this.deps.catalog);
    if (card.resolutionDouble && this.state.phase === "resolution") value *= 2;
    if (conflict.status === "canceled") return 0;
    return value;
  }

  private openAftermath(): void {
    this.state.substep = "aftermath";
    this.state.aftermathMarks = [];
    this.state.cursor = 0;
    this.promptAftermath();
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
    } else if (conflict) {
      const card = this.state.instances[option.slice("aftermath:".length)];
      if (!this.aftermathLegal(actor, card, conflict)) throw new Error("That aftermath is not legal.");
      const behavior = this.behavior(card);
      this.applyOps(actor, card, behavior?.aftermath?.ops ?? [], []);
      card.zone = "discard";
      card.faceDown = false;
      if (behavior?.aftermath?.immediate && conflict) {
        conflict.immediateAftermaths.push(`${card.definitionId}:${conflict.id}`);
      }
      this.state.aftermathMarks = [];
      this.log("public", `${this.name(actor)} plays ${this.def(card).name}.`);
    }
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
      if (card && card.zone !== "discard" && card.zone !== "removed") {
        card.zone = "discard";
        card.faceDown = false;
      }
    }
    conflict.commitments = [];
    conflict.immediateAftermaths = [];
  }

  private beginDraw(): void {
    this.state.phase = "draw";
    this.state.substep = "cleanup";
    for (const card of Object.values(this.state.instances)) {
      if (card.neutralized && card.zone === "support") {
        card.zone = "discard";
        card.faceDown = false;
        this.log("public", `${this.def(card).name} is discarded from the supporting row.`);
      }
    }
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
    const options = [{ id: "none", label: "Discard nothing" }, ...this.hand(seatId).map((card) => ({ id: `discard:${card.id}`, label: `Discard ${this.def(card).name}` }))];
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "discard",
      optional: true,
      visibility: "chooser",
      prompt: "You may discard cards from hand.",
      publicPrompt: `${this.name(seatId)} is choosing discards.`,
      options,
      min: 1,
      max: 1,
      resume: { flow: "discard" },
    }));
  }

  private finishDiscard(actor: string, optionIds: string[], pending: PendingChoice): void {
    for (const option of optionIds) {
      if (option.startsWith("discard:")) {
        const card = this.state.instances[option.slice(8)];
        if (card && card.ownerSeat === actor && card.zone === "hand") card.zone = "discard";
      }
    }
    this.requiredDraw(actor);
  }

  private requiredDraw(actor: string): void {
    const deck = this.deck(actor);
    if (deck.length === 0) {
      const sacrifices = controlled(this.state, actor, "innerCircle").filter((card) => card.id !== faction(this.state, actor).ambassadorInstanceId);
      if (sacrifices.length === 0) {
        const seat = faction(this.state, actor);
        seat.forfeitCause = "deck-exhaustion";
        this.log("public", `${this.name(actor)} cannot draw and has no Inner Circle character to discard. The ambassador stays. This forfeit is not a surrender.`);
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
        resume: { flow: "forfeit-pick" },
      }));
      return;
    }
    this.drawOne(actor, deck);
    this.offerBuy(actor);
  }

  private finishForfeitPick(actor: string, option: string): void {
    const card = this.state.instances[option];
    if (!card || card.id === faction(this.state, actor).ambassadorInstanceId) throw new Error("The ambassador cannot be discarded for the draw.");
    card.zone = "discard";
    this.log("public", `${this.name(actor)} discards ${this.def(card).name} for a failed draw.`);
    this.nextDrawSeat();
  }

  private offerBuy(actor: string): void {
    const seat = faction(this.state, actor);
    if (this.deck(actor).length === 0 || spendable(seat) < 3) {
      this.nextDrawSeat();
      return;
    }
    this.prompt(this.choice({
      chooserSeat: actor,
      kind: "buy",
      optional: true,
      visibility: "public",
      prompt: "Buy another card for 3 influence, or decline.",
      publicPrompt: `${this.name(actor)} may buy a card.`,
      options: [{ id: "decline", label: "Decline" }, { id: "buy", label: "Apply 3 influence and draw" }],
      min: 1,
      max: 1,
      resume: { flow: "buy" },
    }));
  }

  private finishBuy(actor: string, option: string): void {
    if (option === "buy") {
      const seat = faction(this.state, actor);
      const paymentError = applyInfluence(seat, 3);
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

  private checkVictory(): void {
    const active = activeFactions(this.state);
    const winners: Array<{ seatId: string; method: string }> = [];
    for (const seat of active) {
      if (this.state.shadowWar || !seat.standardVictoryEligible) continue;
      const power = powerOf(seat);
      const minimum = this.state.manifest.victoryPower - seat.thresholdReduction;
      const ahead = active.filter((other) => other.seatId !== seat.seatId).every((other) => power > powerOf(other) - seat.thresholdReduction);
      if (power >= minimum && ahead) {
        const major = active.filter((other) => other.seatId !== seat.seatId).every((other) => power >= powerOf(other) + this.state.manifest.majorMargin);
        winners.push({ seatId: seat.seatId, method: major ? "major-margin" : "standard" });
      }
    }
    if (this.state.babylon5Influence >= 20 && !this.state.shadowWar) {
      const best = Math.max(...active.map((seat) => powerOf(seat)));
      const leaders = active.filter((seat) => powerOf(seat) === best);
      if (leaders.length === 1 && leaders[0].standardVictoryEligible && !winners.some((winner) => winner.seatId === leaders[0].seatId)) {
        winners.push({ seatId: leaders[0].seatId, method: "babylon-5" });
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
    for (const card of Object.values(this.state.instances)) {
      card.continuous = card.continuous.filter((mod) => mod.until !== "endOfTurn");
      card.resolutionDouble = false;
    }
    for (const seat of this.state.factions) seat.powerBonus = 0;
  }

  private beginReady(): void {
    this.state.phase = "ready";
    this.state.substep = "sustain";
    this.state.readyRounds += 1;
    for (const seat of this.state.factions) {
      seat.conflictDeclared = false;
      seat.healRotations = [];
      seat.mercenaryBids = {};
    }
    this.state.conflicts = this.state.conflicts.filter((conflict) => conflict.status === "initiated" || conflict.status === "resolved");
    const leaders = Object.values(this.state.instances).filter((card) => card.sustainLeadership && card.rotated);
    if (leaders.length === 0) {
      this.finishReady(new Set());
      return;
    }
    this.prompt(this.choice({
      chooserSeat: leaders[0].controllerSeat,
      kind: "sustain",
      optional: true,
      visibility: "public",
      prompt: "Choose leadership to sustain. Sustained cards stay rotated.",
      publicPrompt: "Sustain decisions are being made.",
      options: [{ id: "sustain:none", label: "Sustain nothing" }, ...leaders.map((card) => ({ id: `sustain:${card.id}`, label: `Sustain ${this.def(card).name}` }))],
      min: 1,
      max: 1,
      resume: { flow: "sustain" },
    }));
  }

  private finishSustain(optionIds: string[]): void {
    const keep = new Set(optionIds.filter((id) => id.startsWith("sustain:") && id !== "sustain:none").map((id) => id.slice(8)));
    this.finishReady(keep);
  }

  private finishReady(keep: Set<string>): void {
    for (const card of Object.values(this.state.instances)) {
      if (card.rotated && !keep.has(card.id) && !card.neutralized) card.rotated = false;
      if (!keep.has(card.id)) card.sustainLeadership = false;
    }
    for (const card of Object.values(this.state.instances)) this.checkNeutralization(card);
    for (const seat of this.state.factions) seat.appliedInfluence = 0;
    this.calculateInitiative();
    this.state.phase = "conflict";
    this.state.substep = "declare";
    this.state.cursor = 0;
    this.state.passMarks = [];
    this.promptConflict();
  }

  private calculateInitiative(): void {
    const rng = makeRng(this.state);
    const ranked = activeFactions(this.state).map((seat) => ({
      seatId: seat.seatId,
      rating: seat.influenceRating,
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

  private beginSponsor(actor: string, instanceId: string): void {
    const card = this.mustControlHand(actor, instanceId);
    const sponsors = this.legalSponsors(faction(this.state, actor));
    if (sponsors.length === 0) throw new Error("No ready Inner Circle character can sponsor.");
    if (sponsors.length === 1) this.finishSponsor(actor, card.id, sponsors[0].id);
    else {
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "sponsor-pick",
        optional: false,
        visibility: "public",
        prompt: "Choose a sponsor. Readiness can matter, so this stays a choice.",
        publicPrompt: `${this.name(actor)} is choosing a sponsor.`,
        options: sponsors.map((sponsor) => ({ id: sponsor.id, label: this.def(sponsor).name })),
        min: 1,
        max: 1,
        resume: { flow: "sponsor-pick", instanceId: card.id },
      }));
    }
  }

  private finishSponsor(actor: string, instanceId: string, sponsorId: string): void {
    const seat = faction(this.state, actor);
    const card = this.mustControlHand(actor, instanceId);
    const sponsor = this.state.instances[sponsorId];
    const definition = this.def(card);
    if (!this.canSponsor(seat, card) || !sponsor || sponsor.controllerSeat !== actor) throw new Error("That sponsorship is not legal.");
    if (definition.subtypes.includes("Drakh")) throw new Error("Drakh cards cannot enter by ordinary sponsorship.");
    const cost = this.sponsorCost(seat, definition);
    if (cost === "illegal") throw new Error("That card's cost is undefined or the race restriction fails.");
    const payable = Math.max(0, cost - (definition.primaryType === "agenda" ? 0 : seat.sponsorDiscount));
    const paymentError = applyInfluence(seat, payable);
    if (paymentError) throw new Error(paymentError);
    sponsor.rotated = true;
    this.enterPlay(card, definition.primaryType === "agenda" ? "agenda" : "support", actor);
    if (definition.marksGranted.shadow || definition.marksGranted.vorlon) this.giveMarks(seat, definition.marksGranted, card.id, true);
    this.log("public", `${this.name(actor)} sponsors ${definition.name}.`);
    this.defer(actor, true);
    this.openResponses("characterSponsored");
  }

  private beginPlay(actor: string, instanceId: string): void {
    const card = this.mustControlHand(actor, instanceId);
    const behavior = this.behavior(card);
    if (!behavior?.event) throw new Error("That card is not an event.");
    const targets = this.targetsFor(actor, behavior.event.target);
    if (behavior.event.target !== "none" && behavior.event.target !== "faction" && targets.length === 0) throw new Error("There is no legal target.");
    if (behavior.event.target === "none" || behavior.event.target === "faction" || targets.length === 1) this.finishPlay(actor, card.id, targets[0]?.id ?? null);
    else {
      this.prompt(this.choice({
        chooserSeat: actor,
        kind: "target",
        optional: false,
        visibility: "public",
        prompt: "Choose a target.",
        publicPrompt: `${this.name(actor)} is choosing a target.`,
        options: targets.map((target) => ({ id: target.id, label: this.def(target).name })),
        min: 1,
        max: 1,
        resume: { flow: "target", instanceId: card.id, mode: "event" },
      }));
    }
  }

  private resolveTarget(actor: string, option: string, pending: PendingChoice): void {
    if (pending.resume.mode === "event") this.finishPlay(actor, String(pending.resume.instanceId), option);
    else throw new Error("Unknown target choice.");
  }

  private finishPlay(actor: string, instanceId: string, targetId: string | null): void {
    const card = this.mustControlHand(actor, instanceId);
    const behavior = this.behavior(card);
    if (!behavior?.event) throw new Error("That card is not an event.");
    const seat = faction(this.state, actor);
    const paymentError = applyInfluence(seat, behavior.event.influenceCost);
    if (paymentError) throw new Error(paymentError);
    if (this.def(card).identityClass === "unique") this.consumeUnique(card);
    const targets = targetId ? [targetId] : [];
    this.applyOps(actor, card, behavior.event.ops, targets);
    card.zone = "discard";
    card.faceDown = false;
    this.log("public", `${this.name(actor)} plays ${this.def(card).name}.`);
    this.noteChance(actor, true);
    this.defer(actor, true);
  }

  private applyOps(actor: string, source: CardInstance, ops: EffectOp[], targets: string[]): void {
    const seat = faction(this.state, actor);
    for (const op of ops) {
      if (op.op === "gainInfluence") gainInfluence(this.state, seat, op.amount);
      else if (op.op === "loseInfluence") loseInfluence(seat, op.amount, 3);
      else if (op.op === "transferInfluence") {
        const targetSeat = targets[0] ? this.state.instances[targets[0]]?.controllerSeat : this.turnOrder().find((id) => id !== actor);
        if (!targetSeat) throw new Error("Choose a faction that can receive influence.");
        const error = transferInfluence(seat, faction(this.state, targetSeat), op.amount);
        if (error) throw new Error(error);
      } else if (op.op === "dealDamage") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Damage needs a target.");
        this.damage(target, op.amount, op.attack);
      } else if (op.op === "addMark") {
        const host = targets[0] ? this.state.instances[targets[0]] : this.ambassadorCard(seat);
        if (!host) throw new Error("There is no mark recipient.");
        if (!this.markCompatible(seat, op.mark)) {
          this.log("public", "The mark grant fails.");
          continue;
        }
        host.marks[op.mark] = (host.marks[op.mark] ?? 0) + op.amount;
        if (op.ongoing) this.state.grantLinks.push({ sourceInstanceId: source.id, mark: op.mark, amount: op.amount, recipientSeat: host.controllerSeat });
      } else if (op.op === "purgeMark") {
        const host = this.state.instances[targets[0] ?? ""];
        if (host) host.marks[op.mark] = Math.max(0, (host.marks[op.mark] ?? 0) - op.amount);
      } else if (op.op === "continuousAbility") {
        const target = this.state.instances[targets[0] ?? ""] ?? source;
        const definition = this.def(target);
        if (op.ability === "psi" && (definition.printedAbilities.psi ?? 0) <= 0 && !op.createsPsi) {
          this.log("public", "A generic bonus does not create Psi.");
          continue;
        }
        target.continuous.push({ ability: op.ability, amount: op.amount, until: op.until, sourceId: source.id, createsPsi: Boolean(op.createsPsi) });
      } else if (op.op === "printedAbility") {
        const target = this.state.instances[targets[0] ?? ""];
        if (!target) throw new Error("Choose a character.");
        target.printedDelta[op.ability] = (target.printedDelta[op.ability] ?? 0) + op.amount;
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
      } else if (op.op === "generateConflict") {
        this.addConflict({
          origin: "agenda",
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
      else if (op.op === "powerBonus") seat.powerBonus += op.amount;
      else if (op.op === "searchDeck") this.openSearch(actor, op.count);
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
      else if (op.op === "freeTrade") this.addRelation("free-trade", [actor, this.targetSeat(targets, actor)]);
      else if (op.op === "startShadowWar") {
        this.state.shadowWar = true;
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
        const target = this.state.instances[targets[0] ?? ""];
        if (target) target.chaos += op.amount;
      } else if (op.op === "forceWarByOther") this.declareWar(this.targetSeat(targets, actor), actor, "forced");
      else if (op.op === "thresholdReduction") seat.thresholdReduction += op.amount;
      else if (op.op === "blankText") {
        const target = this.state.instances[targets[0] ?? ""];
        if (target) target.suppressed = true;
      }
    }
  }

  private beginPromote(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    const seat = faction(this.state, actor);
    if (!this.canPromote(seat, card)) throw new Error("That promotion is not legal.");
    const sponsors = this.legalSponsors(seat);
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
    if (!this.canPromote(seat, card) || !sponsor) throw new Error("That promotion is not legal.");
    const paymentError = applyInfluence(seat, this.promotionCost(seat, card));
    if (paymentError) throw new Error(paymentError);
    sponsor.rotated = true;
    card.zone = "innerCircle";
    this.log("public", `${this.name(actor)} promotes ${this.def(card).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private build(actor: string): void {
    const seat = faction(this.state, actor);
    if (!this.canBuild(seat)) throw new Error("Building is not legal.");
    const sponsor = this.legalSponsors(seat)[0];
    const paymentError = applyInfluence(seat, 3);
    if (paymentError) throw new Error(paymentError);
    sponsor.rotated = true;
    seat.influenceRating += 1;
    this.state.operations.push({ id: `op-${this.state.nextSerial++}`, kind: "buildInfluence", seatId: actor, amount: 1, reversible: false, reversed: false, irreversibility: "Building influence is protected." });
    this.log("public", `${this.name(actor)} builds influence to ${seat.influenceRating}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private heal(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    if (!this.canHeal(card) || card.controllerSeat !== actor) throw new Error("That healing is not legal.");
    card.rotated = true;
    if (!card.neutralized) card.normalDamage = 0;
    else if (card.severeDamage > 0) card.severeDamage -= 1;
    else card.neutralized = false;
    faction(this.state, actor).healRotations.push(card.id);
    this.log("public", `${this.name(actor)} heals ${this.def(card).name}.`);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private repair(actor: string, instanceId: string): void {
    const card = this.state.instances[instanceId];
    const seat = faction(this.state, actor);
    if (!this.canRepair(seat, card)) throw new Error("That repair is not legal.");
    const paymentError = applyInfluence(seat, card.normalDamage);
    if (paymentError) throw new Error(paymentError);
    card.rotated = true;
    card.normalDamage = 0;
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private lead(actor: string, characterId: string, fleetId: string): void {
    const character = this.state.instances[characterId];
    const fleet = this.state.instances[fleetId];
    if (!character || !fleet || character.controllerSeat !== actor || fleet.controllerSeat !== actor) throw new Error("Leadership needs your character and fleet.");
    if (character.rotated || character.neutralized || character.neutralizedAtTurn === this.state.turn) throw new Error("That character cannot lead.");
    if (Object.values(this.state.instances).some((card) => card.leaderOf === fleet.id)) throw new Error("That fleet already has a leader.");
    character.rotated = true;
    character.leaderOf = fleet.id;
    character.sustainLeadership = true;
    for (const conflict of this.state.conflicts.filter((entry) => entry.status === "initiated")) {
      if (conflict.commitments.some((commitment) => commitment.instanceId === fleet.id)) {
        conflict.commitments.push({ instanceId: character.id, seatId: actor, sideSeat: actor, role: "leader", sourceAbility: "leadership", asAbility: "leadership" });
      }
    }
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private participate(actor: string, option: string): void {
    const [role, instanceId, conflictId] = option.split(":");
    const card = this.state.instances[instanceId];
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    if (!card || !conflict || !this.canParticipate(card, conflict, role === "support" ? "support" : "oppose")) throw new Error("That participation is not legal.");
    const ability = this.participationAbility(card, conflict);
    card.rotated = true;
    conflict.commitments.push({
      instanceId: card.id,
      seatId: actor,
      sideSeat: role === "support" ? conflict.initiatorSeat : actor,
      role: role === "support" ? "support" : "oppose",
      sourceAbility: ability.source,
      asAbility: ability.as,
    });
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private attack(actor: string, option: string): void {
    const [, attackerId, targetId, conflictId] = option.split(":");
    const attacker = this.state.instances[attackerId];
    const target = this.state.instances[targetId];
    const conflict = this.state.conflicts.find((entry) => entry.id === conflictId);
    if (!attacker || !target || !conflict || !this.attackTargets(attacker, conflict).some((entry) => entry.id === target.id)) {
      throw new Error("That attack is not legal.");
    }
    const targetCommitment = conflict.commitments.find((commitment) => commitment.instanceId === target.id && commitment.role !== "leader");
    const attackAbility = targetCommitment?.asAbility ?? this.participationAbility(attacker, conflict).source;
    const outgoingAttack = this.outgoingDamage(attacker, attackAbility) + 2 * (attacker.marks.strife ?? 0);
    const outgoingReturn = targetCommitment ? this.outgoingDamage(target, targetCommitment.asAbility) + 2 * (target.marks.strife ?? 0) : 0;
    attacker.rotated = true;
    conflict.commitments.push({ instanceId: attacker.id, seatId: actor, sideSeat: actor, role: "attack", sourceAbility: attackAbility, asAbility: attackAbility });
    this.addNormalDamage(target, this.resist(target, outgoingAttack));
    this.addNormalDamage(attacker, this.resist(attacker, outgoingReturn));
    this.checkNeutralization(target);
    this.checkNeutralization(attacker);
    this.noteChance(actor, true);
    this.afterAction(actor, true);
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
    const paymentError = applyInfluence(seat, this.def(card).printedCost ?? 0);
    if (paymentError) throw new Error(paymentError);
    sponsor.rotated = true;
    this.enterPlay(card, "innerCircle", actor);
    seat.drakh = true;
    seat.designations.push("drakh");
    seat.ambassadorInstanceId = card.id;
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
        card.zone = "discard";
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
    const host = controlled(this.state, actor).find((entry) => entry.zone === "innerCircle" || entry.zone === "support");
    if (!host) throw new Error("Contingencies need a card you control.");
    const behavior = this.behavior(card);
    if (behavior?.contingency?.requiresConflictCard && !host) throw new Error("That contingency needs a Conflict card.");
    card.zone = "support";
    card.faceDown = true;
    card.attachedTo = host.id;
    this.noteChance(actor, true);
    this.afterAction(actor, true);
  }

  private openResponses(trigger: string): void {
    this.state.triggerSerial += 1;
    this.state.revealedThisTrigger = [];
    this.state.responseQueue = this.turnOrder();
    this.state.responseIndex = 0;
    this.promptResponse(trigger);
  }

  private defer(actor: string, substantive: boolean, type: "after-action" | "after-mercenary" = "after-action"): void {
    this.state.resumeStack.push({ type, actor, substantive });
  }

  private pump(): void {
    for (let guard = 0; guard < 5000; guard += 1) {
      if (this.state.status === "finished") return;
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
      if (!next) return;
      if (next.type === "after-mercenary") this.afterMercenary();
      else this.afterAction(next.actor, next.substantive);
    }
    throw new Error("Execution guard stopped an unbounded rules loop.");
  }

  private promptResponse(trigger: string): void {
    if (this.state.responseIndex >= this.state.responseQueue.length) {
      this.state.responseQueue = [];
      return;
    }
    const seatId = this.state.responseQueue[this.state.responseIndex];
    const options = [{ id: "decline", label: "Decline to reveal" }];
    for (const card of Object.values(this.state.instances)) {
      if (card.controllerSeat !== seatId || !card.faceDown || !card.attachedTo) continue;
      const behavior = this.behavior(card);
      if (behavior?.contingency?.trigger !== trigger) continue;
      if (behavior.contingency.requiresConflictCard) continue;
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

  private resolveResponse(actor: string, option: string, trigger: string): void {
    if (option.startsWith("reveal:")) {
      const card = this.state.instances[option.slice(7)];
      if (!card || card.controllerSeat !== actor) throw new Error("That contingency cannot be revealed.");
      if (this.state.revealedThisTrigger.includes(card.definitionId)) throw new Error("That contingency already answered this occurrence.");
      this.state.revealedThisTrigger.push(card.definitionId);
      const behavior = this.behavior(card);
      card.faceDown = false;
      card.zone = "discard";
      this.applyOps(actor, card, behavior?.contingency?.ops ?? [], []);
      this.log("public", `${this.name(actor)} reveals a contingency.`);
    }
    this.state.responseIndex += 1;
    if (this.state.responseIndex >= this.state.responseQueue.length) {
      this.state.responseQueue = [];
      return;
    }
    this.promptResponse(trigger);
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
      card.zone = "hand";
      card.faceDown = true;
    }
    const left = ids.filter((id) => id !== option);
    const rest = this.deck(actor).map((card) => card.id).filter((id) => !left.includes(id) && id !== option);
    const shuffled = makeRng(this.state).shuffle([...left, ...rest], `reshuffle:${actor}`);
    this.state.deckOrder[actor] = shuffled;
    shuffled.forEach((id, index) => {
      const card = this.state.instances[id];
      card.zone = "deck";
      card.faceDown = true;
      card.secretKey = `deck-${actor}-${this.state.nextSerial++}-${index}`;
    });
    this.log("public", `${this.name(actor)} finishes a search.`);
  }

  private openVote(actor: string): void {
    const isa = this.state.isa.exists;
    const voters = isa
      ? this.state.isa.members.filter((seatId) => activeFactions(this.state).some((seat) => seat.seatId === seatId))
      : activeFactions(this.state).filter((seat) => COUNCIL.has(seat.race)).map((seat) => seat.seatId);
    const human = activeFactions(this.state).find((seat) => seat.race === "Human")?.seatId;
    const chair = isa ? this.state.isa.founderSeat ?? actor : human ?? actor;
    const order = voters.includes(chair) ? [chair, ...voters.filter((seatId) => seatId !== chair)] : [...voters];
    this.askVote(order, 0, {}, isa, false);
  }

  private askVote(order: string[], index: number, votes: Record<string, string>, isa: boolean, league: boolean): void {
    if (index >= order.length) {
      this.finishVoteTally(votes, isa, order, league);
      return;
    }
    const seatId = order[index];
    this.prompt(this.choice({
      chooserSeat: seatId,
      kind: "vote",
      optional: false,
      visibility: "public",
      prompt: league ? "League tie-break: yes, no, or abstain." : isa ? "ISA vote: yes, no, or abstain." : "Council vote: yes, no, or abstain.",
      publicPrompt: `${this.name(seatId)} is voting.`,
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
        { id: "abstain", label: "Abstain" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "vote", order, index, votes, isa, league },
    }));
  }

  private finishVote(actor: string, option: string, pending: PendingChoice): void {
    const votes = { ...(pending.resume.votes as Record<string, string>) };
    votes[actor] = option;
    const order = pending.resume.order as string[];
    const index = Number(pending.resume.index) + 1;
    this.askVote(order, index, votes, Boolean(pending.resume.isa), Boolean(pending.resume.league));
  }

  private finishVoteTally(votes: Record<string, string>, isa: boolean, order: string[], league = false): void {
    let yes = 0;
    let no = 0;
    for (const seatId of order) {
      const weight = isa || league ? 1 : 1 + (faction(this.state, seatId).voteWeight ?? 0);
      if (votes[seatId] === "yes") yes += weight;
      if (votes[seatId] === "no") no += weight;
    }
    if (!isa && !league && yes === no) {
      const leagueSeats = activeFactions(this.state).filter((seat) => seat.race === "Non-Aligned" && this.hasSpeciesAmbassador(seat.seatId));
      if (leagueSeats.length > 0) {
        this.askVote(leagueSeats.map((seat) => seat.seatId), 0, {}, false, true);
        return;
      }
    }
    if (league && yes === no) this.log("public", "The League tie vote abstains.");
    else this.log("public", yes > no ? "The measure passes." : "The measure fails.");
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

  private damage(card: CardInstance, amount: number, attack: boolean): void {
    const applied = attack ? this.resist(card, amount) : amount;
    this.addNormalDamage(card, applied);
    this.checkNeutralization(card);
  }

  private resist(card: CardInstance, amount: number): number {
    return this.def(card).damageResistance ? 0 : amount;
  }

  private addNormalDamage(card: CardInstance, amount: number): void {
    if (amount <= 0) return;
    if (card.neutralized) return;
    card.normalDamage += amount;
  }

  private checkNeutralization(card: CardInstance): void {
    if (card.neutralized || card.zone === "deck" || card.zone === "hand" || card.zone === "discard") return;
    const definition = this.def(card);
    const threshold = greatestPreDamage(this.state, card, definition, this.deps.catalog);
    if (card.normalDamage >= 1 && card.normalDamage >= threshold) {
      const excess = Math.max(0, card.normalDamage - threshold);
      card.normalDamage = 0;
      card.severeDamage += excess;
      card.neutralized = true;
      card.neutralizedAtTurn = this.state.turn;
      if (definition.primaryType === "fleet") {
        for (const leader of Object.values(this.state.instances).filter((other) => other.leaderOf === card.id)) {
          leader.neutralized = true;
          leader.neutralizedAtTurn = this.state.turn;
        }
      }
    }
  }

  private outgoingDamage(card: CardInstance, ability: AbilityName): number {
    if (card.neutralized) return 0;
    return currentAbility(this.state, card, this.def(card), ability, this.deps.catalog);
  }

  private canSponsor(seat: FactionState, card: CardInstance): boolean {
    if (card.zone !== "hand" || card.ownerSeat !== seat.seatId) return false;
    const definition = this.def(card);
    if (definition.primaryType === "event" || definition.primaryType === "conflict" || definition.primaryType === "aftermath" || definition.primaryType === "contingency") return false;
    if (definition.startingAmbassador) return false;
    if (definition.subtypes.includes("Drakh")) return false;
    if (this.sponsorCost(seat, definition) === "illegal") return false;
    if (!this.identityAllows(definition)) return false;
    if (seat.psiCorps && definition.printedRace && definition.printedRace !== "Psi Corps" && definition.printedRace !== "Neutral") {
      const allowed = this.conspiracyCount(seat);
      if (this.restrictedCount(seat) >= allowed) return false;
    }
    if (definition.marksGranted.shadow && this.factionHasMark(seat, "vorlon")) return false;
    if (definition.marksGranted.vorlon && this.factionHasMark(seat, "shadow")) return false;
    const cost = this.sponsorCost(seat, definition);
    if (typeof cost === "number" && spendable(seat) < Math.max(0, cost - seat.sponsorDiscount)) return false;
    return this.legalSponsors(seat).length > 0;
  }

  private sponsorCost(seat: FactionState, definition: CardDefinition): number | "illegal" {
    if (definition.printedCost === null) return "illegal";
    if (definition.raceRestricted && definition.printedRace && definition.printedRace !== seat.race && definition.printedRace !== "Neutral") return "illegal";
    if (definition.primaryType === "character" && definition.printedRace && definition.printedRace !== "Neutral" && definition.printedRace !== seat.race && definition.printedRace !== "Psi Corps") {
      return definition.printedCost * 2;
    }
    return definition.printedCost;
  }

  private promotionCost(seat: FactionState, card: CardInstance): number {
    const definition = this.def(card);
    const base = definition.printedCost ?? 0;
    const racial = definition.printedRace && definition.printedRace !== "Neutral" && definition.printedRace !== seat.race ? base * 2 : base;
    return racial + controlled(this.state, seat.seatId, "innerCircle").length;
  }

  private canPromote(seat: FactionState, card: CardInstance | undefined): boolean {
    if (!card || card.zone !== "support" || this.def(card).primaryType !== "character") return false;
    if (card.neutralized || card.rotated) return false;
    if (spendable(seat) < this.promotionCost(seat, card)) return false;
    return this.legalSponsors(seat).length > 0;
  }

  private canBuild(seat: FactionState): boolean {
    return seat.influenceRating < 10 && spendable(seat) >= 3 && this.legalSponsors(seat).length > 0;
  }

  private canHeal(card: CardInstance | undefined): boolean {
    if (!card) return false;
    if (card.neutralizedAtTurn === this.state.turn) return false;
    if (card.rotated) return false;
    if (!card.neutralized && card.normalDamage > 0 && (card.zone === "innerCircle" || card.zone === "support") && this.def(card).primaryType === "character") return true;
    if (card.neutralized && card.zone === "innerCircle") return true;
    return false;
  }

  private canRepair(seat: FactionState, card: CardInstance): boolean {
    const type = this.def(card).primaryType;
    return (type === "fleet" || type === "location") && !card.neutralized && !card.rotated && card.normalDamage > 0 && spendable(seat) >= card.normalDamage;
  }

  private canParticipate(card: CardInstance, conflict: ConflictState, role: "support" | "oppose"): boolean {
    if (card.rotated || card.neutralized || card.neutralizedAtTurn === this.state.turn) return false;
    if (conflict.status !== "initiated") return false;
    const definition = this.def(card);
    if (definition.primaryType === "character" && conflict.type === "military") return false;
    if (definition.primaryType === "location" && role === "support") return false;
    if (definition.primaryType === "location" && conflict.targetLocationId !== card.id) return false;
    const ability = (this.state.currentArgs.sourceAbility as AbilityName | undefined) ?? (conflict.type as AbilityName);
    if (!ABILITIES.includes(ability)) return false;
    return currentAbility(this.state, card, definition, ability, this.deps.catalog) > 0;
  }

  private participationAbility(card: CardInstance, conflict: ConflictState): { source: AbilityName; as: AbilityName } {
    const fallback = (["diplomacy", "intrigue", "psi", "military", "leadership"] as const).includes(conflict.type as AbilityName)
      ? (conflict.type as AbilityName)
      : "diplomacy";
    const source = (this.state.currentArgs.sourceAbility as AbilityName | undefined) ?? fallback;
    const as = (this.state.currentArgs.asAbility as AbilityName | undefined) ?? source;
    return { source, as };
  }

  private attackTargets(attacker: CardInstance, conflict: ConflictState): CardInstance[] {
    if (attacker.rotated || attacker.neutralized || attacker.neutralizedAtTurn === this.state.turn) return [];
    if (conflict.status !== "initiated") return [];
    return conflict.commitments
      .filter((commitment) => commitment.role !== "leader" && commitment.seatId !== attacker.controllerSeat)
      .map((commitment) => this.state.instances[commitment.instanceId])
      .filter((target) => target && !target.neutralized && target.controllerSeat !== attacker.controllerSeat)
      .filter((target) => {
        const committed = conflict.commitments.find((commitment) => commitment.instanceId === target.id && commitment.role !== "leader");
        const ability = committed?.asAbility ?? "diplomacy";
        return currentAbility(this.state, attacker, this.def(attacker), ability, this.deps.catalog) > 0;
      });
  }

  private aftermathLegal(seatId: string, card: CardInstance | undefined, conflict: ConflictState): boolean {
    if (!card || card.zone !== "hand" || card.ownerSeat !== seatId) return false;
    const behavior = this.behavior(card)?.aftermath;
    if (!behavior || conflict.status === "canceled" || conflict.won === null) return false;
    if (behavior.useSelectedFilter) {
      if (!conflict.selectedFilter) return false;
      if (conflict.selectedFilter.type !== conflict.type && conflict.selectedFilter.type !== "diplomacy") {
        // Selected type must match the filter, not automatically the conflict's original type.
      }
      if (conflict.type !== conflict.selectedFilter.type || conflict.won !== conflict.selectedFilter.won) return false;
    }
    if (behavior.needsWon !== null && conflict.won !== behavior.needsWon && !behavior.useSelectedFilter) return false;
    if (!behavior.useSelectedFilter && behavior.needsWon === true && conflict.initiatorSeat !== seatId && !behavior.needsParticipant) return false;
    if (behavior.needsParticipant) {
      const mine = conflict.commitments.filter((commitment) => commitment.seatId === seatId);
      if (mine.length === 0) return false;
      if (behavior.needsSupported && !mine.some((commitment) => commitment.role === "support")) return false;
    }
    const key = `${card.definitionId}:${conflict.id}`;
    if (behavior.immediate && conflict.immediateAftermaths.includes(key)) return false;
    return true;
  }

  private legalSponsors(seat: FactionState): CardInstance[] {
    return controlled(this.state, seat.seatId, "innerCircle").filter((card) => !card.rotated && !card.neutralized && card.neutralizedAtTurn !== this.state.turn);
  }

  private identityAllows(definition: CardDefinition): boolean {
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

  private enterPlay(card: CardInstance, zone: CardInstance["zone"], controller: string): void {
    card.zone = zone;
    card.controllerSeat = controller;
    card.faceDown = this.behavior(card)?.agenda?.hidden ?? false;
    card.rotated = false;
    card.neutralized = false;
    card.entryGeneration += 1;
    card.normalDamage = 0;
    card.severeDamage = 0;
    card.continuous = [];
    card.printedDelta = {};
    card.zeroed = false;
    if (this.def(card).identityClass === "unique") this.consumeUnique(card);
  }

  private consumeUnique(card: CardInstance): void {
    const identity = this.def(card).identityKey;
    if (!this.state.usedUnique.includes(identity)) {
      this.state.usedUnique.push(identity);
      this.state.operations.push({ id: `op-${this.state.nextSerial++}`, kind: "uniqueUse", seatId: card.ownerSeat, amount: 1, reversible: false, reversed: false, irreversibility: "Unique use remains after reversal." });
    }
  }

  private removeInstance(card: CardInstance, zone: "discard" | "removed"): void {
    const definition = this.def(card);
    if (definition.personalityKey && zone === "removed") this.state.removedPersonalities.push(definition.personalityKey);
    for (const link of this.state.grantLinks.filter((entry) => entry.sourceInstanceId === card.id)) {
      const host = this.ambassadorCard(faction(this.state, link.recipientSeat));
      if (host) host.marks[link.mark] = Math.max(0, (host.marks[link.mark] ?? 0) - link.amount);
    }
    this.state.grantLinks = this.state.grantLinks.filter((entry) => entry.sourceInstanceId !== card.id);
    for (const attached of Object.values(this.state.instances).filter((other) => other.attachedTo === card.id)) attached.zone = "discard";
    card.zone = zone;
    card.attachedTo = null;
    card.leaderOf = null;
    card.continuous = [];
    card.printedDelta = {};
    card.entryGeneration += 1;
  }

  private replaceLimited(actor: string, targetId: string | undefined): void {
    const target = targetId ? this.state.instances[targetId] : undefined;
    if (!target || target.controllerSeat !== actor) throw new Error("Choose a character to replace.");
    const replacement = this.hand(actor).find((card) => this.def(card).primaryType === "character" && card.id !== target.id);
    const personality = this.def(target).personalityKey;
    target.zone = "removed";
    if (personality) this.state.removedPersonalities.push(personality);
    for (const attached of Object.values(this.state.instances).filter((card) => card.attachedTo === target.id)) attached.zone = "discard";
    if (replacement) this.enterPlay(replacement, "support", actor);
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
      if (!amount) continue;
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
    return controlled(this.state, seat.seatId).some((card) => (card.marks[mark] ?? 0) > 0 || (this.def(card).marksGranted[mark] ?? 0) > 0);
  }

  private conspiracyCount(seat: FactionState): number {
    const ambassador = this.ambassadorCard(seat);
    return ambassador?.marks.conspiracy ?? 0;
  }

  private restrictedCount(seat: FactionState): number {
    return controlled(this.state, seat.seatId).filter((card) => {
      const race = this.def(card).printedRace;
      return race && race !== "Psi Corps" && race !== "Neutral" && (card.zone === "support" || card.zone === "innerCircle");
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
      options.push({ id: `war-seat:${enemy}`, label: `Attack ${this.name(enemy)}` });
      for (const location of Object.values(this.state.instances).filter(
        (card) =>
          card.controllerSeat === enemy &&
          this.def(card).primaryType === "location" &&
          (card.zone === "support" || card.zone === "innerCircle"),
      )) {
        options.push({ id: `war-loc:${location.id}`, label: `Attack ${this.def(location).name}` });
      }
    }
    if (options.length === 0) {
      if (partial.cardInstanceId) {
        const card = this.state.instances[partial.cardInstanceId];
        if (card) {
          card.zone = "hand";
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
          this.state.tensions[tensionKey(race, direction)] = clampTension(Math.ceil((left + right) / 2));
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
    const original = location.controllerSeat;
    location.capturedFromSeat = original;
    location.captureMethod = "war";
    location.controllerSeat = conflict.initiatorSeat;
    location.suppressed = this.def(location).printedRace !== faction(this.state, conflict.initiatorSeat).race;
    for (const attached of Object.values(this.state.instances).filter((card) => card.attachedTo === location.id)) attached.zone = "discard";
    if (this.def(location).printedRace === faction(this.state, conflict.initiatorSeat).race) location.suppressed = false;
    this.log("public", `${this.def(location).name} is captured from ${this.name(original)}.`);
  }

  /** Uncontested war against a race (no location): loser loses 1 influence, winner gains 1 (POL03). */
  private applyWarFactionReward(conflict: ConflictState): void {
    if (!conflict.targetFactionSeat || !conflict.won) return;
    const loser = faction(this.state, conflict.targetFactionSeat);
    const winner = faction(this.state, conflict.initiatorSeat);
    const lost = Math.min(1, Math.max(0, loser.influenceRating - 3));
    if (lost > 0) {
      loser.influenceRating -= lost;
      winner.influenceRating += lost;
      this.log("public", `${this.name(winner.seatId)} gains ${lost} influence from the uncontested war.`);
    }
  }

  private bumpWarTension(conflict: ConflictState): void {
    if (!conflict.targetFactionSeat) return;
    const from = faction(this.state, conflict.initiatorSeat).race;
    const to = faction(this.state, conflict.targetFactionSeat).race;
    const key = tensionKey(from, to);
    this.state.tensions[key] = clampTension((this.state.tensions[key] ?? 2) + 1);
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
    next.zone = "hand";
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
    if (!card || card.ownerSeat !== actor || card.zone !== "hand") throw new Error("That card is not in your hand.");
    return card;
  }

  private targetsFor(actor: string, target: string): CardInstance[] {
    if (target === "none") return [];
    if (target === "faction") return [];
    if (target === "conflict") return [];
    return Object.values(this.state.instances).filter((card) => card.zone === "innerCircle" || card.zone === "support" || card.zone === "agenda");
  }

  private targetSeat(targets: string[], actor: string): string {
    const card = targets[0] ? this.state.instances[targets[0]] : undefined;
    return card?.controllerSeat && card.controllerSeat !== actor ? card.controllerSeat : this.turnOrder().find((seatId) => seatId !== actor) ?? actor;
  }

  private addConflict(partial: Omit<ConflictState, "id" | "commitments" | "won" | "rewardThresholdMet" | "contested" | "support" | "opposition" | "sides" | "declarationOrder" | "immediateAftermaths" | "selectedFilter" | "status" | "targetLocationId" | "targetFactionSeat"> & { status?: ConflictState["status"] }): ConflictState {
    const conflict: ConflictState = {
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
      origin: partial.origin,
      initiatorSeat: partial.initiatorSeat,
      type: partial.type,
      cardInstanceId: partial.cardInstanceId,
      behaviorId: partial.behaviorId,
      faceDown: partial.faceDown,
      resolveFirst: partial.resolveFirst,
      rewardMargin: partial.rewardMargin,
      multiSide: partial.multiSide,
      war: partial.war,
      automaticOpposition: partial.automaticOpposition,
    };
    this.state.conflicts.push(conflict);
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
    };
    this.state.instances[card.id] = card;
    return card;
  }

  private noteChance(actor: string, substantive: boolean): void {
    this.state.lastChanceSequence[actor] = this.state.sequence;
    if (substantive) this.state.actionOrdinal[actor] = (this.state.actionOrdinal[actor] ?? 0) + 1;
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
    const id = this.state.resolutionQueue[Math.min(this.state.cursor, this.state.resolutionQueue.length - 1)];
    return this.state.conflicts.find((conflict) => conflict.id === id);
  }

  private turnOrder(): string[] {
    const base = this.state.initiative.length > 0 ? this.state.initiative : this.state.factions.map((seat) => seat.seatId);
    return base.filter((seatId) => activeFactions(this.state).some((seat) => seat.seatId === seatId));
  }

  private def(card: CardInstance): CardDefinition {
    const definition = this.deps.catalog.get(card.definitionId);
    if (!definition) throw new Error(`Missing definition ${card.definitionId}.`);
    return definition;
  }

  private behavior(card: CardInstance | undefined): Behavior | undefined {
    if (!card) return undefined;
    const id = this.def(card).behaviorRefsByRuleset[this.state.manifest.rulesetId];
    return getBehavior(id);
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
    const visible = (card: CardInstance): boolean => {
      if (card.zone === "deck" || card.zone === "submitted") return false;
      if (card.zone === "hand") return card.ownerSeat === you;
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
      ownerSeat: card.ownerSeat,
      controllerSeat: card.controllerSeat,
      zone: card.zone,
      rotated: card.rotated,
      neutralized: card.neutralized,
      normalDamage: reveal || !card.faceDown ? card.normalDamage : 0,
      severeDamage: reveal || !card.faceDown ? card.severeDamage : 0,
      marks: reveal || !card.faceDown ? card.marks : {},
      hidden: !reveal,
      attachedTo: card.attachedTo ?? undefined,
      leaderOf: card.leaderOf ?? undefined,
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
        availableInfluence: availableOrdinary(seat),
        power: powerOf(seat),
        unrest: seat.unrest,
        ambassadorViewRef: seat.ambassadorInstanceId,
        innerCircle: controlled(this.state, seat.seatId, "innerCircle").length,
        eliminated: seat.eliminated,
        forfeitCause: seat.forfeitCause,
        designations: seat.designations,
      })),
      cards: Object.values(this.state.instances).filter((card) => visible(card) && card.zone !== "hand").map((card) => toPublic(card, !card.faceDown || card.controllerSeat === you || card.neutralized)),
      hand: you
        ? [...this.hand(you), ...Object.values(this.state.instances).filter((card) => card.ownerSeat === you && card.zone === "submitted")].map((card) => toPublic(card, true))
        : [],
      opponentHandCounts: Object.fromEntries(this.state.factions.map((seat) => [seat.seatId, this.hand(seat.seatId).length])),
      deckCounts: Object.fromEntries(this.state.factions.map((seat) => [seat.seatId, this.deck(seat.seatId).length])),
      discardCounts: Object.fromEntries(this.state.factions.map((seat) => [seat.seatId, instancesCount(this.state, seat.seatId)])),
      conflicts: this.state.conflicts.map((conflict) => ({
        id: conflict.id,
        initiatorSeat: conflict.initiatorSeat,
        type: conflict.faceDown && conflict.initiatorSeat !== you ? "hidden" : conflict.type,
        faceDown: conflict.faceDown,
        name: conflict.faceDown && conflict.initiatorSeat !== you ? undefined : conflict.type,
        status: conflict.status,
        resolveFirst: conflict.resolveFirst,
        support: conflict.faceDown ? 0 : conflict.support,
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
        babylon5Influence: this.state.babylon5Influence,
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
      legalActions: chooser && decision ? decision.options.map((option) => ({ id: option.id, label: option.label, explanation: option.label })) : [],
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
