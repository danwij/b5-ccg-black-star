import {describe,expect,it} from "vitest";
import {setup,lead,probeKalain,HUMAN,NARN,must,chooseAction,snapshot,injectCard} from "./kalain-fixtures";

describe("Kalain 745 / owner text correction; R1 tensions; R2:p58:e9",()=>{
  it("sponsors, leads and makes a native outside attack, raising both tensions",()=>{const s=setup();probeKalain(s.catalog.get("owner:745")!);});
  it("target-query caches are read-only and expire after leadership and control changes",()=>{
    const s=setup();lead(s);
    const check=()=>{
      const before=s.engine.snapshot();
      for(const attacker of [s.fleet,s.enemy])for(const special of [false,true]){
        const live=s.engine["calculateOutsideAttackTargets"](attacker,special).map(c=>c.id);
        expect(s.engine["outsideAttackTargets"](attacker,special).map(c=>c.id)).toEqual(live);
      }
      expect(s.engine.snapshot()).toEqual(before);
    };
    check();s.subject.suppressed=true;check();s.subject.suppressed=false;check();
    s.subject.neutralized=true;check();s.subject.neutralized=false;
    s.enemy.controllerSeat=HUMAN;check();s.enemy.controllerSeat=NARN;
    s.subject.leaderOf=null;check();
  });
  it("permits reciprocal Human fleet attacks",()=>{const s=setup();lead(s);must(chooseAction(s.engine,NARN,`attack:${s.enemy.id}:${s.fleet.id}:outside`));expect(s.engine.state.tensions["Human->Minbari"]).toBe(4);expect(s.fleet.normalDamage).toBe(2);});
  it.each(["Homeworld Fleet","Picket Fleet","Colonial Fleet"])("cannot lead %s",name=>{const s=setup();s.catalog.set(s.fleet.definitionId,{...s.catalog.get(s.fleet.definitionId)!,name});expect(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${s.fleet.id}`).ok).toBe(false);expect(s.subject.rotated).toBe(false);});
  it("does not grant attacks against another race",()=>{const s=setup();lead(s);s.catalog.set(s.enemy.definitionId,{...s.catalog.get(s.enemy.definitionId)!,printedRace:"Narn"});expect(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:outside`).ok).toBe(false);expect(s.fleet.rotated).toBe(false);});
  it("does not permit an attack against a controlled Human fleet",()=>{const s=setup();lead(s);s.enemy.controllerSeat=HUMAN;expect(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:outside`).ok).toBe(false);expect(s.fleet.rotated).toBe(false);});
  it("discards Kalain after actual return damage neutralizes his fleet, even with Life Pods",()=>{
    const s=setup();lead(s);
    const pods=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="enhancement.life-pods")!;
    injectCard(s.engine,HUMAN,pods,"support").attachedTo=s.fleet.id;
    s.catalog.set(s.enemy.definitionId,{...s.catalog.get(s.enemy.definitionId)!,printedAbilities:{military:30}});
    must(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:outside`));
    expect(s.fleet.neutralized).toBe(true);expect(s.subject.zone).toBe("discard");
  });
  it("loses reciprocal permission when the led fleet leaves play",()=>{const s=setup();lead(s);s.engine["removeInstance"](s.fleet,"removed");expect(chooseAction(s.engine,NARN,`attack:${s.enemy.id}:${s.fleet.id}:outside`).ok).toBe(false);expect(s.engine.state.tensions["Human->Minbari"]).toBe(3);});
  it("retains the fleet permission when Kalain alone is neutralized",()=>{const s=setup();lead(s);s.engine["markNeutralized"](s.subject);expect(s.subject.neutralized).toBe(true);must(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:outside`));});
  it.each(["blanked","removed","lead-canceled"])("loses permission when %s",mode=>{const s=setup();lead(s);if(mode==="blanked")s.subject.suppressed=true;else if(mode==="removed")s.engine["removeInstance"](s.subject,"removed");else s.engine.state.sourceActions!.find(action=>action.sourceId===s.subject.id&&action.key==="lead")!.canceled=true;expect(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:outside`).ok).toBe(false);});
  it.each([false,true])("discards Kalain upon led-fleet neutralization, already neutralized=%s",neutralized=>{const s=setup();lead(s);if(neutralized)s.engine["markNeutralized"](s.subject);s.engine["markNeutralized"](s.fleet);expect(s.subject.zone).toBe("discard");});
  it("does not apply blanked discard text",()=>{const s=setup();lead(s);s.subject.suppressed=true;s.engine["markNeutralized"](s.fleet);expect(s.subject.zone).toBe("support");});
  it("preserves corrected effective text without altering raw imported text",()=>{const s=setup(),card=s.catalog.get("owner:745")!;expect(card.printedText).toContain("fleet in ,");expect(card.effectiveTextByRuleset["published-original-v1"]).toContain("fleet in return, and Human-Minbari");expect(card.provenance.some(source=>source.id==="owner-kalain-text-2026-10-31")).toBe(true);});
  it("replays from a leadership snapshot and respects tension limits",()=>{const s=setup();lead(s);s.engine.state.tensions["Human->Minbari"]=5;const restored=snapshot(s);for(const engine of [s.engine,restored])must(chooseAction(engine,HUMAN,`attack:${s.fleet.id}:${s.enemy.id}:outside`));expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));expect(s.engine.state.tensions["Human->Minbari"]).toBe(5);});
});
