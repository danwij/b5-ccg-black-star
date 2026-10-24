import {describe,it,expect} from "vitest";
import type {PublicCard} from "@b5/rules-api";
import {ownerFaceFromPublic} from "./public-card-face";
const card:PublicCard={viewRef:"visible",ownerSeat:"a",controllerSeat:"a",zone:"support",rotated:false,neutralized:false,normalDamage:0,severeDamage:0,marks:{},hidden:false,text:"Original printed text.",acquiredTraits:["Nightwatch"]};
describe("Acquired bold text on the shared card face",()=>{
 it("adds current acquired text without replacing the printing",()=>{expect(ownerFaceFromPublic(card).rulesText).toBe("Original printed text.\nAcquired text: Nightwatch");expect(card.text).toBe("Original printed text.");});
 it("legacy projections add no empty acquired-text label",()=>{expect(ownerFaceFromPublic({...card,acquiredTraits:undefined}).rulesText).toBe("Original printed text.");});
});
