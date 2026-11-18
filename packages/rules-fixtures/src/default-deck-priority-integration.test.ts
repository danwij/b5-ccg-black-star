import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {auditDeckCardPriorities} from "../../../tools/default-decks/card-priorities";

const seed=JSON.parse(readFileSync(new URL("../../../tools/default-decks/seed.json",import.meta.url),"utf8")) as {version:number;decks:Array<{id:string;cards:Array<{printingId:number;count:number}>;opening:number[];designations:string[]}>};
const catalog=catalogMap(),deck=(id:string)=>seed.decks.find(d=>d.id===id)!,count=(id:string,printing:number)=>deck(id).cards.find(c=>c.printingId===printing)?.count??0;

it("retains twelve integrated priorities and the reviewed deck replacements",()=>{
 const audit=auditDeckCardPriorities();expect(audit.blocked).toBe(0);expect(audit.readyForDeckReview).toBe(2);expect(audit.integrated).toBe(12);
 // The 2026-11-07 Growth in Chaos review replaced Dark Legacy with Underworld Connections.
 const legacy=audit.cards.find(card=>card.printingId===311)!;
 expect(legacy.currentStatus).toBe("ready-for-deck-review");expect(legacy.includedInDecks).toEqual([]);
 expect(count("centauri-shadows",311)).toBe(0);
 expect(deck("centauri-shadows").cards.some(card=>catalog.get(`owner:${card.printingId}`)?.name==="Underworld Connections")).toBe(true);
 const team=audit.cards.find(card=>card.printingId===1235)!;
 expect(team.currentStatus).toBe("ready-for-deck-review");expect(team.includedInDecks).toEqual([]);
 expect(count("psi-corps-control",1235)).toBe(0);expect(count("psi-corps-control",1440)).toBe(1);
 // The same review removed Drop Your Barriers from Drakh, retaining it in Psi Corps.
 expect(count("drakh-pawns",415)).toBe(0);expect(count("drakh-pawns",1588)).toBe(1);
 for(const card of audit.cards.filter(card=>card.printingId!==311&&card.printingId!==1235)){
  const retainedDecks=card.decks.filter(id=>!(card.printingId===415&&id==="drakh-pawns"));
  expect(card.currentStatus,card.name).toBe("included-in-decks");
  expect([...card.includedInDecks].sort(),card.name).toEqual([...retainedDecks].sort());
  for(const id of retainedDecks)expect(count(id,card.printingId),`${id}: ${card.name}`).toBe(1);
 }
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
