import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {auditDeckCardPriorities} from "../../../tools/default-decks/card-priorities";

const seed=JSON.parse(readFileSync(new URL("../../../tools/default-decks/seed.json",import.meta.url),"utf8")) as {version:number;decks:Array<{id:string;cards:Array<{printingId:number;count:number}>;opening:number[];designations:string[]}>};
const catalog=catalogMap(),deck=(id:string)=>seed.decks.find(d=>d.id===id)!,count=(id:string,printing:number)=>deck(id).cards.find(c=>c.printingId===printing)?.count??0;

it("integrates all fourteen enabled priorities into every reviewed target deck",()=>{
 const audit=auditDeckCardPriorities();expect(audit.blocked).toBe(0);expect(audit.readyForDeckReview).toBe(0);expect(audit.integrated).toBe(14);
 for(const card of audit.cards){expect(card.currentStatus,card.name).toBe("included-in-decks");expect([...card.includedInDecks].sort(),card.name).toEqual([...card.decks].sort());for(const id of card.decks)expect(count(id,card.printingId),`${id}: ${card.name}`).toBe(1);}
});
it("includes a Coup mark route independent of Senator Young without replacing Clark's opening",()=>{
 expect(count("human-home-politics",1130)).toBe(1);expect(count("human-home-politics",273)).toBe(2);
 expect(catalog.get("owner:1692")!.printedMarks.shadow).toBe(1);expect(catalog.get("owner:273")!.effectiveTextByRuleset["published-original-v1"]).toContain("gains a Shadow Mark");
 const characters=deck("human-home-politics").cards.filter(c=>catalog.get(`owner:${c.printingId}`)!.primaryType==="character");expect(characters.length).toBeGreaterThanOrEqual(4);
 expect(deck("human-home-politics").opening).toEqual([1277,1479,1016]);expect(count("human-home-politics",842)).toBe(0);
});
it("keeps the actual sources and targets of the new conditional packages",()=>{
 for(const id of ["psi-corps-control","drakh-pawns"])expect(deck(id).cards.some(c=>(catalog.get(`owner:${c.printingId}`)!.printedAbilities.psi??0)>=7),id).toBe(true);
 expect(deck("psi-corps-control").designations).toContain("psi-corps");expect(count("psi-corps-control",140)).toBe(1);expect(count("psi-corps-control",430)).toBe(2);expect(count("psi-corps-control",253)).toBe(1);
 expect(count("centauri-home-intrigue",758)).toBe(1);expect(count("centauri-home-intrigue",1452)).toBe(1);
 for(const id of [557,1263,1269,783])expect(count("non-aligned-coalition",id)).toBe(1);
 expect(deck("non-aligned-coalition").cards.filter(c=>catalog.get(`owner:${c.printingId}`)!.boldTraits.some(t=>/ambassador/i.test(t))).length).toBeGreaterThanOrEqual(9);
 const warriors=deck("minbari-home-warriors").cards.map(c=>catalog.get(`owner:${c.printingId}`)!);expect(warriors.some(c=>c.boldTraits.some(t=>/warrior caste/i.test(t)))).toBe(true);expect(warriors.filter(c=>c.primaryType==="character"&&c.printedRace==="Minbari"&&(c.printedAbilities.leadership??0)>0).length).toBeGreaterThanOrEqual(2);
});
