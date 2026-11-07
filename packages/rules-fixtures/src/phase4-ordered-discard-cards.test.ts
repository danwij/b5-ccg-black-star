import {describe,it,expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {catalogMap} from "@b5/card-catalog";
import {orderedCardSetup,orderedCardIds,activateOrdered,probeOrderedCard,HUMAN,NARN,factionOf,must,play,chooseAction,injectCard} from "./ordered-discard-card-fixtures";
import {finishDiscardChoices} from "./discard-integration-fixtures";

describe("ordered discard card actions",()=>{
  for(const id of orderedCardIds) {
    it(`${id} performs its complete normal action`,()=>{probeOrderedCard(id);});
    for(const condition of ["blanked","departed","rotated","neutralized"]) it(`${id} rejects unavailable ${condition} sources`,()=>{
      const s=orderedCardSetup(id);
      if(condition==="blanked")s.subject.suppressed=true;
      if(condition==="departed")s.engine["removeInstance"](s.subject,"discard");
      if(condition==="rotated")s.subject.rotated=true;
      if(condition==="neutralized")s.subject.neutralized=true;
      expect(activateOrdered(s).ok).toBe(id==="owner:799" && (condition==="neutralized" || condition==="rotated"));
    });
    it(`${id} rejects missing chronological history`,()=>{const s=orderedCardSetup(id);delete s.engine.state.discardOrder;expect(activateOrdered(s).ok).toBe(false);});
  }
  it("Blue Narn moves only the top card to its original owner's deck with no fee",()=>{
    const s=orderedCardSetup();s.top.controllerSeat=HUMAN;must(activateOrdered(s));
    expect(s.top.zone).toBe("deck");expect(s.bottom.zone).toBe("discard");expect(s.seat.appliedInfluence).toBe(0);
    expect(s.engine.state.deckOrder[NARN].at(-1)).toBe(s.top.id);expect(s.engine.state.deckOrder[HUMAN]).not.toContain(s.top.id);
  });
  it("the Crystal Ball rotates itself and retrieves its controller's bottom card, not the host's",()=>{
    const s=orderedCardSetup("owner:573");s.host.controllerSeat=NARN;must(activateOrdered(s));
    expect(s.bottom.zone).toBe("deck");expect(s.top.zone).toBe("discard");expect(s.host.rotated).toBe(false);expect(s.subject.rotated).toBe(true);
  });
  it("Crystal Ball sponsorship requires a Techno-mage host but no Techno-mage sponsor",()=>{
    const s=orderedCardSetup("owner:573");s.engine["moveZone"](s.subject,"hand");s.subject.attachedTo=null;
    expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(false);
    const hostDef={...s.catalog.get(s.host.definitionId)!,id:"fixture.crystal-techno-host",identityKey:"fixture.crystal-techno-host",boldTraits:["Techno-mage"]};s.catalog.set(hostDef.id,hostDef);
    const host=injectCard(s.engine,NARN,hostDef,"support");host.neutralized=true;
    expect(s.engine["enhancementAttachmentLegal"](s.subject,host)).toBe(true);
    must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
    for(let n=0;n<5;n++) {const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));else if(p?.resume.flow==="attach-enhancement" || p?.resume.flow==="sponsor-enhancement-host")must(play(s.engine,HUMAN,host.id));else break;}
    expect(s.subject.attachedTo).toBe(host.id);expect(s.seat.appliedInfluence).toBe(2);expect(s.subject.controllerSeat).toBe(HUMAN);
  });
  it("Blue Narn sponsors as Neutral at seven without changing printed Narn loyalty",()=>{
    const s=orderedCardSetup();s.engine["moveZone"](s.subject,"hand");
    expect(s.engine["sponsorCost"](s.seat,s.definition)).toBe(7);expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(true);
    must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
    expect(s.seat.appliedInfluence).toBe(7);expect(s.engine["race"](s.subject)).toBe("Narn");
  });
  for(const id of ["owner:1259","owner:1379"]) {
    it(`${id} prohibits Minbari sponsorship only`,()=>{const s=orderedCardSetup(id);s.seat.race="Minbari";s.engine["moveZone"](s.subject,"hand");expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);s.engine["moveZone"](s.subject,"support");must(activateOrdered(s));expect(s.bottom.controllerSeat).toBe(HUMAN);});
    it(`${id} resets prior entry and returns even after its source leaves`,()=>{
      const s=orderedCardSetup(id);s.bottom.marks.doom=8;s.bottom.printedDelta.diplomacy=7;s.bottom.normalDamage=5;s.bottom.rotated=true;s.bottom.suppressed=true;
      must(activateOrdered(s));expect(s.bottom.marks).toEqual(catalogMap().get(s.bottom.definitionId)!.printedMarks);expect(s.bottom.printedDelta).toEqual({});expect(s.bottom.normalDamage).toBe(0);expect(s.bottom.rotated).toBe(false);expect(s.bottom.suppressed).toBe(false);
      s.engine["removeInstance"](s.subject,"discard");s.engine["expireEndOfTurn"]();expect(s.bottom.zone).toBe("discard");expect(s.bottom.ownerSeat).toBe(NARN);expect(s.bottom.controllerSeat).toBe(NARN);
    });
    it(`${id} does not return a later entry of the same physical character`,()=>{const s=orderedCardSetup(id);must(activateOrdered(s));s.engine["removeInstance"](s.bottom,"discard");s.engine["enterPlay"](s.bottom,"support",NARN,"returnToPlay");s.engine["expireEndOfTurn"]();expect(s.bottom.zone).toBe("support");});
    it(`${id} never skips an ineligible top character`,()=>{const s=orderedCardSetup(id);const replacement=[...s.catalog.values()].find(d=>s.engine["behavior"]({definitionId:d.id} as never)?.character?.mustReplaceNamed)!;injectCard(s.engine,NARN,replacement,"discard");expect(activateOrdered(s).ok).toBe(false);});
    it(`${id} respects Limited identity even under another controller`,()=>{const s=orderedCardSetup(id);const d=s.catalog.get("owner:154")!;injectCard(s.engine,NARN,d,"discard");injectCard(s.engine,HUMAN,d,"support");expect(activateOrdered(s).ok).toBe(false);});
  }
  it("Lhim/Dram requires an event on top rather than searching underneath",()=>{const s=orderedCardSetup("owner:799");injectCard(s.engine,NARN,catalogMap().get("fixture.human.diplomat")!,"discard");expect(activateOrdered(s).ok).toBe(false);});
  it("Lhim/Dram plays while rotated and neutralized, preserving event owner and actor",()=>{
    const s=orderedCardSetup("owner:799");s.subject.rotated=true;s.subject.neutralized=true;s.subject.neutralizedAtTurn=s.engine.state.turn;
    expect(s.engine["actionOptions"](HUMAN).some(o=>o.id===`activate:${s.subject.id}`)).toBe(true);
    const before=s.seat.influenceRating;must(activateOrdered(s));expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");expect(s.seat.influenceRating).toBe(before+1);expect(s.top.ownerSeat).toBe(NARN);expect(s.top.zone).toBe("discard");expect(s.engine.state.eventPlays.at(-1)?.playerSeat).toBe(HUMAN);
  });
  for(const id of ["owner:154","owner:1259","owner:1379"])it(`${id} saves and resumes its discard-owner selection without changing the result`,()=>{
    const s=orderedCardSetup(id),other=structuredClone(factionOf(s.engine,NARN));other.seatId="third";other.displayName="Third";
    s.engine.state.factions.push(other);s.engine.state.preferences.third={...s.engine.state.preferences[NARN]};injectCard(s.engine,"third",catalogMap().get("fixture.human.diplomat")!,"discard");
    must(activateOrdered(s));expect(s.engine.state.pending?.resume.flow).toBe("ordered-discard-target");
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved),target=id==="owner:154"?s.top:s.bottom;
    for(const engine of [s.engine,clone])expect(engine.apply(NARN,{matchId:engine.state.matchId,commandId:"unauthorized-discard-target",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:[target.id]}}).ok).toBe(false);
    for(const engine of [s.engine,clone])must(engine.apply(HUMAN,{matchId:engine.state.matchId,commandId:"ordered-target-restart",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:[target.id]}}));
    expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));expect(clone.project("third")).toEqual(s.engine.project("third"));
  });
  it("Not Meant to Be reverses the borrowed event but does not refund Lhim/Dram",()=>{
    const s=orderedCardSetup("owner:799"),before=s.seat.influenceRating;must(activateOrdered(s));const event=s.engine.state.eventPlays.at(-1)!;
    const counter=injectCard(s.engine,NARN,catalogMap().get("published.not-meant-to-be")!,"hand");factionOf(s.engine,NARN).influenceRating=20;
    must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,event.id));
    expect(s.seat.influenceRating).toBe(before);expect(event.reversed).toBe(true);expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");expect(s.top.ownerSeat).toBe(NARN);
  });
  it("Lhim/Dram pays ordered attachment discards before the borrowed event effect",()=>{
    const s=orderedCardSetup("owner:799"),before=s.seat.influenceRating;
    for(let i=0;i<2;i++){const attachment=injectCard(s.engine,HUMAN,catalogMap().get("owner:94")!,"support");attachment.attachedTo=s.subject.id;}
    must(activateOrdered(s));expect(s.engine.state.pending?.resume.flow).toBe("discard-command-order");expect(s.seat.influenceRating).toBe(before);
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone]) {let n=0;while(engine.state.pending?.resume.flow==="discard-command-order") {const p=engine.state.pending;must(engine.apply(p.chooserSeat,{matchId:engine.state.matchId,commandId:`lhim-discard-payment-${n++}`,expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[p.options[0].id]}}));}}
    expect(factionOf(s.engine,HUMAN).influenceRating).toBe(before+1);expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));
  });
  it("a temporarily controlled Lhim/Dram and the selected event may have the same original owner",()=>{
    const s=orderedCardSetup("owner:799");s.subject.ownerSeat=NARN;must(activateOrdered(s));
    expect(s.engine.state.discardOrder![NARN]).toEqual([s.top.id,s.subject.id,s.bottom.id]);expect(s.subject.controllerSeat).toBe(NARN);
  });
  it("Lhim/Dram's ordinary event target survives snapshot restart",()=>{
    const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");const event=injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.taree")!,"discard");
    must(activateOrdered(s));expect(s.engine.state.pending?.resume.flow).toBe("target");expect(s.subject.zone).toBe("discard");
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone])must(engine.apply(HUMAN,{matchId:engine.state.matchId,commandId:"lhim-restart",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:[factionOf(engine,NARN).ambassadorInstanceId!]}}));
    expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));expect(clone.project(HUMAN)).toEqual(s.engine.project(HUMAN));expect(s.engine.state.instances[event.id].ownerSeat).toBe(NARN);
  });
  it("Blue Narn offers a paid end-Ready opportunity without spending an action",()=>{
    const s=orderedCardSetup();s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.phase="ready";for(const seat of s.engine.state.factions)seat.conflictDeclared=false;
    s.engine["promptOrderedDiscardEndReady"]([{id:s.subject.id,generation:s.subject.entryGeneration}]);
    expect(s.engine.state.pending?.resume.flow).toBe("ordered-discard-ready");const ordinal=s.engine.state.actionOrdinal[HUMAN];
    must(play(s.engine,HUMAN,"use"));expect(s.seat.appliedInfluence).toBe(7);expect(s.subject.rotated).toBe(true);expect(s.top.zone).toBe("deck");expect(s.engine.state.actionOrdinal[HUMAN]).toBe(ordinal);
  });
  for(const id of ["owner:154","owner:1259","owner:1379"])it(`${id} rechecks source, entry generation and selected pile at a saved choice`,()=>{
    for(const mutation of ["source","generation","top"]) {
      const s=orderedCardSetup(id),other=structuredClone(factionOf(s.engine,NARN));other.seatId="third";other.displayName="Third";
      s.engine.state.factions.push(other);s.engine.state.preferences.third={...s.engine.state.preferences[NARN]};
      injectCard(s.engine,"third",catalogMap().get("fixture.human.diplomat")!,"discard");
      must(activateOrdered(s));expect(s.engine.state.pending?.resume.flow).toBe("ordered-discard-target");
      const target=id==="owner:154"?s.top:s.bottom;
      if(mutation==="source")s.subject.suppressed=true;
      if(mutation==="generation")target.entryGeneration++;
      if(mutation==="top")injectCard(s.engine,NARN,catalogMap().get("fixture.human.diplomat")!,"discard");
      expect(play(s.engine,HUMAN,target.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    }
  });
  for(const id of ["owner:1259","owner:1379"])it(`${id} forbids Drakh alternative entry even when the borrowing faction is Drakh`,()=>{
    const s=orderedCardSetup(id);s.seat.drakh=true;
    const drakh=[...s.catalog.values()].find(d=>d.primaryType==="character" && d.printedRace==="Drakh")!;
    injectCard(s.engine,NARN,drakh,"discard");expect(activateOrdered(s).ok).toBe(false);
  });
  it("Lhim/Dram pays the event's ordinary influence and records the true discard origin",()=>{
    const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");
    const event=injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.taree")!,"discard");
    must(activateOrdered(s));expect(s.subject.zone).toBe("discard");expect(s.seat.appliedInfluence).toBe(0);
    must(play(s.engine,HUMAN,s.host.id));expect(s.seat.appliedInfluence).toBe(5);expect(s.subject.zone).toBe("discard");
    expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===event.id)?.origin).toEqual({zone:"discard",ownerSeat:NARN,permissionSourceId:s.subject.id});
  });
  it("Lhim/Dram rejects event requirements and insufficient ordinary payment without discarding himself",()=>{
    for(const reason of ["funds","forbid"]) {const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.taree")!,"discard");if(reason==="funds")s.seat.influenceRating=0;else s.engine.state.forbidEventsUntilTurn=s.engine.state.turn;expect(activateOrdered(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("support");}
  });
  it("Lhim/Dram's faction-wide event computes costs from the player, not the original owner",()=>{
    const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");
    const definition=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.silver-tongue")!;
    const event=injectCard(s.engine,NARN,definition,"discard");
    for(let i=0;i<3;i++)injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.diplomat")!,"support");
    const own=s.engine["abilityTradeCharacters"](HUMAN,s.engine["behavior"](event)!.event!).filter(e=>e.qualifies).length;
    const other=s.engine["abilityTradeCharacters"](NARN,s.engine["behavior"](event)!.event!).filter(e=>e.qualifies).length;
    expect(own).toBeGreaterThan(other);must(activateOrdered(s));expect(s.seat.appliedInfluence).toBe(own-1);
  });
  it("Lhim/Dram cannot supply the sole faction mark required by the event after he is discarded",()=>{
    const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");
    for(const card of Object.values(s.engine.state.instances))if(card.controllerSeat===HUMAN)card.marks={};s.subject.marks.vorlon=1;
    for(let i=0;i<2;i++)injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"discard");
    const event=injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.you-do-not-understand")!,"discard");
    expect(s.engine["eventPlayLegal"](HUMAN,event)).toBe(true);expect(activateOrdered(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
  });
  it("Lhim/Dram preserves the committed event permission if a later card is discarded while choosing its target",()=>{
    const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");const event=injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.taree")!,"discard");must(activateOrdered(s));
    expect(s.subject.zone).toBe("discard");expect(event.zone).toBe("submitted");expect(s.engine.project(NARN).hand.some(card=>card.viewRef===event.id)).toBe(false);expect(s.engine.project("spectator").cards.some(card=>card.viewRef===event.id && card.definitionId===event.definitionId)).toBe(true);
    injectCard(s.engine,NARN,catalogMap().get("fixture.human.diplomat")!,"discard");must(play(s.engine,HUMAN,s.host.id));expect(s.seat.appliedInfluence).toBe(5);expect(event.zone).toBe("discard");
  });
  it("Blue Narn decline and insufficient end-Ready funds leave both card and pile untouched",()=>{
    for(const decline of [true,false]) {const s=orderedCardSetup();s.engine.state.phase="ready";for(const seat of s.engine.state.factions)seat.conflictDeclared=false;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;if(!decline)s.seat.influenceRating=6;s.engine["promptOrderedDiscardEndReady"]([{id:s.subject.id,generation:s.subject.entryGeneration}]);if(decline)must(play(s.engine,HUMAN,"decline"));expect(s.subject.rotated).toBe(false);expect(s.top.zone).toBe("discard");expect(s.seat.appliedInfluence).toBe(0);}
  });
  it("Soul Hunter's borrowed supporting character can use an ordinary ability",()=>{
    const s=orderedCardSetup("owner:1379");const blue=injectCard(s.engine,NARN,s.catalog.get("owner:154")!,"discard");
    s.catalog.set("owner:154",{...s.catalog.get("owner:154")!,behaviorRefsByRuleset:{"published-original-v1":"character.blue-narn"}});
    must(activateOrdered(s));expect(blue.controllerSeat).toBe(HUMAN);must(chooseAction(s.engine,HUMAN,`activate:${blue.id}`));expect(blue.rotated).toBe(true);expect(s.top.zone).toBe("deck");
  });
  it("Blue Narn's paid end-Ready choice resumes identically in a fresh Engine",()=>{
    const s=orderedCardSetup();s.engine.state.phase="ready";for(const seat of s.engine.state.factions)seat.conflictDeclared=false;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;
    s.engine["promptOrderedDiscardEndReady"]([{id:s.subject.id,generation:s.subject.entryGeneration}]);
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone])must(engine.apply(HUMAN,{matchId:engine.state.matchId,commandId:"blue-ready-restart",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:["use"]}}));
    expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));expect(clone.project(NARN)).toEqual(s.engine.project(NARN));
  });
  for(const id of ["owner:1259","owner:1379"])it(`${id} preserves the borrowed return schedule across snapshots and ordinary end-turn commands`,()=>{
    const s=orderedCardSetup(id);must(activateOrdered(s));const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone]) for(const actor of [HUMAN,NARN]) {
      engine.state.pending={decisionId:`return-pass-${actor}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Pass",publicPrompt:"Pass",options:[{id:"pass",label:"Pass"}],min:1,max:1,resume:{flow:"action"}};
      must(engine.apply(actor,{matchId:engine.state.matchId,commandId:`return-pass-${actor}`,expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending.decisionId,optionIds:["pass"]}}));
    }
    expect(s.engine.state.instances[s.bottom.id].zone).toBe("discard");expect(clone.state.instances[s.bottom.id].zone).toBe("discard");
    expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));
  });
});
