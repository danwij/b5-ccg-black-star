import {describe,it,expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {factionEnhancementSeats} from "../../engine-kernel/src/faction-enhancement-targets";
import {powerSetup,HUMAN,NARN,must,command,injectCard,powerOf} from "./power-basis-card-fixtures";
function setup(){
 const s=powerSetup(),host=injectCard(s.engine,HUMAN,s.catalog.get("owner:1670")!,"support");
 s.engine.state.isa={exists:true,founderSeat:HUMAN,members:[HUMAN,NARN]};
 // Isolated trusted admission state. We Are One remains blocked: this test does
 // not claim a legal sponsorship/host entry path for that printing yet.
 s.subject.enhancedFactionSeat=undefined;s.subject.attachedTo=host.id;s.subject.isaEnhancementRelay={hostId:host.id,hostGeneration:host.entryGeneration};
 const context={textActive:(card:typeof host)=>!card.suppressed,identity:(card:typeof host)=>s.catalog.get(card.definitionId)!.identityKey};
 return {...s,relayHost:host,context};
}
describe("ISA shared faction-enhancement targeting foundation",()=>{
 it("fans out to current active members, not just the physical sponsor",()=>{const s=setup();expect(factionEnhancementSeats(s.engine.state,s.subject,s.context)).toEqual([HUMAN,NARN]);});
 it("tracks membership changes without phantom card instances",()=>{const s=setup(),count=Object.keys(s.engine.state.instances).length;s.engine.state.isa.members=[NARN];expect(factionEnhancementSeats(s.engine.state,s.subject,s.context)).toEqual([NARN]);s.engine.state.isa.members.push(HUMAN);expect(factionEnhancementSeats(s.engine.state,s.subject,s.context)).toEqual([NARN,HUMAN]);expect(Object.keys(s.engine.state.instances)).toHaveLength(count);});
 it("does not double-count duplicate roster entries or eliminated factions",()=>{const s=setup();s.engine.state.isa.members=[HUMAN,HUMAN,NARN];s.other.eliminated=true;expect(factionEnhancementSeats(s.engine.state,s.subject,s.context)).toEqual([HUMAN]);});
 for(const change of ["generation","attachment","departure","blank","dissolved"])it(`fails closed after host ${change}`,()=>{const s=setup();if(change==="generation")s.relayHost.entryGeneration++;if(change==="attachment")s.subject.attachedTo=null;if(change==="departure")s.engine["removeInstance"](s.relayHost,"removed");if(change==="blank")s.relayHost.suppressed=true;if(change==="dissolved")s.engine.state.isa.exists=false;expect(factionEnhancementSeats(s.engine.state,s.subject,s.context)).toEqual([]);});
 it("ignores the normal copy only for a member targeted by the shared copy",()=>{const s=setup(),normal=injectCard(s.engine,HUMAN,s.definition,"support");normal.enhancedFactionSeat=HUMAN;expect(factionEnhancementSeats(s.engine.state,normal,s.context)).toEqual([]);s.engine.state.isa.members=[NARN];expect(factionEnhancementSeats(s.engine.state,normal,s.context)).toEqual([HUMAN]);});
 it("normal targeting resumes when the relay host is blanked",()=>{const s=setup(),normal=injectCard(s.engine,HUMAN,s.definition,"support");normal.enhancedFactionSeat=HUMAN;s.relayHost.suppressed=true;expect(factionEnhancementSeats(s.engine.state,normal,s.context)).toEqual([HUMAN]);});
 it("R2:p137:e6: each member uses their own unrest to remove one physical shared To Stand Alone",()=>{const s=setup();s.seat.unrest=1;s.other.unrest=2;s.other.influenceRating=20;s.seat.powerBonus=7;s.other.powerBonus=8;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(30);expect(powerOf(s.other,s.engine.state,s.catalog)).toBe(20);const generation=s.subject.entryGeneration;must(command(s.engine,NARN,"discardPowerRestriction",{sourceId:s.subject.id,generation}));expect(s.subject.zone).toBe("discard");expect(s.other.appliedInfluence).toBe(10);expect(s.seat.appliedInfluence).toBe(0);expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(37);expect(powerOf(s.other,s.engine.state,s.catalog)).toBe(28);});
 it("a departed member has no shared removal authority",()=>{const s=setup();s.engine.state.isa.members=[HUMAN];expect(command(s.engine,NARN,"discardPowerRestriction",{sourceId:s.subject.id,generation:s.subject.entryGeneration}).ok).toBe(false);expect(s.engine.state.factions.find(f=>f.seatId===NARN)!.appliedInfluence).toBe(0);});
 it("retains the recipient and payer policy after serialization",()=>{const s=setup();s.other.unrest=1;const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored.project(NARN).legalActions.some(a=>a.id.startsWith("anytime-discard:"))).toBe(true);must(command(restored,NARN,"discardPowerRestriction",{sourceId:s.subject.id,generation:s.subject.entryGeneration}));expect(restored.state.instances[s.subject.id].zone).toBe("discard");});
});
