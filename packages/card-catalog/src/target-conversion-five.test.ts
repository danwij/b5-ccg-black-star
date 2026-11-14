import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:645": "conflict.hole-in-your-mind", "owner:1079": "conflict.penultimate-revenge", "owner:1155": "conflict.psi-suppressors", "owner:1466": "conflict.temptations", "owner:1523": "conflict.theyre-killing-us"};
describe("Exact reviewed target conversion printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(ref);for(const modified of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:999},{...face,name:face.name+" II"}])expect(buildOwnerPool([modified]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
