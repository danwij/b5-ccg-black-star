import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {setup,sponsor,peaceOrderRefs,HUMAN,NARN,must,injectCard,conflictFor} from "../../../packages/rules-fixtures/src/peace-and-order-five-fixtures";
function client(s:ReturnType<typeof setup>){const c=new MatchSession();c.lobby={matchId:s.e.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.e.project(HUMAN);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected a semantic command");must(s.e.apply(HUMAN,m.command));c.observation=s.e.project(HUMAN);};return c;}
describe("peace and order five semantic choices",()=>{
 for(const id of Object.keys(peaceOrderRefs))it(`${id} uses the public sponsor and applicable activation choices`,async()=>{const s=setup(id);s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);const c=client(s);await c.chooseLegalAction(`sponsor:${s.source.id}`);for(let n=0;n<8&&s.e.state.pending?.resume.flow!=="action";n++){const p=s.e.state.pending!;await c.chooseLegalAction(p.options.some(o=>o.id===s.ambassador.id)?s.ambassador.id:p.options[0].id);}expect(s.e.state.instances[s.source.id].zone).toBe(id==="owner:432"?"support":"agenda");
 if(id==="owner:1019"||id==="owner:1322"||id==="owner:1542"||id==="owner:1558"){
 let conflict;if(id==="owner:1558")injectCard(s.e,NARN,s.catalog.get("owner:295")!,"support");if(id==="owner:1019"){conflict=conflictFor(s.e,s.ambassador.id);conflict.initiatorSeat=NARN;conflict.targetFactionSeat=HUMAN;conflict.commitments=[];}if(id==="owner:1542")s.e.state.shadowInfluence=12;
 s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);c.observation=s.e.project(HUMAN);expect(s.e.state.pending?.options.some(o=>o.id===`activate:${s.source.id}`)).toBe(true);await c.chooseLegalAction(`activate:${s.source.id}`);for(let n=0;n<8&&s.e.state.pending?.resume.flow!=="action";n++){const p=s.e.state.pending!,option=p.options.some(o=>o.id==="babylon")?"babylon":conflict&&p.options.some(o=>o.id===conflict!.id)?conflict.id:p.options[0].id;await c.chooseLegalAction(option);}if(id==="owner:1322")expect(s.e["markTotal"](s.e.state.instances[s.ambassador.id],"vorlon")).toBe(0);else expect(s.e.state.instances[s.source.id].rotated).toBe(true);
 }
 });
});
