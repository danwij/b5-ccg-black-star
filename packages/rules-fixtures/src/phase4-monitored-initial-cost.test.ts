import {describe,it,expect} from "vitest";
import {monitoredSetup,monitoredAccept,monitoredReverseEvent,HUMAN,NARN} from "./monitored-deal-native-fixtures";
import {put,action,pick,settle} from "./ongoing-twenty-fixtures";
describe("Monitored initial cost occurrence lifetime",()=>{
 for(const restart of [false,true])it(`monitor neutralized by paid rotation may leave before authorization settles restart=${restart}`,()=>{
  const s=monitoredSetup(),cloud=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="event.cloud-of-doom")!;
  const definition=[...s.catalog.values()].find(card=>card.primaryType==="character"&&(card.printedAbilities.psi??0)>=5&&card.name==="Lyta Alexander")!;
  const monitor=put(s,HUMAN,definition,"support"),generation=monitor.entryGeneration;
  const cyborg=put(s,HUMAN,s.catalog.get("owner:302")!,"hand");action(s,`sponsor:${cyborg.id}`);settle(s,restart,monitor.id,s.hostId);
  expect(s.engine.state.instances[cyborg.id].attachedTo).toBe(monitor.id);
  const event=put(s,HUMAN,cloud,"hand");action(s,`play:${event.id}`);settle(s,restart);
  expect(s.engine["activeTurnRules"]("doom-rotation-damage")).toHaveLength(1);
  s.engine.state.instances[monitor.id].marks.doom=30;
  action(s,`play:${s.subjectId}`);
  for(let n=0;n<30&&s.engine.snapshot().pending?.resume.flow!=="monitored-deal-start";n++){
    const pending=s.engine.snapshot().pending!,chosen=pending.options.find(option=>option.id===monitor.id)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
  }
  expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-deal-start");
  expect(s.engine.state.instances[monitor.id].neutralized).toBe(true);
  pick(s,"yes",restart);
  expect(s.engine.state.instances[monitor.id].zone).toBe("removed");expect(s.engine.state.instances[monitor.id].entryGeneration).toBeGreaterThan(generation);
  const contract=monitoredAccept(s);expect(contract.source.monitor).toEqual({id:monitor.id,generation});
  monitoredReverseEvent(s,NARN,contract.source.sourcePlayId,restart);
  expect(s.engine.state.instances[monitor.id].zone).toBe("removed");expect(s.engine.state.monitoredDeals!.contracts[0].reversed).toBe(true);
 });
});
