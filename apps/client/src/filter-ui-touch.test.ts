import { expect, it, vi } from "vitest";
import { buildFilterUi, hitFilter } from "./filter-ui";
import { collectFilterOptions, emptyFilterState } from "./catalog-filters";

vi.mock("pixi.js", async original => {
  const pixi=await original<typeof import("pixi.js")>();
  return {...pixi,Text:class extends pixi.Container { constructor(_options:unknown){super();} get height(){return 16;} }};
});
const ranges=Object.fromEntries(["cost","diplomacy","intrigue","psi","leadership","military"].map(key=>[key,{min:0,max:10}])) as Parameters<typeof collectFilterOptions>[1];

it("uses larger phone filter rows without changing desktop rows",()=>{
  const state=emptyFilterState(), options=collectFilterOptions([],ranges);
  const desktop=buildFilterUi(state,options,16,96,2000,0), phone=buildFilterUi(state,options,16,72,2000,0,true);
  expect(desktop.hits.find(hit=>hit.id==="open:types")?.h).toBe(28);
  expect(phone.hits.every(hit=>hit.h>=44)).toBe(true);
  desktop.root.destroy({children:true}); phone.root.destroy({children:true});
});
it("prioritizes opened phone filters, keeps the high range thumb reachable and clips native fields",()=>{
  const state=emptyFilterState(); state.openPanels=new Set(["diplomacy","cost"]);
  const options=collectFilterOptions([],ranges);
  const ui=buildFilterUi(state,options,16,72,2000,0,true);
  const high=ui.hits.find(hit=>hit.id==="range:diplomacy:max")!;
  expect(hitFilter(ui.hits,high.x+high.w/2,high.y+high.h/2)?.id).toBe(high.id);
  expect(ui.hits.find(hit=>hit.id==="close:diplomacy")!.y).toBeLessThan(ui.hits.find(hit=>hit.id==="open:types")!.y);
  expect(ui.numberFields.every(field=>field.h===44)).toBe(true);
  const clipped=buildFilterUi(state,options,16,72,120,100,true);
  expect(clipped.hits.every(hit=>hit.y>=72 && hit.y+hit.h<=192)).toBe(true);
  expect(clipped.numberFields.every(field=>field.y>=72 && field.y+field.h<=192)).toBe(true);
  ui.root.destroy({children:true}); clipped.root.destroy({children:true});
});
