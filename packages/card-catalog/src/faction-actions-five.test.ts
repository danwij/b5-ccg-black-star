import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:51": "event.aint-i-a-stinker", "owner:59": "event.all-in-the-cards", "owner:342": "event.delegate-authority", "owner:1240": "event.resigned-to-his-fate", "owner:354": "event.destiny-fulfilled"};
describe("Exact reviewed faction action printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(ref);for(const modified of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:999},{...face,name:face.name+" II"}])expect(buildOwnerPool([modified]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});

it("Destiny Fulfilled keeps its raw Deluxe wording and removes only the obsolete effective clarifier",()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id==="owner:354")!,d=buildOwnerPool([face]).definitions[0];expect(d.printedText).toContain("fixed at play");expect(d.effectiveTextByRuleset["published-original-v1"]).not.toContain("fixed at play");expect(d.provenance.some(s=>s.id==="R2:p31:e2")).toBe(true);});
