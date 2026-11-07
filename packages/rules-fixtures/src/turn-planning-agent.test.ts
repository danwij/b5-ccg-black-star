import { describe, expect, it } from "vitest";
import { TurnPlanningAgent, LegalPassAgent, runSeatAgents, createComputerPlayer, BUILTIN_COMPUTER_PLAYERS, DEFAULT_PLAYER_ID } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { getBehavior } from "@b5/card-behaviors";
import { conflictFor } from "./passive-wave-fixtures";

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
