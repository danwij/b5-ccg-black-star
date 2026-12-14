import { describe, expect, it, vi } from "vitest";
import { Engine, TurnPlanningAgent, LegalPassAgent, runSeatAgents, createComputerPlayer, BUILTIN_COMPUTER_PLAYERS, DEFAULT_PLAYER_ID, reconstructPublicState } from "@b5/engine-kernel";
import { reconstructPlanningState } from "../../engine-kernel/src/public-state-reconstruction";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { getBehavior } from "@b5/card-behaviors";
import { conflictFor } from "./passive-wave-fixtures";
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
  it("transfers a reconstructed simulation without aliasing public packet data",()=>{
    const s=setup();s.supporter.continuous.push({sourceId:s.sponsor.id,ability:"diplomacy",amount:1,until:"permanent",createsPsi:false});
    const packet=s.input().planningState,copy=structuredClone(packet);
    const owned=reconstructPlanningState(packet,packet.binding,s.catalog);
    expect(owned).toEqual(reconstructPublicState(packet,packet.binding,s.catalog.values()).engine.state);
    owned.instances[s.supporter.id].continuous[0].amount=9;
    owned.instances[s.supporter.id].marks.destiny=4;owned.factions[0].appliedInfluence=99;
    expect(packet).toEqual(copy);
  });
  it("supports normally when the character has a separate unused draw ability", async () => {
    const s=setup();s.e["moveZone"](s.recruit,"discard");
    s.catalog.set(s.supporter.definitionId,{...s.catalog.get(s.supporter.definitionId)!,behaviorRefsByRuleset:{[s.e.state.manifest.rulesetId]:"character.rotate-draw-1"}});
    const input=s.input(), before=s.e.snapshot();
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
    s.catalog.set(s.recruit.definitionId,{...s.catalog.get(s.recruit.definitionId)!,printedAbilities:{diplomacy:0,intrigue:60}});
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
    // that developing it wins the comparison with spending the conflict card (raised from 40 when 0.69.1 valued a won conflict at 80).
    s.catalog.set(s.recruit.definitionId,{...s.catalog.get(s.recruit.definitionId)!,printedAbilities:{diplomacy:0,intrigue:60}});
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
  it("values a won conflict above a one-rating build (0.69.1)", async () => {
    const e = startAction(), catalog = e["deps"].catalog;
    factionOf(e,HUMAN).influenceRating = 5; factionOf(e,HUMAN).appliedInfluence = 0;
    for (const card of Object.values(e.state.instances)) if (card.controllerSeat === HUMAN && card.zone === "hand") e["moveZone"](card,"discard");
    const source = injectCard(e,HUMAN,catalog.get("fixture.conflict.diplomacy")!,"hand");
    e.state.pending = null; e.state.phase = "conflict"; e.state.substep = "declare"; e.state.cursor = e["turnOrder"]().indexOf(HUMAN);
    for (const f of e.state.factions) f.conflictDeclared = false;
    e["promptConflict"]();
    const agent = new TurnPlanningAgent(catalog.values()), observation = e.project(HUMAN);
    const answer = await agent.decide({observation,decision:observation.pending!.decision!,planningState:e.exportPublicReconstruction(HUMAN),rememberedEvents:[],budget:{maxSteps:192,deadlineMs:5000}});
    // Declining builds influence instead (76); winning the conflict is worth 80 (45 before 0.69.1).
    const attempts = agent.inspectPlan().diagnostics!.attempts;
    expect(attempts.filter(a=>a.declaration==="decline").map(a=>a.score)).toEqual([76,76]);
    expect(attempts.filter(a=>a.declaration===`declare:${source.id}`).map(a=>a.score)).toEqual([80,80]);
    expect(answer.command.args.optionIds).toEqual([`declare:${source.id}`]);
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
  it("registers the turn planner as the only built-in player and the new-game default",()=>{
    const s=setup();
    expect(BUILTIN_COMPUTER_PLAYERS.map(p=>p.id)).toEqual([DEFAULT_PLAYER_ID]);
    const player=createComputerPlayer(BUILTIN_COMPUTER_PLAYERS[0],s.catalog.values());
    expect([player.agentType,player.agentVersion]).toEqual(["turn-planning","0.69.1"]);
  });
});
