import {describe,it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {Engine,HeuristicAgent,LegalPassAgent,currentAbility} from "@b5/engine-kernel";
import {startAction,HUMAN,NARN,factionOf,must,play} from "./helpers";
import {injectCard,restart} from "./peace-and-order-five-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
const named=(name:string)=>[...catalogMap().values()].find(c=>c.name===name)!;
const bot=(e:Engine)=>new HeuristicAgent(e["deps"].catalog.values());
function setup(){const e=startAction();factionOf(e,HUMAN).influenceRating=18;factionOf(e,HUMAN).appliedInfluence=0;factionOf(e,NARN).influenceRating=19;return e;}
function menu(e:Engine){e.state.phase="action";e.state.cursor=e["turnOrder"]().indexOf(HUMAN);e["promptAction"](false);}
function input(e:Engine,allowed?:string[]){const observation=e.project(e.state.pending!.chooserSeat),decision=observation.pending!.decision!;if(allowed)decision.options=decision.options.filter(o=>allowed.includes(o.id));return {observation,decision,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};}
async function finish(e:Engine){for(let n=0;n<12&&e.state.pending&&e.state.pending.resume.flow!=="action";n++){const i=input(e);must(e.apply(e.state.pending.chooserSeat,(await(e.state.pending.chooserSeat===HUMAN?bot(e):new LegalPassAgent()).decide(i)).command));}}
function recovery(){const e=setup(),source=injectCard(e,HUMAN,named("Carpe Diem"),"hand"),target=injectCard(e,HUMAN,e["deps"].catalog.get("fixture.event.power")!,"discard");injectCard(e,HUMAN,e["deps"].catalog.get("fixture.event.gain-one")!,"discard");return {e,source,target};}
function strike(){const e=setup(),source=injectCard(e,HUMAN,named("Shadow Strike"),"hand"),target=injectCard(e,NARN,e["deps"].catalog.get("fixture.narn.cruiser")!,"support");const ambassador=e.state.instances[factionOf(e,HUMAN).ambassadorInstanceId!];ambassador.marks.shadow=2;e.state.shadowInfluence=4;return {e,source,target,ambassador};}
describe("Carpe Diem scoring",()=>{
 it("recovers the useful event then executes its native payoff",async()=>{const s=recovery();menu(s.e);const id=`play:${s.source.id}`,i=input(s.e,[id,"pass"]);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));const copy=restart(s.e);expect((await bot(copy).decide(input(copy))).command.args.optionIds).toEqual((await bot(s.e).decide(input(s.e))).command.args.optionIds);await finish(s.e);expect(s.e.state.instances[s.target.id].zone).toBe("hand");expect(factionOf(s.e,HUMAN).appliedInfluence).toBe(5);menu(s.e);const next=input(s.e,[`play:${s.target.id}`,"pass"]);expect((await bot(s.e).decide(next)).command.args.optionIds).toEqual([`play:${s.target.id}`]);must(s.e.apply(HUMAN,(await bot(s.e).decide(next)).command));await finish(s.e);expect(factionOf(s.e,HUMAN).powerBonus).toBe(3);});
 it("declines paying five to retrieve a one-influence event",async()=>{const s=recovery();s.target.zone="removed";menu(s.e);expect((await bot(s.e).decide(input(s.e,[`play:${s.source.id}`,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it("preserves an adequate held alternative",async()=>{const s=recovery();injectCard(s.e,HUMAN,s.e["def"](s.target),"hand");menu(s.e);const i=input(s.e,[`play:${s.source.id}`,"pass"]);expect(i.decision.options.find(o=>o.id.startsWith("play:"))!.eventRetrieval!.find(q=>q.targetRef===s.target.id)!.heldAlternative).toBe(true);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual(["pass"]);});
 it("withholds a followup that cannot be paid after recovery",()=>{const s=recovery();s.target.definitionId=named("Long Term Investment").id;factionOf(s.e,HUMAN).appliedInfluence=7;menu(s.e);expect(input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.eventRetrieval!.find(q=>q.targetRef===s.target.id)!.followup).toBeUndefined();});
 it("prices ordinary and temporary influence through native payment",async()=>{const s=recovery();const seat=factionOf(s.e,HUMAN);seat.influenceRating=3;seat.temporaryInfluence=10;menu(s.e);const q=input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.eventRetrieval![0];expect(q.appliedInfluence).toBe(3);expect(q.temporaryInfluence).toBe(8);must(play(s.e,HUMAN,`play:${s.source.id}`));await finish(s.e);expect(factionOf(s.e,HUMAN).appliedInfluence).toBe(q.appliedInfluence);expect(factionOf(s.e,HUMAN).temporaryInfluence).toBe(q.temporaryInfluence);});
 it("does not recurse through discarded copies of Carpe Diem",()=>{const s=recovery();injectCard(s.e,HUMAN,named("Carpe Diem"),"discard");menu(s.e);expect(input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.eventRetrieval!.some(q=>q.followup?.eventRetrieval)).toBe(false);});
 it("keeps quotes read-only and independent of opposing hidden cards",()=>{const s=recovery();menu(s.e);const before=JSON.stringify(s.e.snapshot());s.e["eventRetrievalPreviews"](HUMAN,s.source);s.e["shadowStrikePreviews"](HUMAN,s.source);const a=bot(s.e).rank(input(s.e));expect(JSON.stringify(s.e.snapshot())).toBe(before);for(const c of Object.values(s.e.state.instances))if(c.ownerSeat===NARN&&["hand","deck"].includes(c.zone))c.definitionId=named("Shadow Strike").id;s.e.state.deckOrder[NARN].reverse();menu(s.e);expect(bot(s.e).rank(input(s.e))).toEqual(a);});
 it("withholds concealed-board plans",()=>{const s=recovery();injectCard(s.e,NARN,named("Warrior Caste"),"support").faceDown=true;menu(s.e);expect(input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.eventRetrieval).toBeUndefined();});
 it("quotes an explicitly selected duplicate of an allowed event definition",()=>{const s=recovery(),duplicate=injectCard(s.e,HUMAN,s.e["def"](s.target),"discard");expect(s.e["eventRetrievalPreviews"](HUMAN,s.source,duplicate.id)![0].targetRef).toBe(duplicate.id);});
 it("excludes opposing discards and unavailable first-action events",()=>{const s=recovery(),foreign=injectCard(s.e,NARN,s.e["def"](s.target),"discard"),early=injectCard(s.e,HUMAN,named("Raising the Stakes"),"discard");const q=s.e["eventRetrievalPreviews"](HUMAN,s.source)!;expect(q.some(q=>q.targetRef===foreign.id)).toBe(false);expect(q.find(q=>q.targetRef===early.id)!.followup).toBeUndefined();});
 it("does not query unreviewed future event legality even for a held duplicate",()=>{const s=recovery(),unknown=named("Conscription");const discarded=injectCard(s.e,HUMAN,unknown,"discard");injectCard(s.e,HUMAN,unknown,"hand");const original=s.e["eventPlayLegal"].bind(s.e);s.e["eventPlayLegal"]=(actor,card)=>{if(card.definitionId===unknown.id)throw new Error("Unreviewed future search");return original(actor,card);};const q=s.e["eventRetrievalPreviews"](HUMAN,s.source)!.find(q=>q.targetRef===discarded.id)!;expect(q.followup).toBeUndefined();expect(q.heldAlternative).toBe(false);});
 it.each([true,false])("prices recovery then a real Shadow Strike, affordable=%s",async affordable=>{const s=strike(),leader=s.e.state.instances[factionOf(s.e,NARN).ambassadorInstanceId!];leader.leaderOf=s.target.id;s.e.state.shadowInfluence=5;s.e["moveZone"](s.source,"discard");const recovery=injectCard(s.e,HUMAN,named("Carpe Diem"),"hand");if(!affordable)factionOf(s.e,HUMAN).appliedInfluence=9;menu(s.e);const id=`play:${recovery.id}`,i=input(s.e,[id,"pass"]);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([affordable?id:"pass"]);if(!affordable)return;must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await finish(s.e);menu(s.e);must(s.e.apply(HUMAN,(await bot(s.e).decide(input(s.e,[`play:${s.source.id}`,"pass"]))).command));await finish(s.e);expect(s.e.state.instances[s.target.id].neutralized).toBe(true);expect(s.e.state.instances[leader.id].neutralized).toBe(true);expect(factionOf(s.e,HUMAN).appliedInfluence).toBe(10);});
 it("limits recovery planning without limiting native targets",()=>{const s=recovery();for(let n=0;n<20;n++)injectCard(s.e,HUMAN,{...s.e["def"](s.target),id:`fixture.extra-event-${n}`},"discard");menu(s.e);expect(input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.eventRetrieval!.length).toBe(16);expect(s.e["ordinaryEventTargets"](HUMAN,s.source).length).toBe(22);});
});
describe("Shadow Strike scoring",()=>{
 it("selects native neutralization including a fleet leader",async()=>{const s=strike(),leader=s.e.state.instances[factionOf(s.e,NARN).ambassadorInstanceId!];leader.leaderOf=s.target.id;s.e.state.shadowInfluence=currentAbility(s.e.state,s.target,s.e["def"](s.target),"military",s.e["deps"].catalog);conflictFor(s.e,s.target.id,"military");menu(s.e);const id=`play:${s.source.id}`,i=input(s.e,[id,"pass"]),q=i.decision.options.find(o=>o.id===id)!.shadowStrike!.find(q=>q.targetRef===s.target.id)!;expect(q.influenceCost).toBe(5);expect(q.neutralizedRefs.includes(leader.id)).toBe(true);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await finish(s.e);expect(s.e.state.instances[s.target.id].neutralized).toBe(true);expect(s.e.state.instances[leader.id].neutralized).toBe(true);expect(factionOf(s.e,HUMAN).appliedInfluence).toBe(5);});
 it("declines the legal paid no-op above Shadow influence",async()=>{const s=strike();s.e.state.shadowInfluence=3;menu(s.e);const i=input(s.e,[`play:${s.source.id}`,"pass"]);expect(i.decision.options.find(o=>o.id.startsWith("play:"))!.shadowStrike!.flatMap(q=>q.neutralizedRefs)).toEqual([]);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual(["pass"]);});
 it("does not neutralize an owned fleet for enemy denial",async()=>{const s=strike();s.target.ownerSeat=s.target.controllerSeat=HUMAN;menu(s.e);expect((await bot(s.e).decide(input(s.e,[`play:${s.source.id}`,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it("does not claim value for an already neutralized target",async()=>{const s=strike();s.target.neutralized=true;menu(s.e);expect((await bot(s.e).decide(input(s.e,[`play:${s.source.id}`,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it.each(["marks","influence"])("respects missing %s",kind=>{const s=strike();if(kind==="marks")s.ambassador.marks.shadow=1;else factionOf(s.e,HUMAN).appliedInfluence=15;menu(s.e);expect(input(s.e).decision.options.some(o=>o.id===`play:${s.source.id}`)).toBe(false);});
 it("uses damaged current Military and inclusive Shadow influence",()=>{const s=strike();s.target.normalDamage=2;s.e.state.shadowInfluence=2;menu(s.e);const q=input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.shadowStrike![0];expect(q.influenceCost).toBe(2);expect(q.neutralizedRefs.includes(s.target.id)).toBe(true);});
 it("leaves authority unchanged while quoting and survives restart",()=>{const s=strike();menu(s.e);const before=JSON.stringify(s.e.snapshot());s.e["eventRetrievalPreviews"](HUMAN,s.source);s.e["shadowStrikePreviews"](HUMAN,s.source);const a=bot(s.e).rank(input(s.e));expect(JSON.stringify(s.e.snapshot())).toBe(before);const copy=restart(s.e);expect(bot(copy).rank(input(copy))).toEqual(a);});
 it("uses Growth in Chaos' native Shadow Strike discount",async()=>{const s=strike();injectCard(s.e,HUMAN,s.e["deps"].catalog.get("owner:608")!,"agenda");menu(s.e);const id=`play:${s.source.id}`,i=input(s.e,[id,"pass"]);expect(i.decision.options.find(o=>o.id===id)!.shadowStrike![0].influenceCost).toBe(1);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await finish(s.e);expect(factionOf(s.e,HUMAN).appliedInfluence).toBe(1);expect(s.e.state.instances[s.target.id].neutralized).toBe(true);});
 it("withholds concealed-board outcomes",()=>{const s=strike();injectCard(s.e,NARN,named("Warrior Caste"),"support").faceDown=true;menu(s.e);expect(input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)!.shadowStrike).toBeUndefined();});

});


it("isolates Shadow Strike targets while sharing pre-effect board measurements",()=>{
 const s=strike();s.e.state.shadowInfluence=20;
 const second=injectCard(s.e,NARN,s.e["def"](s.target),"support");second.printedDelta.military=1;
 const leader=s.e.state.instances[factionOf(s.e,NARN).ambassadorInstanceId!];leader.leaderOf=s.target.id;
 conflictFor(s.e,s.target.id,"military");
 const before=JSON.stringify(s.e.snapshot()),quotes=s.e["shadowStrikePreviews"](HUMAN,s.source)!;
 expect(quotes.some(q=>q.targetRef===s.target.id)).toBe(true);expect(quotes.some(q=>q.targetRef===second.id)).toBe(true);
 for(const target of [s.target,second])expect(s.e["shadowStrikePreviews"](HUMAN,s.source,target.id)).toEqual(quotes.filter(q=>q.targetRef===target.id));
 expect(quotes.find(q=>q.targetRef===s.target.id)!.neutralizedRefs).toContain(leader.id);
 expect(quotes.find(q=>q.targetRef===second.id)!.neutralizedRefs).not.toContain(leader.id);
 expect(JSON.stringify(s.e.snapshot())).toBe(before);
 s.target.neutralized=true;
 const next=JSON.stringify(s.e.snapshot()),updated=s.e["shadowStrikePreviews"](HUMAN,s.source)!;
 expect(updated.some(q=>q.targetRef===s.target.id)).toBe(false);
 expect(s.e["shadowStrikePreviews"](HUMAN,s.source,second.id)).toEqual(updated.filter(q=>q.targetRef===second.id));
 expect(JSON.stringify(s.e.snapshot())).toBe(next);
});

it("refreshes replacement board measurements after marks and control change",()=>{
 const s=strike(),host=s.e.state.instances[factionOf(s.e,NARN).ambassadorInstanceId!];
 const read=()=>{const before=JSON.stringify(s.e.snapshot()),features=s.e["replacementFeatures"]();expect(JSON.stringify(s.e.snapshot())).toBe(before);return features;};
 const initial=read();host.marks.destiny=(host.marks.destiny??0)+1;const marked=read();
 expect(marked.find(f=>f.seatId===NARN)!.marks.destiny).toBe(initial.find(f=>f.seatId===NARN)!.marks.destiny+1);
 host.controllerSeat=HUMAN;const moved=read();
 expect(moved.find(f=>f.seatId===NARN)!.marks.destiny).toBeLessThan(marked.find(f=>f.seatId===NARN)!.marks.destiny);
 expect(moved.find(f=>f.seatId===HUMAN)!.marks.destiny).toBeGreaterThan(marked.find(f=>f.seatId===HUMAN)!.marks.destiny);
});
