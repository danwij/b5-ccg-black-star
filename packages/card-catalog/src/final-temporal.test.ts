import {describe,it,expect} from "vitest";
import {fileURLToPath} from "node:url";
import {loadOwnerCards} from "./owner-collection";
import {finalTemporalBehavior} from "./final-temporal-bindings";
import {printingCopyright} from "./printing-copyright";

const root=new URL("../../../",import.meta.url);
const faces=loadOwnerCards(fileURLToPath(new URL("data.sqlite",root)),fileURLToPath(new URL("card_images",root)));
describe("reviewed final temporal printing metadata",()=>{
 it("keeps exact event text, identity and absent cost guards",()=>{
  const talks=faces.find(c=>c.id==="owner:1138")!,third=faces.find(c=>c.id==="owner:1511")!;
  expect(finalTemporalBehavior(talks)).toBe("event.prolonged-talks");expect(finalTemporalBehavior(third)).toBe("event.the-third-age");
  expect(finalTemporalBehavior({...talks,printedCost:0})).toBeNull();expect(finalTemporalBehavior({...third,printedCost:0})).toBeNull();
  expect(finalTemporalBehavior({...third,rulesText:third.rulesText.replace("1999","1998")})).toBeNull();
 });
 it("has an explicitly estimated year for every owner printing including all promos",()=>{
  expect(faces).toHaveLength(1729);
  for(const face of faces){expect(face.printingCopyrightBasis).toBe("owner-approved-edition");expect(face.printingCopyrightYear).toBeGreaterThanOrEqual(1997);expect(face.printingCopyrightYear).toBeLessThanOrEqual(2001);}
  expect(faces.filter(c=>c.edition==="Promo Cards")).toHaveLength(51);
 });
 it("classifies both sides of the 1999 boundary with individual promo mappings",()=>{
  expect(printingCopyright(295,"Promo Cards","Credit Chip").printingCopyrightYear).toBe(1998);
  expect(printingCopyright(13,"Promo Cards","A Meeting of Minds").printingCopyrightYear).toBe(1999);
  expect(printingCopyright(1511,"Promo Cards","The Third Age").printingCopyrightYear).toBe(2000);
  expect(printingCopyright(1,"Severed Dreams").printingCopyrightYear).toBe(1999);
  expect(()=>printingCopyright(295,"Promo Cards","Different printing")).toThrow(/identity/);
 });
});
