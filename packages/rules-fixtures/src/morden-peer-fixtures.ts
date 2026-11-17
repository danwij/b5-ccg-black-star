import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,HUMAN,NARN,pick} from "./ongoing-twenty-fixtures";
import {serviceChoice,serviceRestart} from "./finite-services-five-fixtures";
import {runReaction} from "./reactions-twenty-fixtures";
/** R2:p75:e7–8 + R1 Draw: extra influence pays marked-card entry, never purchases into hand. */
export function probeMordenPeer(definition:CardDefinition,peer?:CardDefinition,restart=false){
 const s=runReaction(serviceSetup(definition.id));if(!peer)return s;
 const sampled=put(s,HUMAN,peer,"deck"),beforePurse=structuredClone(s.seat.reactionShadowUses),beforeUses=(beforePurse??[]).reduce((n,g)=>n+g.amount,0);
 expect(beforeUses).toBe(1);expect(s.engine["reactionShadowBudget"](HUMAN).reduce((n,g)=>n+g.amount,0)).toBe(2);
 s.engine.state.deckOrder[HUMAN]=[sampled.id,...s.engine.state.deckOrder[HUMAN].filter(id=>id!==sampled.id)];
 s.engine.state.phase="draw";s.engine.state.substep="buy";s.engine.state.pending=null;s.engine.state.resumeStack=[];s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.appliedInfluence=s.seat.influenceRating-3;
 s.engine["offerBuy"](HUMAN);expect(s.engine.state.pending!.options.some(o=>o.id==="buy")).toBe(true);
 // Revalidate a formerly affordable offer after its ordinary influence is unavailable.
 s.seat.appliedInfluence=s.seat.influenceRating;const failed=serviceChoice(s,"buy",restart);expect(failed.ok).toBe(false);expect(s.engine.state.instances[sampled.id].zone).toBe("deck");expect(s.seat.reactionShadowUses).toEqual(beforePurse);
 s.seat.appliedInfluence=s.seat.influenceRating-3;const ordinary=s.seat.appliedInfluence;pick(s,"buy",restart);expect(s.engine.state.instances[sampled.id].zone).toBe("hand");expect(s.seat.appliedInfluence-ordinary).toBe(3);expect(s.seat.reactionShadowUses).toEqual(beforePurse);expect(JSON.stringify(s.engine.project(NARN))).not.toContain(sampled.id);
 if(restart){const before=s.engine.snapshot(),h=s.engine.project(HUMAN),n=s.engine.project(NARN);serviceRestart(s);expect(s.engine.snapshot()).toEqual(before);expect(s.engine.project(HUMAN)).toEqual(h);expect(s.engine.project(NARN)).toEqual(n);}return s;
}
