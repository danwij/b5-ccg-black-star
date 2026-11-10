import {describe,it,expect,vi} from "vitest";
import {catalogMap,starterDeck} from "@b5/card-catalog";
import {Engine,TurnPlanningAgent,LegalPassAgent,HeuristicAgent,BUILTIN_COMPUTER_PLAYERS,createComputerPlayer} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {productManifest,command,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";

function position(conflicts=1,recruits=0,cardName="Affirmation of Power") {
  const catalog=catalogMap(), races=["Human","Narn","Centauri","Minbari","Non-Aligned"];
  const seats=races.map((race,i)=>({seatId:`seat-${i+1}`,race,factionId:`faction-${i+1}`,displayName:race,designations:[]}));
  const e=new Engine("five-seat-progression",productManifest(),seats,11,{catalog});
  for(const s of seats){must(command(e,s.seatId,"acknowledge"));must(command(e,s.seatId,"submitDeck",{deck:starterDeck(s.race)}));}
  for(const s of seats){
    const hand=e.project(s.seatId).hand, prefix=s.race==="Non-Aligned"?"na":s.race.toLowerCase();
    const ref=(id:string)=>hand.find(c=>c.definitionId===`fixture.${prefix}.${id}`)!.viewRef;
    must(command(e,s.seatId,"selectOpening",{ambassadorId:ref(prefix==="na"?"drazi":"ambassador"),otherIds:[ref(prefix==="na"?"vree":"diplomat"),ref("cruiser"),hand.find(c=>c.definitionId==="fixture.event.gain-one")!.viewRef],...(prefix==="na"?{secondaryAmbassadorId:hand.filter(c=>c.definitionId==="fixture.na.vree")[1].viewRef}:{})}));
    must(command(e,s.seatId,"setPreference",{autoDeclineOptional:true}));
  }
  for(const c of Object.values(e.state.instances)){
    if(c.ownerSeat==="seat-1"&&c.zone==="hand")e["moveZone"](c,"discard");
    if(["innerCircle","support"].includes(c.zone))c.rotated=true;
  }
  const own=e.state.factions[0];own.influenceRating=10;own.appliedInfluence=0;
  const definition=[...catalog.values()].find(d=>d.name===cardName)!;
  const sources=Array.from({length:conflicts},()=>injectCard(e,"seat-1",definition,"hand"));
  const rule=getBehavior(definition.behaviorRefsByRuleset[e.state.manifest.rulesetId])!.conflict!;
  if(rule.targetCharacter)injectCard(e,"seat-2",catalog.get("fixture.narn.diplomat")!,"support");
  const needed=rule.automaticOpposition+Math.max(1,rule.rewardMargin??1);
  const base=catalog.get("fixture.human.diplomat")!;
  const custom=(id:string,dip:number,cost:number)=>{const d={...base,id,name:id,identityKey:id,personalityKey:id,printedCost:cost,printedAbilities:{[rule.conflictType]:dip},behaviorRefsByRuleset:{}};catalog.set(id,d);return d;};
  injectCard(e,"seat-1",custom("progression-supporter",needed+2,1),"innerCircle");
  for(let n=0;n<Math.min(4,recruits);n++)injectCard(e,"seat-1",custom(`progression-sponsor-${n}`,0,1),"innerCircle");
  for(let n=0;n<recruits;n++)injectCard(e,"seat-1",custom(`progression-recruit-${n}`,1,1),"hand");
  e.state.phase="conflict";e.state.substep="declare";e.state.pending=null;e.state.cursor=e["turnOrder"]().indexOf("seat-1");
  for(const f of e.state.factions)f.conflictDeclared=false;
  e["promptConflict"]();
  const input=(maxSteps=192)=>{const observation=e.project("seat-1");return {observation,decision:observation.pending!.decision!,planningState:e.exportPublicReconstruction("seat-1"),rememberedEvents:[],budget:{maxSteps,deadlineMs:1000}};};
  return {e,catalog,own,sources,input};
}

describe("five-seat conflict progression",()=>{
  it("plans native promotion sponsors whose offered options omit influenceCost",async()=>{
    const s=position(),base=s.catalog.get("fixture.human.diplomat")!;
    const target=injectCard(s.e,"seat-1",base,"support"),extra=injectCard(s.e,"seat-1",{...base,id:"promotion-sponsor",identityKey:"promotion-sponsor",personalityKey:"promotion-sponsor"},"innerCircle");
    s.catalog.set(extra.definitionId,{...base,id:extra.definitionId,identityKey:extra.definitionId,personalityKey:extra.definitionId});
    s.e.state.pending=null;s.e.state.phase="action";s.e.state.cursor=s.e["turnOrder"]().indexOf("seat-1");s.e["promptAction"](false);
    const input=s.input(),before=s.e.snapshot(),clock=vi.spyOn(performance,"now").mockReturnValue(0),rank=HeuristicAgent.prototype.rank;
    const spy=vi.spyOn(HeuristicAgent.prototype,"rank").mockImplementation(function(this:HeuristicAgent,input){
      const results=rank.call(this,input);return input.decision?.kind==="action"?results.map(o=>({...o,score:o.id===`promote:${target.id}`?100:o.id==="pass"?0:-100,coverage:"modeled" as const})):results;
    });
    try{
      const agent=new TurnPlanningAgent(s.catalog.values()),answer=await agent.decide(input);
      expect(answer.command.args.optionIds).toEqual([`promote:${target.id}`]);
      expect(agent.inspectPlan().lastDecision?.path).toBe("plan");
      expect(agent.inspectPlan().plan?.steps.some(step=>step.kind==="sponsor-pick")).toBe(true);
      expect(s.e.snapshot()).toEqual(before);
      must(s.e.apply("seat-1",{...answer.command,matchId:s.e.state.matchId,commandId:"promote-plan"}));
      const promotionPending=s.e.state.pending as import("../../engine-kernel/src/model").PendingChoice|null;
      expect(promotionPending?.kind).toBe("sponsor-pick");expect((promotionPending?.options as import("@b5/rules-api").ChoiceOption[]).every(o=>o.influenceCost===undefined)).toBe(true);
      const sponsor=await agent.decide(s.input());must(s.e.apply("seat-1",{...sponsor.command,matchId:s.e.state.matchId,commandId:"promote-sponsor"}));
      expect(target.zone).toBe("innerCircle");
    }finally{spy.mockRestore();clock.mockRestore();}
  });
  it.each(["seat-1","seat-2"])("does not lose a supported conflict to %s's unchosen private-deck ability",async seat=>{
    const s=position(),definition=[...s.catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset[s.e.state.manifest.rulesetId])?.character?.activated?.hiddenCardAction==="retain-deck-top")!;
    const source=injectCard(s.e,seat,definition,"support");
    const input=s.input(),before=s.e.snapshot(),clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      const old=createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.68.1")!,s.catalog.values());
      if(seat==="seat-1")expect((await old.decide(structuredClone(input))).command.args.optionIds).toEqual(["decline"]);
      const agent=new TurnPlanningAgent(s.catalog.values());
      expect((await agent.decide(input)).command.args.optionIds).toEqual([`declare:${s.sources[0].id}`]);
      expect(agent.inspectPlan().plan?.supporters.length).toBeGreaterThan(0);
      expect(s.e.snapshot()).toEqual(before);expect(source.rotated).toBe(false);
    }finally{clock.mockRestore();}
  });
  it("reuses the bound declaration menu instead of repeating unrelated target previews",async()=>{
    const s=position(),input=s.input(),before=s.e.snapshot();
    const preview=vi.spyOn(Engine.prototype as any,"controlConflictTargetRefs").mockImplementation(()=>{throw new Error("Unexpected redundant target preview");});
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      const agent=new TurnPlanningAgent(s.catalog.values());
      expect((await agent.decide(input)).command.args.optionIds).toEqual([`declare:${s.sources[0].id}`]);
      expect(s.e.snapshot()).toEqual(before);
    }finally{preview.mockRestore();clock.mockRestore();}
  });
  it("plans the native multi-ability Drakh declaration without selecting private cards",async()=>{
    const s=position(),definition=[...s.catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset[s.e.state.manifest.rulesetId])?.conflict?.chooseParticipationAbilities)!;
    s.sources[0].definitionId=definition.id;s.own.drakh=true;s.e.state.pending=null;s.e["promptConflict"]();
    const input=s.input(),clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      const agent=new TurnPlanningAgent(s.catalog.values()),answer=await agent.decide(input);
      expect(answer.command.args.optionIds,JSON.stringify(agent.inspectPlan().diagnostics)).toEqual([`declare:${s.sources[0].id}`]);
      must(s.e.apply("seat-1",{...answer.command,matchId:s.e.state.matchId,commandId:"drakh-ability-declare"}));
      const drakhPending=s.e.state.pending as import("../../engine-kernel/src/model").PendingChoice|null;
      expect(drakhPending?.kind).toBe("list");
      const selected=await agent.decide(s.input());
      expect(selected.command.args.optionIds).toHaveLength(5);
      must(s.e.apply("seat-1",{...selected.command,matchId:s.e.state.matchId,commandId:"drakh-ability-select"}));
      expect(s.e.state.conflicts.find(c=>c.cardInstanceId===s.sources[0].id)?.chosenParticipationAbilities).toHaveLength(5);
    }finally{clock.mockRestore();}
  });
  it("allocates support before an unrelated hidden draw endpoint",async()=>{
    const s=position();injectCard(s.e,"seat-1",s.catalog.get("owner:894")!,"hand");
    const agent=new TurnPlanningAgent(s.catalog.values()),answer=await agent.decide(s.input());
    expect(answer.command.args.optionIds,JSON.stringify(agent.inspectPlan().diagnostics)).toEqual([`declare:${s.sources[0].id}`]);
    expect(agent.inspectPlan().plan?.supporters.length).toBeGreaterThan(0);
  });
  it.each(["Trade Pact","Blackmail","Telepathic Scan","Test Their Mettle"])("plans the native public target and support for %s",async name=>{
    const s=position(1,0,name),before=s.e.snapshot(),agent=new TurnPlanningAgent(s.catalog.values());
    const answer=await agent.decide(s.input());
    expect(answer.command.args.optionIds,JSON.stringify(agent.inspectPlan().diagnostics)).toEqual([`declare:${s.sources[0].id}`]);
    expect(agent.inspectPlan().plan?.steps.some(step=>step.kind===(name==="Blackmail"?"character-conflict-target":"faction-conflict-target"))).toBe(true);
    expect(s.e.snapshot()).toEqual(before);
    must(s.e.apply("seat-1",{...answer.command,matchId:s.e.state.matchId,commandId:"targeted-declare"}));
    const target=await agent.decide(s.input());
    expect(s.e.state.pending!.options.some(o=>o.id===(target.command.args.optionIds as string[])[0])).toBe(true);
    must(s.e.apply("seat-1",{...target.command,matchId:s.e.state.matchId,commandId:"targeted-target"}));
  });
  it("explores every shortlisted useful conflict before alternate development schedules",async()=>{
    const s=position(4);
    for(const [i,source]of s.sources.entries()){
      const definition={...s.catalog.get(source.definitionId)!,id:`distinct-income-${i}`};
      s.catalog.set(definition.id,definition);source.definitionId=definition.id;
    }
    s.e.state.pending=null;s.e["promptConflict"]();
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      const before=s.e.snapshot(),agent=new TurnPlanningAgent(s.catalog.values());
      const answer=await agent.decide(s.input());const trace=agent.inspectPlan().diagnostics!;
      expect((answer.command.args.optionIds as string[])[0]).toMatch(/^declare:/);
      expect(trace.attempts.slice(0,4).map(a=>a.declaration)).toEqual(expect.arrayContaining(s.sources.map(c=>`declare:${c.id}`)));
      expect(trace.attempts.slice(0,5).every(a=>a.mode==="support-first")).toBe(true);
      expect(trace.expansions).toBeLessThanOrEqual(192);
      const compact=agent.inspectDiagnostics();
      expect(JSON.stringify(compact)).not.toContain("expectedBoard");
      if(compact.diagnostics)compact.diagnostics.status="mutated";
      expect(agent.inspectDiagnostics().diagnostics?.status).not.toBe("mutated");
      expect(s.e.snapshot()).toEqual(before);
    }finally{clock.mockRestore();}
  });
  it("reaches native support after a local slice expires while preserving the global deadline",async()=>{
    const s=position(4);
    for(const [i,source]of s.sources.entries()){
      const definition={...s.catalog.get(source.definitionId)!,id:`slow-declaration-${i}`};s.catalog.set(definition.id,definition);source.definitionId=definition.id;
    }
    s.e.state.pending=null;s.e["promptConflict"]();const input=s.input(),before=s.e.snapshot();
    const clock=vi.spyOn(performance,"now").mockReturnValue(0),rank=HeuristicAgent.prototype.rank;
    const spy=vi.spyOn(HeuristicAgent.prototype,"rank").mockImplementation(function(this:HeuristicAgent,input){
      const results=rank.call(this,input);if(input.decision?.kind==="action")clock.mockReturnValue(300);return results;
    });
    try{
      const agent=new TurnPlanningAgent(s.catalog.values()),answer=await agent.decide(input),trace=agent.inspectPlan().diagnostics!;
      expect((answer.command.args.optionIds as string[])[0]).toMatch(/^declare:/);
      expect(trace.attempts[0].declaration).toBe(`declare:${s.sources[0].id}`);
      expect(trace.attempts[0].certifiedPrefix).toBe(true);
      expect(trace.expansions).toBeLessThanOrEqual(192);expect(agent.inspectPlan().lastDecision!.elapsedMs).toBeLessThan(1000);
      expect(s.e.snapshot()).toEqual(before);
    }finally{spy.mockRestore();clock.mockRestore();}
  });
  it("shares a schedule across equivalent copies without merging distinct card state",async()=>{
    const s=position(4),clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      s.sources[3].marks.destiny=1;
      const agent=new TurnPlanningAgent(s.catalog.values());await agent.decide(s.input());
      const candidates=agent.inspectPlan().diagnostics!.candidates.filter(c=>c.id!=="decline");
      expect(candidates.filter(c=>c.shortlisted)).toHaveLength(2);
      expect(candidates.filter(c=>c.skipReason==="equivalent-copy")).toHaveLength(2);
    }finally{clock.mockRestore();}
  });
  it("keeps a proven support prefix when development would consume the declaration budget",async()=>{
    const s=position(1,8),clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try{
      const input=s.input(96),old=createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.2")!,s.catalog.values());
      expect((await old.decide(structuredClone(input))).command.args.optionIds).toEqual(["decline"]);
      const agent=new TurnPlanningAgent(s.catalog.values()),answer=await agent.decide(input);
      expect(answer.command.args.optionIds).toEqual([`declare:${s.sources[0].id}`]);
      const trace=agent.inspectPlan().diagnostics!;
      expect(agent.inspectPlan().plan?.supporters.length).toBeGreaterThan(0);
      expect(trace.expansions).toBeLessThanOrEqual(96);
    }finally{clock.mockRestore();}
  });
  it("earns influence beyond ten through legal declaration, support and native resolution",async()=>{
    const s=position(),agent=new TurnPlanningAgent(s.catalog.values()),pass=new LegalPassAgent();
    const first=await agent.decide(s.input());expect(first.command.args.optionIds).toEqual([`declare:${s.sources[0].id}`]);
    must(s.e.apply("seat-1",{...first.command,matchId:s.e.state.matchId,commandId:"progression-declare"}));
    const turn=s.e.state.turn;
    for(let n=0;n<100&&s.e.state.turn===turn;n++){
      const p=s.e.state.pending;if(!p)break;
      const observation=s.e.project(p.chooserSeat),input={observation,decision:observation.pending!.decision!,rememberedEvents:[],planningState:s.e.exportPublicReconstruction(p.chooserSeat),budget:{maxSteps:192,deadlineMs:1000}};
      const a=await (p.chooserSeat==="seat-1"?agent:pass).decide(input);
      must(s.e.apply(p.chooserSeat,{...a.command,matchId:s.e.state.matchId,commandId:`progression-${n}`}));
    }
    expect(s.own.influenceRating).toBeGreaterThan(10);
  });
  it("explains unavailable search input and never spends an unverified conflict",async()=>{
    const s=position(),agent=new TurnPlanningAgent(s.catalog.values());
    expect((await agent.decide(s.input(0))).command.args.optionIds).toEqual(["decline"]);
    expect(agent.inspectPlan().diagnostics?.status).toBe("no-budget");
    expect(agent.inspectPlan().lastDecision?.path).toBe("unverified-declaration");
    const input=s.input();input.planningState.unknown.references=true;
    const second=new TurnPlanningAgent(s.catalog.values());
    expect((await second.decide(input)).command.args.optionIds).toEqual(["decline"]);
    expect(second.inspectPlan().diagnostics?.status).toBe("unknown-references");
  });
});
