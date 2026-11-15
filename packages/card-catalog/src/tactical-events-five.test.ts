import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const ids=["owner:168", "owner:648", "owner:655", "owner:776", "owner:1196"];
describe("Exact reviewed tactical printings",()=>{for(const id of ids)it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("enabled");for(const bad of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,name:face.name+" II"},{...face,printedCost:999}])expect(buildOwnerPool([bad]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
