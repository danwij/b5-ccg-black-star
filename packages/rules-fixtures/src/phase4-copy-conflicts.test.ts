import {LEAGUE} from "./helpers";
import {powerOf} from "../../engine-kernel/src/stats";
import {it,expect} from "vitest";
import {runCopyConflict,propertyCopyConflict,copyConflictSetup,declareCopy} from "./copy-conflict-fixtures";
import {put,HUMAN,NARN,action,settle,pick} from "./ongoing-twenty-fixtures";
for(const restart of [false,true]){
 it(`owner:1675 a lost sponsorship prerequisite does not cancel the declared target R2:p11:e7 restart=${restart}`,()=>{const s=copyConflictSetup("owner:1675");runCopyConflict("owner:1675",restart,s.catalog.get("owner:503")!,"lost-sponsor-mark",s);});
 it(`owner:1675 To the Victor transfers an agenda without replaying sponsorship marks restart=${restart}`,()=>{const s=copyConflictSetup("owner:1675");s.host.marks.vorlon=5;runCopyConflict("owner:1675",restart,s.catalog.get("owner:1044")!,"steal",s);});
 it(`owner:1250 copies converted Defense Treaty with fresh chosen political parties restart=${restart}`,()=>runCopyConflict("owner:1250",restart,undefined,"treaty"));
 it(`owner:1250 To the Victor steals copied enhancement control and retains designated host restart=${restart}`,()=>runCopyConflict("owner:1250",restart,undefined,"steal"));
 it(`owner:1675 To the Victor replaces the recipient agenda using native admission restart=${restart}`,()=>runCopyConflict("owner:1675",restart,undefined,"steal"));
 it(`owner:1675 replaced Seeds of Destruction keeps its native optional return restart=${restart}`,()=>runCopyConflict("owner:1675",restart,undefined,"seeds-return"));
 it(`owner:1250 copies Shadow Tech Upgrade without a sponsor purge R2:p100:e11 restart=${restart}`,()=>runCopyConflict("owner:1250",restart));
 it(`owner:1250 Destiny Fulfilled uses new host's current marks R2:p100:e12 restart=${restart}`,()=>runCopyConflict("owner:1250",restart,undefined,"destiny"));
 it(`owner:1250 departing original enhancement prevents a copy restart=${restart}`,()=>runCopyConflict("owner:1250",restart,undefined,"donor-leaves"));
 it(`owner:1250 departing selected host prevents a copy restart=${restart}`,()=>runCopyConflict("owner:1250",restart,undefined,"destination-leaves"));
 it(`owner:1250 lost conflict creates no enhancement restart=${restart}`,()=>runCopyConflict("owner:1250",restart,undefined,"lose"));
 it(`owner:1675 replaces old agenda with an independent printed snapshot restart=${restart}`,()=>runCopyConflict("owner:1675",restart));
 it(`owner:1675 donor departure preserves declared copy R2:p138:e3 restart=${restart}`,()=>runCopyConflict("owner:1675",restart,undefined,"donor-leaves"));
 it(`owner:1675 lost conflict preserves old agenda restart=${restart}`,()=>runCopyConflict("owner:1675",restart,undefined,"lose"));
}
for(const id of ["owner:1250","owner:1675"])it(`${id} same engine snapshot/restore and restarted native choices settle identically`,()=>propertyCopyConflict(id));
it("owner:1675 cannot replace a Major agenda with non-Major R2:p138:e4",()=>{
 const s=copyConflictSetup("owner:1675"),major=s.catalog.get("owner:91")!,ordinary=s.catalog.get("owner:63")!;
 put(s,HUMAN,major,"agenda");const donor=put(s,NARN,ordinary,"agenda");
 expect(s.engine["copyAgendaAllowed"](HUMAN,s.engine["def"](donor),s.subject)).toBe(false);
});

it("owner:1675 permanent copied Thought Police power retains entry and its nonracial provenance",()=>{
 const initial=copyConflictSetup("owner:1675"),thought=initial.catalog.get("owner:1534")!;
 const s=runCopyConflict("owner:1675",false,thought,"normal",initial),oldBonus=s.seat.powerBonus;
 const card=put(s,NARN,s.catalog.get("fixture.conflict.diplomacy")!),c=s.engine["addConflict"]({origin:"card",cardInstanceId:card.id,behaviorId:"fixture.conflict.diplomacy",type:"diplomacy",initiatorSeat:NARN,war:false,multiSide:false,automaticOpposition:0,resolveFirst:false,rewardMargin:null,faceDown:false});c.status="initiated";
 s.engine.state.phase="action";s.engine.state.substep="actions";s.engine.state.pending=null;s.engine.state.resolvingConflictId=undefined;s.engine.state.resolutionQueue=[];s.engine.state.passMarks=[];s.engine.state.cursor=0;s.engine["promptAction"](false);
 const opponent=put(s,HUMAN,s.make("copy-permanent-opposition","character",{diplomacy:100}));action(s,`oppose:${opponent.id}:${c.id}`);settle(s);
 for(let n=0;n<100&&s.seat.powerBonus===oldBonus;n++){const p=s.engine.snapshot().pending;if(!p)throw Error("Missing native permanent power continuation");if(p.resume.flow==="action")action(s,"pass",p.chooserSeat);else pick(s,p.options.find(o=>o.id==="pass"||o.id==="decline")?.id??p.options[0].id);}
 expect(s.seat.powerBonus).toBe(oldBonus+1);
 expect(s.seat.permanentAgendaPower?.at(-1)).toMatchObject({definitionId:"owner:1675",sourceId:s.subjectId,sourceGeneration:s.subject.entryGeneration,printedRace:null,amount:1});
 for(const key of Object.keys(s.engine.state.tensions))s.engine.state.tensions[key]=3;
 const before=powerOf(s.seat,s.engine.state,s.catalog);put(s,HUMAN,s.catalog.get("owner:287")!);
 expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(before);
});

it("owner:1675 excludes a Hidden Agenda before sponsor requirements and rejects its forged target R2:p50:e1-e2",()=>{
 const s=copyConflictSetup("owner:1675",undefined,true);
 put(s,HUMAN,s.catalog.get("owner:42")!,"agenda");
 const hidden=put(s,NARN,s.catalog.get("owner:63")!,"agenda");hidden.faceDown=true;
 const visible=put(s,LEAGUE,s.catalog.get("owner:91")!,"agenda");
 const c=declareCopy(s,visible.id,undefined,true,hidden.id);
 expect(c.targetCardId).toBe(visible.id);expect(s.engine.state.instances[hidden.id].faceDown).toBe(true);
});
