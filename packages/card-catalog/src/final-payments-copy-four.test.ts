import {expect,it} from "vitest";
import {OWNER_POOL} from "./owner-pool-catalog";
import {triageCard} from "./mechanism-triage";
import type {OwnerCardFace} from "./card-face";
import {finalPaymentsCopyBindings} from "./final-payments-copy-bindings";
for(const row of finalPaymentsCopyBindings){
  it(`${row.id} retains exact printing metadata and reviewed behavior`,()=>{
    const c=OWNER_POOL.find(c=>c.id===row.id)!;expect(c).toMatchObject(row.metadata);
    expect(c.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(c.behaviorRefsByRuleset["published-original-v1"]).toBe(row.behavior);
  });
  it(`${row.id} rejects nearby unreviewed wording, cost, type, race and marks`,()=>{
    const m=row.metadata,face:OwnerCardFace={id:row.id,printingId:Number(row.id.slice(6)),name:m.name,primaryType:m.primaryType[0].toUpperCase()+m.primaryType.slice(1),subtype:m.subtypes.join(" "),race:m.printedRace,edition:"owner",rarity:"",printedCost:m.printedCost,abilities:{...m.printedAbilities},marks:{...m.printedMarks},boldText:m.boldTraits.join(" "),rulesText:m.printedText,flavorText:"",imageFile:null,frameFile:"",coverage:"normalized",enabled:false};
    expect(triageCard(face,new Set()).proposedBehaviorId).toBe(row.behavior);
    for(const changed of [{...face,name:face.name+" changed"},{...face,rulesText:face.rulesText+" Unreviewed effect."},{...face,primaryType:face.primaryType==="Group"?"Event":"Group"},{...face,printedCost:(face.printedCost??0)+1},{...face,race:"Vorlon"},{...face,marks:{...face.marks,doom:3}}])expect(triageCard(changed,new Set()).proposedBehaviorId).not.toBe(row.behavior);
  });
}
