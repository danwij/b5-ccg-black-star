import {describe,it,expect} from 'vitest';
import type {SeatObservation} from '@b5/rules-api';
import {conflictContributors} from './multiplayer-model';
describe('multiplayer contribution identities',()=>{
 const observation={cards:[]} as unknown as SeatObservation;
 const make=(concealed=false)=>({briefing:{standing:concealed?{concealed:true}:{concealed:false,sides:{a:6,b:1}},participants:[
  {viewRef:'one',providerSeat:'mira',sideSeat:'a',role:'support',kind:'commitment',amount:3},
  {viewRef:'two',providerSeat:'mira',sideSeat:'a',role:'support',kind:'commitment',amount:3},
  {viewRef:'three',providerSeat:'mira',sideSeat:'b',role:'support',kind:'commitment',amount:1},
  {viewRef:'effect',providerSeat:'mira',sideSeat:'a',role:'support',kind:'applied',amount:2},
 ]}} as SeatObservation['conflicts'][number]);
 it('separates provider from beneficiary, split allegiance and nonparticipant strength',()=>{
  expect(conflictContributors(observation,make())).toEqual([
   {seat:'mira',side:'a',role:'support',kind:'commitment',amount:6},
   {seat:'mira',side:'b',role:'support',kind:'commitment',amount:1},
   {seat:'mira',side:'a',role:'support',kind:'applied',amount:2},
  ]);
 });
 it('withholds every numeric token value when strength is concealed',()=>{
  expect(conflictContributors(observation,make(true)).every(g=>g.amount===undefined)).toBe(true);
 });
});
