// Type roots for record-paths.mjs and rust-model.mjs. Not imported at runtime.
export type { MatchState } from "../../packages/engine-kernel/src/model";
export type { CommandResult, PublicEvent } from "@b5/rules-api";
// Substitutions in ts-types.mjs: wider types the engine stores into narrower declared ones.
export type { ChoiceOption as RulesApiChoiceOption } from "@b5/rules-api";
