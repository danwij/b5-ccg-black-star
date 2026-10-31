import type { SeatObservation } from "@b5/rules-api";
import { createPlanningContext } from "./planning-context";

export const RECONSTRUCTION_SCHEMA = "b5.seat-reconstruction.v1" as const;
export const REQUIRED_RECONSTRUCTION_EVIDENCE = [
  "instance-generations", "base-stats-and-modifiers", "action-lifetimes", "conflict-commitments",
  "turn-rules-and-relations", "usage-and-history", "pending-continuation",
] as const;
export type ReconstructionGap = typeof REQUIRED_RECONSTRUCTION_EVIDENCE[number];
type Context = ReturnType<typeof createPlanningContext>;

/** An epistemic description, never an authoritative MatchState or a replay snapshot. */
export interface ReconstructionContract {
  schema: typeof RECONSTRUCTION_SCHEMA;
  binding: { recipient: string; manifestHash: string; version: number; decisionId: string };
  known: {
    publicCards: Context["cards"];
    privateHand: Context["cards"];
    conflicts: Context["conflicts"];
    legalFirstActions: string[];
  };
  unknown: Context["unknown"];
  /** Unavailable is not an empty collection. v1 projection cannot certify these sections. */
  fidelity: Record<ReconstructionGap, { status: "unavailable"; reason: string }>;
  uncertaintyPolicy: "stop-before-unknown-transition";
}

export function captureReconstructionContract(observation: SeatObservation): ReconstructionContract {
  const context = createPlanningContext(observation, { maxSteps: 0, deadlineMs: 1 });
  const hand = new Set(observation.hand.map(card => card.viewRef));
  if (observation.hand.some(card => card.ownerSeat !== observation.recipient || card.hidden)) throw new Error("Invalid private hand projection.");
  const refs = context.cards.map(card => card.ref);
  if (new Set(refs).size !== refs.length) throw new Error("Duplicate visible card reference.");
  for (const count of [...Object.values(context.unknown.hands), ...Object.values(context.unknown.decks)])
    if (!Number.isInteger(count) || count < 0) throw new Error("Invalid unknown-card count.");
  return {
    schema: RECONSTRUCTION_SCHEMA,
    binding: { recipient: context.recipient, manifestHash: observation.manifest.manifestHash, version: context.version, decisionId: context.decisionId },
    known: { publicCards: context.cards.filter(card => !hand.has(card.ref)), privateHand: context.cards.filter(card => hand.has(card.ref)),
      conflicts: context.conflicts, legalFirstActions: context.legalFirstActions },
    unknown: context.unknown,
    fidelity: Object.fromEntries(REQUIRED_RECONSTRUCTION_EVIDENCE.map(key => [key, { status: "unavailable", reason: "SeatObservation does not certify a complete reconstruction of this section." }])) as ReconstructionContract["fidelity"],
    uncertaintyPolicy: "stop-before-unknown-transition",
  };
}

/** Gate for future engine adapters. No v1 capture may be silently promoted to executable state. */
export function assessReconstruction(contract: ReconstructionContract, expected: ReconstructionContract["binding"]) {
  const reasons: string[] = [];
  if (contract.schema !== RECONSTRUCTION_SCHEMA) reasons.push("Unsupported reconstruction schema.");
  for (const key of ["recipient", "manifestHash", "version", "decisionId"] as const)
    if (contract.binding[key] !== expected[key]) reasons.push(`Reconstruction binding mismatch: ${key}.`);
  if (contract.uncertaintyPolicy !== "stop-before-unknown-transition") reasons.push("Unsupported uncertainty policy.");
  for (const key of REQUIRED_RECONSTRUCTION_EVIDENCE) {
    const evidence = contract.fidelity?.[key];
    reasons.push(evidence?.status === "unavailable" ? `Missing reconstruction evidence: ${key}.` : `Unrecognized reconstruction evidence: ${key}.`);
  }
  return { executable: false as const, reasons };
}
