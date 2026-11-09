import {expect,it,vi} from "vitest";
import type {OwnerCardFace} from "@b5/card-catalog/face";
import {InspectionFaces} from "./inspection-faces";
const face=(id:string,text="text")=>({id,rulesText:text}) as OwnerCardFace;
const canvas=()=>({width:768,height:1100}) as HTMLCanvasElement;
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
it("reuses full-resolution pixels and invalidates changed text and appearance",async()=>{
 const render=vi.fn(async()=>canvas()),ready=vi.fn(),cache=new InspectionFaces(render);
 cache.request(face("a"),"off","Original",ready);await flush();const original=ready.mock.calls[0]![0];cache.cancel();
 cache.request(face("a"),"off","Original",ready);await flush();expect(render).toHaveBeenCalledOnce();expect(ready.mock.calls.at(-1)![0]).toBe(original);
 cache.request(face("a","changed"),"off","Original",ready);await flush();expect(render).toHaveBeenCalledTimes(2);
 cache.request(face("a","changed"),"subtle","Original",ready);await flush();expect(render).toHaveBeenCalledTimes(3);
});
it("serializes rapid browsing, drops intermediate requests, and rejects stale results",async()=>{
 const complete:Array<(value:HTMLCanvasElement)=>void>=[],ids:string[]=[],ready=vi.fn();
 const cache=new InspectionFaces(async f=>{ids.push(f.id);return new Promise(resolve=>complete.push(resolve));});
 cache.request(face("a"),"off","Original",ready);cache.request(face("b"),"off","Original",ready);cache.request(face("c"),"off","Original",ready);
 expect(ids).toEqual(["a"]);complete[0]!(canvas());await flush();expect(ids).toEqual(["a","c"]);expect(ready).not.toHaveBeenCalled();
 complete[1]!(canvas());await flush();expect(ready).toHaveBeenCalledOnce();expect(cache.get("c")?.width).toBe(768);expect(cache.stats()).toMatchObject({inFlight:0,queued:false});
});
it("keeps the cached-pixel budget bounded across browsing and does not revive disposed work",async()=>{
 const cache=new InspectionFaces(async()=>canvas());
 for(let i=0;i<20;i++){cache.request(face(String(i)),"off","Original",()=>{});await flush();}
 expect(cache.stats().bytes).toBeLessThanOrEqual(12*1024*1024);expect(cache.stats().activeBytes).toBe(768*1100*4);
 cache.dispose();expect(cache.stats()).toMatchObject({bytes:0,activeBytes:0});
 let complete!:(value:HTMLCanvasElement)=>void;const ready=vi.fn(),pending=new InspectionFaces(()=>new Promise(resolve=>complete=resolve));
 pending.request(face("a"),"off","Original",ready);pending.dispose();complete(canvas());await flush();expect(ready).not.toHaveBeenCalled();expect(pending.stats()).toMatchObject({bytes:0,activeBytes:0,inFlight:0});
});
it("recovers from a failed render and cancels an in-flight preview on a seat switch",async()=>{
 const render=vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(canvas()),ready=vi.fn(),cache=new InspectionFaces(render);
 cache.request(face("a"),"off","Original",ready);await flush();expect(ready).not.toHaveBeenCalled();
 cache.request(face("a"),"off","Original",ready);cache.cancel();await flush();expect(ready).not.toHaveBeenCalled();
 cache.request(face("a"),"off","Original",ready);await flush();expect(ready).toHaveBeenCalledOnce();expect(render).toHaveBeenCalledTimes(2);
});
