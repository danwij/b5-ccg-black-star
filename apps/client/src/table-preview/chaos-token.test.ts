import {it,expect} from "vitest";
import type {PublicCard} from "@b5/rules-api";
import {chaosTokenLabel} from "./chaos-token";
import {ownerFaceFromPublic} from "../public-card-face";
import {chaosSymbol,chaosSymbolLayout} from "../chaos-symbol";

it("labels public Chaos counts without exposing hidden tokens",()=>{
 expect(chaosTokenLabel({hidden:false,chaos:3})).toBe("◆ Chaos ×3");
 for(const card of [undefined,{hidden:true,chaos:3},{hidden:false,chaos:0},{hidden:false,chaos:undefined}])expect(chaosTokenLabel(card)).toBeNull();
});
it("puts Chaos on the card face without treating it as a rules mark",()=>{
 const card={viewRef:"host",primaryType:"character",hidden:false,marks:{shadow:2},chaos:3} as PublicCard;
 const face=ownerFaceFromPublic(card);
 expect(face.chaosTokens).toBe(3);expect(face.marks.shadow).toBe(2);expect(face.marks).not.toHaveProperty("chaos");
 expect(ownerFaceFromPublic({...card,hidden:true}).chaosTokens).toBeUndefined();
 expect(ownerFaceFromPublic({...card,chaos:0}).chaosTokens).toBe(0);
});
it("uses repeated symbols and exact bounded large-count totals",()=>{
 expect(chaosSymbolLayout(3,6)).toEqual({copies:3,total:undefined});
 expect(chaosSymbolLayout(9999,6)).toEqual({copies:1,total:9999});
 expect(chaosSymbolLayout(4,2)).toEqual({copies:1,total:4});
 expect(chaosSymbolLayout(0,6).copies).toBe(0);
 const icon=chaosSymbol(28);const bounds=icon.getLocalBounds();
 expect(bounds.width).toBeGreaterThan(24);expect(bounds.height).toBeCloseTo(bounds.width);
 icon.destroy();
});
