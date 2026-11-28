import type { SeatObservation } from "@b5/rules-api";

const TOGGLE = "local:selection:toggle:";
const CONFIRM = "local:selection:confirm";
const SUSTAIN_NONE = "sustain:none";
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

  private sync(observation: SeatObservation): void {
    const context = `${observation.recipient}:${observation.version}:${observation.pending?.decisionId ?? ""}`;
    if (context !== this.context) {
      this.context = context; this.selected.clear(); this.submitted = false;
      const pending = observation.pending, first = pending?.decision?.options[0]?.id;
      if (pending?.youAreChooser && first && pending.decision?.borderRaidTargets?.[first]) this.selected.add(first);
    }
  }

  retry(): void { this.submitted = false; }

  view(observation: SeatObservation): SelectionView {
    this.sync(observation);
    const pending = observation.pending, decision = pending?.decision;
    if (!pending?.youAreChooser || !decision) return observation;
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
        : decision.kind === "discard" || decision.kind === "hand-discard"
        ? `Discard ${this.selected.size} card${this.selected.size === 1 ? "" : "s"}`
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
