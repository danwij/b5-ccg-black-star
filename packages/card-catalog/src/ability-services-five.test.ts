import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:586":"enhancement.gerontocracy","owner:1063":"enhancement.pakmaras-hump","owner:1711":"enhancement.yellow-journalism","owner:759":"event.knowledge-of-shadows","owner:1091":"event.pestilence-famine-death"};
describe("Exact reviewed ability-service printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(ref);for(const modified of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:null},{...face,name:face.name+" II"}])expect(buildOwnerPool([modified]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
