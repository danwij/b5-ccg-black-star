import {it,expect} from "vitest";
import {drakhSearchSetup,HUMAN,NARN,injectCard,conflictFor} from "./drakh-search-five-fixtures";

it("derives text blanking from Forced Impairment, restores it after reload, and clears it when the source leaves",()=>{
  const {engine,catalog}=drakhSearchSetup();
  const agenda=injectCard(engine,NARN,catalog.get("owner:1269")!,"agenda");agenda.faceDown=false;
  const forced=injectCard(engine,HUMAN,catalog.get("owner:543")!,"submitted");
  const conflict=conflictFor(engine,agenda.id,"intrigue");conflict.status="resolved";conflict.targetCardId=agenda.id;conflict.cardInstanceId=forced.id;
  engine["applyOps"](HUMAN,forced,[{op:"attachSelfAsEnhancementOnConflictTarget"}],[]);
  const read=()=>engine.project(HUMAN).cards.find(card=>card.viewRef===agenda.id)!;
  expect(read().textBlanked).toBe(true);
  expect(read().text).toBe(catalog.get("owner:1269")!.effectiveTextByRuleset[engine.state.manifest.rulesetId]);
  const snapshot=engine.snapshot();engine.restore(snapshot);expect(read().textBlanked).toBe(true);
  engine["removeInstance"](engine.state.instances[forced.id],"discard");expect(read().textBlanked).toBeUndefined();
});

it("keeps ordinary neutralization distinct from blanking and hides blanking metadata on concealed cards",()=>{
  const {engine,subject,catalog}=drakhSearchSetup("owner:1252");subject.neutralized=true;
  expect(engine.project(HUMAN).cards.find(card=>card.viewRef===subject.id)?.textBlanked).toBeUndefined();
  const agenda=injectCard(engine,NARN,catalog.get("owner:1269")!,"agenda");agenda.suppressed=true;agenda.faceDown=true;
  const opposing=engine.project(HUMAN).cards.find(card=>card.viewRef===agenda.secretKey)!;
  expect(opposing.hidden).toBe(true);expect(opposing.textBlanked).toBeUndefined();
  expect(engine.project(NARN).cards.find(card=>card.viewRef===agenda.id)?.textBlanked).toBe(true);
});
