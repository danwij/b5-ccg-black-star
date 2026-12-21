import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { inPlay } from "../card-attachments";
import { tensionTableView, type TensionTableView } from "../politics-model";
import { sideName } from "../conflict-briefing";

/** What a themed table shows about the match, taken only from what this seat may see. */
/** `seat` is the faction providing the card, when known. */
export interface StoryPart { ref: string; amount: number | null; seat: string | undefined }
export interface StoryConflict {
  id: string; ref: string | null; name: string; seat: string; owner: string; race: string; yours: boolean; againstYou: boolean; target: string;
  /** Null while the numbers are concealed from this seat. */
  support: number | null; opposition: number | null;
  /** A many-sided conflict has a strength per side, strongest first, in place of support and opposition; null otherwise or while concealed. */
  sides: { name: string; amount: number }[] | null;
  /** The numbers the conflict would have at resolution, when they differ; null otherwise. */
  resolutionSupport: number | null; resolutionOpposition: number | null;
  supportParts: StoryPart[]; opposeParts: StoryPart[]; attackParts: StoryPart[];
  /** Attacks made in this conflict: one entry per target and attacking faction, with the cards that attacked it and the damage they dealt in all. */
  attacks: { to: string; from: string[]; damage: number }[];
}
export interface StoryEvent { race: string | null; who: string; what: string; ref: string | null; mark: string | null; hurt?: boolean }
export interface StoryFaction { seat: string; name: string; race: string; you: boolean; available: number; rating: number; power: number; unrest: number }
export interface TableStory {
  turn: number; phase: number; yourMove: boolean; move: string;
  factions: StoryFaction[]; counters: { name: string; value: number; tone: string }[]; tension: TensionTableView;
  conflicts: StoryConflict[]; events: StoryEvent[];
}

export const STORY_PHASES = ["Ready", "Conflict", "Action", "Resolution", "Draw"] as const;
const PHASE_IDS = ["ready", "conflict", "action", "resolution", "draw"];
const COUNTERS = [["Babylon 5", "babylon5Influence", "#e0c070"], ["Shadow", "shadowInfluence", "#a585d6"], ["Vorlon", "vorlonInfluence", "#7fc47a"]] as const;
type Conflict = SeatObservation["conflicts"][number];
const ongoing = (conflict: Conflict) => conflict.status !== "resolved" && conflict.status !== "canceled";
const factionOf = (o: SeatObservation, seat: string | undefined) => o.factions.find(faction => faction.seatId === seat);
/** Only cards in play: one that has left takes its marks with it, and one in a discard pile was not brought into play. */
const cardsInPlay = (o: SeatObservation) => new Map(o.cards.filter(inPlay).map(card => [card.viewRef, card]));

const controllerOf = (o: SeatObservation, ref: string) => o.cards.find(card => card.viewRef === ref)?.controllerSeat;

function parts(o: SeatObservation, conflict: Conflict, role: "support" | "oppose" | "attack"): StoryPart[] {
  // One entry per card: a card can contribute through more than one record.
  const byCard = new Map<string, StoryPart>();
  for (const entry of conflict.briefing?.participants ?? []) if (entry.role === role) {
    const part = byCard.get(entry.viewRef) ?? { ref: entry.viewRef, amount: null, seat: entry.providerSeat ?? controllerOf(o, entry.viewRef) };
    if (entry.amount !== undefined) part.amount = (part.amount ?? 0) + entry.amount;
    byCard.set(entry.viewRef, part);
  }
  return [...byCard.values()];
}

function attacksByTarget(o: SeatObservation, conflict: Conflict): StoryConflict["attacks"] {
  const byTarget = new Map<string, { to: string; from: string[]; damage: number }>();
  for (const attack of conflict.briefing?.attacks ?? []) {
    const key = JSON.stringify([attack.targetRef, controllerOf(o, attack.attackerRef)]);
    const entry = byTarget.get(key) ?? { to: attack.targetRef, from: [], damage: 0 };
    if (!entry.from.includes(attack.attackerRef)) entry.from.push(attack.attackerRef);
    entry.damage += attack.damage;
    byTarget.set(key, entry);
  }
  return [...byTarget.values()];
}

