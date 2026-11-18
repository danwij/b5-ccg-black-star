import {expect} from "vitest";
import {currentAbility} from "../../engine-kernel/src/stats";
import {protectionSetup,type ProtectionSetup} from "./final-protection-exchange-fixtures";
import {put,owned,action,pick,settle,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
export function valariusTable(restart=false){
  const s=protectionSetup("owner:1614");s.seat.race="Centauri";s.seat.originalRace="Centauri";
  const definition={...s.make("valarius-boundary-fleet","fleet",{military:6}),printedRace:"Centauri"};
  const first=put(s,HUMAN,definition),second=put(s,HUMAN,{...definition,id:definition.id+"-second",identityKey:definition.id+"-second"}),foreign=put(s,HUMAN,{...definition,id:definition.id+"-human",identityKey:definition.id+"-human",printedRace:"Human"});
  const sponsor=put(s,HUMAN,{...s.make("valarius-entry-sponsor","character",{diplomacy:4}),printedRace:"Centauri"},"innerCircle");
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,sponsor.id,first.id);
  expect(owned(s,s.subjectId).attachedTo).toBe(first.id);expect(owned(s,s.hostId).rotated).toBe(false);
  return {s,first,second,foreign};
}
export function sponsorShared(s:ProtectionSetup,id:string,restart=false){
  const definition=s.catalog.get(id)!,card=put(s,HUMAN,definition,"hand"),sponsor=put(s,HUMAN,{...s.make("valarius-shared-sponsor-"+s.engine.state.nextSerial,"character",{diplomacy:4}),printedRace:id==="owner:453"?"Narn":"Centauri"},"innerCircle");
  const option=s.engine["valariusSponsorshipActions"](HUMAN).find(option=>option.id.includes(card.id));expect(option).toBeDefined();
  action(s,option!.id);settle(s,restart,definition.id==="owner:211"?s.hostId:sponsor.id,"yes","support","for");
  expect(owned(s,card.id).valariusFaction?.generation).toBe(owned(s,card.id).entryGeneration);
  expect(owned(s,card.id).attachedTo).toBeFalsy();return owned(s,card.id);
}
export function valariusMilitary(s:ProtectionSetup,id:string){const card=owned(s,id);return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,"military",s.catalog);}
export function valariusResistance(restart=false){
  const {s,first,second,foreign}=valariusTable(restart);s.host.marks.conspiracy=1;
  const source=sponsorShared(s,"owner:140",restart);
  expect(valariusMilitary(s,first.id)).toBe(7);expect(valariusMilitary(s,second.id)).toBe(7);
  action(s,`activate:${source.id}`);settle(s,restart);
  expect(owned(s,source.id).rotated).toBe(true);expect(valariusMilitary(s,first.id)).toBe(6);expect(valariusMilitary(s,second.id)).toBe(6);
  const conflict=serviceConflict(s,"military");
  for(const target of [first,second,foreign]){
    action(s,`oppose:${target.id}:${conflict.id}`);settle(s,restart);
    const attacker=put(s,NARN,s.make("valarius-resistance-attacker-"+s.engine.state.nextSerial,"fleet",{military:5}));
    action(s,`attack:${attacker.id}:${target.id}:${conflict.id}`,NARN);settle(s,restart);
    expect(owned(s,target.id).normalDamage).toBe(target.id===foreign.id?5:3);
  }
}
export function valariusCensure(restart=false){
  const {s,first,second,foreign}=valariusTable(restart),before=s.seat.appliedInfluence,babylon=s.engine.state.babylon5Influence;
  const source=sponsorShared(s,"owner:211",restart);
  expect(s.seat.appliedInfluence-before).toBe(2);expect(owned(s,s.hostId).rotated).toBe(true);
  expect(source.councilPenaltyActive).toBe(true);expect(s.engine.state.babylon5Influence).toBe(babylon+1);
  expect(valariusMilitary(s,first.id)).toBe(Math.max(1,6-Math.ceil((babylon+1)/2)));
  expect(valariusMilitary(s,second.id)).toBe(Math.max(1,6-Math.ceil((babylon+1)/2)));
  expect(valariusMilitary(s,foreign.id)).toBe(6);
}
export function valariusTolonius(restart=false){
  const {s,first,second}=valariusTable(restart);put(s,HUMAN,s.catalog.get("owner:1546")!);
  const before=s.seat.appliedInfluence,source=sponsorShared(s,"owner:1620",restart);
  expect(s.seat.appliedInfluence-before).toBe(4);
  expect(valariusMilitary(s,first.id)).toBe(7);expect(valariusMilitary(s,second.id)).toBe(7);
  const regular=put(s,HUMAN,s.catalog.get("owner:1620")!,"hand"),payer=put(s,HUMAN,s.make("valarius-regular-payer"),"innerCircle");
  action(s,`sponsor:${regular.id}`);settle(s,restart,payer.id,first.id);
  expect(owned(s,regular.id).attachedTo).toBe(first.id);expect(valariusMilitary(s,first.id)).toBe(8);expect(valariusMilitary(s,second.id)).toBe(7);
  s.engine["removeInstance"](owned(s,first.id),"discard");expect(owned(s,source.id).zone).toBe("support");expect(valariusMilitary(s,second.id)).toBe(7);
}
export function valariusFastTransport(restart=false){
  const {s,first,foreign}=valariusTable(restart),source=sponsorShared(s,"owner:498",restart);
  const leader=put(s,HUMAN,s.make("valarius-fast-leader","character",{leadership:4}));leader.rotated=true;
  action(s,`activate:${source.id}`);settle(s,restart,foreign.id,leader.id);
  expect(owned(s,leader.id).fastTransport).toMatchObject({fleetId:foreign.id,sourceId:source.id});
  expect(owned(s,source.id).rotated).toBe(true);
  action(s,`lead:${leader.id}:${foreign.id}`);settle(s,restart);
  expect(owned(s,leader.id).leaderOf).toBe(foreign.id);
  expect(owned(s,leader.id).rotated).toBe(true);expect(owned(s,first.id).leaderOf).toBeNull();
}

