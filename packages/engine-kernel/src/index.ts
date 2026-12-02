export { Engine, checkInvariants } from "./engine";
export { installCommandAdmissionBackend, type CommandAdmissionBackend } from "./command-admission";
export { installInfluencePaymentPlanner, type InfluencePaymentPlanner } from "./influence-payment";
export {monitoredNegotiationReply,monitoredControllerChoice} from "./monitored-controller";
export type { EngineDeps, LabInstallRequest, LabPlacement } from "./engine";
export { LegalPassAgent, LegalRandomAgent, ScriptedController, decisionCommand, runSeatAgents, runSeatAgentsSync } from "./agents";
export type { AgentRunReport, SyncDecisionAgent } from "./agents";
export { HeuristicAgent } from "./heuristic-agent";
export { TurnPlanningAgent } from "./turn-planning-agent";
export type { TurnPlan, TurnPlanStep, TurnSearchDiagnostics } from "./turn-planning-sandbox";
export { DEFAULT_PLAYER_ID, BASELINE_PLAYER_ID, BUILTIN_COMPUTER_PLAYERS, validateComputerPlayer, createComputerPlayer } from "./computer-players";
export type { ComputerPlayerDefinition } from "./computer-players";
export { LearnedActionAgent, PLAYER_FEATURES, PLAYER_FEATURE_SCHEMA, predictAction, validateActionModel, actionCandidates } from "./learned-player";
export type { ActionModel, PlayerTree, ActionTrainingSample } from "./learned-player";
export type { ScoredAgentOption } from "./heuristic-agent";
export { invariantProblems } from "./invariants";
export { currentAbility, effectiveRace, loseNonPlayer } from "./stats";
export { createMatchState } from "./model";
export type { MatchState, CardInstance, EventPlayRecord, FactionState } from "./model";

export { createPlanningContext } from "./planning-context";

export { captureReconstructionContract, assessReconstruction, RECONSTRUCTION_SCHEMA, REQUIRED_RECONSTRUCTION_EVIDENCE } from "./reconstruction-contract";
export type { ReconstructionContract, ReconstructionGap } from "./reconstruction-contract";

export { exportPublicHealing, simulatePublicHealing, inspectPublicReconstruction } from "./public-action-sandbox";
export type { PublicHealingExport } from "./public-action-sandbox";

export { NativePlanningAgent } from "./native-planning-agent";

export { capturePublicState, reconstructPublicState, publicStateFieldClassification } from "./public-state-reconstruction";
export type { PublicStateReconstruction, PublicRuleValue } from "./public-state-reconstruction";

export { resolveComputerProfile, computerStyle, weightOption } from "./computer-profile";
export type { ComputerProfile } from "./computer-profile";

export {remainingDeckKnowledge,deckKnowledgeFor,firstEligibleProbabilities,drawPairProbabilities} from "./deck-knowledge";
export { sampleContinuation, continuationObservation, continuationBoundaryProblem } from "./sampled-continuation";
export type { ContinuationPosition } from "./sampled-continuation";
