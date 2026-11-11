import {describe,expect,it} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {vorlonLegacyTable,probeVorlonLegacyType,finishWarning} from "./vorlon-legacy-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";

const printed=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
function gameSnapshot(s:ReturnType<typeof vorlonLegacyTable>){
  const {receipts,...state}=s.engine.snapshot();return state;
}

describe("owner:1673 / published-original-v1 / R2:p137:e11-e12 substitution boundaries",()=>{
  it.each(["owner:426","owner:1393","owner:1518","owner:131","owner:1354","owner:1674","owner:1489","owner:1687"])("matrix native interaction with %s",id=>{
    const peer=printed(id);probeVorlonLegacyType(printed("owner:1673"),peer,peer.primaryType);
  });

  it.each([false,true])("preserves Shadow Assault opposition on native reveal, Dark Legacy=%s",legacy=>{
    const s=vorlonLegacyTable();s.caster.marks={shadow:8};
    if(legacy){const grant=injectCard(s.engine,HUMAN,printed("owner:311"),"support");grant.enhancedFactionSeat=HUMAN;}
    const definition=OWNER_POOL.find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="conflict.shadow-assault")!;
    const peer=injectCard(s.engine,HUMAN,definition,"hand");
    const target=injectCard(s.engine,NARN,OWNER_POOL.find(card=>card.primaryType==="location"&&card.printedRace==="Narn")!,"support");
    s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
    factionOf(s.engine,HUMAN).conflictDeclared=false;s.engine["promptConflict"]();
    must(play(s.engine,HUMAN,`declare:${peer.id}`));
    if(legacy)must(play(s.engine,HUMAN,"marks"));
    if(s.engine.state.pending?.options.some(option=>option.id===`loc-target:${target.id}`))must(play(s.engine,HUMAN,`loc-target:${target.id}`));
    const conflict=s.engine.state.conflicts.find(entry=>entry.cardInstanceId===peer.id)!;
    s.engine["determineDeclarationConflict"](conflict);
    expect(conflict.automaticOpposition).toBe(legacy?8:2);
    expect(s.engine.state.shadowInfluence).toBe(2);
  });

  it("preserves Shadow Symbiont's target-faction mark quote through reveal",()=>{
    const s=vorlonLegacyTable();s.caster.marks={};
    const ambassador=s.engine.state.instances[factionOf(s.engine,NARN).ambassadorInstanceId!];ambassador.marks.vorlon=2;
    const definition=OWNER_POOL.find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="conflict.shadow-symbiont")!;
    const peer=injectCard(s.engine,HUMAN,definition,"hand");
    s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
    factionOf(s.engine,HUMAN).conflictDeclared=false;s.engine["promptConflict"]();
    must(play(s.engine,HUMAN,`declare:${peer.id}`));
    if(s.engine.state.pending?.options.some(option=>option.id===`char-target:${s.target.id}`))must(play(s.engine,HUMAN,`char-target:${s.target.id}`));
    const conflict=s.engine.state.conflicts.find(entry=>entry.cardInstanceId===peer.id)!;
    expect(conflict.targetCardId).toBe(s.target.id);
    s.engine["determineDeclarationConflict"](conflict);
    expect(conflict.automaticOpposition).toBe(8);
  });
  it("offers a native Stasis sponsorship using ten faction marks when the actual pool is two",()=>{
    const s=vorlonLegacyTable();s.caster.marks.vorlon=10;s.sponsor.rotated=false;
    const stasis=injectCard(s.engine,HUMAN,printed("owner:1393"),"hand");
    expect(s.engine["canSponsor"](s.seat,stasis)).toBe(true);
    must(chooseAction(s.engine,HUMAN,`sponsor:${stasis.id}`));
    expect(s.engine.state.pending?.resume.side).toBe("vorlon");
    s.engine.restore(s.engine.snapshot());
    must(play(s.engine,HUMAN,"marks"));
    while(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));
    expect(s.engine.state.instances[stasis.id].zone).toBe("support");
    expect(s.engine.state.vorlonInfluence).toBe(2);
    expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(true);
    expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(11);
    expect(s.engine.state.instances[s.caster.id].marks.vorlon).toBe(10);
  });

  it("revalidates the Stasis minimum against the selected lower mark value before payment",()=>{
    const s=vorlonLegacyTable();s.caster.marks.vorlon=2;s.sponsor.rotated=false;s.engine.state.vorlonInfluence=12;
    const stasis=injectCard(s.engine,HUMAN,printed("owner:1393"),"hand");
    must(chooseAction(s.engine,HUMAN,`sponsor:${stasis.id}`));
    expect(s.engine.state.pending?.resume.side).toBe("vorlon");
    const before=gameSnapshot(s);
    expect(play(s.engine,HUMAN,"marks").ok).toBe(false);
    expect(gameSnapshot(s)).toEqual(before);
    must(play(s.engine,HUMAN,"global"));
    while(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));
    expect(s.engine.state.instances[stasis.id].zone).toBe("support");
    expect(s.engine.state.vorlonInfluence).toBe(12);
    expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(11);
  });

  it("uses the selected Vorlon value for Their Own Destiny without changing the actual pools",()=>{
    const s=vorlonLegacyTable();s.caster.marks.vorlon=2;
    s.engine.state.vorlonInfluence=9;s.engine.state.shadowInfluence=9;s.engine.state.babylon5Influence=5;
    const event=injectCard(s.engine,HUMAN,printed("owner:1518"),"hand");
    must(chooseAction(s.engine,HUMAN,`play:${event.id}`));
    must(play(s.engine,HUMAN,"marks"));
    expect(s.engine.state.instances[event.id].zone).toBe("discard");
    expect(s.engine.state.turnRules?.some(rule=>rule.kind==="ban-vorlon-plays")).toBe(true);
    expect(s.engine.state.turnRules?.some(rule=>rule.kind==="ban-shadow-plays")).toBe(false);
    expect(s.engine.state.vorlonInfluence).toBe(9);
    expect(s.engine.state.shadowInfluence).toBe(9);
  });

  it.each(["generation","faceDown","blank","departure"])("rejects a changed granting enhancement answering an earlier saved choice: %s",change=>{
    const s=vorlonLegacyTable();
    must(chooseAction(s.engine,HUMAN,`play:${s.warning.id}`));
    s.engine.restore(s.engine.snapshot());
    const grant=s.engine.state.instances[s.subject.id];
    if(change==="generation")grant.entryGeneration++;
    if(change==="faceDown")grant.faceDown=true;
    if(change==="blank")grant.suppressed=true;
    if(change==="departure")s.engine["moveZone"](grant,"discard");
    const before=gameSnapshot(s);
    expect(play(s.engine,HUMAN,"marks").ok).toBe(false);
    expect(gameSnapshot(s)).toEqual(before);
  });

  it.each([false,true])("revalidates the first grant across chained Shadow and Vorlon choices, changed=%s",changed=>{
    const s=vorlonLegacyTable();s.caster.marks.vorlon=2;
    const shadow=injectCard(s.engine,HUMAN,printed("owner:311"),"support");shadow.enhancedFactionSeat=HUMAN;
    const event=injectCard(s.engine,HUMAN,printed("owner:1518"),"hand");
    s.engine.state.shadowInfluence=9;s.engine.state.vorlonInfluence=9;s.engine.state.babylon5Influence=5;
    must(chooseAction(s.engine,HUMAN,`play:${event.id}`));
    expect(s.engine.state.pending?.resume.side).toBe("shadow");
    must(play(s.engine,HUMAN,"marks"));
    expect(s.engine.state.pending?.resume.side).toBe("vorlon");
    s.engine.restore(s.engine.snapshot());if(changed)s.engine.state.instances[shadow.id].entryGeneration++;
    expect(play(s.engine,HUMAN,"marks").ok).toBe(!changed);
    expect(s.engine.state.instances[event.id].zone).toBe(changed?"hand":"discard");
    if(!changed){
      expect(s.engine.state.turnRules?.filter(rule=>["ban-shadow-plays","ban-vorlon-plays"].includes(rule.kind))).toHaveLength(2);
      expect(s.engine.state.shadowInfluence).toBe(9);expect(s.engine.state.vorlonInfluence).toBe(9);
    }
  });

  it("offers a fresh value when the same Early Warning returns to hand and is played again",()=>{
    const s=vorlonLegacyTable();finishWarning(s,"marks");
    const warning=s.engine.state.instances[s.warning.id];s.engine["moveZone"](warning,"hand");warning.faceDown=true;
    const caster=s.engine.state.instances[s.caster.id];caster.rotated=false;caster.marks.vorlon=2;s.engine.state.vorlonInfluence=5;
    finishWarning(s,"marks");
    expect(s.engine.state.conflicts[0].strengthAdjustments?.map(entry=>entry.amount)).toEqual([8,2]);
    expect(s.engine.state.vorlonInfluence).toBe(6);
    expect(s.engine.state.instances[warning.id].vorlonPlay).toBeUndefined();
  });
});
