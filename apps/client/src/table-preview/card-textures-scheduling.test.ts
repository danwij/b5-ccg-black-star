import {afterEach,expect,it,vi} from "vitest";
const f=vi.hoisted(()=>({events:[] as string[],destroy:vi.fn()}));
vi.mock("pixi.js",()=>({Assets:{load:vi.fn(async()=>{}),cache:{has:()=>false}},Application:class {renderer={extract:{canvas:()=>({})}};async init(){} destroy(){f.destroy();}}}));
vi.mock("../card-view",()=>({composeCard:vi.fn(async(face:{id:string})=>{f.events.push(face.id);return {destroy:vi.fn()};})}));
import {renderFaceCanvases,yieldTableFrame} from "./card-textures";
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

it("charges synchronous face publication against the shared slice budget",async()=>{
 const faces=setup();let clock=0;vi.stubGlobal("performance",{now:()=>clock});const yieldTask=vi.fn(async()=>f.events.push("yield"));vi.stubGlobal("scheduler",{yield:yieldTask});
 const result=await renderFaceCanvases(faces,"off","Original",true,512,()=>true,{sliceMs:4,onFace:face=>{f.events.push("published:"+face.id);clock+=5;}});
 expect(f.events).toEqual(["first","published:first","yield","second","published:second"]);expect(result.size).toBe(2);expect(yieldTask).toHaveBeenCalledOnce();
});
it("does not publish a face that became obsolete while its pixels were being copied",async()=>{
 const faces=setup();let active=true;const publish=vi.fn();vi.stubGlobal("document",{fonts:{ready:Promise.resolve()},createElement:()=>({width:0,height:0,getContext:()=>({drawImage:()=>{active=false;}})})});
 const result=await renderFaceCanvases(faces,"off","Original",true,512,()=>active,{sliceMs:4,onFace:publish});
 expect(result.size).toBe(1);expect(publish).not.toHaveBeenCalled();expect(f.destroy).toHaveBeenCalledOnce();
});
it("releases the temporary renderer when publication fails",async()=>{
 const faces=setup();await expect(renderFaceCanvases(faces,"off","Original",true,512,()=>true,{onFace:()=>{throw new Error("upload failed");}})).rejects.toThrow("upload failed");expect(f.destroy).toHaveBeenCalledOnce();
});

it("gives visible tables an animation frame and uses task yielding when hidden",async()=>{
 setup();const frames=vi.fn((ready:FrameRequestCallback)=>{ready(1);return 1;}),tasks=vi.fn(async()=>{});vi.stubGlobal("requestAnimationFrame",frames);vi.stubGlobal("scheduler",{yield:tasks});
 await yieldTableFrame();expect(frames).toHaveBeenCalledOnce();expect(tasks).not.toHaveBeenCalled();
 Object.assign(document,{hidden:true});await yieldTableFrame();expect(tasks).toHaveBeenCalledOnce();
});

it("does not wait for another frame when artwork I/O already provided a recent completed frame",async()=>{
 const faces=setup();let clock=0,lastFrame=0;vi.stubGlobal("performance",{now:()=>clock});const frames=vi.fn((ready:FrameRequestCallback)=>{ready(clock);return 1;});vi.stubGlobal("requestAnimationFrame",frames);
 await renderFaceCanvases(faces,"off","Original",true,512,()=>true,{sliceMs:4,framePaced:true,lastFrameTime:()=>lastFrame,onFace:()=>{clock+=20;lastFrame=clock-1;}});
 expect(frames).not.toHaveBeenCalled();
});

it("leaves room for the next face when recent work predicts it will overrun the slice", async () => {
  const faces = [...setup(), { id: "third", name: "Third" } as OwnerCardFace];
  let clock = 0;
  vi.stubGlobal("performance", { now: () => clock });
  vi.stubGlobal("requestAnimationFrame", (ready: FrameRequestCallback) => {
    f.events.push("frame");
    ready(clock);
    return 1;
  });
  const result = await renderFaceCanvases(faces, "off", "Original", true, 512, () => true, {
    sliceMs: 8,
    framePaced: true,
    onFace() { clock += 3; },
  });
  expect(f.events).toEqual(["first", "second", "frame", "third"]);
  expect([...result.keys()]).toEqual(["first", "second", "third"]);
});
