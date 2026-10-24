import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {ownerFaceFromPublic} from "./public-card-face";
import {strifeSetup,strifeConflict,HUMAN,NARN,must,possessed} from "../../../packages/rules-fixtures/src/contextual-strife-fixtures";
function sessionFor(s:ReturnType<typeof strifeSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("contextual Strife semantic choices",()=>{
  it("Silent Majority exposes the recipient and two real Nightwatch rotation costs",async()=>{
    const s=strifeSetup("owner:1362");s.engine["enterPlay"](s.subject,"support",HUMAN,"putIntoPlay");s.subject.enhancedFactionSeat=HUMAN;s.engine["promptAction"](false);
    const session=sessionFor(s);await session.chooseLegalAction(`activate:${s.subject.id}`);
    expect(session.observation!.legalActions.map(a=>a.id)).toEqual([s.night.id,s.secondNight.id]);
    await session.chooseLegalAction(s.night.id);expect(s.engine.state.pending?.resume.flow).toBe("activate-named-rotation");
    await session.chooseLegalAction(s.secondNight.id);expect(possessed(s,s.night)).toBe(1);expect(s.secondNight.rotated).toBe(true);expect(s.subject.rotated).toBe(false);
  });
  it("Blood Oath preserves a real opposing-player choice through snapshot restore",async()=>{
    const s=strifeSetup("owner:150"),c=strifeConflict(s,true);
    c.commitments.push({instanceId:s.night.id,entryGeneration:s.night.entryGeneration,seatId:HUMAN,sideSeat:NARN,role:"oppose",sourceAbility:"intrigue",asAbility:"intrigue"});
    s.engine.state.cursor=0;s.engine["promptAftermath"]();const session=sessionFor(s);
    await session.chooseLegalAction(`aftermath:${s.subject.id}`);await session.chooseLegalAction(s.host.id);
    expect(s.engine.state.pending?.resume.flow).toBe("aftermath-attack-mark");expect(session.observation!.legalActions.map(a=>a.id)).toEqual([`seat:${NARN}`,`seat:${HUMAN}`]);
    const snapshot=s.engine.snapshot();await session.chooseLegalAction(`seat:${NARN}`);expect(s.subject.attachedTo).toBe(s.host.id);
    s.engine.restore(snapshot);const restored=sessionFor(s);await restored.chooseLegalAction(`seat:${HUMAN}`);
    s.engine.state.attackContext={attackerId:s.host.id,targetId:s.night.id,conflictId:c.id};expect(possessed(s)).toBe(1);
    s.engine.state.attackContext={attackerId:s.host.id,targetId:s.otherHost.id,conflictId:c.id};expect(possessed(s)).toBe(0);
    const projected=s.engine.project(NARN).cards.find(card=>card.viewRef===s.subject.id)!;
    expect(projected.chosenAttackTargetLabel).toBe(s.seat.displayName);expect(ownerFaceFromPublic(projected).rulesText).toContain(`Strife when attacking: ${s.seat.displayName}`);
    const source=s.engine.state.instances[s.subject.id];source.faceDown=true;
    const hidden=s.engine.project(NARN);
    expect(hidden.cards.some(card=>card.viewRef===source.id)).toBe(false);expect(hidden.cards.some(card=>card.chosenAttackTargetLabel)).toBe(false);
    expect(s.engine.project(HUMAN).cards.find(card=>card.viewRef===source.id)!.chosenAttackTargetLabel).toBe(s.seat.displayName);
  });
});
