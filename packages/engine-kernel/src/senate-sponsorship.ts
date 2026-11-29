import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { Engine } from "./engine";
import { checkPlanningDeadline, isPlanningDeadline } from "./planning-deadline";
import { reconstructPlanningState } from "./public-state-reconstruction";
import { powerOf } from "./stats";

type Input = Parameters<DecisionAgent["decide"]>[0];

// Compare the public board before and after each legal payment. Count only
// committed support for influence rewards; never assume another character joins.
function conflictIncome(world: Engine, seat: string) {
  let income = 0;
  for (const conflict of world.state.conflicts) {
    if (conflict.status !== "initiated" || conflict.initiatorSeat !== seat) continue;
    const rule = getBehavior(conflict.behaviorId)?.conflict;
    const strength = world["publicConflictStrength"](conflict);
    if (!rule || !strength || rule.multiSide) continue;
    const margin = strength.support - strength.opposition;
    if (margin < strength.requiredMargin) continue;
    for (const op of rule.onWin ?? []) if (op.op === "gainInfluence") income += op.amount;
    if (rule.bonusGainInfluenceIfWonBy && margin >= rule.bonusGainInfluenceIfWonBy) income++;
  }
  return income;
}

export function senateSponsorship(input: Input, definitions: readonly CardDefinition[], usefulParticipation: ReadonlySet<string>) {
  const { observation: view, decision, planningState: packet } = input;
  if (decision?.kind !== "action" || decision.chooserSeat !== view.recipient || !packet || packet.unknown.references) return;
  const own = view.factions.find(f => f.seatId === view.recipient);
  if (!own || own.influenceRating < 10 || own.power >= 15) return;
  const ambassador = view.cards.find(c => c.viewRef === own.ambassadorViewRef);
  if (!["owner:731", "owner:735"].includes(ambassador?.definitionId ?? "")) return;
  const group = view.hand.find(c => c.definitionId === "owner:1055");
  if (!group) return;
  const action = decision.options.find(o => o.id === `sponsor:${group.viewRef}`);
  if (!action?.sponsorshipQuotes?.length) return;
  const catalog = new Map(definitions.map(def => [def.id, def]));
  const seat = own.seatId, goal = own.power < 12 ? 12 : 15;
  const binding = { recipient: seat, version: view.version, decisionId: decision.decisionId, manifestHash: view.manifest.manifestHash };
  let best: { action: string; card: string; sponsor: string; score: number } | undefined;
  try {
    const base = reconstructPlanningState(packet, binding, catalog);
    const initial = new Engine("senate-planning", packet.manifest, [], 1, { catalog }, base);
    const powers = (world: Engine) => world.state.factions.map(f => powerOf(f, world.state, catalog));
    const before = powers(initial), self = base.factions.findIndex(f => f.seatId === seat);
    if (self < 0 || before[self] !== own.power) return;
    const beforeIncome = conflictIncome(initial, seat);
    for (const quote of action.sponsorshipQuotes) {
      checkPlanningDeadline();
      const world = new Engine("senate-planning", packet.manifest, [], 1, { catalog }, initial.snapshot());
      world["replacementPlanningActor"] = seat;
      world.state.pending = null;
      const sponsor = world.state.instances[quote.sponsorRef], wasReady = sponsor && !sponsor.rotated;
      world["finishSponsor"](seat, group.viewRef, quote.sponsorRef);
      if (world.state.instances[group.viewRef]?.zone !== "support") continue;
      if (wasReady && sponsor.rotated && usefulParticipation.has(quote.sponsorRef)) continue;
      const after = powers(world), incomeGain = conflictIncome(world, seat) - beforeIncome;
      // Isolate the recurring benefit on the same board once the payer readies.
      // The immediate estimate above includes the actual cost of rotating it.
      if (wasReady) sponsor.rotated = false;
      const restored = powers(world);
      const rivalGain = Math.max(0, ...restored.map((p, i) => i === self ? 0 : p - before[i]));
      const cap = (gain: number) => Math.min(goal - own.power, gain);
      const immediate = cap(after[self] - before[self] + incomeGain);
      const recurring = cap(restored[self] - before[self] + incomeGain);
      if (recurring <= rivalGain || immediate < 0) continue;
      const score = immediate * 50 + recurring * 32 - rivalGain * 50 - quote.cost * 3;
      if (score > (best?.score ?? 0)) best = { action: action.id, card: group.viewRef, sponsor: quote.sponsorRef, score };
    }
  } catch (error) {
    if (isPlanningDeadline(error)) throw error;
    // An incomplete public reconstruction cannot certify a sponsorship.
    return;
  }
  return best;
}
