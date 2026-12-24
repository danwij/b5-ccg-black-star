import { nameFactionChoices } from "./decision-card-choices";
import type { SeatObservation } from "@b5/rules-api";

const TOGGLE = "local:selection:toggle:";
const CONFIRM = "local:selection:confirm";
const SUSTAIN_NONE = "sustain:none";
/** Discarding starts from a dialog, so a card pressed while that is up is only inspected. */
const DISCARD_OPEN = "local:selection:discard";
const DISCARD_UNDO = "local:selection:undo";
const DISCARD_DONE = "none";
/** The engine's offer to return a card it already discarded in this step. It is sent as its own command. */
export const UNDO_DISCARD = "undo-discard";
type Options = NonNullable<NonNullable<SeatObservation["pending"]>["decision"]>["options"];
/** Hand cards this decision can discard; empty for every other decision. */
function discardOptions(observation: SeatObservation): Options {
  const decision = observation.pending?.decision;
  if (!observation.pending?.youAreChooser || decision?.kind !== "discard" && decision?.kind !== "hand-discard") return [];
  return decision.options.filter(option => observation.hand.some(card => option.id === card.viewRef || option.id === `discard:${card.viewRef}`));
}
/** The engine's offer to take back an action whose follow-up question is still open. It is listed beside the answers and sent as its own command. */
export const TAKE_BACK = "take-back";

export type ChoiceSubmission = { prompt: string; optionIds: readonly string[] };
type SelectionView = SeatObservation & { localSelectedOptionIds?: readonly string[]; localSubmission?: ChoiceSubmission };
/** Local intent only. Authority still arrives through the next server projection. */
export function choiceSubmission(observation: SeatObservation): ChoiceSubmission | undefined {
  return (observation as SelectionView).localSubmission;
}
/** Presentation-only state; never included in a submitted rules command. */
export function choiceIsSelected(observation: SeatObservation, id: string): boolean {
  return (observation as SelectionView).localSelectedOptionIds?.includes(id.replace(/^local:selection:toggle:/, "")) ?? false;
}

/** Uncommitted UI selection only. The server validates and applies the submitted set. */
export class ChoiceSelection {
  private context = "";
  private selected = new Set<string>();
  private submitted = false;
  /** In discard mode: the hand cards are the choices. Before it, pressing a card only inspects it. */
  private discarding = false;
  /** Cards set aside, in order. The table hears of them only at the end, so until then each can be undone. */
  private staged: string[] = [];
  private stagedFor = "";
  private finishing = false;

  private sync(observation: SeatObservation): void {
    const context = `${observation.recipient}:${observation.version}:${observation.pending?.decisionId ?? ""}`;
    if (context !== this.context) {
      this.context = context; this.selected.clear(); this.submitted = false;
      const pending = observation.pending, first = pending?.decision?.options[0]?.id;
      if (pending?.youAreChooser && first && pending.decision?.borderRaidTargets?.[first]) this.selected.add(first);
    }
  }

  retry(): void { this.submitted = false; this.finishing = false; }

  private syncStaged(observation: SeatObservation): Options {
    const cards = discardOptions(observation), decision = observation.pending?.decision;
    // Draw round discards outlast table updates; any other discard belongs to its one decision.
    const context = `${observation.recipient}:${observation.turn}:${observation.pending?.youAreChooser && decision?.kind === "discard" ? "" : decision?.decisionId}`;
    if (context !== this.stagedFor) { this.stagedFor = context; this.staged = []; this.discarding = false; this.finishing = false; }
    this.staged = this.staged.filter(id => cards.some(card => card.id === id));
    return cards;
  }

  /** The table takes one Draw round discard per answer: after Done, each table update asks for the next answer here. */
  nextDiscard(observation: SeatObservation): string[] | undefined {
    if (!this.finishing) return;
    this.sync(observation);
    if (this.submitted) return;
    this.syncStaged(observation);
    if (!this.finishing) return;
    const id = this.staged[0] ?? DISCARD_DONE;
    this.selected = new Set([id]); this.submitted = true;
    return [id];
  }

