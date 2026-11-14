import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:142": "aftermath.black-rose-killer", "owner:788": "aftermath.left-vulnerable", "owner:1215": "aftermath.red-tape", "owner:1274": "aftermath.sanctuary", "owner:1575": "aftermath.unauthorized-scan"};
describe("Exact reviewed aftermath response printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(ref);for(const modified of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:0},{...face,name:face.name+" II"}])expect(buildOwnerPool([modified]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
