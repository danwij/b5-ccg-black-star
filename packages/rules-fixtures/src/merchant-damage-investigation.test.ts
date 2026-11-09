import {describe, expect, it} from "vitest";
import {drakhSearchSetup, HUMAN, NARN, injectCard, chooseAction, must, conflictFor} from "./drakh-search-five-fixtures";

function setup(intrigueFirst: boolean, defense = "owner:1423", defenseSeat = NARN) {
  const s = drakhSearchSetup("owner:1252"), {engine, catalog} = s;
  const merchant = injectCard(engine, NARN, catalog.get("owner:165")!, "support");
  merchant.rotated = true;
  const counter = injectCard(engine, HUMAN, catalog.get("owner:288")!, "support");
  const intrigue = conflictFor(engine, merchant.id, "intrigue");
  intrigue.commitments = [];
  must(chooseAction(engine, HUMAN, `activate:${counter.id}`));
  const diplomacy = conflictFor(engine, merchant.id, "diplomacy");
  engine.state.conflicts = intrigueFirst ? [intrigue, diplomacy] : [diplomacy, intrigue];
  const protection = injectCard(engine, defenseSeat, catalog.get(defense)!, "support");
  if(defense === "owner:1423") protection.enhancedFactionSeat = defenseSeat;
  return {...s, merchant, protection, diplomacy, intrigue};
}
function attack(s:ReturnType<typeof setup>) {
  must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.merchant.id}:${s.diplomacy.id}`));
}

describe("Rimush / Brakiri Merchant damage investigation", () => {
  it.each([true,false])("Supplement Security cannot reduce a Diplomacy attack because an unrelated Intrigue conflict is first (%s)", intrigueFirst => {
    const s = setup(intrigueFirst);
    attack(s);
    expect(s.engine.project(HUMAN).cards.find(c=>c.viewRef===s.merchant.id)).toMatchObject({neutralized:true,normalDamage:0,abilities:{diplomacy:0}});
    expect(s.merchant.neutralized).toBe(true);
    expect(s.merchant.severeDamage).toBe(1);
    expect(s.engine.project(HUMAN).cards.find(c=>c.viewRef===s.merchant.id)).toMatchObject({neutralized:true,abilities:{diplomacy:0}});
  });

  it("the attacker's faction enhancement cannot protect the opposing Merchant", () => {
    const s = setup(true,"owner:1423",HUMAN);
    attack(s);
    expect(s.merchant.neutralized).toBe(true);
    expect(s.merchant.severeDamage).toBe(1);
  });

  it("a blanked Monks group supplies no damage reduction", () => {
    const s = setup(false,"owner:937");
    s.protection.suppressed = true;
    attack(s);
    expect(s.merchant.neutralized).toBe(true);
    expect(s.merchant.severeDamage).toBe(1);
  });

  it("active Monks reduces incoming damage by one and respects its controller", () => {
    const s = setup(false,"owner:937");
    attack(s);
    expect(s.merchant.neutralized).toBe(true);
    expect(s.merchant.severeDamage).toBe(0);
    expect(s.subject.normalDamage).toBe(2);
  });

  it("the attacker's own Monks does not reduce the Merchant's return damage", () => {
    const s = setup(false,"owner:937",HUMAN);
    attack(s);
    expect(s.merchant.neutralized).toBe(true);
    expect(s.merchant.severeDamage).toBe(1);
    expect(s.subject.normalDamage).toBe(2);
  });

  it.each([false,true])("Supplement Security protects the actual Intrigue attack only while its text is active (blanked %s)", blanked => {
    const s = setup(false);
    const definition = {...s.catalog.get("owner:165")!,id:"fixture.merchant-intrigue-participant",identityKey:"fixture.merchant-intrigue-participant",name:"Intrigue participant",printedAbilities:{intrigue:2},behaviorRefsByRuleset:{}};
    s.catalog.set(definition.id,definition);
    const victim = injectCard(s.engine,NARN,definition,"support");
    victim.rotated=true;
    const actual = conflictFor(s.engine,victim.id,"intrigue");
    s.engine.state.conflicts=[s.diplomacy,actual];
    s.protection.suppressed=blanked;
    must(chooseAction(s.engine,HUMAN,`attack:${s.subject.id}:${victim.id}:${actual.id}`));
    expect(victim.neutralized).toBe(blanked);
    expect(victim.normalDamage).toBe(blanked?0:1);
    expect(victim.severeDamage).toBe(blanked?1:0);
  });

  it("the corrected mixed-conflict result survives snapshot restoration", () => {
    const s=setup(true), checkpoint=JSON.parse(JSON.stringify(s.engine.snapshot()));
    attack(s);
    const first=s.engine.project(HUMAN).cards.find(c=>c.viewRef===s.merchant.id);
    s.engine.restore(checkpoint);
    attack(s);
    expect(s.engine.project(HUMAN).cards.find(c=>c.viewRef===s.merchant.id)).toEqual(first);
    expect(first).toMatchObject({neutralized:true,severeDamage:1,abilities:{diplomacy:0}});
  });

  it.each([3,4])("Safety in Numbers with %s Non-Aligned IC members legitimately leaves the Merchant at 1 after Rimush and a weaker attacker [OWNER-2026-11-02-SAFETY]", count => {
    const s=setup(false);
    s.engine["removeInstance"](s.protection,"discard");
    const aggressive=injectCard(s.engine,HUMAN,s.catalog.get("owner:47")!,"support");
    s.diplomacy.cardInstanceId=aggressive.id;
    s.diplomacy.behaviorId="conflict.aggressive-action";
    s.diplomacy.type="intrigue";
    s.diplomacy.alternateParticipationAbilities=["diplomacy"];
    s.diplomacy.targetFactionSeat=NARN;
    injectCard(s.engine,NARN,s.catalog.get("owner:1269")!,"agenda");
    for(let n=0;n<count;n++)injectCard(s.engine,NARN,s.catalog.get(n<3?"owner:1010":"owner:165")!,"innerCircle");
    attack(s);
    const standing=()=>s.engine.project(HUMAN).cards.find(card=>card.viewRef===s.merchant.id);
    expect(standing()).toMatchObject({neutralized:false,normalDamage:1,abilities:{diplomacy:1}});
    expect(s.engine.state.attackHistory?.at(-1)).toMatchObject({attackerId:s.subject.id,targetId:s.merchant.id,damage:1});
    const second=injectCard(s.engine,HUMAN,s.catalog.get("owner:1348")!,"support");
    must(chooseAction(s.engine,HUMAN,`attack:${second.id}:${s.merchant.id}:${s.diplomacy.id}`));
    expect(standing()).toMatchObject({neutralized:false,normalDamage:1,abilities:{diplomacy:1}});
    expect(s.engine.state.attackHistory?.at(-1)).toMatchObject({attackerId:second.id,targetId:s.merchant.id,damage:0});
  });
});
