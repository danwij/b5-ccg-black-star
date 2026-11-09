import {expect,it,vi} from "vitest";
import {MeasuredCardTextCache, type TextFitRange} from "./card-measured-text-fit";
const range:TextFitRange={body:12,flavor:11,minBody:6,minFlavor:5.5,maxBody:16,maxFlavor:14.5,scale:1,height:100};
it("reuses the exact measured fit without repeating font probing",()=>{
 const cache=new MeasuredCardTextCache(),layout=vi.fn((body:number,flavor:number)=>body*4+flavor*3);
 cache.fit("text",range,layout);const fitted=layout.mock.calls.at(-1);expect(layout.mock.calls.length).toBeGreaterThan(1);
 layout.mockClear();cache.fit("text",range,layout);expect(layout.mock.calls).toEqual([fitted]);
});
it("shrinks overflowing text and preserves the minimum for text that cannot fit",()=>{
 const cache=new MeasuredCardTextCache(),layout=vi.fn((b:number,f:number)=>b*8+f*4);
 cache.fit("long",range,layout);const fitted=layout.mock.calls.at(-1)!;expect(fitted[0]*8+fitted[1]*4).toBeLessThanOrEqual(range.height);
 const overflow=vi.fn(()=>1000);cache.fit("too long",range,overflow);expect(overflow.mock.calls.at(-1)).toEqual([range.minBody,range.minFlavor]);
});
it("recalculates for changed text, geometry or font generation",()=>{
 const cache=new MeasuredCardTextCache(),layout=vi.fn((b:number,f:number)=>b*4+f*3);
 cache.fit("a",range,layout);layout.mockClear();cache.fit("b",range,layout);expect(layout.mock.calls.length).toBeGreaterThan(1);
 layout.mockClear();cache.fit("b",{...range,height:90},layout);expect(layout.mock.calls.length).toBeGreaterThan(1);
 cache.clear();layout.mockClear();cache.fit("b",range,layout);expect(layout.mock.calls.length).toBeGreaterThan(1);
});
it("evicts least recently used scalar fits within its limit",()=>{
 const cache=new MeasuredCardTextCache(2),layout=vi.fn((b:number,f:number)=>b*4+f*3);
 for(const key of ["a","b","a","c"])cache.fit(key,range,layout);
 layout.mockClear();cache.fit("a",range,layout);expect(layout).toHaveBeenCalledOnce();
 layout.mockClear();cache.fit("b",range,layout);expect(layout.mock.calls.length).toBeGreaterThan(1);
});
