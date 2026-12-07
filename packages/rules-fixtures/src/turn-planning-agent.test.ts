import { describe, expect, it, vi } from "vitest";
import { Engine, TurnPlanningAgent, LegalPassAgent, runSeatAgents, createComputerPlayer, BUILTIN_COMPUTER_PLAYERS, DEFAULT_PLAYER_ID, reconstructPublicState } from "@b5/engine-kernel";
import { TurnPlanningAgent as BeforeOptimization } from "../../engine-kernel/src/player-versions/turn-planning-0.67.1/turn-planning-agent";
import { TurnPlanningAgent as OptimizedPlanner } from "../../engine-kernel/src/player-versions/turn-planning-0.67.2/turn-planning-agent";
import { reconstructPlanningState } from "../../engine-kernel/src/public-state-reconstruction";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { getBehavior } from "@b5/card-behaviors";
import { conflictFor } from "./passive-wave-fixtures";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import previousPlannerProvenance from "../../engine-kernel/src/player-versions/turn-planning-0.67.0/provenance.json";
import unoptimizedPlannerProvenance from "../../engine-kernel/src/player-versions/turn-planning-0.67.1/provenance.json";
import optimizedPlannerProvenance from "../../engine-kernel/src/player-versions/turn-planning-0.67.2/provenance.json";
import conflictPlannerProvenance from "../../engine-kernel/src/player-versions/turn-planning-0.68.0/provenance.json";
import deadlinePlannerProvenance from "../../engine-kernel/src/player-versions/turn-planning-0.68.1/provenance.json";
import {HeuristicAgent} from "@b5/engine-kernel";
import {withPlanningDeadline,PlanningDeadlineExceeded} from "../../engine-kernel/src/planning-deadline";

function setup() {
  const e = startAction(), catalog = e["deps"].catalog;
  const seat = factionOf(e,HUMAN); seat.influenceRating = 10; seat.appliedInfluence = 0;
  for (const card of Object.values(e.state.instances)) {
    if (card.controllerSeat === HUMAN && card.zone === "hand") e["moveZone"](card,"discard");
    if (["innerCircle","support"].includes(card.zone)) card.rotated = true;
  }
  const source = injectCard(e,HUMAN,catalog.get("owner:39")!,"hand");
  const rule = getBehavior(catalog.get(source.definitionId)!.behaviorRefsByRuleset[e.state.manifest.rulesetId])!.conflict!;
  const needed = rule.automaticOpposition+Math.max(1,rule.rewardMargin??1);
  const base = catalog.get("fixture.human.diplomat")!;
  const define = (id: string, dip: number, cost: number) => {
    const definition = {...base,id,name:id,identityKey:id,personalityKey:id,printedCost:cost,printedAbilities:{diplomacy:dip},behaviorRefsByRuleset:{}};
    catalog.set(id,definition); return definition;
  };
  const supporter = injectCard(e,HUMAN,define("turn-supporter",needed,2),"innerCircle");
  const sponsor = injectCard(e,HUMAN,define("turn-sponsor",0,2),"innerCircle");
  const recruit = injectCard(e,HUMAN,define("turn-recruit",2,2),"hand");
  e.state.pending = null; e.state.phase = "conflict"; e.state.substep = "declare"; e.state.cursor = e["turnOrder"]().indexOf(HUMAN);
  for (const f of e.state.factions) f.conflictDeclared = false;
  e["promptConflict"]();
  const agent = new TurnPlanningAgent(catalog.values());
  const input = (budget = { maxSteps:192,deadlineMs:5000 }) => {
    const observation = e.project(HUMAN);
    return {observation,decision:observation.pending!.decision!,planningState:e.exportPublicReconstruction(HUMAN),rememberedEvents:[],budget};
  };
  const act = async () => { const result = await agent.decide(input()); must(e.apply(HUMAN,{...result.command,matchId:e.state.matchId,commandId:`turn-test-${e.state.version}`})); return result.command.args.optionIds; };
  return {e,catalog,source,supporter,sponsor,recruit,needed,agent,input,act};
}

