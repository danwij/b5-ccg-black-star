import {describe,expect,it} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {getBehavior} from "@b5/card-behaviors";
import {HUMAN,NARN,cards,must,play,startAction,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {doubleCrossPending,bindAttackReveal,readyAttackCharacter,attackRevealConflict,settleAttackReveal,placeAttackReveal,probeAttackRevealType} from "./attack-reveal-fixtures";

const printed=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
const gameState=(engine:ReturnType<typeof startAction>)=>{const {receipts,...state}=engine.snapshot();return state;};

describe("attack reveal review / published-original-v1 / R1 contingency timing and printed clauses",()=>{
  it.each(["owner:657","owner:739","owner:399"])("matrix effect probe completes %s with an actual loyal character",id=>{
    const peer=OWNER_POOL.find(card=>card.name==="Jeffrey Sinclair")!;
    probeAttackRevealType(printed(id),peer,"character");
  });
  it("offers Judgement before damage and discards the attacker only after damage",()=>{
    const engine=startAction(),definition=bindAttackReveal(engine,printed("owner:739"));
    const host=readyAttackCharacter(injectCard(engine,NARN,engine["deps"].catalog.get("fixture.human.diplomat")!,"support"));
    const attacker=readyAttackCharacter(cards(engine.state,HUMAN,"fixture.human.diplomat")[0]);
    attacker.printedDelta.diplomacy=20;attacker.printedDelta.leadership=100;
    const conflictId=attackRevealConflict(engine,NARN,undefined,host);
    const contingency=placeAttackReveal(engine,NARN,definition,host);
    must(chooseAction(engine,HUMAN,`attack:${attacker.id}:${host.id}:${conflictId}`));
    for(let guard=0;guard<12 && !engine.state.pending?.options.some(option=>option.id===`reveal:${contingency.id}`);guard++){
      const pending=engine.state.pending!;if(pending.kind!=="response")break;
      must(play(engine,pending.chooserSeat,"decline"));
    }
    expect(engine.state.pending?.options.some(option=>option.id===`reveal:${contingency.id}`)).toBe(true);
    expect(engine.state.instances[host.id].normalDamage).toBe(0);
    expect(engine.state.instances[host.id].neutralized).toBe(false);
    expect(engine.state.attackHistory?.at(-1)?.completed).toBe(false);
    must(play(engine,NARN,`reveal:${contingency.id}`));
    settleAttackReveal(engine);
    expect(engine.state.instances[host.id].neutralized).toBe(true);
    expect(engine.state.instances[attacker.id].zone).toBe("discard");
    expect(engine.state.attackHistory?.at(-1)?.completed).toBe(true);
    expect(engine.state.attackHistory?.at(-1)?.damage).toBeGreaterThan(0);
  });

  it("does not offer Minister Durano a prohibited Strife Mark",()=>{
    const definition=OWNER_POOL.find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="character.minister-durano")!;
    const s=doubleCrossPending(definition);
    expect(s.engine.state.pending?.options.map(option=>option.id)).toEqual(["conspiracy","destiny"]);
    must(play(s.engine,HUMAN,"destiny"));settleAttackReveal(s.engine);
    expect(s.engine.state.instances[s.supporter.id].marks.destiny).toBe(1);
    expect(s.engine.state.instances[s.supporter.id].marks.strife??0).toBe(0);
  });

  it("keeps Judgement's accepted discard across a saved response and host departure",()=>{
    const engine=startAction(),definition=bindAttackReveal(engine,printed("owner:739"));
    const host=readyAttackCharacter(injectCard(engine,NARN,engine["deps"].catalog.get("fixture.human.diplomat")!,"support"));
    const attacker=readyAttackCharacter(cards(engine.state,HUMAN,"fixture.human.diplomat")[0]);
    attacker.printedDelta.leadership=100;
    const conflictId=attackRevealConflict(engine,NARN,undefined,host),source=placeAttackReveal(engine,NARN,definition,host);
    engine.state.preferences[NARN].autoDeclineOptional=false;
    must(chooseAction(engine,HUMAN,`attack:${attacker.id}:${host.id}:${conflictId}`));
    for(let guard=0;guard<12 && !engine.state.pending?.options.some(option=>option.id===`reveal:${source.id}`);guard++)must(play(engine,engine.state.pending!.chooserSeat,"decline"));
    must(play(engine,NARN,`reveal:${source.id}`));
    expect(engine.state.attackHistory?.at(-1)?.completed).toBe(false);
    expect(engine.state.instances[attacker.id].zone).toBe("support");
    engine.restore(engine.snapshot());engine["removeInstance"](engine.state.instances[host.id],"discard");
    settleAttackReveal(engine);
    expect(engine.state.instances[attacker.id].zone).toBe("discard");
    expect(engine.state.instances[host.id].zone).toBe("discard");
  });

  it("preserves Sinclair Reborn's first-new-mark bonus through the shared grant",()=>{
    const definition=OWNER_POOL.find(card=>getBehavior(card.behaviorRefsByRuleset["published-original-v1"])?.character?.firstNewMarkExtra===1)!;
    const s=doubleCrossPending(definition);
    must(play(s.engine,HUMAN,"conspiracy"));settleAttackReveal(s.engine);
    expect(s.engine.state.instances[s.supporter.id].marks.conspiracy).toBe(2);
  });

  it("rechecks mark acquisition when the deferred mark is actually granted",()=>{
    const definition=OWNER_POOL.find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="character.minister-durano")!;
    const s=doubleCrossPending(definition,card=>{card.suppressed=true;});
    s.engine.state.preferences[NARN].autoDeclineOptional=false;
    expect(s.engine.state.pending?.options.some(option=>option.id==="strife")).toBe(true);
    must(play(s.engine,HUMAN,"strife"));
    expect(s.engine.state.pending?.kind).toBe("response");
    s.engine.state.instances[s.supporter.id].suppressed=false;
    settleAttackReveal(s.engine);
    expect(s.engine.state.instances[s.supporter.id].marks.strife??0).toBe(0);
  });

  it("binds How Dare You's saved private hand choice to its original attack",()=>{
    const engine=startAction(),definition=bindAttackReveal(engine,printed("owner:657"));
    const host=readyAttackCharacter(cards(engine.state,HUMAN,"fixture.human.diplomat")[0]);host.marks.destiny=1;
    const attacker=readyAttackCharacter(cards(engine.state,NARN,"fixture.narn.diplomat")[0]);
    injectCard(engine,NARN,engine["deps"].catalog.get("fixture.event.gain-one")!,"hand");
    const conflictId=attackRevealConflict(engine,NARN,undefined,host),source=placeAttackReveal(engine,HUMAN,definition,host);
    must(chooseAction(engine,NARN,`attack:${attacker.id}:${host.id}:${conflictId}`));settleAttackReveal(engine,source.id);
    expect(engine.state.pending?.resume.flow).toBe("attack-hand-discard");
    engine.restore(engine.snapshot());engine.state.attackContext!.historyId="another-attack";
    const before=gameState(engine),pending=engine.state.pending!;
    expect(play(engine,NARN,pending.options[0].id).ok).toBe(false);
    expect(gameState(engine)).toEqual(before);
  });

  it.each(["target-entry","target-leaves","attacker-leaves","different-attack"])("rejects a saved mark choice after %s",change=>{
    const s=doubleCrossPending();s.engine.restore(s.engine.snapshot());
    if(change==="target-entry")s.engine.state.instances[s.target.id].entryGeneration++;
    if(change==="target-leaves")s.engine["moveZone"](s.engine.state.instances[s.target.id],"discard");
    if(change==="attacker-leaves")s.engine["moveZone"](s.engine.state.instances[s.supporter.id],"discard");
    if(change==="different-attack")s.engine.state.attackContext!.historyId="a-different-attack";
    const before=gameState(s.engine);
    expect(play(s.engine,HUMAN,"destiny").ok).toBe(false);
    expect(gameState(s.engine)).toEqual(before);
  });

  it.each(["current","opposed","prior-turn","new-entry"])("uses native support history after withdrawal: %s",mode=>{
    const engine=startAction(),definition=bindAttackReveal(engine,printed("owner:399"));
    const supporter=readyAttackCharacter(cards(engine.state,HUMAN,"fixture.human.diplomat")[0]);
    const attacker=readyAttackCharacter(cards(engine.state,HUMAN,"fixture.human.ambassador")[0]);
    const target=readyAttackCharacter(cards(engine.state,NARN,"fixture.narn.diplomat")[0]);
    attacker.printedDelta.leadership=100;target.printedDelta.leadership=100;
    const conflictId=attackRevealConflict(engine,NARN,undefined,target);
    must(chooseAction(engine,HUMAN,`${mode==="opposed"?"oppose":"support"}:${supporter.id}:${conflictId}`));
    if(mode==="prior-turn")engine.state.participationHistory!.find(entry=>entry.sourceId===supporter.id)!.turn--;
    if(mode==="new-entry")supporter.entryGeneration++;
    const conflict=engine.state.conflicts.find(entry=>entry.id===conflictId)!;
    conflict.commitments=conflict.commitments.filter(entry=>entry.instanceId!==supporter.id);
    const contingency=placeAttackReveal(engine,HUMAN,definition,attacker);
    must(chooseAction(engine,HUMAN,`attack:${attacker.id}:${target.id}:${conflictId}`));
    for(let guard=0;guard<12 && !engine.state.pending?.options.some(option=>option.id===`reveal:${contingency.id}`);guard++){
      const pending=engine.state.pending!;if(pending.kind!=="response")break;
      must(play(engine,pending.chooserSeat,"decline"));
    }
    expect(engine.state.pending?.options.some(option=>option.id===`reveal:${contingency.id}`)).toBe(mode==="current");
    if(mode==="current"){
      must(play(engine,HUMAN,`reveal:${contingency.id}`));
      must(play(engine,HUMAN,"destiny"));settleAttackReveal(engine);
      expect(engine.state.instances[attacker.id].marks.destiny).toBe(1);
    }
  });
});
