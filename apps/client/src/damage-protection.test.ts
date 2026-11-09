import {describe,it,expect} from "vitest";
import {ART_WINDOW,ABILITY_STACK,MARK_ANCHOR,TYPE_BAR} from "@b5/card-catalog/face";
import {PROTECTION_BADGE_AREA,PAWN_SEAL_OFFSET_WITH_PROTECTION,protectionBadgeText,protectionDetails} from "./damage-protection";
import {ownerFaceFromPublic} from "./public-card-face";
import type {DamageProtectionReadout,PublicCard} from "@b5/rules-api";

const protection:DamageProtectionReadout={resistance:2,conditional:false,sources:[{sourceName:"Safety in Numbers",kind:"resistance",amount:2,active:true,condition:"When attacked while participating in a conflict"}]};
describe("damage protection card treatment",()=>{
  it("reserves a portrait-only slot clear of abilities, Pawn seal, title, type and bottom marks",()=>{
    const b=PROTECTION_BADGE_AREA;
    expect(b.x).toBeGreaterThan(ABILITY_STACK.x+ABILITY_STACK.width);
    expect(b.y).toBeGreaterThan(ART_WINDOW.y);
    expect(b.y+b.height).toBeLessThan(ART_WINDOW.y+30+PAWN_SEAL_OFFSET_WITH_PROTECTION-20);
    expect(ART_WINDOW.y+30+PAWN_SEAL_OFFSET_WITH_PROTECTION+20).toBeLessThan(TYPE_BAR.y);
    expect(b.x+b.width).toBeLessThan(ART_WINDOW.x+ART_WINDOW.width);
    expect(b.y+b.height).toBeLessThan(MARK_ANCHOR.y-14);
  });
  it("distinguishes conditional, halved and capped damage instead of adding them together",()=>{
    expect(protectionBadgeText(protection)).toBe("2");
    expect(protectionBadgeText({...protection,resistance:0,conditional:true})).toBe("?");
    expect(protectionBadgeText({...protection,resistance:0,sources:[{kind:"half",sourceName:"Counterintelligence",active:true}]})).toBe("½");
    expect(protectionBadgeText({...protection,resistance:0,sources:[{kind:"cap",amount:1,sourceName:"A source",active:true}]})).toBe("≤1");
    expect(protectionDetails(protection)).toContain("Safety in Numbers: 2 resistance");
    expect(protectionDetails({...protection,sources:[{...protection.sources[0],active:false}]})).toContain("condition not currently met");
  });
  it("carries public protection separately from marks and discards it on concealed faces",()=>{
    const card={viewRef:"merchant",definitionId:"owner:165",name:"Brakiri Merchant",primaryType:"character",marks:{doom:2},hidden:false,damageProtection:protection} as PublicCard;
    const face=ownerFaceFromPublic(card);
    expect(face.damageProtection).toEqual(protection);
    expect(face.marks.doom).toBe(2);
    expect(ownerFaceFromPublic({...card,hidden:true}).damageProtection).toBeUndefined();
  });
});

it("preserves the printed rules for striking while keeping live notes and concealed faces separate",()=>{
  const card:PublicCard={viewRef:"blanked",definitionId:"owner:165",name:"Brakiri Merchant",primaryType:"character",ownerSeat:"you",controllerSeat:"you",zone:"support",rotated:false,neutralized:false,normalDamage:0,severeDamage:0,marks:{},hidden:false,textBlanked:true,text:"Printed rule.",effectCounters:{pawn:1}};
  const face=ownerFaceFromPublic(card);
  expect(face.textBlanked).toBe(true);expect(face.blankedRulesText).toBe("Printed rule.");
  expect(face.rulesText).toContain("Pawn tokens: 1");
  expect(ownerFaceFromPublic({...card,hidden:true}).textBlanked).toBeUndefined();
  expect(ownerFaceFromPublic({...card,textBlanked:false}).blankedRulesText).toBeUndefined();
});
