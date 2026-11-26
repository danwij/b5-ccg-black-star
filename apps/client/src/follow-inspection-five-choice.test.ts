import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {matchPresentation} from "./table-preview/match-presentation";
import {turnActionPrompt} from "./turn-action-prompt";
import {followSetup,declareFollow,supportFollow,resolveFollow,HUMAN,NARN,must,injectCard} from "../../../packages/rules-fixtures/src/follow-inspection-five-fixtures";
function sessionFor(s:ReturnType<typeof followSetup>,actor=HUMAN,prompt=false){if(prompt){s.engine.state.cursor=s.engine.state.initiative.indexOf(actor);s.engine["promptAction"](false);}const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(actor);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(actor,message.command));session.observation=s.engine.project(actor);};return session;}
async function review(s:ReturnType<typeof followSetup>,session:MatchSession){while(s.engine.state.pending?.resume.flow==="hand-inspection"){const p=s.engine.state.pending;await session.chooseLegalAction(p.options.some(o=>o.id===`page:${Number(p.resume.page)+1}`)?`page:${Number(p.resume.page)+1}`:"done");}}
describe("Follow-on inspection semantic client choices",()=>{
 it("Precision Strike chooses a hand, privately reviews it, and discards a selected card",async()=>{const s=followSetup("owner:1124",true);for(const c of s.engine["hand"](NARN))s.engine["removeInstance"](c,"discard");const card=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"hand"),c=declareFollow(s);supportFollow(s,c);resolveFollow(s,c);const session=sessionFor(s);await session.chooseLegalAction(NARN);expect(s.engine.project("spectator").cards.some(c=>c.zone==="hand")).toBe(false);await review(s,session);await session.chooseLegalAction(card.id);expect(card.zone).toBe("discard");expect(s.engine.state.pending?.resume.flow).toBe("filter");});
 it("Telepathic Scan renders only the authorized cards on each page and selects one discard", async () => {
   const s = followSetup("owner:1464", true);
   for (let i = 0; i < 6; i++) injectCard(s.engine, NARN, s.catalog.get("fixture.narn.diplomat")!, "hand");
   const c = declareFollow(s); supportFollow(s, c); resolveFollow(s, c);
   const session = sessionFor(s);
   const entries = (s.engine.state.pending!.resume.cards as Array<{id: string}>).map(entry => entry.id);
   expect(entries).toHaveLength(4);
   const unrelated = s.engine["hand"](NARN).find(card => !entries.includes(card.id))!;
   unrelated.revealedHandKey = unrelated.secretKey;
   session.observation = s.engine.project(HUMAN);
   const expectPage = (expected: string[]) => {
     const observation = session.observation!;
     expect(turnActionPrompt(observation)?.inspectionCards?.map(card => card.viewRef)).toEqual(expected);
     const otherOpponent = { ...observation.factions.find(faction => faction.seatId === NARN)!, seatId: "third-seat" };
     const presentation = matchPresentation({ ...observation, factions: [...observation.factions, otherOpponent] }, [], otherOpponent.seatId);
     expect(presentation.faces.filter(face => entries.includes(face.id)).map(face => face.id)).toEqual(expected);
     expect(presentation.state.cards.some(card => entries.includes(card.instanceId))).toBe(false);
     for (const recipient of [NARN, "spectator"]) {
       expect(s.engine.project(recipient).pending?.decision?.inspectionCardRefs).toBeUndefined();
       expect(s.engine.project(recipient).cards.some(card => entries.includes(card.viewRef))).toBe(false);
     }
   };
   expectPage(entries.slice(0, 3));
   await session.chooseLegalAction("page:1");
   expectPage(entries.slice(3));
   await session.chooseLegalAction("page:0");
   expectPage(entries.slice(0, 3));
   await session.chooseLegalAction("done");
   const choice = session.observation!;
   expect(turnActionPrompt(choice)?.actions.map(action => [action.id, action.viewRef, action.showFace])).toEqual(entries.map(id => [id, id, true]));
   expect(matchPresentation(choice, []).faces.filter(face => entries.includes(face.id)).map(face => face.id)).toEqual(entries);
   expect(choice.cards.some(card => entries.includes(card.viewRef))).toBe(false);
   for (const recipient of [NARN, "spectator"]) {
     expect(s.engine.project(recipient).pending?.decision?.inspectionChoices).toBeUndefined();
   }
   await session.chooseLegalAction(entries[1]);
   expect(s.engine.state.instances[entries[1]].zone).toBe("discard");
 });
 it("Truth separates its four-influence inspection from the optional one-influence Event choice",async()=>{const s=followSetup("owner:1513");for(const c of s.engine["hand"](NARN))s.engine["removeInstance"](c,"discard");const event=injectCard(s.engine,NARN,s.catalog.get("fixture.event.spend-three")!,"hand"),session=sessionFor(s,HUMAN,true),plan=s.engine["abilityActionPlans"](HUMAN).find(p=>p.source?.id===s.subject.id)!;await session.chooseLegalAction(`ability-permission:${plan.id}:${plan.payer.id}`);if(s.engine.state.pending?.resume.flow==="ability-permission-target")await session.chooseLegalAction(s.other.ambassadorInstanceId!);expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence).toBe(4);await review(s,session);expect(session.observation?.pending?.decision?.prompt).toContain("1 influence");await session.chooseLegalAction(event.id);expect(s.engine.state.deckOrder[NARN][0]).toBe(event.id);expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence).toBe(5);});
 it("Underutilized Resources leaves its mandatory discard ordering to the affected player",async()=>{const s=followSetup("owner:1587");for(const card of s.engine["hand"](NARN))s.engine["removeInstance"](card,"discard");const cards=[s.catalog.get("fixture.narn.diplomat")!,s.catalog.get("fixture.human.diplomat")!].map(def=>{injectCard(s.engine,NARN,def,"support");return injectCard(s.engine,NARN,def,"hand");}),c=declareFollow(s);supportFollow(s,c);resolveFollow(s,c);const session=sessionFor(s);await review(s,session);expect(s.engine.state.pending?.resume.flow).toBe("discard-command-order");expect(s.engine.state.pending?.chooserSeat).toBe(NARN);const owner=sessionFor(s,NARN);while(s.engine.state.pending?.resume.flow==="discard-command-order")await owner.chooseLegalAction(s.engine.state.pending.options.at(-1)!.id);expect(cards.every(c=>s.engine.state.instances[c.id].zone==="discard")).toBe(true);expect(s.engine.state.pending?.resume.flow).toBe("filter");});
 it("Visions may keep every inspected card and choose a different top-prefix order",async()=>{const s=followSetup("owner:1626",true),before=[...s.engine.state.deckOrder[NARN]],c=declareFollow(s);supportFollow(s,c);resolveFollow(s,c);const session=sessionFor(s);await review(s,session);await session.chooseLegalAction("decline");const order=[before[1],before[0],...before.slice(2,10)];for(const id of order)if(s.engine.state.pending?.resume.flow==="inspection-order")await session.chooseLegalAction(id);expect(s.engine.state.deckOrder[NARN]).toEqual([...order,...before.slice(10)]);expect(s.engine.state.pending?.resume.flow).toBe("filter");});
});
