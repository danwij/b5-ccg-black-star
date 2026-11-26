import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {turnActionPrompt} from "./turn-action-prompt";
import {deckInspectionSetup,HUMAN,NARN,must,injectCard} from "../../../packages/rules-fixtures/src/deck-hand-inspection-fixtures";
function sessionFor(s:ReturnType<typeof deckInspectionSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Deck inspection semantic player choices",()=>{
 it("Abbut's deck review shows the first page of the bottom ten in deck order", async () => {
   const s = deckInspectionSetup();
   s.engine["promptAction"](false);
   const session = sessionFor(s);
   await session.chooseLegalAction(`activate:${s.subject.id}`);
   expect(session.observation!.legalActions.map(action => action.id)).toEqual(["inspect", "conversion"]);
   await session.chooseLegalAction("inspect");
   await session.chooseLegalAction(s.other.ambassadorInstanceId!);
   const firstPage = s.engine.state.deckOrder[NARN].slice(-10).slice(0, 3);
   expect(session.observation!.cards.filter(card => card.zone === "deck").map(card => card.viewRef)).toEqual(firstPage);
   expect(turnActionPrompt(session.observation!)?.inspectionCards?.map(card => card.viewRef)).toEqual(firstPage);
   expect(s.engine.project(NARN).cards.filter(card => card.zone === "deck")).toHaveLength(0);
 });
 for(const id of ["owner:1151","owner:1152"])it(`${id}: inspection exposes a private optional bottom choice`,async()=>{const s=deckInspectionSetup(id),before=[...s.engine.state.deckOrder[HUMAN]];s.engine["promptAction"](false);const session=sessionFor(s);await session.chooseLegalAction(`activate:${s.subject.id}`);await session.chooseLegalAction("done");expect(session.observation!.legalActions.map(a=>a.id)).toEqual(["decline",...before.slice(0,2)]);expect(s.engine.project(NARN).pending?.decision).toBeNull();await session.chooseLegalAction(before[1]);expect(s.engine.state.deckOrder[HUMAN]).toEqual([before[0],...before.slice(2),before[1]]);});
 it("Portents toggles a real subset and confirms before rotating",async()=>{const s=deckInspectionSetup("owner:1113",true),base=s.catalog.get("fixture.human.diplomat")!,def={...base,id:"fixture.ui-seeress",identityKey:"fixture.ui-seeress",boldTraits:["Seeress"]};s.catalog.set(def.id,def);const a=injectCard(s.engine,HUMAN,def,"support"),b=injectCard(s.engine,HUMAN,def,"support");s.engine["promptAction"](false);const session=sessionFor(s);await session.chooseLegalAction(`play:${s.subject.id}`);await session.chooseLegalAction(`local:selection:toggle:${b.id}`);expect(a.rotated).toBe(false);expect(b.rotated).toBe(false);await session.chooseLegalAction("local:selection:confirm");expect(a.rotated).toBe(false);expect(b.rotated).toBe(true);await session.chooseLegalAction(`seat:${NARN}`);expect(s.engine.state.pending?.resume.flow).toBe("hand-inspection");});
 it("Ranger Operations offers another player and reveals the authoritative top card",async()=>{const s=deckInspectionSetup("owner:1199"),top=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"deck");s.engine.state.deckOrder[NARN]=[top.id,...s.engine.state.deckOrder[NARN].filter(id=>id!==top.id)];s.engine["promptAction"](false);const session=sessionFor(s);await session.chooseLegalAction(`activate:${s.subject.id}`);expect(top.zone).toBe("support");expect(session.observation!.cards.find(c=>c.viewRef===top.id)?.definitionId).toBe(top.definitionId);});
});