function storyConflict(o: SeatObservation, conflict: Conflict): StoryConflict {
  const owner = factionOf(o, conflict.initiatorSeat), you = factionOf(o, o.recipient), standing = conflict.briefing?.standing;
  const open = standing && !standing.concealed ? standing : undefined;
  const target = conflict.briefing?.targetLabel ?? "";
  const targetCard = conflict.targetCharacterRef ? o.cards.find(card => card.viewRef === conflict.targetCharacterRef) : undefined;
  return { id: conflict.id, ref: conflict.cardViewRef ?? conflict.tokenCard?.viewRef ?? null, name: conflict.name ?? "Hidden conflict",
    seat: conflict.initiatorSeat, owner: owner?.displayName ?? conflict.initiatorSeat, race: owner?.race ?? "", yours: conflict.initiatorSeat === o.recipient,
    againstYou: conflict.initiatorSeat !== o.recipient && (targetCard?.controllerSeat === o.recipient || Boolean(you && target.includes(you.displayName))), target,
    sides: open?.sides ? Object.entries(open.sides).map(([seat, amount]) => ({ name: sideName(o, seat), amount })).sort((a, b) => b.amount - a.amount) : null,
    support: open?.support ?? conflict.currentStrength?.support ?? null, opposition: open?.opposition ?? conflict.currentStrength?.opposition ?? null,
    resolutionSupport: conflict.currentStrength?.resolutionSupport ?? null, resolutionOpposition: conflict.currentStrength?.resolutionOpposition ?? null,
    supportParts: parts(o, conflict, "support"), opposeParts: parts(o, conflict, "oppose"), attackParts: parts(o, conflict, "attack"), attacks: attacksByTarget(o, conflict) };
}

/** A conflict number, with the number it would have at resolution in brackets when that differs. */
export const strengthLabel = (now: number | null, atResolution: number | null) =>
  atResolution === null || atResolution === now ? String(now ?? "?") : `${now ?? "?"} (${atResolution})`;

/** The strengths of a many-sided conflict on one line; undefined for a conflict of support against opposition. */
export const sidesLabel = (conflict: Pick<StoryConflict, "sides">) =>
  conflict.sides ? conflict.sides.map(side => `${side.name} ${side.amount}`).join(" · ") || "No strength on any side yet" : undefined;

const change = (before: number, now: number) => `${now > before ? "rose" : "fell"} to ${now}`;
const damage = (card: PublicCard) => card.normalDamage + card.severeDamage;

/** What changed on the table between two of this seat's observations, leaving out what the seat did itself. */
export function storyEvents(before: SeatObservation, now: SeatObservation): StoryEvent[] {
  if (before === now) return [];
  const events: StoryEvent[] = [], you = now.recipient;
  const say = (seat: string | undefined, what: string, ref: string | null = null, mark: string | null = null) => {
    const faction = factionOf(now, seat);
    events.push({ race: faction?.race ?? null, who: seat === you ? "Your" : faction?.displayName ?? "", what, ref, mark });
  };
  const earlier = new Map(before.conflicts.filter(ongoing).map(conflict => [conflict.id, conflict]));
  for (const conflict of now.conflicts.filter(ongoing)) if (!earlier.has(conflict.id) && conflict.initiatorSeat !== you) {
    const story = storyConflict(now, conflict);
    say(conflict.initiatorSeat, `started ${story.name}${story.againstYou ? " against you" : story.target ? ` against ${story.target}` : ""}`, story.ref, "New");
  }
  for (const conflict of now.conflicts) if (earlier.has(conflict.id) && !ongoing(conflict))
    say(conflict.initiatorSeat, `${conflict.name ?? "A conflict"} ${conflict.status === "canceled" ? "was canceled" : conflict.won === true ? "succeeded" : conflict.won === false ? "failed" : "ended"}`);
  const cardsBefore = cardsInPlay(before), conflictCards = new Set(now.conflicts.map(conflict => conflict.cardViewRef));
  for (const card of cardsInPlay(now).values()) {
    const old = cardsBefore.get(card.viewRef);
    if (!old) { if (card.controllerSeat !== you && card.name && !conflictCards.has(card.viewRef)) say(card.controllerSeat, `brought ${card.name} into play`, card.viewRef, "New"); continue; }
    // These are about the card, so it is named first: "Your Bester took 1 damage".
    const hits = damage(card) - damage(old), named = `${card.controllerSeat === you ? "Your " : ""}${card.name ?? "A card"}`;
    const about = (what: string, mark: string) => events.push({ race: factionOf(now, card.controllerSeat)?.race ?? null, who: named, what, ref: card.viewRef, mark, hurt: true });
    if (hits > 0) about(`took ${hits} damage`, `−${hits}`);
    else if (card.neutralized && !old.neutralized) about("was neutralized", "Out");
  }
  const tensionBefore = tensionTableView(before), tension = tensionTableView(now);
  tension.races.forEach((from, row) => tension.races.forEach((to, column) => {
    const was = Number(tensionBefore.cells[tensionBefore.races.indexOf(from)]?.[tensionBefore.races.indexOf(to)]), value = Number(tension.cells[row]![column]);
    if (Number.isFinite(was) && Number.isFinite(value) && was !== value) events.push({ race: from, who: from, what: `tension toward ${to} ${change(was, value)}`, ref: null, mark: null });
  }));
  for (const faction of now.factions) {
    const old = factionOf(before, faction.seatId);
    if (!old) continue;
    const gained = faction.influenceRating - old.influenceRating;
    if (gained && faction.seatId !== you) say(faction.seatId, `${gained > 0 ? "gained" : "lost"} ${Math.abs(gained)} influence`);
    if (faction.power !== old.power && faction.seatId !== you) say(faction.seatId, `power ${change(old.power, faction.power)}`);
    if (faction.unrest !== old.unrest) say(faction.seatId, `unrest ${change(old.unrest, faction.unrest)}`);
  }
  for (const [name, key] of COUNTERS) if (now.globals[key] !== before.globals[key])
    events.push({ race: null, who: name, what: `influence ${change(before.globals[key], now.globals[key])}`, ref: null, mark: null });
  // A pass changes nothing on the table, so it is read from the public log: the engine writes "<faction> passes." for each one.
  const seen = before.log?.at(-1)?.sequence ?? 0, passes = new Map<string, number>();
  for (const event of now.log ?? []) if (event.sequence > seen) {
    const seat = now.factions.find(faction => event.summary === `${faction.displayName} passes.`)?.seatId;
    if (seat && seat !== you) passes.set(seat, (passes.get(seat) ?? 0) + 1);
  }
  for (const [seat, count] of passes) say(seat, count === 1 ? "passed" : `passed ${count} times`);
  return events;
}

