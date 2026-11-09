import {afterEach,expect,it,vi} from "vitest";
const f=vi.hoisted(()=>({events:[] as string[],destroy:vi.fn()}));
vi.mock("pixi.js",()=>({Assets:{load:vi.fn(async()=>{}),cache:{has:()=>false}},Application:class {renderer={extract:{canvas:()=>({})}};async init(){} destroy(){f.destroy();}}}));
vi.mock("../card-view",()=>({composeCard:vi.fn(async(face:{id:string})=>{f.events.push(face.id);return {destroy:vi.fn()};})}));
import {renderFaceCanvases} from "./card-textures";
import type {OwnerCardFace} from "@b5/card-catalog/face";
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();f.events=[];f.destroy.mockClear();});
function setup(){let clock=0;vi.stubGlobal("performance",{now:()=>clock+=10});vi.stubGlobal("document",{fonts:{ready:Promise.resolve()},createElement:()=>({width:0,height:0,getContext:()=>({drawImage:vi.fn()})})});return [{id:"first",name:"First"},{id:"second",name:"Second"}] as OwnerCardFace[];}
it("lets the browser handle other work between full-resolution live faces without dropping either result",async()=>{
 const faces=setup();const yieldTask=vi.fn(async()=>{f.events.push("yield");});vi.stubGlobal("scheduler",{yield:yieldTask});
 const result=await renderFaceCanvases(faces,"off","Original",true);
 expect(f.events).toEqual(["first","yield","second"]);expect([...result.keys()]).toEqual(["first","second"]);
 expect(result.get("first")).toMatchObject({width:768,height:1100});expect(f.destroy).toHaveBeenCalledOnce();
});
it("keeps initial construction behavior and falls back to timer tasks when Scheduler is unavailable",async()=>{
 const faces=setup();const yieldTask=vi.fn(async()=>{});vi.stubGlobal("scheduler",{yield:yieldTask});
 await renderFaceCanvases(faces);expect(yieldTask).not.toHaveBeenCalled();
 vi.stubGlobal("scheduler",undefined);vi.useFakeTimers();f.events=[];
 const result=renderFaceCanvases(faces,"off","Original",true);await vi.runAllTimersAsync();
 expect((await result).size).toBe(2);expect(f.events).toEqual(["first","second"]);
});

it("keeps composition at inspection resolution while producing proportionate board-sized pixels",async()=>{
 const faces=setup();const result=await renderFaceCanvases(faces,"off","Original",false,512);
 expect([...result.values()].map(c=>[c.width,c.height])).toEqual([[512,733],[512,733]]);
});

it("abandons canceled face composition at a task boundary while retaining the finished result",async()=>{
 const faces=setup();let active=true;vi.stubGlobal("scheduler",{yield:async()=>{active=false;}});
 const result=await renderFaceCanvases(faces,"off","Original",true,512,()=>active);
 expect([...result.keys()]).toEqual(["first"]);expect(f.events).toEqual(["first"]);expect(f.destroy).toHaveBeenCalledOnce();
});
