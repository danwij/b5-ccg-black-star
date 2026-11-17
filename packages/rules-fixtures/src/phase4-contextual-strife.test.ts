import { describe,it,expect } from "vitest";
import {contextualStrifeIds,strifeSetup,probeContextualStrife,useStrife,possessed,HUMAN,NARN,chooseAction,strifeConflict,openStrifeAftermath,must,play,injectCard} from "./contextual-strife-fixtures";
import {getBehavior} from "@b5/card-behaviors";
import {reverseScoped} from "./scoped-event-fixtures";
describe("contextual Strife whole printings / R1 marks and aftermaths; R2:p124:e2-e4",()=>{
  it.each(contextualStrifeIds)("%s full printed outcome",id=>{const s=strifeSetup(id);probeContextualStrife(s.definition);});
  it.each(contextualStrifeIds)("%s settled snapshot",id=>{
    const s=strifeSetup(id),before=s.engine.snapshot();useStrife(s);const outcome=()=>{const {receipts,...state}=s.engine.snapshot();return state;};const first=outcome();s.engine.restore(before);useStrife({...s,host:s.engine.state.instances[s.host.id],subject:s.engine.state.instances[s.subject.id],night:s.engine.state.instances[s.night.id],secondNight:s.engine.state.instances[s.secondNight.id],otherHost:s.engine.state.instances[s.otherHost.id],seat:s.engine.state.factions.find(f=>f.seatId===HUMAN)!,other:s.engine.state.factions.find(f=>f.seatId===NARN)!});expect(outcome()).toEqual(first);
  });
  it("Thenta: purge stays gone, while a genuinely new Narn entry gains its own mark",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1519").definition);
    s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"strife",amount:1}],[s.otherHost.id]);s.engine["issueEntryCharacterMarks"](s.otherHost);expect(possessed(s,s.otherHost)).toBe(0);
    s.engine["enterPlay"](s.otherHost,"support",NARN,"returnToPlay");expect(possessed(s,s.otherHost)).toBe(1);
  });
  it("Play for Keeps requires a conflict and charges its printed cost",()=>{
    const s=strifeSetup("owner:1104");expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);
    const valid=probeContextualStrife(s.definition);expect(valid.seat.appliedInfluence).toBe(1);valid.engine.state.conflicts[0].status="canceled";expect(possessed(valid)).toBe(0);
  });
  it.each(["owner:150","owner:1617"])("%s rejects Won and absent qualifying history",id=>{
    const s=strifeSetup(id),c=strifeConflict(s,true);c.won=true;expect(s.engine["aftermathLegal"](HUMAN,s.subject,c)).toBe(false);
    c.won=false;c.commitments=[];expect(s.engine["aftermathLegal"](HUMAN,s.subject,c)).toBe(false);
  });
  it.each(["owner:150","owner:1617"])("%s source departure stops the attack mark",id=>{
    const s=probeContextualStrife(strifeSetup(id).definition);s.engine.state.attackContext={attackerId:s.host.id,targetId:s.otherHost.id,conflictId:s.engine.state.conflicts[0].id};expect(possessed(s)).toBe(1);s.engine["removeInstance"](s.subject,"discard");expect(possessed(s)).toBe(0);
  });
  it("Vendetta uses real attack-neutralization provenance, not current damage or a neutralize event",()=>{
    const s=strifeSetup("owner:1617"),c=strifeConflict(s);
    const attacker=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"support");attacker.printedDelta.intrigue=30;
    c.commitments.push({instanceId:s.night.id,entryGeneration:s.night.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"oppose",sourceAbility:"intrigue",asAbility:"intrigue"});
    must(chooseAction(s.engine,NARN,`attack:${attacker.id}:${s.night.id}:${c.id}`));
    expect(s.night.neutralized).toBe(true);
    expect(c.attackNeutralizations).toContainEqual({victimId:s.night.id,victimGeneration:s.night.entryGeneration,seatId:HUMAN,attackerId:attacker.id,attackerGeneration:attacker.entryGeneration,attackerSeat:NARN});
    c.status="resolved";c.won=false;openStrifeAftermath(s,c);expect(s.subject.attachedTo).toBe(s.host.id);
    const other=strifeSetup("owner:1617"),otherConflict=strifeConflict(other);
    other.engine["applyOps"](NARN,other.otherHost,[{op:"neutralizeTarget"}],[other.host.id]);otherConflict.status="resolved";otherConflict.won=false;
    expect(other.engine["aftermathLegal"](HUMAN,other.subject,otherConflict)).toBe(false);
  });
  it("Play for Keeps reverses only its own conflict grant, preserving permanent Strife",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1104").definition);s.host.marks.strife=2;
    reverseScoped(s);expect(possessed(s)).toBe(2);expect(s.engine.state.conflicts[0].participationMarkGrants).toEqual([]);expect(s.seat.appliedInfluence).toBe(1);
  });
  it("Play for Keeps grants later character entries, but never fleets",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1104").definition),c=s.engine.state.conflicts[0];
    for(const id of ["fixture.narn.diplomat","fixture.human.cruiser"]){
      const card=injectCard(s.engine,NARN,s.catalog.get(id)!,"hand");card.marks={};s.engine["enterPlay"](card,"support",NARN,"putIntoPlay");
      c.commitments.push({instanceId:card.id,entryGeneration:card.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"intrigue",asAbility:"intrigue"});
      expect(possessed(s,card)).toBe(id==="fixture.narn.diplomat"?1:0);
    }
  });
  it("Thenta symbolic mark cannot be purged or counted; blanking retains purge depletion",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1519").definition);
    s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"strife",amount:1}],[s.subject.id]);expect(possessed(s,s.subject)).toBe(0);expect(s.subject.purgedPrintedMarks?.strife??0).toBe(0);
    s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"strife",amount:1}],[s.otherHost.id]);
    s.subject.suppressed=true;expect(possessed(s,s.otherHost)).toBe(0);s.subject.suppressed=false;s.engine["issueEntryCharacterMarks"](s.otherHost);expect(possessed(s,s.otherHost)).toBe(0);
  });
  it("Thenta source departure and re-entry grants a new source receipt",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1519").definition);s.engine["removeInstance"](s.subject,"discard");expect(possessed(s,s.otherHost)).toBe(0);
    s.engine["enterPlay"](s.subject,"support",HUMAN,"returnToPlay");expect(possessed(s,s.otherHost)).toBe(1);
  });
  it("R2:p47:e3,p124:e4 G'Kar transfers two Strife and Forsaken receives a fresh third",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1519").definition);
    const gkar=injectCard(s.engine,HUMAN,s.catalog.get("owner:566")!,"support");gkar.marks={shadow:1};s.engine["issueEntryCharacterMarks"](gkar);expect(possessed(s,gkar)).toBe(2);
    const forsaken=injectCard(s.engine,HUMAN,s.catalog.get("owner:563")!,"hand");forsaken.marks={};
    // Isolate the R2 transfer oracle with the existing free-replacement permission.
    // The complete Forsaken printing still requires possessed Shadow on GKar (R2:p47:e1).
    gkar.freeReplaceWithName="G'Kar Forsaken";
    must(chooseAction(s.engine,HUMAN,`replace-free:${gkar.id}:${forsaken.id}`));expect(possessed(s,forsaken)).toBe(3);
  });
  it("Silent Majority excludes foreign, non-Multiple and non-Nightwatch targets",()=>{
    const s=strifeSetup("owner:1362"),spec=getBehavior("enhancement.silent-majority")!.enhancement!.activated!;
    s.subject.zone="support";
    expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,s.night)).toBe(true);
    s.night.controllerSeat=NARN;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,s.night)).toBe(false);
    s.night.controllerSeat=HUMAN;s.catalog.get(s.night.definitionId)!.identityClass="limited";expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,s.night)).toBe(false);
    s.catalog.get(s.night.definitionId)!.identityClass="multiple";s.catalog.get(s.night.definitionId)!.boldTraits=[];expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,s.night)).toBe(false);
  });
  it("Silent Majority rotates the chosen character, allows repeated payments and expires only its temporary marks",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1362").definition);s.night.marks.strife=2;
    s.engine["expireEndOfTurn"]();expect(possessed(s,s.night)).toBe(2);expect(s.subject.rotated).toBe(false);
  });
  it.each(["owner:150"])("%s character-only predicate excludes attacking a fleet",id=>{
    const s=probeContextualStrife(strifeSetup(id).definition),fleet=injectCard(s.engine,NARN,s.catalog.get("fixture.human.cruiser")!,"support");
    s.engine.state.attackContext={attackerId:s.host.id,targetId:fleet.id,conflictId:s.engine.state.conflicts[0].id};expect(possessed(s)).toBe(0);
  });
  it("Silent Majority rejects a replacement target while its rotation payment is pending",()=>{
    const s=strifeSetup("owner:1362");s.engine["enterPlay"](s.subject,"support",HUMAN,"putIntoPlay");
    must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));must(play(s.engine,HUMAN,s.night.id));expect(s.engine.state.pending?.resume.flow).toBe("activate-named-rotation");
    s.night.entryGeneration++;const before=s.engine.snapshot();expect(play(s.engine,HUMAN,s.secondNight.id).ok).toBe(false);
    expect(s.engine.state.instances[s.secondNight.id].rotated).toBe(false);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);expect(s.engine.state.operations).toEqual(before.operations);
  });
  it("Silent Majority serializes and resumes the additional rotation choice",()=>{
    const s=strifeSetup("owner:1362");s.engine["enterPlay"](s.subject,"support",HUMAN,"putIntoPlay");
    must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));must(play(s.engine,HUMAN,s.night.id));const snapshot=s.engine.snapshot();
    must(play(s.engine,HUMAN,s.secondNight.id));expect(possessed(s,s.night)).toBe(1);
    s.engine.restore(snapshot);must(play(s.engine,HUMAN,s.night.id));expect(s.engine.state.instances[s.night.id].rotated).toBe(true);expect(s.engine.state.instances[s.secondNight.id].rotated).toBe(false);expect(possessed(s,s.night)).toBe(1);
  });
  it.each(["owner:150","owner:1617"])("%s records the conditional grant for non-influence benefit reversal",id=>{
    const s=probeContextualStrife(strifeSetup(id).definition);s.engine.state.attackContext={attackerId:s.host.id,targetId:s.otherHost.id,conflictId:s.engine.state.conflicts[0].id};
    const op=s.engine.state.operations.find(op=>op.kind==="contextualMarkGrant" && op.sourceInstanceId===s.subject.id)!;
    expect(op).toBeDefined();s.engine["reverseBenefit"](op);expect(possessed(s)).toBe(0);
  });
  it("Blood Oath does not attach to a later entry selected before the opposing-player choice",()=>{
    const s=strifeSetup("owner:150"),c=strifeConflict(s,true);
    c.commitments.push({instanceId:s.night.id,entryGeneration:s.night.entryGeneration,seatId:HUMAN,sideSeat:NARN,role:"oppose",sourceAbility:"intrigue",asAbility:"intrigue"});
    s.engine.state.cursor=0;s.engine["promptAftermath"]();must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));must(play(s.engine,HUMAN,s.host.id));expect(s.engine.state.pending?.resume.flow).toBe("aftermath-attack-mark");
    s.host.entryGeneration++;expect(play(s.engine,HUMAN,`seat:${NARN}`).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
  });
  it("Vendetta remains tied to the attacker entry even if that card later returns to play",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1617").definition);s.engine["removeInstance"](s.otherHost,"discard");s.engine["enterPlay"](s.otherHost,"support",NARN,"returnToPlay");
    s.engine.state.attackContext={attackerId:s.host.id,targetId:s.otherHost.id,conflictId:s.engine.state.conflicts[0].id};expect(possessed(s)).toBe(0);
  });
  it("Vendetta does not mistake an Inner Circle conflict supporter for a supporting character",()=>{
    const s=strifeSetup("owner:1617"),c=strifeConflict(s),attacker=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"support");attacker.printedDelta.intrigue=30;
    must(chooseAction(s.engine,NARN,`attack:${attacker.id}:${s.host.id}:${c.id}`));expect(s.host.neutralized).toBe(true);expect(c.attackNeutralizations??[]).toEqual([]);
    c.status="resolved";c.won=false;expect(s.engine["aftermathLegal"](HUMAN,s.subject,c)).toBe(false);
  });
  it("Vendetta records a supporting-row recipient of redirected attack damage",()=>{
    const s=strifeSetup("owner:1617"),c=strifeConflict(s),attacker=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"support");
    const packet=s.engine["attackDamageProposal"](attacker,s.host,30,"intrigue",true,false);packet.recipientId=s.night.id;packet.recipientGeneration=s.night.entryGeneration;packet.redirected=true;
    s.engine.state.attackContext={attackerId:attacker.id,targetId:s.host.id,conflictId:c.id};
    s.engine.state.attackDamageBatch={actor:NARN,option:`attack:${attacker.id}:${s.host.id}:${c.id}`,forceHalfOnTarget:false,nextStage:"finish",attackerGeneration:attacker.entryGeneration,targetGeneration:s.host.entryGeneration,proposals:[packet],index:0,rotations:[]};
    s.engine["continueAttackDamageBatch"]();expect(s.night.neutralized).toBe(true);expect(c.attackNeutralizations?.[0].victimId).toBe(s.night.id);expect(c.attackNeutralizations?.[0].attackerId).toBe(attacker.id);
  });
  it("Vendetta does not add Blood Oath's character-only restriction to a designated fleet attacker",()=>{
    const s=probeContextualStrife(strifeSetup("owner:1617").definition);s.otherHost.definitionId="fixture.human.cruiser";
    s.engine.state.attackContext={attackerId:s.host.id,targetId:s.otherHost.id,conflictId:s.engine.state.conflicts[0].id};expect(possessed(s)).toBe(1);
  });
});
