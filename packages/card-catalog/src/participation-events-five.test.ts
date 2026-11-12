import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
const refs:Record<string,string>={"owner:25":"above-it-all","owner:130":"between-you-and-the-abyss","owner:1268":"sacrifice-play","owner:1541":"to-fight-legends","owner:1612":"vip-involvement"};
describe("Exact reviewed participation-event printings",()=>{for(const [id,ref]of Object.entries(refs))it(id,()=>{const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(c=>c.id===id)!;const card=buildOwnerPool([face]).definitions[0];expect(card.behaviorRefsByRuleset["published-original-v1"]).toBe(`event.${ref}`);expect(card.coverageByRuleset["published-original-v1"]).toBe("enabled");for(const changed of [{...face,rulesText:face.rulesText+" Unreviewed clause."},{...face,printedCost:99},{...face,name:face.name+" II"}])expect(buildOwnerPool([changed]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");});});