export interface RecapStore { load(): SeatObservation | undefined; save(observation: SeatObservation): void }

/**
 * Keeps the table to compare with in this browser tab, under the match the session is in, so a reload still knows what changed.
 * It holds only what this seat was already shown.
 * shortcut: it lasts as long as the tab, like the session itself; keep it with the match record if it should follow the player to another device.
 */
export function sessionRecapStore(): RecapStore {
  const key = () => { const match = sessionStorage.getItem("b5.session.matchId"); return match ? `b5.recap:${match}` : null; }; // the session's own entry (match-session.ts)
  return {
    load() { try { const saved = sessionStorage.getItem(key() ?? ""); return saved ? JSON.parse(saved) as SeatObservation : undefined; } catch { return undefined; } }, // blocked or damaged: start from now
    save(observation) { try { const name = key(); if (name) sessionStorage.setItem(name, JSON.stringify(observation)); } catch { /* Full or blocked: remembered for this page only. */ } },
  };
}

/** Remembers the table as it stood when this seat last finished acting in an earlier game turn, and lists what changed since. */
export function createTurnRecap(store?: RecapStore): (observation: SeatObservation) => StoryEvent[] {
  let baseline: SeatObservation | undefined, last: SeatObservation | undefined, turn = -1, wasMine = false;
  return observation => {
    // You are acting while you are the acting seat; answering a question during someone else's action does not end it.
    const mine = observation.activeSeat === observation.recipient;
    if (!baseline) {
      // After a reload: the saved table is used only if it is this seat's, from no later than now.
      const saved = store?.load();
      if (saved && saved.recipient === observation.recipient && saved.version <= observation.version) { baseline = last = saved; turn = observation.turn; }
    }
    if (wasMine && !mine) last = observation;
    // Players act many times in a game turn, and one action by another player seldom changes anything listed: comparing with
    // your last action left the list empty nearly always. So it holds for the whole game turn, from where you left the one before.
    if (!baseline || baseline.recipient !== observation.recipient) { baseline = last = observation; turn = observation.turn; store?.save(baseline); }
    else if (observation.turn !== turn) { baseline = last ?? baseline; turn = observation.turn; store?.save(baseline); }
    wasMine = mine;
    return storyEvents(baseline, observation);
  };
}

export function tableStory(o: SeatObservation, events: StoryEvent[], move: string): TableStory {
  return { turn: o.turn, phase: PHASE_IDS.indexOf(o.phase), yourMove: Boolean(o.pending?.youAreChooser), move,
    factions: o.factions.filter(faction => !faction.eliminated).map(faction => ({ seat: faction.seatId, name: faction.displayName, race: faction.race, you: faction.seatId === o.recipient,
      available: faction.availableInfluence, rating: faction.influenceRating, power: faction.power, unrest: faction.unrest })),
    counters: COUNTERS.map(([name, key, tone]) => ({ name, value: o.globals[key], tone })), tension: tensionTableView(o),
    conflicts: o.conflicts.filter(ongoing).map(conflict => storyConflict(o, conflict)), events };
}
