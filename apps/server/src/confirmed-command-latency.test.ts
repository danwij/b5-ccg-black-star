import {describe,it,expect,vi} from 'vitest';
import {GameGateway} from './gateway';
import {MemoryMatchStore} from './store';
import type {ClientMessage} from '@b5/protocol';

function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return {promise,resolve};}
function fixture(stream=true){
 const published:any[]=[],gateway=new GameGateway(new MemoryMatchStore(),undefined,stream?rows=>published.push(...rows):undefined);
 gateway.openSession('Human','human-token');
 const engine={state:{matchId:'latency-match',version:1,pending:{chooserSeat:'human'},status:'playing'},apply:vi.fn(()=>({ok:true,version:2}))};
 const lobby={id:'latency-lobby',matchId:'latency-match',engine,seats:[{seatId:'human',token:'human-token',controller:'human'}],lab:false};
 gateway['lobbies'].set(lobby.id,lobby as any);gateway['tokenLobby'].set('human-token',lobby.id);
 vi.spyOn(gateway as any,'projections').mockImplementation(()=>[{token:'human-token',message:{type:'projection',observation:{version:2}}}]);
 vi.spyOn(gateway as any,'lobbyView').mockReturnValue({status:'playing'});
 const command:ClientMessage={type:'submitCommand',command:{matchId:'latency-match',commandId:'target',expectedVersion:1,kind:'submitChoice',args:{decisionId:'d1',optionIds:['card']}}};
 return {gateway,engine,lobby,published,command};
}
describe('durable command receipts ahead of computer work',()=>{
 it('streams the receipt only after persistence, while the computer batch is still pending',async()=>{
  const s=fixture(),persist=deferred(),bots=deferred(),started=deferred();let returned=false;
  vi.spyOn(s.gateway as any,'persist').mockReturnValue(persist.promise);
  vi.spyOn(s.gateway as any,'runComputers').mockImplementation(async()=>{started.resolve();await bots.promise;});
  const result=s.gateway.handle('human-token',s.command).then(r=>{returned=true;return r;});
  await Promise.resolve();expect(s.published).toEqual([]);persist.resolve();await started.promise;
  expect(returned).toBe(false);expect(s.published[0]).toEqual({token:'human-token',message:{type:'commandResult',commandId:'target',ok:true,version:2,error:undefined}});
  bots.resolve();expect((await result).direct.filter(row=>row.type==='commandResult')).toEqual([]);
 });
 it('does not announce an accepted command when persistence fails',async()=>{
  const s=fixture();vi.spyOn(s.gateway as any,'persist').mockRejectedValue(new Error('database failed'));
  await expect(s.gateway.handle('human-token',s.command)).rejects.toThrow('database failed');expect(s.published).toEqual([]);
 });
 it('keeps direct receipts for adapters without a streaming publisher',async()=>{
  const s=fixture(false);vi.spyOn(s.gateway as any,'persist').mockResolvedValue(undefined);vi.spyOn(s.gateway as any,'runComputers').mockResolvedValue(undefined);
  const result=await s.gateway.handle('human-token',s.command);expect(result.direct.filter(row=>row.type==='commandResult')).toHaveLength(1);
 });
 it('yields before the first search and between each committed computer decision',async()=>{
  const events:string[]=[],gateway=new GameGateway(new MemoryMatchStore(),undefined,()=>{const version=state.version;setImmediate(()=>events.push('flush-'+version));});
  const state:any={matchId:'latency-match',version:1,pending:{chooserSeat:'bot'}},seat={seatId:'bot',controller:'computer'};
  const engine={state,project:()=>({version:state.version,pending:{decisionId:'d'+state.version,decision:{kind:'action'}},log:[]}),decisionStamp:()=>({version:state.version,decisionId:'d'+state.version}),apply:()=>{state.version++;if(state.version===4)state.pending=null;return {ok:true};}};
  const agent={agentType:'legal-pass',decide:async()=>{events.push('think-'+state.version);return {command:{kind:'submitChoice',args:{optionIds:['pass']}}};}};
  gateway['computerAgents'].set(seat as any,agent as any);vi.spyOn(gateway as any,'persist').mockResolvedValue(undefined);
  setImmediate(()=>events.push('initial-I/O'));await gateway['advanceComputers']({engine,seats:[seat]} as any);
  expect(events.indexOf('initial-I/O')).toBeLessThan(events.indexOf('think-1'));expect(events.indexOf('flush-2')).toBeLessThan(events.indexOf('think-2'));expect(events.indexOf('flush-3')).toBeLessThan(events.indexOf('think-3'));
 });
 it('reads the current chooser after yielding rather than starting stale computer work',async()=>{
  const gateway=new GameGateway(new MemoryMatchStore()),state:any={pending:{chooserSeat:'bot'}},agent={decide:vi.fn()},seat={seatId:'bot',controller:'computer'};
  gateway['computerAgents'].set(seat as any,agent as any);setImmediate(()=>{state.pending=null;});
  await gateway['advanceComputers']({engine:{state},seats:[seat]} as any);expect(agent.decide).not.toHaveBeenCalled();
 });
});
