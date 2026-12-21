import {describe,it,expect} from "vitest";
import {fadeFragments,strikeLineSegments,struckTextLines} from "./card-text-strike";

describe("blanked text strikes",()=>{
  it("follows each actual wrapped line's width and alignment",()=>{
    const metrics={lines:["first","second","third"],lineWidths:[10,40,20],width:40,lineHeight:15,fontProperties:{ascent:9,fontSize:12}};
    const segments=strikeLineSegments(metrics,new Set([0,2]),100,40,0.5,"center");
    expect(segments.map(segment=>[segment.x,segment.width])).toEqual([[95,10],[90,20]]);
    expect(segments[1].y-segments[0].y).toBe(30);
  });
  it("strikes rule blocks while preserving the heading, flavour and external status",()=>{
    const text="Card name\n\nCharacter\n\nCard name\nRule second line\n\nFlavour\n\nSafety in Numbers: 2 resistance";
    const measure=(text:string)=>({lines:text.split("\n")});
    expect([...struckTextLines(text,["Card name\nRule second line"],measure,"Card name\n\nCharacter\n\n".length)]).toEqual([4,5]);
    expect([...struckTextLines("Rule\nPawn tokens: 1",["Rule"],measure)]).toEqual([0]);
  });
  it("fades only the blanked rule, not a heading that repeats it or a live note",()=>{
    expect(fadeFragments("Rule\n\nRule\nPawn tokens: 1",["Rule"],6)).toBe("Rule\n\n<blanked>Rule</blanked>\nPawn tokens: 1");
  });
  it("leaves boldface traits unstruck under the R1 Boldface rule",()=>{
    const text="Card\n\nCharacter\n\nUnique. Ranger.\n\nPrinted effect.\n\nPawn tokens: 1";
    const from="Card\n\nCharacter\n\nUnique. Ranger.\n\n".length;
    const lines=struckTextLines(text,["Printed effect."],text=>({lines:text.split("\n")}),from);
    expect([...lines]).toEqual([6]);expect(lines.has(4)).toBe(false);
  });
  it("preserves the first and final rule lines when Pixi omits a trailing empty measurement line",()=>{
    const text="Name\n\nType\n\nTrait\n\nFirst rule\nFinal rule\n\nSource status";
    const measure=(value:string)=>({lines:value.replace(/\n+$/,"").split("\n")});
    expect([...struckTextLines(text,["First rule\nFinal rule"],measure)]).toEqual([6,7]);
  });
});
