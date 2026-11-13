import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:317": "conflict.death-of-kosh", "owner:393": "conflict.dogfight", "owner:1314": "conflict.seeing-shadows", "owner:1321": "conflict.serendipity", "owner:1561": "conflict.trial-by-fire"};
describe("Exact reviewed targeted-conflicts printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(ref);for(const modified of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:null},{...face,name:face.name+" II"}])expect(buildOwnerPool([modified]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
