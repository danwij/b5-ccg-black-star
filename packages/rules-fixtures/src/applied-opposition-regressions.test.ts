import { describe, it, expect } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { capturePublicState } from "../../engine-kernel/src/public-state-reconstruction";
import { oppositionTable, person, openedConflict, playAntiPsi, useAntiPsi, useBrakiri, playSolo, isolate, live } from "./applied-opposition-fixtures";

function interfere(engine: ReturnType<typeof oppositionTable>, targetId: string) {
  const event = injectCard(engine, NARN, engine["deps"].catalog.get("owner:701")!, "hand");
  must(chooseAction(engine, NARN, `play:${event.id}`));
  for (let i=0;i<5 && engine.state.pending && engine.state.pending.resume.flow !== "action";i++) {
    const p=engine.state.pending;
    must(play(engine,p.chooserSeat,p.resume.flow === "ready-action-cost" ? "pay" : targetId));
  }
  expect(live(engine,targetId).rotated).toBe(false);
  return event.id;
}

// Published-original-v1: owner:166/80/1375 printed text, Interference (owner:701),
// and implementation spec §8.8: reverse applied operations, preserving later actions.
describe("applied opposition regression interactions", () => {
  it("does not invent Intrigue permission on an ordinary Psi conflict", () => {
    const e=oppositionTable();
    const priest=injectCard(e,HUMAN,e["deps"].catalog.get("owner:166")!,"support");
    priest.faceDown=false;
    const discarded=injectCard(e,HUMAN,e["deps"].catalog.get("owner:1557")!,"hand");
    openedConflict(e,{id:"ordinary-psi",type:"psi",behaviorId:"conflict.psi"});
    expect(chooseAction(e,HUMAN,`activate:${priest.id}`).ok).toBe(false);
    expect(live(e,discarded.id).zone).toBe("hand");
    expect(live(e,priest.id).rotated).toBe(false);
  });

  it("restores Brakiri's ability and side choices with the printed rating", () => {
    const e=oppositionTable();
    const priest=injectCard(e,HUMAN,e["deps"].catalog.get("owner:166")!,"support");
    priest.faceDown=false;
    const discarded=person(e,HUMAN,"Non-Aligned",{diplomacy:3,intrigue:5},"hand");
    const c=openedConflict(e,{id:"brakiri-restored",alternateOppositionAbilities:["intrigue"]});
    must(chooseAction(e,HUMAN,`activate:${priest.id}`));
    expect(e.state.pending?.resume.flow).toBe("brakiri-ability");
    e.restore(e.snapshot());
    expect(e.state.pending!.options.map(option=>option.id)).toEqual(["diplomacy","intrigue"]);
    must(play(e,HUMAN,"intrigue"));
    expect(e.state.pending?.resume.flow).toBe("brakiri-role");
    e.restore(e.snapshot());
    must(play(e,HUMAN,"oppose"));
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(5);
    expect(live(e,discarded.id).zone).toBe("discard");
    expect(e.state.conflicts.find(x=>x.id===c.id)!.strengthAdjustments![0].cardActionId).toBe(e.state.sourceActions!.at(-1)!.id);
  });

  it("keeps separate Anti-Psi grants reversible after snapshot restore", () => {
    const e=oppositionTable();
    const c=openedConflict(e,{id:"two-grants",type:"psi",behaviorId:"conflict.psi"});
    const first=playAntiPsi(e,c), second=playAntiPsi(e,c);
    const firstPlay=e.state.eventPlays.find(x=>x.sourceInstanceId===first.id)!;
    const secondPlay=e.state.eventPlays.find(x=>x.sourceInstanceId===second.id)!;
    for(const grant of [firstPlay,secondPlay]) {
      const character=person(e,HUMAN,"Human",{diplomacy:1},"support");
      isolate(e,character);
      must(chooseAction(e,HUMAN,"anti-psi"));
      expect(e.state.pending?.resume.flow).toBe("anti-psi");
      e.restore(e.snapshot());
      must(play(e,HUMAN,e.state.pending!.options.find(x=>x.id.endsWith(`:${grant.id}`))!.id));
    }
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(4);
    e.restore(e.snapshot());
    e["reverseEventPlay"](NARN,firstPlay.id);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(2);
    e["reverseEventPlay"](NARN,secondPlay.id);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(0);
    expect(factionOf(e,HUMAN).appliedInfluence).toBe(0);
  });

  it.each(["hand-key","entry-generation"] as const)("Solo Flight preserves a later %s", changed => {
    const e=oppositionTable();
    const character=person(e,HUMAN,"Human",{diplomacy:4},"support");
    const spare=person(e,HUMAN,"Human",{diplomacy:1},"hand");
    const c=openedConflict(e,{id:"solo-new-entry"});
    const event=playSolo(e,character,c,"diplomacy",spare.id);
    const record=e.state.eventPlays.find(x=>x.sourceInstanceId===event.id)!;
    if(changed==="hand-key") live(e,event.id).secretKey="a-later-return-to-hand";
    else live(e,event.id).entryGeneration++;
    e.restore(e.snapshot());
    e["reverseEventPlay"](NARN,record.id);
    expect(live(e,event.id).zone).toBe("hand");
    expect(live(e,spare.id).zone).toBe("hand");
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(0);
  });

  it("Brakiri Priest permits Trakis's Intrigue to oppose Exposed", () => {
    const e=oppositionTable();
    const priest=injectCard(e,HUMAN,e["deps"].catalog.get("owner:166")!,"support"); priest.faceDown=false;
    const discarded=injectCard(e,HUMAN,e["deps"].catalog.get("owner:1557")!,"hand");
    const c=openedConflict(e,{id:"exposed",type:"psi",behaviorId:"conflict.exposed",alternateOppositionAbilities:["diplomacy","intrigue"]});
    useBrakiri(e,priest,discarded,c,"oppose","intrigue");
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(2);
    expect(live(e,discarded.id).zone).toBe("discard");
    expect(live(e,priest.id).rotated).toBe(true);
    expect(e.state.conflicts.find(x=>x.id===c.id)!.commitments).toEqual([]);
  });
  it("Interference cancels Brakiri Priest's applied strength", () => {
    const e=oppositionTable();
    const priest=injectCard(e,HUMAN,e["deps"].catalog.get("owner:166")!,"support"); priest.faceDown=false;
    const discarded=person(e,HUMAN,"Non-Aligned",{diplomacy:4},"hand");
    const c=openedConflict(e,{id:"priest-cancel"});
    useBrakiri(e,priest,discarded,c,"oppose");
    const eventId=interfere(e,priest.id);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(0);
    expect(live(e,discarded.id).zone).toBe("discard");
    e.restore(e.snapshot());
    // Reversing Interference restores the canceled action without replaying its cost.
    e["reverseEventPlay"](HUMAN,e.state.eventPlays.find(x=>x.sourceInstanceId===eventId)!.id);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(4);
    expect(live(e,priest.id).rotated).toBe(true);
  });
  it("Interference cancels Anti-Psi Training's rotation strength", () => {
    const e=oppositionTable();
    const character=person(e,HUMAN,"Human",{diplomacy:4},"support");
    const c=openedConflict(e,{id:"anti-cancel",type:"psi",behaviorId:"conflict.psi"});
    playAntiPsi(e,c); useAntiPsi(e,character,c);
    const eventId=interfere(e,character.id);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(0);
    e.restore(e.snapshot());
    e["reverseEventPlay"](HUMAN,e.state.eventPlays.find(x=>x.sourceInstanceId===eventId)!.id);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(2);
  });
  it("Interference prevents repeating the canceled Anti-Psi action", () => {
    const e=oppositionTable();
    const character=person(e,HUMAN,"Human",{diplomacy:4},"support");
    const c=openedConflict(e,{id:"anti-ban",type:"psi",behaviorId:"conflict.psi"});
    playAntiPsi(e,c); useAntiPsi(e,character,c);
    interfere(e,character.id);
    expect(e.state.actionBans?.some(b=>b.sourceId===character.id && b.key.startsWith("anti-psi:"))).toBe(true);
    e.restore(e.snapshot());
    const paid=factionOf(e,HUMAN).appliedInfluence;
    const actions=e.state.sourceActions!.length;
    expect(chooseAction(e,HUMAN,"anti-psi").ok).toBe(false);
    expect(live(e,character.id).rotated).toBe(false);
    expect(factionOf(e,HUMAN).appliedInfluence).toBe(paid);
    expect(e.state.sourceActions).toHaveLength(actions);
    const other=person(e,HUMAN,"Human",{diplomacy:1},"support");
    useAntiPsi(e,other,c);
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(2);
  });
  it("reversing an old Solo Flight does not remove its later return to hand", () => {
    const e=oppositionTable();
    const first=person(e,HUMAN,"Human",{diplomacy:4},"support");
    const second=person(e,HUMAN,"Human",{diplomacy:3},"support");
    const a=person(e,HUMAN,"Human",{diplomacy:1},"hand");
    const b=person(e,HUMAN,"Human",{diplomacy:1},"hand");
    const c=openedConflict(e,{id:"repeated-solo"});
    const event=playSolo(e,first,c,"diplomacy",a.id);
    const old=e.state.eventPlays.find(x=>x.sourceInstanceId===event.id)!.id;
    live(e,second.id).rotated=false; isolate(e,live(e,second.id));
    must(chooseAction(e,HUMAN,`play:${event.id}`));
    for(let i=0;i<5 && e.state.pending && e.state.pending.resume.flow!=="action";i++){
      const p=e.state.pending;
      must(play(e,HUMAN,p.resume.flow==="event-rotation-cost"?second.id:p.resume.flow==="solo-flight-ability"?"diplomacy":p.resume.flow==="solo-flight-recycle"?b.id:c.id));
    }
    expect(e.state.eventPlays.filter(x=>x.sourceInstanceId===event.id)).toHaveLength(2);
    expect(live(e,event.id).zone).toBe("hand");
    const latest=e.state.eventPlays.filter(x=>x.sourceInstanceId===event.id).at(-1)!;
    expect(latest.recycledHandKey).toBe(live(e,event.id).secretKey);
    const publicState=capturePublicState(e,NARN,e["deps"].catalog);
    expect(JSON.stringify(publicState)).not.toContain("recycledHandKey");
    expect(JSON.stringify(publicState)).not.toContain(latest.recycledHandKey);
    e.restore(e.snapshot());
    e["reverseEventPlay"](NARN,old);
    expect(live(e,event.id).zone).toBe("hand");
    expect(live(e,a.id).zone).toBe("hand");
    expect(live(e,b.id).zone).toBe("discard");
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(3);
    e["reverseEventPlay"](NARN,latest.id);
    expect(live(e,event.id).zone).toBe("discard");
    expect(live(e,b.id).zone).toBe("hand");
    expect(e["conflictStrength"](e.state.conflicts.find(x=>x.id===c.id)!).opposition).toBe(0);
  });
});
