import {describe,it,expect,vi} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {Engine,HeuristicAgent} from "@b5/engine-kernel";
import {HUMAN,NARN,startAction,factionOf,must,play} from "./helpers";
import {injectCard,restart} from "./peace-and-order-five-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
const named=(name:string)=>[...catalogMap().values()].find(d=>d.name===name)!;
function setup(name:string){const e=startAction();for(const c of Object.values(e.state.instances))if(["support","innerCircle"].includes(c.zone))c.rotated=true;factionOf(e,HUMAN).influenceRating=12;factionOf(e,HUMAN).appliedInfluence=0;factionOf(e,NARN).influenceRating=12;const source=injectCard(e,HUMAN,named(name),"hand");return {e,source};}
function person(e:Engine,seat:string,value:number,zone:"support"|"deck"="support",id=`opportunity-${e.state.nextSerial++}`){const d={...e["deps"].catalog.get("fixture.human.diplomat")!,id,identityKey:id,personalityKey:id,printedAbilities:{diplomacy:value},printedRace:"Human",boldTraits:[],behaviorRefsByRuleset:{}};return injectCard(e,seat,d,zone);}
function menu(e:Engine){e.state.phase="action";e.state.passMarks=[];e.state.cursor=e["turnOrder"]().indexOf(HUMAN);e["promptAction"](false);}
function input(e:Engine){const observation=e.project(HUMAN);return {observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};}
function score(e:Engine,source:string){menu(e);return new HeuristicAgent(e["deps"].catalog.values()).rank(input(e)).find(o=>o.id===`play:${source}`)!;}
function submitted(e:Engine){const counts=new Map<string,number>();for(const c of Object.values(e.state.instances))if(c.ownerSeat===HUMAN)counts.set(c.definitionId,(counts.get(c.definitionId)??0)+1);e.state.submittedDeckLists![HUMAN]={factionRace:"Human",cards:[...counts].map(([definitionId,count])=>({definitionId,count}))};}
function conscription(good=1,bad=0){const s=setup("Conscription");for(const c of s.e["deck"](HUMAN))s.e["moveZone"](c,"discard");s.e.state.deckOrder[HUMAN]=[];const goodDef=person(s.e,HUMAN,8,"deck","good-entry"),badDef=person(s.e,HUMAN,0,"deck","bad-entry");const cards=[goodDef,badDef];for(let n=1;n<good;n++)cards.push(person(s.e,HUMAN,8,"deck","good-entry"));for(let n=1;n<bad;n++)cards.push(person(s.e,HUMAN,0,"deck","bad-entry"));if(!good){goodDef.zone="discard";}if(!bad){badDef.zone="discard";}s.e.state.deckOrder[HUMAN]=cards.filter(c=>c.zone==="deck").map(c=>c.id);const original=s.e["deps"].catalog.get("fixture.conflict.diplomacy")!;const held=injectCard(s.e,HUMAN,{...original,id:"held-income",identityKey:"held-income",behaviorRefsByRuleset:{[s.e.state.manifest.rulesetId]:"conflict.dip-win-inf-1"}},"hand");submitted(s.e);return {...s,cards,held};}
function transfer(name="Block Progress",actor=NARN){const s=setup(name),body=person(s.e,actor,10),card=injectCard(s.e,actor,named("Resist Control"),"support"),c=conflictFor(s.e,body.id);c.cardInstanceId=card.id;c.behaviorId="conflict.resist-control";c.initiatorSeat=actor;c.targetFactionSeat=actor===NARN?HUMAN:NARN;c.commitments=[];const target=s.e.state.instances[factionOf(s.e,c.targetFactionSeat!).ambassadorInstanceId!];target.marks.vorlon=1;return {...s,body,card,c};}
function counter(s:ReturnType<typeof setup>,seat=NARN){for(const f of s.e.state.factions)s.e.state.preferences[f.seatId]={autoDeclineOptional:false};const card=injectCard(s.e,seat,named("Ja'Doc"),"support");if(seat===HUMAN)submitted(s.e);return card;}
function opportunity(s:ReturnType<typeof setup>){return s.e["eventOpportunityPreview"](HUMAN,s.source)!;}
function branch(q:ReturnType<typeof opportunity>,id="decline"){return q.responses!.options.find(o=>id==="decline"?o.optionId===id:o.optionId!=="decline")!.quote;}
function nativeScenario(name:string){if(name==="Conscription")return conscription(1,0);if(name==="Block Progress")return transfer();const s=setup(name),original=s.e["deps"].catalog.get("fixture.conflict.diplomacy")!;injectCard(s.e,NARN,{...original,id:"response-public-income",identityKey:"response-public-income",behaviorRefsByRuleset:{[s.e.state.manifest.rulesetId]:"conflict.dip-win-inf-1"}},"hand").revealedHandKey="";const held=s.e["hand"](NARN).find(c=>c.definitionId==="response-public-income")!;held.revealedHandKey=held.secretKey;person(s.e,NARN,10);factionOf(s.e,NARN).influenceRating=19;return s;}
it("quotes event opportunities after filtering the legal menu", () => {
  const s = transfer();
  const forecast = vi.spyOn(s.e as unknown as { eventOpportunityPreview: (...args: unknown[]) => unknown }, "eventOpportunityPreview");
  const duties = vi.spyOn(s.e as unknown as { krantzDuties: (...args: unknown[]) => string[] }, "krantzDuties");
  try {
    expect(s.e["eventActionLegal"](HUMAN, s.source)).toBe(true);
    expect(forecast).not.toHaveBeenCalled();

    duties.mockReturnValue(["pass"]);
    menu(s.e);
    expect(input(s.e).decision.options.map(option => option.id)).toEqual(["pass"]);
    expect(forecast.mock.calls.some(([, card]) => card === s.source)).toBe(false);

    duties.mockRestore();
    menu(s.e);
    expect(input(s.e).decision.options.find(option => option.id === `play:${s.source.id}`)?.eventOpportunity).toBeDefined();
  } finally {
    forecast.mockRestore();
    duties.mockRestore();
  }
});

