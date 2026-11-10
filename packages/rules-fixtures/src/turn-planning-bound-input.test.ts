import {expect,it,vi} from "vitest";
import {Engine,HeuristicAgent} from "@b5/engine-kernel";
import {planTurn,turnBoardKey,turnRuleKey,packetGenerations} from "../../engine-kernel/src/turn-planning-sandbox";
import {HUMAN,startAction,factionOf,must} from "./helpers";
import {injectCard} from "./card-matrix/inject";

it("binds the first planned command to the authorized input without a reconstructed declaration projection",async()=>{
  const e=startAction(),catalog=e["deps"].catalog,own=factionOf(e,HUMAN);own.influenceRating=10;own.appliedInfluence=0;
  for(const c of Object.values(e.state.instances)){
    if(c.controllerSeat===HUMAN&&c.zone==="hand")e["moveZone"](c,"discard");
    if(["innerCircle","support"].includes(c.zone))c.rotated=true;
  }
  const source=injectCard(e,HUMAN,catalog.get("owner:39")!,"hand"),base=catalog.get("fixture.human.diplomat")!;
  const definition={...base,id:"bound-input-supporter",identityKey:"bound-input-supporter",personalityKey:"bound-input-supporter",printedAbilities:{diplomacy:20}};
  catalog.set(definition.id,definition);injectCard(e,HUMAN,definition,"innerCircle");
  e.state.phase="conflict";e.state.substep="declare";e.state.pending=null;e.state.cursor=e["turnOrder"]().indexOf(HUMAN);
  for(const f of e.state.factions)f.conflictDeclared=false;e["promptConflict"]();
  const observation=e.project(HUMAN),planningState=e.exportPublicReconstruction(HUMAN),before=e.snapshot();
  const input={observation,planningState,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:192,deadlineMs:5000}};
  const native=Engine.prototype["projectView"],clock=vi.spyOn(performance,"now").mockReturnValue(0);
  const spy=vi.spyOn(Engine.prototype as any,"projectView").mockImplementation(function(this:Engine,...args:any[]){
    if(this!==e&&this.state.phase==="conflict"&&this.state.pending?.kind==="declare")throw new Error("Redundant bound declaration projection");
    return native.apply(this,args as Parameters<typeof native>);
  });
  try{
    const plan=await planTurn(input,[...catalog.values()],new HeuristicAgent(catalog.values()));
    expect(plan?.declaration).toBe(`declare:${source.id}`);
    expect(plan?.steps[0].expectedBoard).toBe(turnBoardKey(observation,packetGenerations(planningState)));
    expect(plan?.steps[0].expectedRules).toBe(turnRuleKey(planningState));
    expect(e.snapshot()).toEqual(before);
  }finally{spy.mockRestore();clock.mockRestore();}
  must(e.apply(HUMAN,{matchId:e.state.matchId,commandId:"bound-native-declaration",expectedVersion:e.state.version,kind:"submitChoice",args:{decisionId:e.state.pending!.decisionId,optionIds:[`declare:${source.id}`]}}));
});
