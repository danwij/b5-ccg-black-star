import {answerUntil} from "./helpers";
import {describe,it,expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {catalogMap} from "@b5/card-catalog";
import {powerOf,currentAbility} from "../../engine-kernel/src/stats";
import {conflictFor} from "./passive-wave-fixtures";
import {recoverySetup,recoveryIds,probeRecovery,useRecovery,HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,finishDiscardChoices} from "./discard-recovery-card-fixtures";

describe("paid discard recovery / R1 Owner, Discarding, Marks; R2 Empire Builder and Shai",()=>{
  for(const id of recoveryIds)it(`${id} pays the correct recovery cost through commands`,()=>{probeRecovery(id);});
  for(const id of recoveryIds)it(`${id} rejects changed chronological eligibility without paying`,()=>{
    const s=recoverySetup(id);injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"discard");
    if(id==="owner:1344") {must(useRecovery(s));expect(s.target.zone).toBe("hand");}else {expect(useRecovery(s).ok).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);}
  });
  for(const id of ["owner:91","owner:452","owner:941","owner:1344"])for(const condition of ["blank","neutralized","departed"])it(`${id} rejects ${condition} sources`,()=>{
    const s=recoverySetup(id);if(condition==="blank")s.subject.suppressed=true;if(condition==="neutralized")s.subject.neutralized=true;if(condition==="departed")s.engine["removeInstance"](s.subject,"removed");expect(useRecovery(s).ok).toBe(false);
  });
  it("As It Was Meant To Be counts characters once, including neutralized ones, not marks",()=>{
    const s=recoverySetup(),before=powerOf(s.seat,s.engine.state,s.catalog);s.host.marks.destiny=5;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(before);
    const character=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.diplomat")!,"support");character.marks.destiny=2;character.neutralized=true;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(before+1);
    s.subject.suppressed=true;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(before-1);
  });
  it("a revealed Major agenda prevents Standard Victory even blanked; a Hidden Major does not (R2:p49:e12)",()=>{
    const s=recoverySetup();expect(s.engine["standardVictoryBlocked"](s.seat)).toBe(true);s.subject.suppressed=true;expect(s.engine["standardVictoryBlocked"](s.seat)).toBe(true);
    s.engine["removeInstance"](s.subject,"discard");expect(s.subject.zone).toBe("agenda");s.subject.faceDown=true;expect(s.engine["standardVictoryBlocked"](s.seat)).toBe(false);
  });
  it("As It Was Meant To Be gains a permanent ambassador mark for each initiated win",()=>{
    const s=recoverySetup(),before=s.host.marks.destiny!;
    const conflicts=[];for(let i=0;i<2;i++){const conflict=conflictFor(s.engine,s.host.id,"diplomacy");conflict.commitments=[];conflict.strengthAdjustments=[{id:`win-${i}`,sourceInstanceId:s.subject.id,amount:5,role:"support",sideSeat:HUMAN}];conflicts.push(conflict);}s.engine.state.conflicts=conflicts;
    must(chooseAction(s.engine,HUMAN,"pass"));must(chooseAction(s.engine,NARN,"pass"));finishDiscardChoices(s.engine);answerUntil(s.engine,()=>s.engine.state.conflicts.every(conflict=>conflict.status==="resolved"));
    expect(s.engine.state.instances[s.host.id].marks.destiny).toBe(before+2);
    s.engine["removeInstance"](s.engine.state.instances[s.subject.id],"removed");expect(s.engine.state.instances[s.host.id].marks.destiny).toBe(before+2);
  });
  it("Empire Builder's Leadership aura applies only to controlled Inner Circle characters",()=>{
    const s=recoverySetup("owner:452"),base=currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"leadership",s.catalog);
    s.subject.suppressed=true;expect(currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"leadership",s.catalog)).toBe(base-1);s.subject.suppressed=false;
    s.host.zone="support";expect(currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"leadership",s.catalog)).toBe(base-1);
  });
  it("Empire Builder rotates the ambassador, not the agenda, for a legal tension-five war",()=>{
    const s=recoverySetup("owner:452");s.engine.state.tensions["Human->Narn"]=5;must(useRecovery(s,"war"));expect(s.host.rotated).toBe(true);expect(s.subject.rotated).toBe(false);expect(s.engine["racesAtWar"]("Human","Narn")).toBe(true);
  });
  it("Empire Builder cannot recover a participation-restricted military conflict",()=>{
    const s=recoverySetup("owner:452");injectCard(s.engine,HUMAN,catalogMap().get("owner:1699")!,"discard");expect(useRecovery(s).ok).toBe(false);
  });
  it("Mother Ship Alpha cannot spend current Military instead of printed Military",()=>{
    const s=recoverySetup("owner:941");s.subject.printedDelta.military=-4;s.subject.continuous.push({ability:"military",amount:10,sourceId:s.host.id,until:"endOfTurn",createsPsi:false});expect(useRecovery(s).ok).toBe(false);
  });
  it("Mother Ship Alpha orders five discarded hand cards before gaining printed Military",()=>{
    const s=recoverySetup("owner:941"),hand=Array.from({length:5},()=>injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"hand"));
    must(useRecovery(s,"grow"));expect(s.subject.rotated).toBe(false);const p=s.engine.state.pending!;
    must(s.engine.apply(HUMAN,{matchId:s.engine.state.matchId,commandId:"grow-five",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:hand.map(card=>card.id)}}));
    expect(s.engine.state.pending?.resume.flow).toBe("discard-command-order");expect(s.engine.state.instances[s.subject.id].printedDelta.military ?? 0).toBe(0);finishDiscardChoices(s.engine);expect(s.engine.state.instances[s.subject.id].printedDelta.military).toBe(1);
  });
  it("Shai chooses a non-Doom mark and keeps meaningful choices through a fresh Engine",()=>{
    const s=recoverySetup("owner:1344");s.subject.marks.strife=1;s.subject.marks.doom=1;must(useRecovery(s));const p=s.engine.state.pending!;expect(p.resume.flow).toBe("discard-recovery-payment");expect(p.options.some(option=>option.id.endsWith("|doom"))).toBe(false);
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone])must(engine.apply(HUMAN,{matchId:engine.state.matchId,commandId:"shai-purge",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[`${s.subject.id}|strife`]}}));
    expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));expect(clone.project(NARN)).toEqual(s.engine.project(NARN));expect(s.subject.marks.destiny).toBe(1);expect(s.subject.marks.strife).toBe(0);
  });
  it("You Have No Power Here must pay a full two rating without crossing the minimum three",()=>{
    const s=recoverySetup("owner:1716");s.seat.influenceRating=4;expect(useRecovery(s).ok).toBe(false);factionOf(s.engine,HUMAN).influenceRating=5;must(useRecovery(s));expect(factionOf(s.engine,HUMAN).influenceRating).toBe(3);
  });
  it("You Have No Power Here remains in play until expiry and does not change real power",()=>{
    const s=recoverySetup("owner:1716");s.engine["moveZone"](s.subject,"hand");const before=powerOf(s.other,s.engine.state,s.catalog);must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.other.ambassadorInstanceId!));
    expect(s.subject.zone).toBe("support");expect(powerOf(s.other,s.engine.state,s.catalog)).toBe(before);expect(s.seat.appliedInfluence).toBe(15);expect(useRecovery(s).ok).toBe(false);
  });
  it("Empire Builder cannot be sponsored by a faction with Vorlon marks, including neutralized characters",()=>{
    const s=recoverySetup("owner:452");s.engine["moveZone"](s.subject,"hand");s.host.marks.vorlon=1;s.host.neutralized=true;expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);
  });
  it("Mother Ship Alpha requires four Conspiracy marks when sponsored",()=>{
    const s=recoverySetup("owner:941");s.engine["moveZone"](s.subject,"hand");s.host.marks.conspiracy=3;expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);s.host.marks.conspiracy=4;expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(true);
    must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(9);
  });
  it("Shai replaces Alyt Neroon with all attachments and marks, but never while Shadow marks would enter a Ranger faction",()=>{
    const s=recoverySetup("owner:1344");s.engine["moveZone"](s.subject,"hand");
    const alyt=injectCard(s.engine,HUMAN,[...s.catalog.values()].find(d=>d.name==="Alyt Neroon")!,"support");alyt.marks={strife:2};
    const attachment=injectCard(s.engine,HUMAN,catalogMap().get("owner:94")!,"support");attachment.attachedTo=alyt.id;
    alyt.marks.shadow=1;expect(s.engine["canNamedReplace"](alyt,s.subject)).toBe(false);delete alyt.marks.shadow;
    must(chooseAction(s.engine,HUMAN,`replace:${alyt.id}:${s.subject.id}`));expect(alyt.zone).toBe("removed");expect(s.subject.zone).toBe("support");expect(attachment.attachedTo).toBe(s.subject.id);expect(s.subject.marks.strife).toBe(3);
  });
  it("Shai's three live discounts are alternatives and disappear when blanked",()=>{
    const s=recoverySetup("owner:1344");s.seat.race="Minbari";
    const fleetDef=[...s.catalog.values()].find(d=>d.primaryType==="fleet" && d.printedRace==="Minbari" && d.name==="Grey Council Fleet")!;
    const plain={...fleetDef,id:"fixture.discount-fleet",name:"Fixture plain fleet",identityKey:"fixture.discount-fleet"};s.catalog.set(plain.id,plain);
    const base=s.engine["sponsorCost"](s.seat,fleetDef);s.subject.suppressed=true;expect(s.engine["sponsorCost"](s.seat,fleetDef)).toBe(Number(base)+1);s.subject.suppressed=false;
    const fleet=injectCard(s.engine,HUMAN,plain,"support");s.subject.leaderOf=fleet.id;expect(s.engine["sponsorCost"](s.seat,fleetDef)).toBe(Number(base)-1);
    fleet.definitionId=fleetDef.id;expect(s.engine["sponsorCost"](s.seat,fleetDef)).toBe(Number(base)-3);
    s.subject.leaderOf=null;expect(s.engine["sponsorCost"](s.seat,fleetDef)).toBe(base);
  });
  it("You Have No Power Here reverses for a normal target and discards its continuing event",()=>{
    const s=recoverySetup("owner:1716");s.engine["moveZone"](s.subject,"hand");s.other.influenceRating=50;
    must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));must(play(s.engine,HUMAN,s.other.ambassadorInstanceId!));const record=s.engine.state.eventPlays.at(-1)!;
    const counter=injectCard(s.engine,NARN,catalogMap().get("published.not-meant-to-be")!,"hand");must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,record.id));
    expect(record.reversed).toBe(true);expect(s.engine["activeTurnRules"]("ignore-player-power")).toHaveLength(0);expect(s.subject.zone).toBe("discard");expect(factionOf(s.engine,NARN).appliedInfluence).toBe(15);
  });
  it("You Have No Power Here is irrevocable while targeting a Drakh player",()=>{
    const s=recoverySetup("owner:1716");s.engine["moveZone"](s.subject,"hand");s.other.drakh=true;s.other.influenceRating=50;
    must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));must(play(s.engine,HUMAN,s.other.ambassadorInstanceId!));const record=s.engine.state.eventPlays.at(-1)!;
    expect(s.engine["eligibleReversiblePlays"](NARN).some(play=>play.id===record.id)).toBe(false);expect(()=>s.engine["reverseEventPlay"](NARN,record.id)).toThrow(/Irrevocable/);
  });
  it("R2:p140:e6 mutually ignored tied factions both win in one victory check",()=>{
    const s=recoverySetup("owner:1716");s.engine["moveZone"](s.subject,"hand");s.other.influenceRating=50;
    for(const source of Object.values(s.engine.state.instances))if(source.zone==="agenda")s.engine["removeInstance"](source,"discard");
    must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));must(play(s.engine,HUMAN,s.other.ambassadorInstanceId!));
    const otherEvent=injectCard(s.engine,NARN,s.definition,"hand");must(chooseAction(s.engine,NARN,`play:${otherEvent.id}`));must(play(s.engine,NARN,s.host.id));
    factionOf(s.engine,HUMAN).influenceRating=25;factionOf(s.engine,NARN).influenceRating=25;
    must(chooseAction(s.engine,HUMAN,"pass"));must(chooseAction(s.engine,NARN,"pass"));finishDiscardChoices(s.engine);
    expect(s.engine.state.winners.map(winner=>winner.seatId).sort()).toEqual([HUMAN,NARN].sort());
  });
  it("a player's ignored rival retains full power for everyone else's victory comparisons",()=>{
    const s=recoverySetup("owner:1716");s.engine["moveZone"](s.subject,"hand");s.other.influenceRating=50;
    const third=structuredClone(s.other);third.seatId="third";third.influenceRating=30;third.displayName="Third";s.engine.state.factions.push(third);s.engine.state.preferences.third={autoDeclineOptional:true};
    must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));must(play(s.engine,HUMAN,s.other.ambassadorInstanceId!));s.seat.influenceRating=25;
    s.engine["checkVictory"]();expect(s.engine.state.winners.map(winner=>winner.seatId)).toEqual([NARN]);expect(powerOf(factionOf(s.engine,NARN),s.engine.state,s.catalog)).toBe(50);
  });
  it("ignoring one's own power cannot manufacture a Babylon 5 victory",()=>{
    const s=recoverySetup("owner:1716");s.engine["moveZone"](s.subject,"hand");must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));must(play(s.engine,HUMAN,s.host.id));
    s.engine.state.babylon5Influence=20;s.seat.powerBonus=-40;s.other.powerBonus=-50;
    s.engine["checkVictory"]();expect(s.engine.state.winners).toEqual([]);
  });
  it("a changed saved mark payer or selected discard rejects atomically",()=>{
    for(const changed of ["mark","target","source"]) {const s=recoverySetup("owner:1344");s.subject.marks.strife=1;must(useRecovery(s));if(changed==="mark"){s.subject.marks.destiny=0;s.subject.purgedPrintedMarks={destiny:1};}if(changed==="target")s.target.entryGeneration++;if(changed==="source")s.subject.entryGeneration++;
      expect(play(s.engine,HUMAN,`${s.subject.id}|destiny`).ok).toBe(false);expect(s.engine.state.instances[s.target.id].zone).toBe("discard");expect(s.engine.state.instances[s.subject.id].marks.strife).toBe(1);}
  });
  it("Mother Ship Alpha's private hand choice and simultaneous discard payment resume identically",()=>{
    const s=recoverySetup("owner:941"),hand=Array.from({length:5},()=>injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"hand"));must(useRecovery(s,"grow"));
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone]) {
      must(engine.apply(HUMAN,{matchId:engine.state.matchId,commandId:"grow-snapshot",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:hand.map(card=>card.id)}}));
      let n=0;while(engine.state.pending?.resume.flow==="discard-command-order"){const p=engine.state.pending;must(engine.apply(p.chooserSeat,{matchId:engine.state.matchId,commandId:`grow-order-${n++}`,expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[p.options[0].id]}}));}
    }
    expect(JSON.parse(JSON.stringify(clone.state))).toEqual(JSON.parse(JSON.stringify(s.engine.state)));expect(clone.project(NARN)).toEqual(s.engine.project(NARN));
  });
  it("Mother Ship Alpha rejects a stale selected hand entry without spending or rotating",()=>{
    const s=recoverySetup("owner:941"),hand=Array.from({length:5},()=>injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"hand"));must(useRecovery(s,"grow"));hand[0].secretKey="changed";
    const p=s.engine.state.pending!;expect(s.engine.apply(HUMAN,{matchId:s.engine.state.matchId,commandId:"stale-hand-five",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:hand.map(card=>card.id)}}).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);expect(s.engine.state.instances[s.subject.id].printedDelta).toEqual({});
  });
  it("Mother Ship Alpha does not mistake another Psi Corps fleet for a Black Omega fleet",()=>{const s=recoverySetup("owner:941");injectCard(s.engine,HUMAN,s.definition,"discard");expect(useRecovery(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].printedDelta).toEqual({});});
  it("Empire Builder rejects Show the Colors and does not require that an eligible conflict was played",()=>{
    const s=recoverySetup("owner:452");const show=[...s.catalog.values()].find(d=>d.name==="Show the Colors")!;const card=injectCard(s.engine,HUMAN,show,"discard");expect(useRecovery(s).ok).toBe(false);s.engine["moveZone"](s.engine.state.instances[card.id],"hand");must(useRecovery(s));expect(s.engine.state.instances[s.target.id].zone).toBe("hand");
  });
  it("R2:p108:e14 a temporary Strife mark is a valid Shai recovery payment",()=>{
    const s=recoverySetup("owner:1344");s.subject.marks={};s.subject.purgedPrintedMarks={destiny:1};
    // Isolate the sourced Thug-granted mark state; this does not enable the blocked Thug printing.
    s.subject.temporaryMarkGrants=[{id:"r2-thug-strife",mark:"strife",amount:1,turn:s.engine.state.turn}];
    must(useRecovery(s));expect(s.engine["markTotal"](s.engine.state.instances[s.subject.id],"strife")).toBe(0);expect(s.engine.state.instances[s.target.id].zone).toBe("hand");
  });
  it("Shai transfers unpurged printed marks and temporary marks without copying ability changes",()=>{
    const s=recoverySetup("owner:1344");s.engine["moveZone"](s.subject,"hand");s.subject.marks={};
    const alyt=injectCard(s.engine,HUMAN,[...s.catalog.values()].find(d=>d.name==="Alyt Neroon")!,"support");alyt.marks={};alyt.printedDelta.diplomacy=5;alyt.temporaryMarkGrants=[{id:"temporary-replace",mark:"strife",amount:1,turn:s.engine.state.turn}];
    must(chooseAction(s.engine,HUMAN,`replace:${alyt.id}:${s.subject.id}`));expect(s.engine["markTotal"](s.subject,"destiny")).toBe(2);expect(s.engine["markTotal"](s.subject,"strife")).toBe(2);expect(s.subject.printedDelta).toEqual({});expect(s.subject.temporaryMarkGrants).toHaveLength(1);
  });
  it("Lost Opportunities can remove a recovering card while leaving the action payment spent",()=>{
    const s=recoverySetup("owner:941");s.host.marks.doom=1;s.engine.state.preferences[NARN].autoDeclineOptional=false;
    const definition=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="contingency.lost-opportunities")!;
    const contingency=injectCard(s.engine,NARN,definition,"support");contingency.faceDown=true;contingency.attachedTo=s.other.ambassadorInstanceId!;
    must(useRecovery(s));expect(s.engine.state.pending?.kind).toBe("response");const option=s.engine.state.pending!.options.find(option=>option.id!=="decline")!;must(play(s.engine,NARN,option.id));
    expect(s.engine.state.instances[s.target.id].zone).toBe("removed");expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);expect(s.engine.state.instances[s.subject.id].printedDelta.military).toBe(-1);
  });
  it("a retrieval response cannot take a later entry of the selected physical card",()=>{
    const s=recoverySetup("owner:941");s.host.marks.doom=1;s.engine.state.preferences[NARN].autoDeclineOptional=false;
    const definition=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="contingency.lost-opportunities")!;
    const contingency=injectCard(s.engine,NARN,definition,"support");contingency.faceDown=true;contingency.attachedTo=s.other.ambassadorInstanceId!;
    must(useRecovery(s));const target=s.engine.state.instances[s.target.id];s.engine["moveZone"](target,"hand");s.engine["enterPlay"](target,"support",HUMAN,"returnToPlay");s.engine["removeInstance"](target,"discard");
    must(play(s.engine,NARN,"decline"));expect(s.engine.state.instances[target.id].zone).toBe("discard");expect(s.engine.state.instances[s.subject.id].printedDelta.military).toBe(-1);
  });
});
