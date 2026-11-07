import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {emperorSetup,emperorReplace,HUMAN,NARN,must,chooseAction,injectCard} from "../../../packages/rules-fixtures/src/emperor-mollari-fixtures";
function sessionFor(s:ReturnType<typeof emperorSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Mollari authoritative client choices",()=>{
 it("447 keeps individual transfer choices local until explicit confirmation",async()=>{
  const s=emperorSetup();s.prior.marks={destiny:2,doom:1};must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));const session=sessionFor(s),version=s.engine.state.version;
  await session.chooseLegalAction("local:selection:toggle:mark:destiny:0");expect(s.engine.state.version).toBe(version);expect(s.subject.zone).toBe("hand");await session.chooseLegalAction("local:selection:confirm");expect(s.subject.zone).toBe("innerCircle");expect(s.subject.marks.destiny).toBe(1);expect(s.subject.marks.doom??0).toBe(0);
 });
 for(const id of ["owner:448","owner:449"])it(`${id} exposes immediate free entry during another player's private decision`,async()=>{
  const s=emperorSetup(id);emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand");s.subject.rotated=true;s.engine.state.phase="draw";s.engine.state.pending={decisionId:"secret-parent",chooserSeat:NARN,kind:"list",optional:false,visibility:"chooser",prompt:"Secret A",publicPrompt:"Other player choosing",options:[{id:"a",label:"Secret A"},{id:"b",label:"Secret B"}],min:1,max:1,resume:{flow:"parent"}};
  const session=sessionFor(s);expect(session.observation!.pending!.decision).toBe(null);expect(JSON.stringify(session.observation)).not.toContain("Secret A");const action=session.observation!.legalActions.find(a=>a.id.startsWith("anytime-free:sponsor:")&&a.id.includes(`:${minister.id}:`))!;await session.chooseLegalAction(action.id);expect(minister.zone).toBe("support");expect(s.subject.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(0);
 });
});
