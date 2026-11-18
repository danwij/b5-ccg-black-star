import {expect} from "vitest";
import {foreignActionSetup} from "./final-foreign-actions-fixtures";
import {put,owned,action,pick,settle,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceConflict,serviceResolve} from "./finite-services-five-fixtures";
import {endActionRound,nextActionRound} from "./final-temporal-fixtures";

export function nativePersonalEnemiesSourceCosts(restart=false) {
  const s=foreignActionSetup("owner:1188");
  s.seat.influenceRating=12;s.other.influenceRating=12;
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="aftermath.personal-enemies")!;
  const enemies=put(s,HUMAN,definition,"hand");
  const conflict=serviceConflict(s,"intrigue");conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const supporter=put(s,HUMAN,s.make("rotation-fee-supporter","character",{intrigue:1}));
  const opponent=put(s,NARN,s.make("rotation-fee-opponent","character",{intrigue:30}));
  action(s,`support:${supporter.id}:${conflict.id}`);settle(s,restart);
  action(s,`oppose:${opponent.id}:${conflict.id}`,NARN);settle(s,restart);
  serviceResolve(s,conflict);
  for(let count=0;count<60&&owned(s,enemies.id).attachedTo!==s.hostId;count++) {
    const pending=s.engine.snapshot().pending;
    if(!pending)throw new Error("Personal Enemies native aftermath choice disappeared");
    const id=[`aftermath:${enemies.id}`,s.hostId,"decline","done"].find(id=>pending.options.some(option=>option.id===id))??pending.options[0].id;
    pick(s,id,restart);
  }
  expect(owned(s,enemies.id).attachedTo).toBe(s.hostId);
  nextActionRound(s,s.engine.state.turn,restart);
  const target=put(s,NARN,{...s.make("rotation-fee-racial-host"),printedRace:"Narn"});
  const before=s.seat.appliedInfluence;
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,target.id,s.hostId);
  expect(s.subject.attachedTo).toBe(target.id);
  expect(s.seat.appliedInfluence-before).toBe(9); // Racial Ties printed eight plus Personal Enemies one.
  expect(s.host.rotated).toBe(true);
  const turn=s.engine.state.turn;
  endActionRound(s,restart);nextActionRound(s,turn,restart);
  const fleet=put(s,HUMAN,s.make("rotation-fee-led-fleet","fleet",{military:5}));
  const leadBefore=s.seat.appliedInfluence;
  action(s,`lead:${s.hostId}:${fleet.id}`);settle(s,restart);
  expect(s.seat.appliedInfluence-leadBefore).toBe(1);
  expect(s.host.rotated).toBe(true);
  expect(s.host.leaderOf).toBe(fleet.id);
  return s;
}
