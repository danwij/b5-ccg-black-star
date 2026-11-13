import {describe,expect,it,vi} from 'vitest';
import {catalogMap} from '@b5/card-catalog';
import {getBehavior} from '@b5/card-behaviors';
import * as stats from '../../engine-kernel/src/stats';
import {HUMAN,NARN,startAction} from './helpers';
import {injectCard} from './card-matrix/inject';

describe('scoped query indexes and completed card behaviors',()=>{
 it('keeps ownership order, excludes inherited entries, and returns caller-owned arrays',()=>{
  const engine=startAction(),state=engine.state,catalog=catalogMap(),cards=Object.values(state.instances);
  state.instances=Object.assign(Object.create({inherited:{...cards[0],id:'inherited'}}),state.instances);
  stats.withProjectionStatCache(state,catalog,()=>{
   for(const seat of [HUMAN,NARN,'absent'])for(const zone of [undefined,'hand','support','innerCircle'] as const){
    const expected=Object.values(state.instances).filter(card=>card.ownerSeat===seat&&(!zone||card.zone===zone));
    const actual=stats.instancesOf(state,seat,zone);expect(actual).toEqual(expected);actual.reverse();actual.length=0;
    expect(stats.instancesOf(state,seat,zone)).toEqual(expected);
   }
   const card=cards[0];stats.withoutProjectionStatCache(state,()=>{card.ownerSeat=NARN;card.zone='discard';});
   expect(stats.instancesOf(state,NARN,'discard')).toContain(card);
  });
  delete state.instances[cards[0].id];expect(stats.instancesOf(state,NARN)).not.toContain(cards[0]);
 });

 it('reuses completed behaviors, including absent values, and invalidates after exceptional mutation',()=>{
  const engine=startAction(),state=engine.state,catalog=catalogMap(),card=Object.values(state.instances)[0];
  let reads=0;const read=()=>{reads++;return engine['calculateCardBehavior'](card);};
  stats.withProjectionStatCache(state,catalog,()=>{
   const first=stats.scopedCardBehavior(state,catalog,card,read),count=reads;
   expect(stats.scopedCardBehavior(state,catalog,card,read)).toBe(first);expect(reads).toBe(count);
   stats.scopedCardBehavior(state,catalog,{...card},read);expect(reads).toBe(count+1);
   stats.withProjectionStatCache(state,new Map(catalog),()=>stats.scopedCardBehavior(state,catalog,card,read));expect(reads).toBe(count+2);
   expect(()=>stats.withoutProjectionStatCache(state,()=>{card.entryGeneration++;throw Error('preview failed');})).toThrow('preview failed');
   stats.scopedCardBehavior(state,catalog,card,read);expect(reads).toBe(count+3);
  });
  let absent=0;stats.withProjectionStatCache(state,catalog,()=>{for(let i=0;i<3;i++)expect(stats.scopedCardBehavior(state,catalog,card,()=>{absent++;return undefined;})).toBeUndefined();});expect(absent).toBe(1);
  stats.scopedCardBehavior(state,catalog,card,read);expect(reads).toBeGreaterThan(3);
 });

 it('refreshes actual event modes and restored snapshots between read scopes',()=>{
  const engine=startAction(),state=engine.state,catalog=catalogMap();
  const definition=[...catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.event?.modes?.length)!;
  const card=injectCard(engine,HUMAN,definition,'hand'),before=engine.snapshot();
  for(const mode of getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])!.event!.modes!){
   card.eventMode=mode.id;stats.withProjectionStatCache(state,catalog,()=>expect(engine['behavior'](card)).toEqual(engine['calculateCardBehavior'](card)));
  }
  engine.restore(before);stats.withProjectionStatCache(engine.state,catalog,()=>expect(engine['behavior'](engine.state.instances[card.id])).toEqual(engine['calculateCardBehavior'](engine.state.instances[card.id])));
 });

 it('refreshes candidates after source replacement, rules selection, removal, and catalog changes',()=>{
  const engine=startAction(),state=engine.state,catalog=catalogMap(),rulesetId=state.manifest.rulesetId;
  const definition=[...catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.fleet?.coParticipantFleetResistance)!;
  expect(definition).toBeDefined();const source=injectCard(engine,HUMAN,definition,'support');
  stats.withProjectionStatCache(state,catalog,()=>{
   expect(stats.attackResistanceSources(state,catalog,'fleet')).toContain(source);
   stats.withoutProjectionStatCache(state,()=>{source.entryGeneration++;source.zone='discard';});
   expect(stats.attackResistanceSources(state,catalog,'fleet')).not.toContain(source);
   stats.withoutProjectionStatCache(state,()=>{source.zone='support';state.manifest={...state.manifest,rulesetId:'absent'};});
   expect(stats.attackResistanceSources(state,catalog,'fleet')).not.toContain(source);
  });
  state.manifest={...state.manifest,rulesetId};
  const other=new Map(catalog);other.set(definition.id,{...definition,behaviorRefsByRuleset:{}});
  stats.withProjectionStatCache(state,other,()=>expect(stats.attackResistanceSources(state,other,'fleet')).not.toContain(source));
  delete state.instances[source.id];expect(stats.attackResistanceSources(state,catalog,'fleet')).not.toContain(source);
 });

 it('matches full-scan resistance readouts for every resistance provider and changed lifetime',()=>{
  const engine=startAction(),state=engine.state,catalog=catalogMap();
  const definitions=[...catalog.values()].filter(d=>{const b=getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId]);return b?.fleet?.coParticipantFleetResistance||b?.group?.senatorAttackDamageResist!==undefined||b?.group?.controlledCharactersAttackDamageResist||b?.enhancement?.controlledCharactersAttackDamageResist||b?.agenda?.safetyInNumbers;});
  expect(definitions.length).toBeGreaterThan(3);
  const providers=definitions.map(d=>injectCard(engine,HUMAN,d,d.primaryType==='agenda'?'agenda':'support'));
  const check=()=>{
   const read=()=>[engine.project(HUMAN),engine.project(NARN),engine.project('spectator')];
   const before=engine.snapshot(),indexed=read();
   const spy=vi.spyOn(stats,'attackResistanceSources').mockImplementation(s=>Object.values(s.instances));
   try{expect(read()).toEqual(indexed);expect(engine.snapshot()).toEqual(before);}finally{spy.mockRestore();}
  };
  check();for(const source of providers){source.neutralized=true;source.suppressed=true;source.controllerSeat=NARN;source.entryGeneration++;}check();
  for(const source of providers){source.zone='discard';}check();
 });
});
