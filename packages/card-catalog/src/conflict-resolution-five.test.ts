import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:89":"arrest-dissidents","owner:257":"complete-support","owner:617":"micro-helper","owner:858":"make-angry","owner:1405":"stop-hostilities"};
describe("Exact reviewed conflict-resolution printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(`conflict.${ref}`);for(const modified of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:null},{...face,name:face.name+" II"}])expect(buildOwnerPool([modified]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