  private discardView(observation: SeatObservation, cards: Options): SelectionView {
    const pending = observation.pending!, decision = pending.decision!, voluntary = decision.kind === "discard", count = this.staged.length;
    const shown = { ...observation, hand: observation.hand.filter(card => !this.staged.some(id => id === card.viewRef || id === `discard:${card.viewRef}`)) };
    if (this.submitted) return shown;
    // Anything else this decision offers (surrendering, Draw services) stays on the first dialog.
    const other = (option: { id: string }) => this.discarding ? option.id.startsWith("anytime-") : option.id !== UNDO_DISCARD && !cards.some(card => card.id === option.id);
    const local = !this.discarding ? [{ id: DISCARD_OPEN, label: "Select cards to discard" }] : [
      ...(voluntary ? [{ id: CONFIRM, label: "Done discarding" }] : count >= decision.min ? [{ id: CONFIRM, label: `Discard ${count} card${count === 1 ? "" : "s"}` }] : []),
      ...(voluntary || count < decision.max ? cards.filter(card => !this.staged.includes(card.id)).map(option => ({ ...option, id: TOGGLE + option.id })) : []),
      ...(count ? [{ id: DISCARD_UNDO, label: "Undo" }] : observation.legalActions.some(action => action.id === UNDO_DISCARD) ? [{ id: UNDO_DISCARD, label: "Undo" }] : [])];
    const names = this.staged.map(id => cards.find(card => card.id === id)!.label.replace(/^Discard /, "")).join(", ");
    const prompt = [this.discarding && voluntary ? "Press a card in your hand to discard it." : decision.prompt, names && `Discarding: ${names}`].filter(Boolean).join("\n");
    return { ...shown,
      legalActions: [...local.map(option => ({ ...option, explanation: option.label })), ...observation.legalActions.filter(other)],
      pending: { ...pending, decision: { ...decision, prompt, options: [...local, ...decision.options.filter(other)] } } };
  }

  private chooseDiscard(observation: SeatObservation, cards: Options, optionId: string): string[] | undefined {
    const decision = observation.pending!.decision!, voluntary = decision.kind === "discard";
    if (optionId === DISCARD_OPEN) { this.discarding = true; return; }
    if (this.discarding && optionId === DISCARD_UNDO) { this.staged.pop(); return; }
    if (this.discarding && optionId.startsWith(TOGGLE)) {
      const id = optionId.slice(TOGGLE.length);
      if (cards.some(option => option.id === id) && !this.staged.includes(id) && (voluntary || this.staged.length < decision.max)) this.staged.push(id);
      return;
    }
    if (voluntary && (optionId === DISCARD_DONE || this.discarding && optionId === CONFIRM)) {
      this.finishing = true;
      return this.nextDiscard(observation);
    }
    const ids = this.discarding && optionId === CONFIRM
      ? this.staged.length >= decision.min ? cards.filter(option => this.staged.includes(option.id)).map(option => option.id) : []
      : decision.options.filter(option => option.id === optionId && !cards.includes(option)).map(option => option.id);
    if (!ids.length) return;
    this.selected = new Set(ids); this.submitted = true;
    return ids;
  }

