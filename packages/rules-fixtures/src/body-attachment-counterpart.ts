import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {Engine,CardInstance} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {injectCard} from "./card-matrix/inject";
/** A faction enhancement cannot become a replacement character's attachment. */
export function bodyAttachmentCounterpart(engine:Engine,seat:string,definition:CardDefinition,host:CardInstance){
 const faction=definition.primaryType==="enhancement"&&definition.subtypes.some(t=>t.toLowerCase()==="faction");
 const card=injectCard(engine,seat,definition,faction?"hand":"support");
 if(faction)expect(getBehavior(definition.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.enhancement?.targetFaction).toBe(true);else card.attachedTo=host.id;
 return card;
}
export function expectBodyAttachment(card:CardInstance,host:CardInstance,zone="support"){
 const excluded=card.zone==="hand";
 expect(card.attachedTo).toBe(excluded||zone!=="support"?null:host.id);
 expect(card.zone).toBe(excluded?"hand":zone);
}
