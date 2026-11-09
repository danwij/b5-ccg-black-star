import {it,expect,vi} from "vitest";
import {TablePreviewScreen} from "./table-preview-screen";

it("isolates damage labels to the hovered card and removes board labels during modal inspection",()=>{
  const screen=new TablePreviewScreen({} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  const readout={kind:"ordinary",normalDamage:1,severeDamage:0,neutralized:false,abilities:[]};
  const state={cards:[{instanceId:"preview",zone:"table"},{instanceId:"other",zone:"table"}],inspectingId:null};
  Reflect.set(screen,"state",state);Reflect.set(screen,"ui",{addControl:vi.fn()});
  Reflect.set(screen,"live",{presentation:{publicCards:new Map(state.cards.map(card=>[card.instanceId,{damageReadout:readout}]))}});
  Reflect.set(screen,"screenRectOf",()=>({x:0,y:0,w:200,h:300}));
  const nodes=Reflect.get(screen,"nodes") as Map<string,unknown>;
  for(const card of state.cards)nodes.set(card.instanceId,{root:{}});
  const layout=()=>Reflect.get(screen,"layoutDamageBadges").call(screen);
  const plates=Reflect.get(screen,"damagePlates") as Map<string,{plate:{dispose:()=>void}}>;
  layout();expect([...plates.keys()]).toEqual(["preview","other"]);
  const other=plates.get("other")!,dispose=vi.spyOn(other.plate,"dispose");
  Reflect.set(screen,"hoverId","preview");layout();
  expect([...plates.keys()]).toEqual(["preview"]);expect(dispose).toHaveBeenCalledOnce();
  Reflect.set(screen,"hoverId",null);layout();expect(plates.size).toBe(2);
  Reflect.set(state,"inspectingId","preview");layout();expect(plates.size).toBe(0);
  Reflect.set(state,"inspectingId",null);layout();expect(plates.size).toBe(2);
  Reflect.get(screen,"clearDamagePlates").call(screen);
});