describe.each(["Conscription","Block Progress","News of Galactic Import"])("%s public native negation",name=>{
 it("quotes both visible native replies and keeps the decision before hidden outcomes",()=>{const s=nativeScenario(name),c=counter(s),q=opportunity(s);expect(q.responses?.chooserSeat).toBe(NARN);expect(q.responses!.options.map(o=>o.optionId)).toEqual(["decline",`${c.id}|jadoc`]);expect(q.responses!.options.every(o=>!o.quote.responses&&o.quote.cases.length>0)).toBe(true);if(name==="Conscription"){expect(branch(q).eligibleCopies).toBe(1);expect(branch(q,"negate").eligibleCopies).toBeUndefined();expect(branch(q,"negate").cases.every(c=>!c.entered&&c.definitionId===undefined)).toBe(true);}});
 it("conservatively prices the rival's ability to negate rather than assuming consent",()=>{const s=nativeScenario(name),without=score(s.e,s.source.id).score;counter(s);expect(score(s.e,s.source.id).score).toBeLessThan(without);expect(score(s.e,s.source.id).reason).not.toMatch(/unmodeled/i);});
 it.each(["decline","negate"])("matches the native full command's %s influence and power",reply=>{const s=nativeScenario(name);counter(s);const q=opportunity(s),expected=branch(q,reply);menu(s.e);const before=factionOf(s.e,HUMAN).appliedInfluence;must(play(s.e,HUMAN,`play:${s.source.id}`));expect(s.e.state.pending?.resume.flow).toBe("card-play-negation");const p=s.e.state.pending!,choice=p.options.find(o=>reply==="decline"?o.id==="decline":o.id!=="decline")!;must(play(s.e,NARN,choice.id));const actual=s.e["opportunityPower"]();for(const value of expected.cases[0].power)expect(actual.find(p=>p.seatId===value.seatId)?.power).toBe(value.after);expect(factionOf(s.e,HUMAN).appliedInfluence-before).toBe(expected.influenceCost);});
 it("preserves state and RNG and remains stable across snapshot restart",()=>{const s=nativeScenario(name);counter(s);const before=s.e.snapshot(),q=opportunity(s);expect(s.e.snapshot()).toEqual(before);const e=restart(s.e);expect(e["eventOpportunityPreview"](HUMAN,e.state.instances[s.source.id])).toEqual(q);});
 it("does not consult foreign hands or unseen draw order",()=>{const s=nativeScenario(name);counter(s);const q=opportunity(s);s.e.state.deckOrder[HUMAN].reverse();for(const c of Object.values(s.e.state.instances))if(c.ownerSeat===NARN&&["hand","deck"].includes(c.zone)&&c.revealedHandKey!==c.secretKey)c.definitionId="owner:1322";expect(opportunity(s)).toEqual(q);});
 it("keeps response metadata out of other seats and spectator projections",()=>{const s=nativeScenario(name);counter(s);menu(s.e);expect(input(s.e).decision.options.find(o=>o.id===`play:${s.source.id}`)?.eventOpportunity?.responses).toBeDefined();for(const seat of [NARN,"spectator"])expect(s.e.project(seat).pending!.decision?.options.every(o=>!o.eventOpportunity)).toBe(true);});
 it("does not invent a counter action for a rotated native responder",()=>{const s=nativeScenario(name);counter(s).rotated=true;expect(opportunity(s).responses).toBeUndefined();});
 it("still withholds unknown concealed-table consequences",()=>{const s=nativeScenario(name);counter(s).faceDown=true;expect(opportunity(s)).toBeUndefined();});
});
it("uses our own favorable choice when we own the public negator",()=>{const s=conscription(1,0);counter(s,HUMAN);menu(s.e);const i=input(s.e),option=i.decision.options.find(o=>o.id===`play:${s.source.id}`)!,q=option.eventOpportunity!,agent=new HeuristicAgent(s.e["deps"].catalog.values()),rank=()=>agent.rank(i).find(o=>o.id===option.id)!.score,actual=rank();expect(q.responses!.chooserSeat).toBe(HUMAN);const values=q.responses!.options.map(o=>{option.eventOpportunity=o.quote;return rank();});option.eventOpportunity=q;expect(actual).toBe(Math.max(...values));});
it("does not choose a favorable Conscription card separately for each reply",()=>{const s=conscription(1,3);counter(s);const q=opportunity(s);expect(q.responses).toBeDefined();expect(branch(q).cases.map(c=>c.definitionId)).toContain("good-entry");expect(branch(q).cases.map(c=>c.definitionId)).toContain("bad-entry");expect(branch(q,"negate").cases).toHaveLength(1);});
it("enumerates successive public responders in native turn order",()=>{const s=conscription(1,0);counter(s,HUMAN);counter(s,NARN);const q=opportunity(s);expect(q.responses!.chooserSeat).toBe(HUMAN);expect(branch(q).responses!.chooserSeat).toBe(NARN);expect(branch(q,"negate").responses).toBeUndefined();});
it("prices Sharrukin's two native payment alternatives separately",()=>{const s=conscription(1,0);for(const f of s.e.state.factions)s.e.state.preferences[f.seatId]={autoDeclineOptional:false};const c=injectCard(s.e,NARN,named("Sharrukin"),"support");c.rotated=true;const q=opportunity(s);expect(q.responses!.options).toHaveLength(3);const loss=q.responses!.options.find(o=>o.optionId.includes("sharrukin-lose"))!.quote,apply=q.responses!.options.find(o=>o.optionId.includes("sharrukin-apply"))!.quote;expect(loss.cases[0].rating.find(p=>p.seatId===NARN)!.after).toBe(factionOf(s.e,NARN).influenceRating-2);expect(apply.cases[0].rating.find(p=>p.seatId===NARN)!.after).toBe(factionOf(s.e,NARN).influenceRating);});
