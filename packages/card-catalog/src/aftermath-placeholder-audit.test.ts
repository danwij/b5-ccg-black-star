import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { loadOwnerCards } from "./owner-collection";
import { buildOwnerPool } from "./owner-pool";
import { triageCard } from "./mechanism-triage";
import { OWNER_POOL } from "./index";
const faces=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images"));
describe("aftermath placeholder audit",()=>{
 it.each(["owner:2","owner:58","owner:1169"])("uses reviewed effects instead of fabricating income: %s",id=>{
  const face=faces.find(c=>c.id===id)!;expect(face).toBeDefined();
  const card=buildOwnerPool([face]).definitions.find(c=>c.id===id)!;
  expect(card.coverageByRuleset["published-original-v1"]).toBe("enabled");
  expect(card.behaviorRefsByRuleset["published-original-v1"]).toBe({"owner:2":"aftermath.a-better-place","owner:58":"aftermath.all-alone-in-the-night","owner:1169":"aftermath.pundits"}[id]);
  expect(OWNER_POOL.find(c=>c.id===id)!.coverageByRuleset["published-original-v1"]).toBe("enabled");
 });
 it("does not treat outcome vocabulary, unknown prose or empty text as an implemented effect",()=>{
  const face=faces.find(c=>c.id==="owner:2")!;
  for(const text of ["After you have won, change the laws of physics for the rest of the game.",""])
   {
   expect(triageCard({...face,rulesText:text},new Set()).proposedBehaviorId).toBeNull();
   expect(buildOwnerPool([{...face,rulesText:text}]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");
  }
 });
 it("retains reviewed dedicated aftermath mappings and has no enabled generic placeholders",()=>{
  expect(OWNER_POOL.find(c=>c.id==="owner:362")!.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.diplomatic-advantage");
  const generic=new Set(["aftermath.won","aftermath.supported","aftermath.immediate","aftermath.destined"]);
  expect(OWNER_POOL.filter(c=>c.primaryType==="aftermath"&&c.coverageByRuleset["published-original-v1"]==="enabled"&&generic.has(c.behaviorRefsByRuleset["published-original-v1"]))).toEqual([]);
 });
});