  view(observation: SeatObservation): SelectionView {
    observation = nameFactionChoices(observation);
    this.sync(observation);
    const pending = observation.pending, decision = pending?.decision;
    if (!pending?.youAreChooser || !decision) return observation;
    const discards = this.syncStaged(observation);
    if (discards.length) {
      const view = this.discardView(observation, discards);
      if (!this.submitted) return view;
      observation = view;
    }
    const sustain = decision.kind === "sustain" && decision.options.some(option => option.id === SUSTAIN_NONE);
    if (decision.borderRaidTargets && !this.submitted) {
      const selected = decision.options.find(option => this.selected.has(option.id) && decision.borderRaidTargets?.[option.id]);
      const options = decision.options.map(option => {
        const seat = decision.borderRaidTargets?.[option.id]?.targetSeat;
        const ref = observation.factions.find(f => f.seatId === seat)?.ambassadorViewRef;
        return {...option, id: TOGGLE + option.id, ...(ref ? {targetRefs:[ref]} : {})};
      });
      const confirm = selected ? [{id:CONFIRM, label:`Target ${selected.label}`, explanation:"Confirm the selected target"}] : [];
      return {...observation, localSelectedOptionIds:[...this.selected],
        pending:{...pending, decision:{...decision, options}},
        legalActions:[...options.map(o => ({...o, explanation:o.label})), ...confirm,
          ...observation.legalActions.filter(a => a.id.startsWith("anytime-"))]};
    }
    if (!sustain && decision.min === 1 && decision.max === 1) {
      if (!this.submitted) return observation;
      const label = decision.options.find(option => this.selected.has(option.id))?.label;
      const prompt = label ? `Submitting: ${label}…` : "Submitting selection…";
      return { ...observation, localSelectedOptionIds: [...this.selected], localSubmission: { prompt, optionIds: [...this.selected] }, legalActions: [],
        pending: { ...pending, publicPrompt: prompt, decision: { ...decision, prompt, options: [] } } };
    }
    const options = this.submitted ? [] : decision.options.filter(option => !sustain || option.id !== SUSTAIN_NONE)
      .map(option => ({ ...option, id: TOGGLE + option.id }));
    if (!this.submitted && (sustain || this.selected.size >= decision.min && this.selected.size <= decision.max))
      options.unshift({ id: CONFIRM, label: sustain
        ? this.selected.size ? `Sustain selected (${this.selected.size})` : "Sustain nothing"
        : `Confirm ${this.selected.size} selection${this.selected.size === 1 ? "" : "s"}` });
    const count = decision.min === decision.max ? `${decision.min}` : `${decision.min}–${decision.max}`;
    const publicPrompt = this.submitted ? "Submitting selection…" : sustain ? `${this.selected.size} selected` : `Choose ${count} · ${this.selected.size} selected`;
    return { ...observation, localSelectedOptionIds: [...this.selected], ...(this.submitted ? {localSubmission: {prompt: publicPrompt, optionIds: [...this.selected]}} : {}), pending: { ...pending, publicPrompt, decision: { ...decision, prompt: sustain ? decision.prompt : `${decision.prompt}\n${publicPrompt}`, options } },
      legalActions: [...options.map(option => ({ ...option, explanation: option.label })),...observation.legalActions.filter(action=>action.id.startsWith("anytime-discard:") || action.id.startsWith("anytime-free:"))] };
  }

  /** undefined means a local toggle (or stale/invalid input), with no network command. */
  choose(observation: SeatObservation, optionId: string): string[] | undefined {
    this.sync(observation);
    const decision = observation.pending?.decision;
    if (!observation.pending?.youAreChooser || !decision || this.submitted) return;
    const discards = this.syncStaged(observation);
    if (discards.length) return this.chooseDiscard(observation, discards, optionId);
    const sustain = decision.kind === "sustain" && decision.options.some(option => option.id === SUSTAIN_NONE);
    if (decision.borderRaidTargets) {
      const target = optionId === CONFIRM ? [...this.selected][0] : optionId.startsWith(TOGGLE) ? optionId.slice(TOGGLE.length) : undefined;
      if (!target || !decision.borderRaidTargets[target] || !decision.options.some(o => o.id === target)) return;
      this.selected = new Set([target]);
      if (optionId !== CONFIRM) return;
      this.submitted = true;
      return [target];
    }
    if (!sustain && decision.min === 1 && decision.max === 1) {
      if (!decision.options.some(option => option.id === optionId)) return;
      this.selected = new Set([optionId]);
      this.submitted = true;
      return [optionId];
    }
    if (optionId === CONFIRM) {
      if ((!sustain && this.selected.size < decision.min) || this.selected.size > decision.max) return;
      this.submitted = true;
      if (sustain && !this.selected.size) return [SUSTAIN_NONE];
      return decision.options.filter(option => this.selected.has(option.id)).map(option => option.id);
    }
    if (!optionId.startsWith(TOGGLE)) return;
    const id = optionId.slice(TOGGLE.length);
    if ((sustain && id === SUSTAIN_NONE) || !decision.options.some(option => option.id === id)) return;
    if (this.selected.has(id)) this.selected.delete(id);
    else if (this.selected.size < decision.max) this.selected.add(id);
  }
}
