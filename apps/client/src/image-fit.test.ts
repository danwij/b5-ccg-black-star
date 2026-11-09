import {it,expect} from "vitest";
import {containImage} from "./image-fit";
it.each([[514,348],[356,510],[900,300]])("contains %sx%s without stretching or cropping",(w,h)=>{
 const box={x:10,y:8,w:132,h:88},r=containImage(w,h,box);
 expect(r.w/r.h).toBeCloseTo(w/h);expect(r.x).toBeGreaterThanOrEqual(box.x-1e-9);expect(r.y).toBeGreaterThanOrEqual(box.y-1e-9);
 expect(r.x+r.w).toBeLessThanOrEqual(box.x+box.w+.001);expect(r.y+r.h).toBeLessThanOrEqual(box.y+box.h+.001);
});
