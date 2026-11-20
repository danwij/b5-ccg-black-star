import type {CardDefinition} from "@b5/rules-api";
import { cardRulePack } from "./rule-pack";
// R2:p59:e1 (1999-01-13), R4 p34: direct ability changes; excludes damage and nonzero-only bonuses.
const normalized=(text:string)=>text.replace(/\s+/g," ").trim();
const reviewed = new Set(cardRulePack.search.directMilitaryLeadership);
const characterIncreases = new Set(cardRulePack.search.characterAbilityIncrease);

export function directMilitaryLeadershipEvent(card:CardDefinition,ruleset:string):boolean{return card.primaryType==="event" && reviewed.has(normalized(card.effectiveTextByRuleset[ruleset]??card.printedText));}
export function characterAbilityIncreasingEvent(card:CardDefinition,ruleset:string):boolean{return card.primaryType==="event"&&characterIncreases.has(normalized(card.effectiveTextByRuleset[ruleset]??card.printedText));}
