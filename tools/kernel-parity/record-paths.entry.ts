// Type roots for record-paths.mjs and rust-model.mjs (state, catalog definitions, card behaviors). Not imported at runtime.
export type { MatchState } from "../../packages/engine-kernel/src/model";
export type { CardDefinition, CommandResult, PublicEvent } from "@b5/rules-api";
export type { Behavior } from "@b5/card-behaviors";
// Substitutions in ts-types.mjs: wider types the engine stores into narrower declared ones.
export type { ChoiceOption as RulesApiChoiceOption } from "@b5/rules-api";
