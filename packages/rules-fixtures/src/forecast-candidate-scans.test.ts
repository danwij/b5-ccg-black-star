import {describe,it,expect,vi} from 'vitest';
import {catalogMap} from '@b5/card-catalog';
import {getBehavior} from '@b5/card-behaviors';
import {withProjectionStatCache,withoutProjectionStatCache} from '../../engine-kernel/src/stats';
import {HUMAN,NARN,startAction} from './helpers';
import {injectCard} from './peace-and-order-five-fixtures';

describe('forecast candidate scans',()=>{
 it('shares faction-wide leading restrictions without sharing card-specific comparisons',()=>{
  const e=startAction(),catalog=e['deps'].catalog,definition=[...catalogMap().values()].find(d=>getBehavior(d.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.aftermath?.hostFactionLeadRequiresHighestReadyLeadership)!;
  const low=injectCard(e,HUMAN,{...catalog.get('fixture.human.diplomat')!,id:'forecast-low',identityKey:'forecast-low',printedAbilities:{leadership:2}},'support'),high=injectCard(e,HUMAN,{...catalog.get('fixture.human.diplomat')!,id:'forecast-high',identityKey:'forecast-high',printedAbilities:{leadership:10}},'support'),restriction=injectCard(e,NARN,definition,'support');low.rotated=false;high.rotated=false;restriction.attachedTo=low.id;
  const before=e.snapshot(),spy=vi.spyOn(e as any,'behavior');
  try{e['withParticipationReadScope'](()=>{expect(e['chainOfCommandBlocksLead'](low)).toBe(true);expect(e['chainOfCommandBlocksLead'](high)).toBe(false);});expect(spy.mock.calls.filter(args=>args[0]===restriction)).toHaveLength(1);expect(e.snapshot()).toEqual(before);}finally{spy.mockRestore();}
  high.rotated=true;expect(e['withParticipationReadScope'](()=>e['chainOfCommandBlocksLead'](low))).toBe(false);high.rotated=false;restriction.neutralized=true;expect(e['withParticipationReadScope'](()=>e['chainOfCommandBlocksLead'](low))).toBe(false);restriction.neutralized=false;restriction.zone='discard';expect(e['withParticipationReadScope'](()=>e['chainOfCommandBlocksLead'](low))).toBe(false);expect(e['participationReadScope']).toBeUndefined();
 });
 it('refreshes an empty leading-restriction index after entry, host control changes and exceptions',()=>{
  const e=startAction(),catalog=e['deps'].catalog,definition=[...catalogMap().values()].find(d=>getBehavior(d.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.aftermath?.hostFactionLeadRequiresHighestReadyLeadership)!;
  const low=injectCard(e,HUMAN,{...catalog.get('fixture.human.diplomat')!,id:'entry-low',identityKey:'entry-low',printedAbilities:{leadership:1}},'support'),high=injectCard(e,HUMAN,{...catalog.get('fixture.human.diplomat')!,id:'entry-high',identityKey:'entry-high',printedAbilities:{leadership:10}},'support');low.rotated=false;high.rotated=false;
  const read=()=>e['withParticipationReadScope'](()=>e['chainOfCommandBlocksLead'](low));expect(read()).toBe(false);
  const restriction=injectCard(e,NARN,definition,'support');restriction.attachedTo=low.id;expect(read()).toBe(true);
  restriction.attachedTo=high.id;high.controllerSeat=NARN;expect(read()).toBe(false);high.controllerSeat=HUMAN;expect(read()).toBe(true);
  expect(()=>e['withParticipationReadScope'](()=>{e['chainOfCommandBlocksLead'](low);throw Error('abort');})).toThrow('abort');expect(e['participationReadScope']).toBeUndefined();restriction.zone='removed';expect(read()).toBe(false);
 });
 it('rejects a character as an Alyt fleet before reading character leadership restrictions',()=>{
  const e=startAction(),character=injectCard(e,HUMAN,e['deps'].catalog.get('fixture.human.diplomat')!,'support'),other=injectCard(e,NARN,e['deps'].catalog.get('fixture.human.diplomat')!,'support'),spy=vi.spyOn(e as any,'hostCannotLeadFleets');
  try{expect(e['alytLegal'](character,other)).toBe(false);expect(spy).not.toHaveBeenCalled();}finally{spy.mockRestore();}
 });
 it('refreshes indexed host restrictions after attachment transfer, neutralization and departure',()=>{
  const e=startAction(),catalog=e['deps'].catalog,definition=[...catalogMap().values()].find(d=>getBehavior(d.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.enhancement?.hostCannotLeadFleets)!;expect(definition).toBeDefined();
  const a=injectCard(e,HUMAN,catalog.get('fixture.human.diplomat')!,'support'),b=injectCard(e,HUMAN,catalog.get('fixture.human.diplomat')!,'support'),source=injectCard(e,NARN,definition,'support');source.attachedTo=a.id;
  withProjectionStatCache(e.state,catalog,()=>{
   expect(e['hostCannotLeadFleets'](a)).toBe(true);expect(e['hostCannotLeadFleets'](b)).toBe(false);
   withoutProjectionStatCache(e.state,()=>{source.attachedTo=b.id;});expect(e['hostCannotLeadFleets'](a)).toBe(false);expect(e['hostCannotLeadFleets'](b)).toBe(true);
   withoutProjectionStatCache(e.state,()=>{source.neutralized=true;});expect(e['hostCannotLeadFleets'](b)).toBe(false);
   withoutProjectionStatCache(e.state,()=>{source.neutralized=false;source.zone='discard';});expect(e['hostCannotLeadFleets'](b)).toBe(false);
  });
 });
 it('keeps support-affinity leaders for fleets and only the card itself for characters',()=>{
  const e=startAction(),definition=[...catalogMap().values()].find(d=>getBehavior(d.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.character?.supportAffinity)!;expect(definition).toBeDefined();
  const leader=injectCard(e,HUMAN,definition,'support'),unrelated=injectCard(e,HUMAN,definition,'support'),fleet=injectCard(e,HUMAN,e['deps'].catalog.get('fixture.human.cruiser')!,'support');leader.leaderOf=fleet.id;
  expect(e['supportAffinitySources'](leader).map(c=>c.id)).toEqual([leader.id]);expect(e['supportAffinitySources'](fleet).map(c=>c.id)).toEqual([leader.id]);
  leader.neutralized=true;expect(e['supportAffinitySources'](fleet)).toEqual([]);leader.neutralized=false;leader.leaderOf=null;unrelated.additionalLeaderOf=[fleet.id];expect(e['supportAffinitySources'](fleet).map(c=>c.id)).toEqual([unrelated.id]);
 });
});
