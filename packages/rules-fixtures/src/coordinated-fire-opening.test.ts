import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {Engine} from "@b5/engine-kernel";
import {DEFAULT_SELECTION,PRODUCT_REGISTRY,resolvePackages} from "@b5/rules-original";
import type {DeckList} from "@b5/rules-api";
const library=JSON.parse(readFileSync(new URL("../../../tools/default-decks/seed.json",import.meta.url),"utf8"));
for(const reverse of [false,true])it(`Unchanged Narn War and Human Diplomacy submit and open, reverse=${reverse}`,()=>{
 const catalog=catalogMap(),saved=["narn-war","human-diplomacy"].map(id=>library.decks.find((d:{id:string})=>d.id===id));
 const resolve=(n:number)=>{const id=`owner:${n}`,direct=catalog.get(id)!;if(direct.coverageByRuleset["published-original-v1"]==="enabled")return id;const linked=[...catalog.values()].find(c=>c.id.startsWith("published.")&&c.printingIds.includes(id));if(!linked)throw new Error(id);return linked.id;};
 const seats=saved.map((d,index)=>({seatId:`seat-${index}`,factionId:`faction-${index}`,race:d.race,designations:d.designations,displayName:d.title}));if(reverse)seats.reverse();
 const manifest=resolvePackages([...new Set<string>([...DEFAULT_SELECTION,...saved.flatMap(d=>d.requiredPackages)])],PRODUCT_REGISTRY,{cardSemanticsHash:"narn-final-deck-opening"}),engine=new Engine("narn-final-deck-opening",manifest,seats,27,{catalog});let serial=0;
 const apply=(actor:string,kind:string,args:Record<string,unknown>={})=>{const result=engine.apply(actor,{matchId:engine.state.matchId,commandId:`near-open-${++serial}`,expectedVersion:engine.state.version,kind,args});expect(result.error?.message).toBeUndefined();expect(result.ok).toBe(true);};
 for(const [index,d]of saved.entries()){const actor=`seat-${index}`,deck:DeckList={factionRace:d.race,cards:d.cards.map((e:{printingId:number;count:number})=>({definitionId:resolve(e.printingId),count:e.count}))};expect(engine.validateDeck(actor,deck)).toBeNull();apply(actor,"acknowledge");apply(actor,"submitDeck",{deck});}
 for(const [index,d]of saved.entries()){const actor=`seat-${index}`,used=new Set<string>(),select=(printing:number)=>{const card=engine.project(actor).hand.find(c=>c.definitionId===resolve(printing)&&!used.has(c.viewRef));if(!card)throw new Error(`Missing ${printing}`);used.add(card.viewRef);return card.viewRef;};const ambassadorId=select(d.ambassador),secondary=d.secondaryAmbassador?select(d.secondaryAmbassador):undefined;apply(actor,"selectOpening",{ambassadorId,otherIds:d.opening.map(select),...(secondary?{secondaryAmbassadorId:secondary}:{})});expect(engine.state.instances[ambassadorId].zone).toBe("innerCircle");if(secondary)expect(engine.state.instances[secondary].zone).toBe("hand");}
 expect(engine.state.status).toBe("playing");
});

it("G'Kar 566 starting metadata follows the exact supplied bold role",()=>{const catalog=catalogMap(),gkar=catalog.get("owner:566")!;expect(gkar.boldTraits.join(" ")).toContain("Starting Narn Ambassador");expect(gkar.startingAmbassador).toBe(true);expect(catalog.get("owner:565")!.startingAmbassador).toBe(true);});
