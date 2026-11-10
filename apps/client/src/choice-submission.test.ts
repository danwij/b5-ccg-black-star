import {describe,it,expect,vi} from 'vitest';
import {MatchSession} from './match-session';
import {choiceSubmission} from './choice-selection';
import {selectionSetup,beginSelection} from '../../../packages/rules-fixtures/src/event-selection-fixtures';
import {HUMAN,must} from '../../../packages/rules-fixtures/src/helpers';
import type {ClientMessage} from '@b5/protocol';

it.each([true,false])('offers a lightweight canvas receipt before transport (handled %s)',async handled=>{
 const s=selectionSetup('owner:106');must(beginSelection(s));const observation=s.engine.project(HUMAN);
 observation.pending!.decision!.min=observation.pending!.decision!.max=1;
 const option=observation.pending!.decision!.options[0]!,original=structuredClone(observation),order:string[]=[];
 const fallback=vi.fn(),onChoiceSubmitted=vi.fn((view,ids)=>{order.push('receipt');expect(choiceSubmission(view)).toEqual({prompt:`Submitting: ${option.label}…`,optionIds:ids});return handled;});
 const session=new MatchSession({onChoiceSubmitted,onObservation:fallback});session.observation=observation;session.lobby={matchId:'test'} as NonNullable<MatchSession['lobby']>;
 let sent:Extract<ClientMessage,{type:'submitCommand'}>|undefined;
 session['send']=message=>{order.push('transport');sent=message as typeof sent;};
 await session.chooseLegalAction(option.id);await session.chooseLegalAction(option.id);
 expect(order).toEqual(['receipt','transport']);expect(onChoiceSubmitted).toHaveBeenCalledOnce();expect(fallback).toHaveBeenCalledTimes(handled?1:2);
 expect(observation).toEqual(original);expect(sent!.command.args.optionIds).toEqual([option.id]);
 session['onMessage']({type:'commandResult',commandId:sent!.command.commandId,ok:false,error:'rejected',version:observation.version});
 expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
});

describe('pending receipt invalidation',()=>{
 it('does not treat local intent as an authoritative card movement',async()=>{
  const s=selectionSetup('owner:106');must(beginSelection(s));const input=s.engine.project(HUMAN),before=s.engine.snapshot();input.pending!.decision!.min=input.pending!.decision!.max=1;
  const session=new MatchSession({onChoiceSubmitted:()=>true});session.observation=input;session.lobby={matchId:'test'} as NonNullable<MatchSession['lobby']>;session['send']=()=>{};
  await session.chooseLegalAction(input.pending!.decision!.options[0]!.id);
  expect(choiceSubmission(session.choiceObservation()!)).toBeDefined();expect(s.engine.snapshot()).toEqual(before);
  session.observation={...input,version:input.version+1};expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
 });
});