describe("whole-turn computer planning", () => {
  it("preserves the 0.68.1 source and descriptor",()=>{
    for(const [file,hash]of Object.entries(deadlinePlannerProvenance.files))expect(createHash("sha256").update(readFileSync(`packages/engine-kernel/src/player-versions/turn-planning-0.68.1/${file}`)).digest("hex")).toBe(hash);
    const player=BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.68.1")!;
    expect(player).toEqual({schema:"b5.computer-player.v1",id:"turn-planning-0.68.1",title:"Turn planner · 0.68.1",description:"Preserves useful conflict plans with cooperative decision deadlines and faster participation previews. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.68.1",calibration:"experimental"});
    expect(createComputerPlayer(player,setup().catalog.values()).agentVersion).toBe("0.68.1");
  });
  it("preserves the 0.68.0 planner and saved descriptor",()=>{
    for(const [file,hash]of Object.entries(conflictPlannerProvenance.files))expect(createHash("sha256").update(readFileSync(`packages/engine-kernel/src/player-versions/turn-planning-0.68.0/${file}`)).digest("hex")).toBe(hash);
    const player=BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.68.0")!;
    expect(player).toEqual({schema:"b5.computer-player.v1",id:"turn-planning-0.68.0",title:"Turn planner · 0.68.0",description:"Explores rewarding conflicts before development, reserves search work across candidates, and diagnoses incomplete plans. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.68.0",calibration:"experimental"});
    expect(createComputerPlayer(player,setup().catalog.values()).agentVersion).toBe("0.68.0");
  });
  it("charges initial ranking against the original decision deadline",async()=>{
    const s=setup(),input=s.input({maxSteps:192,deadlineMs:1000}),before=s.e.snapshot();
    const clock=vi.spyOn(performance,"now").mockReturnValue(0),rank=HeuristicAgent.prototype.rank;
    const spy=vi.spyOn(HeuristicAgent.prototype,"rank").mockImplementation(function(this:HeuristicAgent,input){const ranked=rank.call(this,input);clock.mockReturnValue(700);return ranked;});
    try{
      const answer=await s.agent.decide(input);
      expect(answer.command.args.optionIds).toEqual(["decline"]);
      expect(s.agent.inspectPlan().diagnostics?.status).toBe("deadline");
      expect(s.agent.inspectPlan().diagnostics?.attempts).toHaveLength(0);
      expect(s.agent.inspectPlan().lastDecision?.elapsedMs).toBe(700);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(s.e.snapshot()).toEqual(before);
    }finally{spy.mockRestore();clock.mockRestore();}
  });
  it("keeps a verified conflict prefix when later ranking exhausts the deadline",async()=>{
    const s=setup(),input=s.input({maxSteps:192,deadlineMs:1000}),before=s.e.snapshot();
    const clock=vi.spyOn(performance,"now").mockReturnValue(0),rank=HeuristicAgent.prototype.rank;
    const spy=vi.spyOn(HeuristicAgent.prototype,"rank").mockImplementation(function(this:HeuristicAgent,input){
      const ranked=rank.call(this,input);
      if(input.observation.cards.some(c=>c.viewRef===s.supporter.id&&c.rotated))clock.mockReturnValue(700);
      return ranked;
    });
    try{
      const answer=await s.agent.decide(input);
      expect(answer.command.args.optionIds).toEqual([`declare:${s.source.id}`]);
      expect(s.agent.inspectPlan().plan?.certifiedPrefix).toBe(true);
      expect(s.e.snapshot()).toEqual(before);
    }finally{spy.mockRestore();clock.mockRestore();}
  });
  it("answers mandatory choices legally when the decision deadline expires",async()=>{
    const s=setup();s.e.state.phase="action";s.e.state.pending=null;s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);
    must(play(s.e,HUMAN,`sponsor:${s.recruit.id}`));
    const input=s.input({maxSteps:192,deadlineMs:1000});expect(input.decision.kind).toBe("sponsor-pick");
    const clock=vi.spyOn(performance,"now").mockReturnValue(0),rank=HeuristicAgent.prototype.rank;
    const spy=vi.spyOn(HeuristicAgent.prototype,"rank").mockImplementation(function(this:HeuristicAgent,input){const ranked=rank.call(this,input);clock.mockReturnValue(960);return ranked;});
    let answer;
    try{
      answer=await s.agent.decide(input);
      expect(s.agent.inspectPlan().lastDecision?.path).toBe("deadline-fallback");
      const selected=answer.command.args.optionIds as string[];
      expect(selected).toHaveLength(1);expect(input.decision.options.some(o=>o.id===selected[0])).toBe(true);
      expect(selected).not.toContain("pass");
    }finally{spy.mockRestore();clock.mockRestore();}
    must(s.e.apply(HUMAN,{...answer!.command,matchId:s.e.state.matchId,commandId:"mandatory-deadline-answer"}));
    expect(s.recruit.zone).toBe("support");
  });
  it("cancels expensive native menus without mutating authority or leaking cancellation",()=>{
    const s=setup(),before=s.e.snapshot(),definition=s.e["def"].bind(s.e),clock=vi.spyOn(performance,"now").mockReturnValue(0);
    let reads=0;
    const spy=vi.spyOn(s.e as any,"def").mockImplementation((card:any)=>{if(++reads===4)clock.mockReturnValue(11);return definition(card);});
    try{expect(()=>withPlanningDeadline(10,()=>s.e["actionOptions"](HUMAN))).toThrow(PlanningDeadlineExceeded);}
    finally{spy.mockRestore();clock.mockRestore();}
    expect(s.e.snapshot()).toEqual(before);
    expect(()=>s.e["actionOptions"](HUMAN)).not.toThrow();
  });
  it("preserves the 0.67.2 source and the recorded game's saved descriptor hash",()=>{
    for(const [file,hash]of Object.entries(optimizedPlannerProvenance.files))expect(createHash("sha256").update(readFileSync(`packages/engine-kernel/src/player-versions/turn-planning-0.67.2/${file}`)).digest("hex")).toBe(hash);
    const player=BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.2")!;
    expect(createHash("sha256").update(JSON.stringify(player)).digest("hex")).toBe("914c57faadbae2a03c64b2feff8a26edaa38eb9827367d859e987597a2113f89");
    expect(createComputerPlayer(player,setup().catalog.values()).agentVersion).toBe("0.67.2");
  });
  it("returns the same command and complete plan with fewer repeated projections",async()=>{
    const s=setup(),input=s.input(),snapshot=s.e.snapshot();
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    const project=vi.spyOn(Engine.prototype as any,"projectView");
    try {
      const before=new BeforeOptimization(s.catalog.values()),after=new OptimizedPlanner(s.catalog.values());
      project.mockClear();const first=await before.decide(structuredClone(input)),beforeReads=project.mock.calls.length;
      project.mockClear();const second=await after.decide(structuredClone(input)),afterReads=project.mock.calls.length;
      expect(second).toEqual(first);expect(after.inspectPlan()).toEqual(before.inspectPlan());
      expect(afterReads).toBeLessThan(beforeReads);
      expect(s.e.snapshot()).toEqual(snapshot);
    } finally {project.mockRestore();clock.mockRestore();}
  });
  it.each(["damage","rotation","control","removal","generation","discount","attachment","rule"])("preserves fixed-work decisions after %s changes",async change=>{
    const s=setup();
    if(change==="damage")s.supporter.normalDamage=1;
    if(change==="rotation")s.supporter.rotated=true;
    if(change==="control")s.supporter.controllerSeat=NARN;
    if(change==="removal")s.e["moveZone"](s.supporter,"discard");
    if(change==="generation")s.supporter.entryGeneration++;
    if(change==="discount")factionOf(s.e,HUMAN).sponsorDiscount=1;
    if(change==="attachment"){const attachment=injectCard(s.e,HUMAN,s.catalog.get("owner:899")!,"support");attachment.attachedTo=s.supporter.id;}
    if(change==="rule")(s.e.state.turnRules??=[]).push({id:"test-rule",kind:"automatic-conflict-support",sourceId:s.sponsor.id,startTurn:s.e.state.turn,endTurn:s.e.state.turn,targetSeat:HUMAN,passedSeats:[]});
    s.e.state.version++;s.e.state.pending=null;s.e["promptConflict"]();
    const input=s.input(),clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try {
      const before=new BeforeOptimization(s.catalog.values()),after=new OptimizedPlanner(s.catalog.values());
      expect(await after.decide(structuredClone(input))).toEqual(await before.decide(structuredClone(input)));
      expect(after.inspectPlan()).toEqual(before.inspectPlan());
    } finally {clock.mockRestore();}
  });
  it("does not reuse read results across native commands or an intervening modifier",async()=>{
    const s=setup(),before=new BeforeOptimization(s.catalog.values()),after=new OptimizedPlanner(s.catalog.values());
    const clock=vi.spyOn(performance,"now").mockReturnValue(0);
    try {
      for(let n=0;n<8 && s.e.state.pending;n++){
        const p=s.e.state.pending;
        if(p.chooserSeat!==HUMAN){const observation=s.e.project(p.chooserSeat);const answer=await new LegalPassAgent().decide({observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}});must(s.e.apply(p.chooserSeat,{...answer.command,matchId:s.e.state.matchId,commandId:`equivalence-other-${n}`}));continue;}
        const input=s.input(),snapshot=s.e.snapshot(),first=await before.decide(structuredClone(input)),second=await after.decide(structuredClone(input));
        expect(second).toEqual(first);expect(after.inspectPlan()).toEqual(before.inspectPlan());expect(s.e.snapshot()).toEqual(snapshot);
        must(s.e.apply(HUMAN,{...second.command,matchId:s.e.state.matchId,commandId:`equivalence-${n}`}));
        if(n===2){s.supporter.printedDelta.diplomacy=2;s.e.state.version++;}
      }
    } finally {clock.mockRestore();}
  });
  it("transfers a reconstructed simulation without aliasing public packet data",()=>{
    const s=setup();s.supporter.continuous.push({sourceId:s.sponsor.id,ability:"diplomacy",amount:1,until:"permanent",createsPsi:false});
    const packet=s.input().planningState,copy=structuredClone(packet);
    const owned=reconstructPlanningState(packet,packet.binding,s.catalog);
    expect(owned).toEqual(reconstructPublicState(packet,packet.binding,s.catalog.values()).engine.state);
    owned.instances[s.supporter.id].continuous[0].amount=9;
    owned.instances[s.supporter.id].marks.destiny=4;owned.factions[0].appliedInfluence=99;
    expect(packet).toEqual(copy);
  });
  it("preserves the unoptimized 0.67.1 source and saved player descriptor",()=>{
    for(const [file,hash] of Object.entries(unoptimizedPlannerProvenance.files))expect(createHash("sha256").update(readFileSync(`packages/engine-kernel/src/player-versions/turn-planning-0.67.1/${file}`)).digest("hex")).toBe(hash);
    expect(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.1")).toEqual({schema:"b5.computer-player.v1",id:"turn-planning-0.67.1",title:"Turn planner · 0.67.1",description:"Prioritizes native winning plans and separates participation from unused draw abilities. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.67.1",calibration:"experimental"});
    expect(createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.1")!,setup().catalog.values()).agentVersion).toBe("0.67.1");
  });
  it("preserves the original 0.67.0 source and saved player descriptor",()=>{
    for(const [file,hash] of Object.entries(previousPlannerProvenance.files))expect(createHash("sha256").update(readFileSync(`packages/engine-kernel/src/player-versions/turn-planning-0.67.0/${file}`)).digest("hex")).toBe(hash);
    expect(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.0")).toEqual({schema:"b5.computer-player.v1",id:"turn-planning-0.67.0",title:"Turn planner · 0.67.0",description:"Plans conflict support and development together, then checks priorities at every opportunity and revises after board changes. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.67.0",calibration:"experimental"});
    expect(createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.68.2")!,setup().catalog.values()).agentVersion).toBe("0.68.2");
    expect(new TurnPlanningAgent(setup().catalog.values()).agentVersion).toBe("0.68.5");
  });
  it("supports normally when the character has a separate unused draw ability", async () => {
    const s=setup();s.e["moveZone"](s.recruit,"discard");
    s.catalog.set(s.supporter.definitionId,{...s.catalog.get(s.supporter.definitionId)!,behaviorRefsByRuleset:{[s.e.state.manifest.rulesetId]:"character.rotate-draw-1"}});
    const input=s.input(), before=s.e.snapshot();
    const previous=createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.0")!,s.catalog.values());
    expect((await previous.decide(input)).command.args.optionIds).toEqual(["decline"]);
    const agent=new TurnPlanningAgent(s.catalog.values()), answer=await agent.decide(input);
    expect(answer.command.args.optionIds).toEqual([`declare:${s.source.id}`]);
    expect(agent.inspectPlan().plan?.complete).toBe(true);
    expect(agent.inspectPlan().plan?.supporters.some(p=>p.cardRef===s.supporter.id)).toBe(true);
    expect(s.e.snapshot()).toEqual(before);
    must(s.e.apply(HUMAN,{...answer.command,matchId:s.e.state.matchId,commandId:"draw-support-declare"}));
    while(s.e.state.pending && s.e.state.pending.chooserSeat!==HUMAN)must(play(s.e,s.e.state.pending.chooserSeat,"decline"));
    const conflict=s.e.state.conflicts.find(c=>c.cardInstanceId===s.source.id)!,draws=s.e.state.drawHistory?.length??0;
    const support=await agent.decide(s.input());
    expect(support.command.args.optionIds).toEqual([`support:${s.supporter.id}:${conflict.id}`]);
    must(s.e.apply(HUMAN,{...support.command,matchId:s.e.state.matchId,commandId:"draw-support-commit"}));
    expect(s.e.state.drawHistory?.length??0).toBe(draws);
    expect(conflict.commitments.some(p=>p.instanceId===s.supporter.id)).toBe(true);
  });
  it("prefers a native winning conflict over high-value recruitment and executes the win",async()=>{
    const s=setup();s.sponsor.rotated=true;factionOf(s.e,HUMAN).influenceRating=19;
    s.catalog.set(s.recruit.definitionId,{...s.catalog.get(s.recruit.definitionId)!,printedAbilities:{diplomacy:0,intrigue:40}});
    const input=s.input(),before=s.e.snapshot();
    const previous=createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="turn-planning-0.67.0")!,s.catalog.values());
    expect((await previous.decide(input)).command.args.optionIds).toEqual(["decline"]);
    const agent=new TurnPlanningAgent(s.catalog.values()), answer=await agent.decide(input);
    expect(answer.command.args.optionIds).toEqual([`declare:${s.source.id}`]);
    expect(agent.inspectPlan().plan?.winning).toBe(true);
    expect(s.e.snapshot()).toEqual(before);
    must(s.e.apply(HUMAN,{...answer.command,matchId:s.e.state.matchId,commandId:"winning-plan-declare"}));
    for(let n=0;n<40 && s.e.state.status!=="finished";n++){
      const p=s.e.state.pending;if(!p)break;
      const observation=s.e.project(p.chooserSeat);
      const result=p.chooserSeat===HUMAN ? await agent.decide(s.input()) : await new LegalPassAgent().decide({observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}});
      must(s.e.apply(p.chooserSeat,{...result.command,matchId:s.e.state.matchId,commandId:`winning-plan-${s.e.state.version}`}));
    }
    expect(s.e.state.status).toBe("finished");
    expect(s.e.state.winners.some(w=>w.seatId===HUMAN)).toBe(true);
    expect(s.recruit.zone).toBe("hand");
  });
  it.each(["tie","ineligible","shadow-war"])("does not label reaching 20 a win when native victory rules reject it (%s)",async restriction=>{
    const s=setup();s.sponsor.rotated=true;factionOf(s.e,HUMAN).influenceRating=19;
    s.catalog.set(s.recruit.definitionId,{...s.catalog.get(s.recruit.definitionId)!,printedAbilities:{diplomacy:0,intrigue:40}});
    if(restriction==="tie")factionOf(s.e,NARN).influenceRating=20;
    if(restriction==="ineligible")factionOf(s.e,HUMAN).standardVictoryEligible=false;
    if(restriction==="shadow-war"){s.e.state.shadowWar=true;factionOf(s.e,NARN).influenceRating=15;/* A lead of ten would be a Major Victory (R1 p. 5). */}
    const agent=new TurnPlanningAgent(s.catalog.values()), answer=await agent.decide(s.input());
    expect(answer.command.args.optionIds).toEqual(["decline"]);
    expect(agent.inspectPlan().plan?.winning).toBe(false);
  });
  it("assigns disjoint support and sponsorship before declaring, then executes through native choices", async () => {
    const s = setup(), before = s.e.snapshot();
    const answer = await s.agent.decide(s.input());
    const inspected = s.agent.inspectPlan();
    expect(s.e.snapshot()).toEqual(before);
    expect(answer.command.args.optionIds,JSON.stringify(inspected)).toEqual([`declare:${s.source.id}`]);
    expect(inspected.plan?.complete).toBe(true);
    expect(inspected.plan?.supporters.some(p=>p.cardRef === s.supporter.id)).toBe(true);
    expect(inspected.plan?.sponsorships.some(p=>p.cardRef === s.recruit.id && p.sponsorRef !== s.supporter.id)).toBe(true);
    must(s.e.apply(HUMAN,{...answer.command,matchId:s.e.state.matchId,commandId:"planned-declare"}));
    for (let n=0;n<20 && s.e.state.phase !== "draw";n++) {
      const p=s.e.state.pending; if(!p)break;
      if(p.chooserSeat===HUMAN) await s.act();
      else {const observation=s.e.project(p.chooserSeat);must(s.e.apply(p.chooserSeat,{...(await new LegalPassAgent().decide({observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}})).command,matchId:s.e.state.matchId,commandId:`other-${s.e.state.version}`}));}
      if(s.e.state.conflicts.some(c=>c.commitments.some(p=>p.instanceId===s.supporter.id)) && s.e.state.instances[s.recruit.id].zone === "support")break;
    }
    expect(s.agent.inspectPlan().revisions,JSON.stringify(s.agent.inspectPlan())).toBe(1);
    expect(s.e.state.instances[s.recruit.id].zone).toBe("support");
    expect(s.e.state.conflicts.some(c=>c.commitments.some(p=>p.instanceId === s.supporter.id && p.role === "support"))).toBe(true);
  });
  it("declines a conflict when no complete allocation can earn its reward", async () => {
    const s=setup();
    s.supporter.rotated=true; s.recruit.rotated=true;
    // No faction influence remains for recruitment; a held card is not ready support.
    factionOf(s.e,HUMAN).appliedInfluence=10;
    s.e.state.pending=null;s.e["promptConflict"]();
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual(["decline"]);
  });
  it("can declare with a native recruit-then-support plan rather than requiring an already-ready supporter", async () => {
    const s=setup();s.supporter.rotated=true;
    s.e.state.pending=null;s.e["promptConflict"]();
    const answer=await s.agent.decide(s.input());
    expect(answer.command.args.optionIds).toEqual([`declare:${s.source.id}`]);
    const plan=s.agent.inspectPlan().plan!;
    expect(plan.supporters.some(p=>p.cardRef===s.recruit.id)).toBe(true);
    expect(plan.sponsorships.some(p=>p.cardRef===s.recruit.id && p.sponsorRef===s.sponsor.id)).toBe(true);
    const sponsorIndex=plan.steps.findIndex(step=>step.optionIds.includes(`sponsor:${s.recruit.id}`));
    const supportIndex=plan.steps.findIndex(step=>step.optionIds.some(id=>id.startsWith(`support:${s.recruit.id}:`)));
    expect(sponsorIndex).toBeGreaterThanOrEqual(0);expect(supportIndex).toBeGreaterThan(sponsorIndex);
  });
  it("revises after an opponent changes the board and checks priorities at every opportunity", async () => {
    const s=setup(); await s.act();
    while(s.e.state.pending && s.e.state.pending.chooserSeat!==HUMAN)must(play(s.e,s.e.state.pending.chooserSeat,"decline"));
    const before=s.agent.inspectPlan();
    s.supporter.rotated=true; // Represents an intervening public rotation effect.
    s.e.state.version++;
    s.e.state.pending=null;s.e.state.phase="action";s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);
    const answer=await s.agent.decide(s.input());
    expect(s.agent.inspectPlan().revisions).toBeGreaterThan(before.revisions);
    expect(s.agent.inspectPlan().priorityChecks).toBeGreaterThan(before.priorityChecks);
    expect(s.agent.inspectPlan().plan?.complete).toBe(true);
    expect(s.agent.inspectPlan().plan?.supporters.some(p=>p.cardRef===s.recruit.id)).toBe(true);
    expect(answer.command.args.optionIds).not.toContain(`support:${s.supporter.id}:${s.e.state.conflicts[0]?.id}`);
  });
  it("compares development with conflict support rather than overbooking the only sponsor", async () => {
    const s=setup();
    s.sponsor.rotated=true;
    // This recruit cannot replace our only supporter and is valuable enough
    // that developing it wins the comparison with spending the conflict card.
    s.catalog.set(s.recruit.definitionId,{...s.catalog.get(s.recruit.definitionId)!,printedAbilities:{diplomacy:0,intrigue:40}});
    const agent=new TurnPlanningAgent(s.catalog.values());
    const answer=await agent.decide(s.input());
    expect(answer.command.args.optionIds).toEqual(["decline"]);
    expect(agent.inspectPlan().plan?.sponsorships.some(p=>p.cardRef===s.recruit.id && p.sponsorRef===s.supporter.id)).toBe(true);
    expect(agent.inspectPlan().plan?.supporters).toEqual([]);
  });
  it("does not depend on actual hidden hands, draw order, or shuffle RNG", async () => {
    const s=setup(), input=s.input();
    const first=await new TurnPlanningAgent(s.catalog.values()).decide(input);
    s.e.state.deckOrder[HUMAN].reverse();s.e.state.deckOrder[NARN].reverse();
    s.e.state.randomState=123456;
    for(const card of Object.values(s.e.state.instances))if(card.ownerSeat===NARN && card.zone==="hand")card.definitionId="fixture.event.gain-one";
    const other=s.input();
    expect(other.observation).toEqual(input.observation);
    expect(other.planningState).toEqual(input.planningState);
    expect(await new TurnPlanningAgent(s.catalog.values()).decide(other)).toEqual(first);
  });
  it("rebuilds a live turn plan after a controller restart", async () => {
    const s=setup();await s.act();
    while(s.e.state.pending && s.e.state.pending.chooserSeat!==HUMAN)must(play(s.e,s.e.state.pending.chooserSeat,"decline"));
    const restarted=new TurnPlanningAgent(s.catalog.values()), input=s.input();
    const answer=await restarted.decide(input);
    expect(input.decision.options.some(o=>o.id===(answer.command.args.optionIds as string[])[0])).toBe(true);
    expect(restarted.inspectPlan().plan?.complete).toBe(true);
    expect(restarted.inspectPlan().plan?.supporters.length).toBeGreaterThan(0);
  });
  it("ends a conditional plan at a draw instead of predicting the hidden card", async () => {
    const s=setup();s.supporter.rotated=s.sponsor.rotated=true;s.e["moveZone"](s.source,"discard");
    const definition=[...s.catalog.values()].find(d=>{
      const event=getBehavior(d.behaviorRefsByRuleset[s.e.state.manifest.rulesetId])?.event;
      return d.primaryType==="event" && event?.target==="none" && event.ops.length>0 && event.ops.every(op=>op.op==="drawCards") && (event.influenceCost??0)<=2;
    })!;
    expect(definition).toBeDefined();
    const draw=injectCard(s.e,HUMAN,definition,"hand");
    s.e.state.phase="action";s.e.state.substep="actions";s.e.state.pending=null;s.e["promptAction"](false);
    const before=s.e.snapshot(), answer=await s.agent.decide(s.input());
    expect(answer.command.args.optionIds).toEqual([`play:${draw.id}`]);
    expect(s.agent.inspectPlan().plan?.continuationBoundary).toBe(`play:${draw.id}`);
    expect(s.agent.inspectPlan().plan?.complete).toBe(false);
    expect(s.e.snapshot()).toEqual(before);
  });
  it("uses the shared controller adapter with a redacted planning packet and legal commands", async () => {
    const s=setup();
    const report=await runSeatAgents(s.e,{[HUMAN]:s.agent,[NARN]:new LegalPassAgent()},{maxSteps:192,deadlineMs:5000},8);
    expect(report.decisions).toBe(8);
    expect(s.agent.inspectPlan().priorityChecks).toBeGreaterThan(0);
  });
  it("discards an asynchronous plan when authority advances during its search", async () => {
    const s=setup();
    const concurrent={agentType:s.agent.agentType,agentVersion:s.agent.agentVersion,decide:async (input:Parameters<TurnPlanningAgent["decide"]>[0])=>{
      const timer=setTimeout(()=>must(play(s.e,HUMAN,"decline")),0);
      try{return await s.agent.decide(input);}finally{clearTimeout(timer);}
    }};
    await expect(runSeatAgents(s.e,{[HUMAN]:concurrent,[NARN]:new LegalPassAgent()},{maxSteps:192,deadlineMs:5000},1)).rejects.toThrow("Stale controller decision");
    expect(s.e.state.conflicts).toHaveLength(0);
  });
  it("keeps a legal declaration fallback at a zero search budget and rejects stale public packets", async () => {
    const s=setup();
    expect((await s.agent.decide(s.input({maxSteps:0,deadlineMs:1000}))).command.args.optionIds).toEqual(["decline"]);
    const input=s.input();input.planningState.binding.version--;
    expect((await new TurnPlanningAgent(s.catalog.values()).decide(input)).command.args.optionIds).toEqual(["decline"]);
  });
  it("revises when a public cost changes without a card moving", async () => {
    const s=setup();await s.act();
    while(s.e.state.pending && s.e.state.pending.chooserSeat!==HUMAN)must(play(s.e,s.e.state.pending.chooserSeat,"decline"));
    const before=s.agent.inspectPlan().revisions;
    factionOf(s.e,HUMAN).sponsorDiscount=1;s.e.state.version++;
    await s.agent.decide(s.input());
    expect(s.agent.inspectPlan().revisions).toBeGreaterThan(before);
    expect(s.agent.inspectPlan().plan?.sponsorships.find(p=>p.cardRef===s.recruit.id)?.influenceCost).toBe(1);
  });
  it("interrupts its plan to deny a rival who approaches victory", async () => {
    const s=setup();await s.act();
    while(s.e.state.pending && s.e.state.pending.chooserSeat!==HUMAN)must(play(s.e,s.e.state.pending.chooserSeat,"decline"));
    factionOf(s.e,NARN).influenceRating=19;
    const enemy=Object.values(s.e.state.instances).find(c=>c.controllerSeat===NARN && c.zone==="innerCircle")!;
    const c=conflictFor(s.e,enemy.id);c.initiatorSeat=NARN;c.rewardMargin=1;c.commitments[0].role="support";
    // One point of opposition is sufficient to deny this currently winning reward.
    enemy.printedDelta.diplomacy=1-(s.catalog.get(enemy.definitionId)!.printedAbilities.diplomacy??0);
    s.e.state.version++;s.e.state.pending=null;s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);
    const answer=await s.agent.decide(s.input());
    expect(answer.command.args.optionIds).toEqual([`oppose:${s.supporter.id}:${c.id}`]);
    expect(s.agent.inspectPlan().plan).toBeUndefined();
  });
  it("registers the turn planner as the new-game default and preserves prior policies",()=>{
    const s=setup();
    expect(createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id===DEFAULT_PLAYER_ID)!,s.catalog.values()).agentType).toBe("turn-planning");
    expect(createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id==="heuristic-0.66.0")!,s.catalog.values()).agentVersion).toBe("0.66.0");
  });
});
