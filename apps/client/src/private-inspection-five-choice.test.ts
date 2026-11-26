import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {turnActionPrompt} from "./turn-action-prompt";
import {privateInspectionSetup,HUMAN,NARN,must,injectCard} from "../../../packages/rules-fixtures/src/private-inspection-five-fixtures";
function sessionFor(s:ReturnType<typeof privateInspectionSetup>,actor=HUMAN){s.engine.state.cursor=s.engine.state.initiative.indexOf(actor);s.engine["promptAction"](false);const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(actor);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(actor,message.command));session.observation=s.engine.project(actor);};return session;}
describe("Private inspection semantic client choices",()=>{
 it("Centauri Telepath privately chooses a seen hand card to top",async()=>{const s=privateInspectionSetup(),session=sessionFor(s);await session.chooseLegalAction(`activate:${s.subject.id}`);await session.chooseLegalAction(s.other.ambassadorInstanceId!);expect(session.observation?.pending?.decision?.kind).toBe("hand-inspection");const entries=s.engine.state.pending!.resume.cards as Array<{id:string}>;await session.chooseLegalAction("done");await session.chooseLegalAction(entries[0].id);expect(s.engine.state.deckOrder[NARN][0]).toBe(entries[0].id);});
 it("Hidden Knowledge allocates per player then privately chooses each ordered position",async()=>{const s=privateInspectionSetup("owner:636",true),before=[...s.engine.state.deckOrder[NARN]],session=sessionFor(s);await session.chooseLegalAction(`play:${s.subject.id}`);await session.chooseLegalAction("0");await session.chooseLegalAction("2");await session.chooseLegalAction("inspect");await session.chooseLegalAction("done");await session.chooseLegalAction(before[1]);if(s.engine.state.pending?.resume.flow==="inspection-order")await session.chooseLegalAction(before[0]);expect(s.engine.state.deckOrder[NARN].slice(0,2)).toEqual([before[1],before[0]]);});
 it("Snoop shows the inspected contingency to the chooser while keeping it face down", async () => {
   const s = privateInspectionSetup("owner:1372");
   s.subject.attachedTo = s.host.id;
   const target = injectCard(s.engine, NARN, s.catalog.get("owner:994")!, "support");
   target.faceDown = true;
   target.attachedTo = s.other.ambassadorInstanceId;
   const session = sessionFor(s);
   const plan = s.engine["abilityActionPlans"](HUMAN).find(plan => plan.source?.id === s.subject.id)!;
   await session.chooseLegalAction(`ability-permission:${plan.id}:${s.host.id}`);
   if (s.engine.state.pending?.resume.flow === "ability-permission-target") await session.chooseLegalAction(target.id);
   expect(session.observation?.cards.find(card => card.viewRef === target.id)?.definitionId).toBe(target.definitionId);
   expect(turnActionPrompt(session.observation!)?.inspectionCards?.map(card => card.viewRef)).toEqual([target.id]);
   expect(s.engine.project("spectator").cards.some(card => card.definitionId === target.definitionId)).toBe(false);
   await session.chooseLegalAction("done");
   expect(target.faceDown).toBe(true);
   expect(s.host.rotated).toBe(true);
 });
 it("Looking Ahead shows the top card beside the option to leave it in place", async () => {
   const s = privateInspectionSetup("owner:823");
   const top = s.engine.state.deckOrder[HUMAN][0];
   const session = sessionFor(s);
   await session.chooseLegalAction(`activate:${s.subject.id}`);
   await session.chooseLegalAction("done");
   expect(turnActionPrompt(session.observation!)?.actions).toEqual([
     { id: "decline", label: "Leave the deck in its original order" },
     { id: top, label: s.catalog.get(s.engine.state.instances[top].definitionId)!.name, viewRef: top, showFace: true },
   ]);
   expect(s.engine.project(NARN).pending?.decision?.inspectionChoices).toBeUndefined();
   await session.chooseLegalAction(top);
   expect(s.engine.state.deckOrder[HUMAN].at(-1)).toBe(top);
 });
 it("Inflexible Plans retains the selected duplicate Event through semantic choices",async()=>{const s=privateInspectionSetup("owner:693",true);for(const c of s.engine["hand"](NARN))s.engine["removeInstance"](c,"discard");const a=injectCard(s.engine,NARN,s.catalog.get("fixture.event.spend-three")!,"hand"),b=injectCard(s.engine,NARN,s.catalog.get("fixture.event.spend-three")!,"hand"),session=sessionFor(s);await session.chooseLegalAction(`play:${s.subject.id}`);if(s.engine.state.pending?.resume.flow==="target")await session.chooseLegalAction(s.other.ambassadorInstanceId!);await session.chooseLegalAction("done");await session.chooseLegalAction(b.id);expect(a.zone).toBe("discard");expect(b.zone).toBe("hand");});
});
