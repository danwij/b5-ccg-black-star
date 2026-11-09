import {it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {startAction,HUMAN,factionOf,play,must} from "./helpers";
import {injectCard} from "./card-matrix/inject";

it("R1 p14: Napar'ishu discounts La'shan's sponsorship, not Rimush's promotion",()=>{
 const engine=startAction(),catalog=catalogMap(),seat=factionOf(engine,HUMAN);
 seat.drakh=true;seat.influenceRating=10;seat.appliedInfluence=0;
 const ambassador=engine.state.instances[seat.ambassadorInstanceId!];ambassador.definitionId="owner:286";
 const assistant=injectCard(engine,HUMAN,catalog.get("owner:967")!,"support");
 const rimush=injectCard(engine,HUMAN,catalog.get("owner:1252")!,"support");
 for(let i=0;i<2;i++)injectCard(engine,HUMAN,catalog.get("fixture.human.officer")!,"innerCircle").rotated=true;
 const prompt=()=>{engine.state.phase="action";engine.state.passMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);};
 prompt();const assist=engine.state.pending!.options.find(o=>o.id.startsWith(`assist:${assistant.id}:discount`))!;
 expect(assist).toBeDefined();must(play(engine,HUMAN,assist.id));prompt();
 expect(seat.assistantDiscounts).toHaveLength(1);
 expect(engine["sponsorCost"](seat,catalog.get("owner:1252")!,undefined,ambassador.id)).toBe(7);
 expect(engine["promotionCost"](seat,rimush,ambassador.id)).toBe(11);
 expect(engine.project(HUMAN).legalActions.some(o=>o.id===`promote:${rimush.id}`)).toBe(false);
 seat.influenceRating=11;prompt();
 expect(engine.project(HUMAN).legalActions.some(o=>o.id===`promote:${rimush.id}`)).toBe(true);
 must(play(engine,HUMAN,`promote:${rimush.id}`));
 if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,ambassador.id));
 expect(engine.state.instances[rimush.id].zone).toBe("innerCircle");
 expect(factionOf(engine,HUMAN).appliedInfluence).toBe(11);
 expect(factionOf(engine,HUMAN).assistantDiscounts).toHaveLength(1);
});