export function valariusSquadron(id:"owner:519"|"owner:1290",restart=false){
  const {s,first,second}=valariusTable(restart),source=sponsorShared(s,id,restart),conflict=serviceConflict(s,"military");
  conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const location=put(s,NARN,s.make("valarius-squadron-location","location",{military:10}));
  conflict.targetLocationId=location.id;conflict.targetLocationGeneration=location.entryGeneration;
  action(s,`support:${first.id}:${conflict.id}`);settle(s,restart);
  action(s,`support:${second.id}:${conflict.id}`);settle(s,restart);
  const enemy=put(s,NARN,s.make("valarius-squadron-enemy","fleet",{military:6}));
  action(s,`oppose:${enemy.id}:${conflict.id}`,NARN);settle(s,restart);
  const target=id==="owner:519"?enemy:location;
  action(s,`activate:${source.id}`);settle(s,restart,target.id);
  expect(owned(s,target.id).normalDamage).toBe(id==="owner:519"?1:3);
  expect(owned(s,source.id).rotated).toBe(true);
  expect(valariusMilitary(s,first.id)).toBe(6);expect(valariusMilitary(s,second.id)).toBe(6);
}
export function valariusReturn(restart=false){
  const {s,first,second}=valariusTable(restart),source=sponsorShared(s,"owner:1528",restart);
  expect(valariusMilitary(s,first.id)).toBe(7);expect(valariusMilitary(s,second.id)).toBe(7);
  action(s,`return-enhancement:${source.id}`);settle(s,restart);
  expect(owned(s,source.id).zone).toBe("hand");expect(owned(s,source.id).valariusFaction).toBeUndefined();
  expect(valariusMilitary(s,first.id)).toBe(6);expect(valariusMilitary(s,second.id)).toBe(6);
  const payer=put(s,HUMAN,s.make("valarius-return-payer"),"innerCircle"),before=s.seat.appliedInfluence;
  action(s,`sponsor:${source.id}`);settle(s,restart,payer.id,first.id);
  expect(s.seat.appliedInfluence-before).toBe(4);expect(owned(s,source.id).attachedTo).toBe(first.id);
  expect(valariusMilitary(s,first.id)).toBe(7);expect(valariusMilitary(s,second.id)).toBe(6);
}
export function valariusMainGun(restart=false){
  const {s,second}=valariusTable(restart),source=sponsorShared(s,"owner:853",restart);
  const revealed=put(s,HUMAN,s.catalog.get("owner:1021")!,"deck");
  s.engine["setDeckOrder"](HUMAN,[revealed.id,...s.engine.state.deckOrder[HUMAN].filter(id=>id!==revealed.id)]);
  const order=[...s.engine.state.deckOrder[HUMAN]],conflict=serviceConflict(s,"military");conflict.initiatorSeat=HUMAN;
  const enemy=put(s,NARN,s.make("valarius-main-attacked","fleet",{military:5})),reserve=put(s,NARN,s.make("valarius-main-reserve","fleet",{military:3}));
  action(s,`oppose:${enemy.id}:${conflict.id}`,NARN);settle(s,restart);
  action(s,`attack:${second.id}:${enemy.id}:${conflict.id}`);settle(s,restart,"use",reserve.id);
  expect(owned(s,reserve.id).neutralized).toBe(true);expect(owned(s,source.id).rotated).toBe(true);
  expect(s.engine.state.deckOrder[HUMAN]).toEqual(order);
}
export function valariusDamage(id:"owner:453"|"owner:933"|"owner:1400",restart=false){
  const {s,first,second,foreign}=valariusTable(restart);sponsorShared(s,id,restart);
  const conflict=serviceConflict(s,"military");
  for(const target of [first,second,foreign]){
    action(s,`oppose:${target.id}:${conflict.id}`);settle(s,restart);
    const attacker=put(s,NARN,s.make("valarius-damage-attacker-"+s.engine.state.nextSerial,"fleet",{military:5}));
    action(s,`attack:${attacker.id}:${target.id}:${conflict.id}`,NARN);settle(s,restart);
    expect(owned(s,target.id).normalDamage).toBe(target.id===foreign.id?5:id==="owner:1400"?3:4);
    if(id==="owner:453"){
      // The returned six damage neutralizes the five-Military attacker. Normal
      // damage clears; the mine's earlier point survives as additional excess.
      expect(owned(s,attacker.id).neutralized).toBe(true);
      expect(owned(s,attacker.id).normalDamage).toBe(0);
      expect(owned(s,attacker.id).severeDamage).toBe(target.id===foreign.id?1:2);
    }
  }
}
