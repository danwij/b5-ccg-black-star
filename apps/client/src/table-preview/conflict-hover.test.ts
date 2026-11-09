import {it,expect,vi} from "vitest";
import {TablePreviewScreen} from "./table-preview-screen";
it("shows a compact conflict tally and keeps it open over its reader",()=>{
 const screen=new TablePreviewScreen({} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
 const text="Support 7 \u00b7 Opposition 4";
 Object.assign(screen,{ui:{addControl:vi.fn()},live:{conflictBriefings:new Map([["conflict",text]])},chromeLayout:()=>({board:{x:0,y:0,w:1000,h:700}})});
 Reflect.get(screen,"showConflictHover").call(screen,"conflict");
 expect(Reflect.get(screen,"conflictHoverText").text).toBe(text);
 const rect=Reflect.get(screen,"conflictHoverRect");
 expect(rect.h).toBeLessThanOrEqual(68);
 expect(Reflect.get(screen,"pointerOverSidePreview").call(screen,rect.x+10,rect.y+10,1000,700)).toBe(true);
 Reflect.get(screen,"releaseHover").call(screen);
 expect(Reflect.get(screen,"conflictHover").isVisible).toBe(false);
 Reflect.get(screen,"showConflictHover").call(screen,"unrelated");
 expect(Reflect.get(screen,"conflictHover").isVisible).toBe(false);
});
