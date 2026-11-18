import type {CardDefinition} from "@b5/rules-api";
import type {CardInstance} from "./model";

type FamilyIdentity=Pick<CardDefinition,"name"|"primaryType">;
const characterNames=new Set([
  "zathras","z'athras","za'thras","zat'hras","zath'ras",
  "zathr'as","zathra's","zathras'","zathras who was"
]);
function canonicalName(name:string):string {
  return name.trim().replace(/\s+/g," ").replace(/[‘’]/g,"'").toLowerCase();
}
/** A semantic family, not an acquired or printed trait. */
export function isZathrasCharacter(definition:FamilyIdentity|undefined):boolean {
  return definition?.primaryType==="character"&&characterNames.has(canonicalName(definition.name));
}
/** Wording that says Zathras cards also includes the named Family group. */
export function isZathrasFamilyCard(definition:FamilyIdentity|undefined):boolean {
  return isZathrasCharacter(definition)||definition?.primaryType==="group"&&canonicalName(definition.name)==="the family zathras";
}
/** Current card type is separate from its enduring published family identity. */
export function isCurrentZathrasCharacter(card:Pick<CardInstance,"convertedCardType">|undefined,definition:FamilyIdentity|undefined):boolean {
  return !!card&&!!definition&&(card.convertedCardType??definition.primaryType)==="character"&&isZathrasFamilyCard(definition);
}
