import {expect,it,vi} from "vitest";
import {CanvasLabelCache} from "./canvas-label-cache";
const context=()=>({font:"14px sans-serif",measureText:vi.fn((text:string)=>({width:Array.from(text).length*7}) as TextMetrics)});
it("fits a long label with logarithmic probing and reuses the measured result",()=>{
 const cache=new CanvasLabelCache(),c=context(),text="a".repeat(1000),fit=cache.fit(c,text,140);
 expect(c.measureText(fit).width).toBeLessThanOrEqual(140);expect(fit).toBe("a".repeat(19)+"…");expect(c.measureText.mock.calls.length).toBeLessThan(15);
 c.measureText.mockClear();expect(cache.fit(c,text,140)).toBe(fit);expect(c.measureText).not.toHaveBeenCalled();
});
it("preserves short names, Unicode codepoints and labels that cannot fit",()=>{
 const cache=new CanvasLabelCache(),c=context();expect(cache.fit(c,"Name",100)).toBe("Name");expect(cache.fit(c,"😀😀😀😀",21)).toBe("😀😀…");expect(cache.fit(c,"Long",0)).toBe("");
});
it("invalidates width, font and font generation, and evicts within its storage budget",()=>{
 const cache=new CanvasLabelCache(100),c=context();cache.fit(c,"first label",40);c.measureText.mockClear();cache.fit(c,"first label",30);expect(c.measureText).toHaveBeenCalled();
 c.font="16px serif";c.measureText.mockClear();cache.fit(c,"first label",30);expect(c.measureText).toHaveBeenCalled();
 cache.clear();c.measureText.mockClear();cache.fit(c,"first label",30);expect(c.measureText).toHaveBeenCalled();
 for(let i=0;i<10;i++)cache.fit(c,"other label "+i,30);
 c.measureText.mockClear();cache.fit(c,"first label",30);expect(c.measureText).toHaveBeenCalled();
});
