import {it,expect,vi} from "vitest";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {GameGateway} from "./gateway";
import {MemoryMatchStore} from "./store";

function setup(stale=false){
 const gateway=new GameGateway(new MemoryMatchStore()),seat={seatId:"bot",controller:"computer",computerPlayerId:"test"};
 const observation={version:1,turn:1,pending:{decisionId:"d1",decision:{kind:"action"}},log:[]};
 const state={version:1,pending:{chooserSeat:"bot"}},packet={schema:"test-packet"};
 const engine={state,project:vi.fn(()=>{throw new Error("Redundant full projection");}),
  observeWithPlanningState:vi.fn(()=>({observation,planningState:packet})),decisionStamp:vi.fn(()=>({version:state.version,decisionId:state.pending?"d1":undefined})),
  apply:vi.fn(()=>{state.pending=null as any;state.version++;return {ok:true};})};
 const agent={agentType:"turn-planning",agentVersion:"test",decide:vi.fn(async(input:any)=>{
  expect(input.observation).toEqual(observation);expect(input.planningState).toEqual(packet);
  if(stale){state.pending=null as any;state.version++;}
  return {command:{kind:"submitChoice",args:{optionIds:["pass"]}}};
 })};
 gateway["computerAgents"].set(seat as any,agent as any);vi.spyOn(gateway as any,"persist").mockResolvedValue(undefined);
 return {gateway,engine,agent,lobby:{engine,seats:[seat]},observation};
}
it("checks a post-await stamp without building another board or accepting stale choices",async()=>{
 vi.stubEnv("B5_COMPUTER_DIAGNOSTICS_DIR","");
 try{const s=setup(true);await s.gateway["advanceComputers"](s.lobby as any);
  expect(s.engine.observeWithPlanningState).toHaveBeenCalledTimes(1);expect(s.engine.project).not.toHaveBeenCalled();expect(s.engine.decisionStamp).toHaveBeenCalledTimes(1);expect(s.engine.apply).not.toHaveBeenCalled();
 }finally{vi.unstubAllEnvs();}
});
it("records observation, controller and native apply latency separately",async()=>{
 const directory=mkdtempSync(join(process.cwd(),".b5-latency-gateway-"));vi.stubEnv("B5_COMPUTER_DIAGNOSTICS_DIR",directory);
 const clock=vi.spyOn(performance,"now").mockReturnValueOnce(0).mockReturnValueOnce(25).mockReturnValueOnce(25).mockReturnValueOnce(35).mockReturnValueOnce(35).mockReturnValueOnce(75);
 try{const s=setup();(s.engine as any).state.matchId="latency-gateway";
  await s.gateway["advanceComputers"](s.lobby as any);
  const row=JSON.parse(readFileSync(join(directory,"latency-gateway.jsonl"),"utf8"));
  expect(row).toMatchObject({observationElapsedMs:25,elapsedMs:10,applyElapsedMs:40,accepted:true});
  expect(s.engine.project).not.toHaveBeenCalled();expect(s.engine.apply).toHaveBeenCalledTimes(1);
 }finally{clock.mockRestore();vi.unstubAllEnvs();if(!directory.startsWith(resolve(process.cwd())+"\\.b5-latency-gateway-")&&!directory.startsWith(resolve(process.cwd())+"/.b5-latency-gateway-"))throw new Error("Unexpected test directory");rmSync(directory,{recursive:true,force:true});}
});
