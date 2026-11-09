import {expect,it,vi} from "vitest";
import {ArtworkWarmup} from "./artwork-warmup";
const faces=Array.from({length:12},(_,i)=>({imageFile:`image ${i}.webp`}));
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
it("loads at most four lookahead images and frees slots without retaining assets",async()=>{
 const finish:Array<()=>void>=[],load=vi.fn(()=>new Promise<void>(r=>finish.push(r))),warmup=new ArtworkWarmup(load,()=>false);
 warmup.ahead(faces,0,()=>true);warmup.ahead(faces,4,()=>true);await flush();expect(load).toHaveBeenCalledTimes(4);expect(warmup.inFlight).toBe(4);
 expect(load.mock.calls[0]).toEqual(["/assets/cards/image%200.webp"]);finish.forEach(done=>done());await flush();expect(warmup.inFlight).toBe(0);
 warmup.ahead(faces,4,()=>true);await flush();expect(load).toHaveBeenCalledTimes(8);finish.slice(4).forEach(done=>done());await flush();
});
it("deduplicates pending URLs, skips cached/missing artwork, and stays inside the lookahead window",async()=>{
 const load=vi.fn(async()=>{}),warmup=new ArtworkWarmup(load,url=>url.includes("cached"));
 warmup.ahead([{imageFile:"same.webp"},{imageFile:"same.webp"},{imageFile:"cached.webp"},{imageFile:null},{imageFile:"too-far.webp"}],0,()=>true);await flush();
 expect(load.mock.calls).toEqual([["/assets/cards/same.webp"]]);expect(warmup.inFlight).toBe(0);
});
it("does not start canceled microtasks or add images for an obsolete batch",async()=>{
 let active=true;const load=vi.fn(async()=>{}),warmup=new ArtworkWarmup(load,()=>false);
 warmup.ahead(faces,0,()=>active);active=false;await flush();expect(load).not.toHaveBeenCalled();expect(warmup.inFlight).toBe(0);
 warmup.ahead(faces,4,()=>active);await flush();expect(load).not.toHaveBeenCalled();
});
it("contains errors from missing artwork and releases all concurrency slots",async()=>{
 const load=vi.fn(async()=>{throw new Error("missing");}),warmup=new ArtworkWarmup(load,()=>false);
 warmup.ahead(faces,0,()=>true);await flush();expect(warmup.inFlight).toBe(0);expect(load).toHaveBeenCalledTimes(4);
 warmup.ahead(faces,4,()=>true);await flush();expect(load).toHaveBeenCalledTimes(8);expect(warmup.inFlight).toBe(0);
});
