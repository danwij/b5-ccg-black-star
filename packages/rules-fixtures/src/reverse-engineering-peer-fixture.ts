import {expect} from "vitest";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {HUMAN,NARN,put,pick} from "./ongoing-twenty-fixtures";

// Reverse Engineering selects both a real enhancement and its new legal host
// during declaration. A synthetic conflict omits that native continuation.
export function reverseEngineeringTarget(s:ServiceSetup,prefix:string) {
  const oldHost=put(s,NARN,s.make(prefix+"-old-host"));
  const newHost=put(s,HUMAN,s.make(prefix+"-new-host"));
  const donor=put(s,NARN,s.catalog.get("owner:339")!);
  donor.attachedTo=oldHost.id;
  return {donor,newHost};
}

export function declareReverseEngineeringPeer(s:ServiceSetup,prefix:string,existingSource?:ReturnType<typeof put>,restart=false) {
  const {donor,newHost}=reverseEngineeringTarget(s,prefix);
  const source=existingSource??put(s,HUMAN,s.catalog.get("owner:1250")!,"hand");
  delete s.engine.state.reactionPresidentConflictSeat;
  s.engine.state.pending=null;
  s.engine.state.phase="conflict";
  s.engine.state.substep="declare";
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine.state.factions.forEach(f=>f.conflictDeclared=false);
  s.engine["promptConflict"]();
  pick(s,`declare:${source.id}`,restart);
  for(let n=0;n<60&&String(s.engine.state.phase)!=="action";n++) {
    const pending=s.engine.snapshot().pending;
    if(!pending)throw new Error("Reverse Engineering declaration lost its continuation.");
    const option=pending.resume.flow==="copy-enhancement-destination"
      ? `host:${newHost.id}`
      : pending.options.find(o=>o.id===donor.id||o.id.endsWith(":"+donor.id))?.id
        ??pending.options.find(o=>o.id==="decline"||o.id==="pass")?.id
        ??pending.options[0].id;
    pick(s,option,restart);
  }
  const conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===source.id)!;
  expect(s.engine.state.phase).toBe("action");
  expect(conflict.status).toBe("initiated");
  expect(conflict.behaviorId).toBe(s.catalog.get("owner:1250")!.behaviorRefsByRuleset["published-original-v1"]);
  expect(conflict.targetCardId).toBe(donor.id);
  expect(conflict.targetFactionSeat??null).toBeNull();
  expect(conflict.copyConflictPlan?.destination).toBe(`host:${newHost.id}`);
  return conflict;
}
