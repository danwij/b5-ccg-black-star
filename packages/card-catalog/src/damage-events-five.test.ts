import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:510":"fireball","owner:742":"junk-food","owner:753":"kill-them-all","owner:1443":"tactical-nuke","owner:1477":"chosen-ones"};
describe("Exact reviewed damage-event printings",()=>{for(const [id,ref]of Object.entries(refs)){it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;const card=buildOwnerPool([face]).definitions[0];expect(card.behaviorRefsByRuleset["published-original-v1"]).toBe(`event.${ref}`);expect(card.coverageByRuleset["published-original-v1"]).toBe("enabled");const changed=buildOwnerPool([{...face,rulesText:face.rulesText+" Unreviewed clause."}]).definitions[0];expect(changed.coverageByRuleset["published-original-v1"]).toBe("blocked");});}});
