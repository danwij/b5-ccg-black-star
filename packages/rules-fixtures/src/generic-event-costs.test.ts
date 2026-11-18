import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { bindPrintedEventCost, getBehavior, genericEventBehavior } from "@b5/card-behaviors";
import { startAction, HUMAN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";

// R1 v1.3b p4, Influence Cost: required to bring the card into play.
const corrections = [
  ["owner:26",3], ["owner:100",4], ["owner:273",1], ["owner:274",1], ["owner:278",2],
  ["owner:320",1], ["owner:430",1], ["owner:638",2], ["owner:704",1], ["owner:894",1],
  ["owner:1111",1], ["owner:1156",12], ["owner:1488",5], ["owner:1588",1], ["owner:1602",1],
] as const;
const catalog=catalogMap();
function setup(id:string) {
  const engine=startAction(), seat=factionOf(engine,HUMAN);
  seat.influenceRating=30;seat.appliedInfluence=0;
  engine.state.instances[seat.ambassadorInstanceId!].marks.conspiracy=1;
  injectCard(engine,HUMAN,catalog.get("owner:54")!,"support");
  injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"support");
  injectCard(engine,HUMAN,catalog.get("owner:54")!,"outside");
  const source=injectCard(engine,HUMAN,catalog.get(id)!,"hand");
  const prompt=()=>{engine.state.phase="action";engine.state.passMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);};
  prompt();return {engine,seat,source,prompt};
}

describe("printed event costs survive shared behavior compilation",()=>{
  it.each(corrections)("%s quotes and pays %s influence, and rejects insufficient influence",(id,cost)=>{
    const s=setup(id), option=s.engine.state.pending!.options.find(o=>o.id===`play:${s.source.id}`);
    expect(option, catalog.get(id)!.name).toBeDefined();
    expect(option).toMatchObject({ influenceCost: cost });
    expect(option!.label).toContain(`Influence ${cost}.`);
    const snapshot=s.engine.snapshot();
    s.seat.appliedInfluence=30-(cost-1);s.prompt();
    expect(s.engine.project(HUMAN).legalActions.some(o=>o.id===`play:${s.source.id}`)).toBe(false);
    const before=structuredClone(s.engine.state);
    expect(play(s.engine,HUMAN,`play:${s.source.id}`).ok).toBe(false);
    // Rejections retain an idempotency receipt, but cannot change gameplay.
    expect({ ...s.engine.state, receipts: before.receipts }).toEqual(before);
    s.engine.restore(snapshot);
    must(play(s.engine,HUMAN,`play:${s.source.id}`));
    for(let i=0;i<12 && s.engine.state.pending?.chooserSeat===HUMAN && s.engine.state.pending.kind!=="action";i++){
      const p=s.engine.state.pending;
      must(play(s.engine,HUMAN,p.options.find(o=>o.id!=="decline")?.id??p.options[0]!.id));
    }
    expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(cost);
    expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.source.id)?.influencePaid).toBe(cost);
  });

  it("Meditation draws two, spends exactly one, and snapshot replay agrees",()=>{
    const s=setup("owner:894"), snapshot=s.engine.snapshot();
    const beforeHand=s.engine.project(HUMAN).hand.length, beforeDeck=s.engine.state.deckOrder[HUMAN].length;
    must(play(s.engine,HUMAN,`play:${s.source.id}`));
    expect(s.engine.project(HUMAN).hand.length).toBe(beforeHand+1);
    expect(s.engine.state.deckOrder[HUMAN]).toHaveLength(beforeDeck-2);
    expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(1);
    expect(s.engine.state.instances[s.source.id].zone).toBe("discard");
    const settled=s.engine.project(HUMAN);
    s.engine.restore(snapshot);must(play(s.engine,HUMAN,`play:${s.source.id}`));
    expect(s.engine.project(HUMAN)).toEqual(settled);
  });

  it("binds each printing independently and preserves explicit zero and undefined distinctions",()=>{
    const one=getBehavior(bindPrintedEventCost("event.draw-2",1))!;
    const three=getBehavior(bindPrintedEventCost("event.draw-2",3))!;
    expect(one.event!.influenceCost).toBe(1);expect(three.event!.influenceCost).toBe(3);
    expect(getBehavior(bindPrintedEventCost("event.draw-2",0))!.event!.influenceCost).toBe(0);
    expect(bindPrintedEventCost("event.draw-2",null)).toBeUndefined();
    expect(bindPrintedEventCost("event.draw-2",-1)).toBeUndefined();
    expect(getBehavior("event.draw-2")!.event!.influenceCost).toBe(0);
    expect(one.event!.ops).toEqual(three.event!.ops);
    expect(bindPrintedEventCost("event.forces-collide",8)).toBe("event.forces-collide");
  });

  it("still plays an explicitly free event with no available influence",()=>{
    const s=setup("fixture.event.gain-one");
    s.seat.appliedInfluence=s.seat.influenceRating;s.prompt();
    expect(s.engine.project(HUMAN).legalActions.find(o=>o.id===`play:${s.source.id}`)?.label).toContain("Influence 0.");
    must(play(s.engine,HUMAN,`play:${s.source.id}`));
    expect(s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.source.id)?.influencePaid).toBe(0);
    expect(s.seat.appliedInfluence).toBe(30);
  });

  it("audits every enabled owner generic event against its own printed cost",()=>{
    const events=[...catalog.values()].filter(c=>c.id.startsWith("owner:")&&c.primaryType==="event"&&c.coverageByRuleset["published-original-v1"]==="enabled");
    for(const card of events){const ref=card.behaviorRefsByRuleset["published-original-v1"]!;
      if(genericEventBehavior(ref.split("@cost=")[0]!))expect(getBehavior(ref)?.event?.influenceCost,card.name).toBe(card.printedCost);
    }
    expect(events).toHaveLength(352); // Includes Coincidence, Puppeteer, Prolonged Talks and The Third Age; each generic printing still checks its price.
  });
});
