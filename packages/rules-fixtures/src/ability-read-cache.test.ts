import {describe,it,expect} from 'vitest';
import {catalogMap} from '@b5/card-catalog';
import {withProjectionStatCache,withoutProjectionStatCache,preDamageAbility} from '../../engine-kernel/src/stats';
import {startAction,HUMAN} from './helpers';

function setup(){const engine=startAction(),state=engine.state,catalog=catalogMap(),card=Object.values(state.instances).find(c=>c.controllerSeat===HUMAN&&c.zone==='innerCircle')!,definition=catalog.get(card.definitionId)!;
 let reads=0;const delta={diplomacy:0};Object.defineProperty(card,'printedDelta',{enumerable:true,configurable:true,get:()=>{reads++;return delta;}});
 return {engine,state,catalog,card,definition,delta,reads:()=>reads,read:()=>preDamageAbility(state,card,definition,'diplomacy',catalog)};
}
describe('completed ability values in immutable query scopes',()=>{
 it('reuses repeated values only until the read scope returns',()=>{
  const s=setup();withProjectionStatCache(s.state,s.catalog,()=>{const first=s.read(),count=s.reads();expect(s.read()).toBe(first);expect(s.reads()).toBe(count);expect(withProjectionStatCache(s.state,s.catalog,s.read)).toBe(first);expect(s.reads()).toBe(count);});
  const count=s.reads();s.delta.diplomacy++;s.read();expect(s.reads()).toBeGreaterThan(count);
 });
 it('keys card and definition identities, ability, and catalog separately',()=>{
  const s=setup();withProjectionStatCache(s.state,s.catalog,()=>{s.read();let count=s.reads();preDamageAbility(s.state,s.card,{...s.definition},'diplomacy',s.catalog);expect(s.reads()).toBeGreaterThan(count);
   const clone={...s.card,printedDelta:{diplomacy:3}};expect(preDamageAbility(s.state,clone,s.definition,'diplomacy',s.catalog)).toBe(s.read()+3);
   preDamageAbility(s.state,s.card,s.definition,'intrigue',s.catalog);count=s.reads();withProjectionStatCache(s.state,new Map(s.catalog),()=>preDamageAbility(s.state,s.card,s.definition,'diplomacy',new Map(s.catalog)));expect(s.reads()).toBeGreaterThan(count);
  });
 });
 it('does not share a value with a recursive target-guard evaluation',()=>{
  const s=setup();withProjectionStatCache(s.state,s.catalog,()=>{const expected=s.read();let count=s.reads();expect(preDamageAbility(s.state,s.card,s.definition,'diplomacy',s.catalog,new Set())).toBe(expected);expect(s.reads()).toBeGreaterThan(count);
   count=s.reads();preDamageAbility(s.state,s.card,s.definition,'diplomacy',s.catalog,new Set(['distinct-recursion-context']));expect(s.reads()).toBeGreaterThan(count);
  });
 });
 it('invalidates after a suspended mutation, including exceptional exits',()=>{
  const s=setup();withProjectionStatCache(s.state,s.catalog,()=>{const before=s.read();withoutProjectionStatCache(s.state,()=>{s.delta.diplomacy++;expect(s.read()).toBe(before+1);});expect(s.read()).toBe(before+1);
   expect(()=>withoutProjectionStatCache(s.state,()=>{s.delta.diplomacy+=2;throw new Error('abort');})).toThrow('abort');expect(s.read()).toBe(before+3);
  });
 });
 it('preserves authoritative state and refreshes after direct edits between reads',()=>{
  const s=setup(),before=s.engine.snapshot();const value=withProjectionStatCache(s.state,s.catalog,s.read);expect(s.engine.snapshot()).toEqual(before);
  s.delta.diplomacy++;expect(withProjectionStatCache(s.state,s.catalog,s.read)).toBe(value+1);expect(s.state.version).toBe(before.version);
 });
});
