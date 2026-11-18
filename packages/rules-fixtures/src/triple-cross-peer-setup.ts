import {expect} from "vitest";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {put,action,settle,owned} from "./ongoing-twenty-fixtures";

/** Literal Triple-cross prerequisites: own conflict, real opposing character,
 * three opposition and one actual Conspiracy mark. Never rewrites the peer. */
export function prepareTripleCrossPeer(s:ServiceSetup,actor:string){
 const other=s.engine.state.factions.find(f=>f.seatId!==actor&&!f.eliminated)!;
 const host=owned(s,s.engine.state.factions.find(f=>f.seatId===actor)!.ambassadorInstanceId!);
 if(s.engine["markTotal"](host,"conspiracy")<1)host.marks.conspiracy=(host.marks.conspiracy??0)+1;
 const physical=put(s,actor,s.catalog.get("fixture.conflict.diplomacy")!),opponent=put(s,other.seatId,s.make(`triple-cross-opponent-${s.engine.state.nextSerial}`,"character",{diplomacy:3}));
 const c=s.engine["addConflict"]({origin:"card",cardInstanceId:physical.id,behaviorId:"fixture.conflict.diplomacy",type:"diplomacy",initiatorSeat:actor,war:false,multiSide:false,automaticOpposition:0,resolveFirst:false,rewardMargin:null,faceDown:false,status:"initiated"});c.targetFactionSeat=other.seatId;
 action(s,`oppose:${opponent.id}:${c.id}`,other.seatId);settle(s);
 const entry=s.engine.state.conflicts.find(row=>row.id===c.id)!.commitments.find(row=>row.instanceId===opponent.id)!;
 expect(entry.role).toBe("oppose");expect(s.engine["contribution"](entry,c)).toBe(3);
 return {opponentId:opponent.id,conflictId:c.id,hostId:host.id,marksBefore:s.engine["markTotal"](host,"conspiracy")};
}
