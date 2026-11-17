import { describe, expect, it } from "vitest";
import { emperorSetup,emperorReplace,emperorSnapshot,emperorIds,HUMAN,NARN,must,command,chooseAction,injectCard,play } from "./emperor-mollari-fixtures";
import { currentAbility } from "../../engine-kernel/src/stats";

describe("Emperor Mollari three: R1 replacement/costs/victory; R2:p36:e9-e11",()=>{
 for(const id of emperorIds){
  it(`${id} replaces ready/healed without transferring prior Diplomacy bonus`,()=>{
   const s=emperorSetup(id);s.prior.rotated=true;s.prior.normalDamage=4;s.prior.printedDelta.diplomacy=7;s.prior.marks.destiny=2;
   emperorReplace(s);expect(s.prior.zone).toBe("removed");expect(s.subject.normalDamage).toBe(0);expect(s.subject.rotated).toBe(false);
   expect(currentAbility(s.engine.state,s.subject,s.catalog.get(id)!,"diplomacy",s.catalog)).toBe(s.catalog.get(id)!.printedAbilities.diplomacy);emperorSnapshot(s);
  });
  it(`${id} cannot sponsor directly or replace an unrelated character`,()=>{
   const s=emperorSetup(id);expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);
   expect(chooseAction(s.engine,HUMAN,`replace:${s.host.id}:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");
  });
 }
 it("447 chooses one of two placed marks, one attachment, and no others",()=>{
  const s=emperorSetup();s.prior.marks={destiny:2,doom:1};
  const a=injectCard(s.engine,HUMAN,s.catalog.get("fixture.enhancement.diplomacy")??[...s.catalog.values()].find(d=>d.primaryType==="enhancement"&&d.behaviorRefsByRuleset["published-original-v1"])!,"support");a.attachedTo=s.prior.id;
  emperorReplace(s,[`attachment:${a.id}`,"mark:destiny:0"]);expect(a.attachedTo).toBe(s.subject.id);expect(s.subject.marks.destiny).toBe(1);expect(s.subject.marks.doom??0).toBe(0);emperorSnapshot(s);
 });
 it("447 can transfer nothing and discard an unwanted attached card",()=>{
  const s=emperorSetup();s.prior.marks.destiny=2;const a=injectCard(s.engine,HUMAN,s.catalog.get("owner:1255")!,"support");a.attachedTo=s.prior.id;
  emperorReplace(s,[]);expect(a.zone).toBe("discard");expect(s.subject.marks.destiny??0).toBe(0);
 });
 it("447 selection is serialized, private, and rejects a different chooser",()=>{
  const s=emperorSetup();s.prior.marks.destiny=2;must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));
  const restored=emperorSnapshot(s),pending=restored.state.pending!;
  expect(command(restored,NARN,"submitChoice",{decisionId:pending.decisionId,optionIds:[]}).ok).toBe(false);
  must(command(restored,HUMAN,"submitChoice",{decisionId:pending.decisionId,optionIds:["mark:destiny:0"]}));expect(restored.state.instances[s.subject.id].marks.destiny).toBe(1);
 });
 it("447 rejects changed entry and changed mark inventory without paying",()=>{
  const s=emperorSetup();s.prior.marks.destiny=2;must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));const decisionId=s.engine.state.pending!.decisionId;s.prior.entryGeneration++;
  expect(command(s.engine,HUMAN,"submitChoice",{decisionId,optionIds:[]}).ok).toBe(false);expect(s.subject.zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(0);
 });
 it("447 cannot replace a foreign Prime Minister",()=>{
  const s=emperorSetup();s.prior.controllerSeat=NARN;expect(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`).ok).toBe(false);
 });
 for(const id of emperorIds.slice(1)){
  it(`${id} allows foreign replacement, retaining the replaced faction's control`,()=>{
   const s=emperorSetup(id);s.prior.controllerSeat=NARN;s.other.ambassadorInstanceId=s.prior.id;emperorReplace(s);expect(s.subject.controllerSeat).toBe(NARN);expect(s.other.ambassadorInstanceId).toBe(s.subject.id);
  });
  for(const promotion of [false,true])for(const phase of ["ready","conflict","action","resolution","draw"] as const)it(`${id} ${promotion?"promotes":"sponsors"} a Minister immediately during ${phase} with no rotation`,()=>{
   const s=emperorSetup(id);emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,promotion?"support":"hand");minister.marks={};s.seat.appliedInfluence=50;s.subject.rotated=true;s.engine.state.phase=phase;
   s.engine.state.pending={decisionId:"private-parent",chooserSeat:NARN,kind:"list",optional:false,visibility:"chooser",prompt:"Private options",publicPrompt:"Other player choosing",options:[{id:"secret-a",label:"Secret A"},{id:"secret-b",label:"Secret B"}],min:1,max:1,resume:{flow:"test-parent"}};
   const chances=JSON.stringify(s.engine.state.actionChances),ordinal=JSON.stringify(s.engine.state.actionOrdinal),cursor=s.engine.state.cursor,previous=JSON.stringify(s.engine.state.pending),option=s.engine.project(HUMAN).legalActions.find(action=>action.id.startsWith(`anytime-free:${promotion?"promote":"sponsor"}:`)&&action.id.includes(`:${minister.id}:`));expect(option).toBeDefined();
   expect(JSON.stringify(s.engine.project(HUMAN))).not.toContain("Secret A");must(command(s.engine,HUMAN,"freeCharacterEntry",{actionId:option!.id}));
   while(s.engine.state.pending?.resume.flow==="response")must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));
   expect(minister.zone).toBe(promotion?"innerCircle":"support");expect(s.subject.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(50);expect(JSON.stringify(s.engine.state.actionChances)).toBe(chances);expect(JSON.stringify(s.engine.state.actionOrdinal)).toBe(ordinal);expect(s.engine.state.cursor).toBe(cursor);expect(s.engine.state.phase).toBe(phase);expect(JSON.stringify(s.engine.state.pending)).toBe(previous);emperorSnapshot(s);
  });
  it(`${id} blanking/source departure removes only its own free permission`,()=>{
   const s=emperorSetup(id);emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand");
   expect(s.engine.project(HUMAN).legalActions.some(action=>action.id.startsWith("anytime-free:")&&action.id.includes(`:${minister.id}:`))).toBe(true);
   s.subject.suppressed=true;expect(s.engine.project(HUMAN).legalActions.some(action=>action.id.startsWith("anytime-free:"))).toBe(false);
   s.subject.suppressed=false;s.engine["removeInstance"](s.subject,"discard");expect(s.engine.project(HUMAN).legalActions.some(action=>action.id.startsWith("anytime-free:"))).toBe(false);
  });
  it(`${id} converts a legal Standard Victory into Major`,()=>{
   const s=emperorSetup(id);emperorReplace(s);s.seat.influenceRating=20;s.other.influenceRating=19;s.engine["checkVictory"]();expect(s.engine.state.winners).toContainEqual({seatId:HUMAN,method:"major-emperor"});
  });
  it(`${id} cannot evade a Major Agenda's Standard Victory prohibition`,()=>{
   const s=emperorSetup(id);emperorReplace(s);const major=injectCard(s.engine,HUMAN,s.catalog.get("owner:1643")!,"agenda");major.faceDown=false;s.seat.influenceRating=20;s.other.influenceRating=19;s.engine["checkVictory"]();expect(s.engine.state.winners.some(w=>w.seatId===HUMAN)).toBe(false);
  });
 }
 it("447 cannot be blanked, rotates for permanent power and cannot repeat while rotated",()=>{
  const s=emperorSetup();emperorReplace(s);s.subject.suppressed=true;expect(s.engine["hostTextBlanked"](s.subject)).toBe(false);const before=s.seat.powerBonus;must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));expect(s.seat.powerBonus).toBe(before+1);expect(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`).ok).toBe(false);expect(s.engine["sustainedActions"](s.subject)).toHaveLength(0);
 });
 it("447 blocks standard but preserves a normal margin Major Victory",()=>{
  const s=emperorSetup();emperorReplace(s);s.seat.influenceRating=20;s.other.influenceRating=19;s.engine["checkVictory"]();expect(s.engine.state.winners.some(w=>w.seatId===HUMAN)).toBe(false);
  const t=emperorSetup();emperorReplace(t);t.seat.influenceRating=30;t.other.influenceRating=10;t.engine["checkVictory"]();expect(t.engine.state.winners).toContainEqual({seatId:HUMAN,method:"major-margin"});
 });
 it("447 preserves chosen temporary expiry and contextual source/depletion",()=>{
  const s=emperorSetup();s.prior.temporaryMarkGrants=[{id:"temporary",mark:"vorlon",amount:2,turn:s.engine.state.turn}];
  s.prior.contextualMarkGrants=[{id:"context",recipientGeneration:s.prior.entryGeneration,mark:"destiny",amount:3,purged:1,source:{id:s.host.id,generation:s.host.entryGeneration},untilTurn:s.engine.state.turn}];
  emperorReplace(s,["temporary:0:0","context:0:0"]);expect(s.engine["markTotal"](s.subject,"vorlon")).toBe(1);expect(s.engine["markTotal"](s.subject,"destiny")).toBe(1);expect(s.subject.contextualMarkGrants?.[0].purged).toBe(1);
  emperorSnapshot(s);s.host.suppressed=true;expect(s.engine["markTotal"](s.subject,"destiny")).toBe(0);s.host.suppressed=false;s.engine["expireEndOfTurn"]();expect(s.engine["markTotal"](s.subject,"vorlon")).toBe(0);
 });
 it("447 attached-source contextual marks follow the chosen attachment, not a permanent counter",()=>{
  const s=emperorSetup(),a=injectCard(s.engine,HUMAN,s.catalog.get("owner:1255")!,"support");a.attachedTo=s.prior.id;
  s.prior.contextualMarkGrants=[{id:"attachment-context",recipientGeneration:s.prior.entryGeneration,mark:"destiny",amount:2,purged:1,source:{id:a.id,generation:a.entryGeneration}}];
  emperorReplace(s,[`attachment:${a.id}`]);expect(s.engine["markTotal"](s.subject,"destiny")).toBe(1);s.engine["removeInstance"](a,"discard");expect(s.engine["markTotal"](s.subject,"destiny")).toBe(0);
 });
 it("free entry rejects a stale subject/source and a different faction without revealing private hand",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand"),action=s.engine.project(HUMAN).legalActions.find(a=>a.id.startsWith("anytime-free:")&&a.id.includes(`:${minister.id}:`))!;
  expect(s.engine.project(NARN).legalActions.some(a=>a.id.includes(`:${minister.id}:`))).toBe(false);expect(command(s.engine,NARN,"freeCharacterEntry",{actionId:action.id}).ok).toBe(false);
  s.engine.state.instances[minister.id].entryGeneration++;expect(command(s.engine,HUMAN,"freeCharacterEntry",{actionId:action.id}).ok).toBe(false);expect(s.engine.state.instances[minister.id].zone).toBe("hand");
 });
 it("free promotion still requires a ready nonneutralized supporting Minister",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"support");minister.rotated=true;
  expect(s.engine.project(HUMAN).legalActions.some(a=>a.id.startsWith("anytime-free:")&&a.id.includes(`:${minister.id}:`))).toBe(false);minister.rotated=false;minister.neutralized=true;
  expect(s.engine.project(HUMAN).legalActions.some(a=>a.id.startsWith("anytime-free:")&&a.id.includes(`:${minister.id}:`))).toBe(false);
 });
 it("free sponsorship enforces Limited identity and leaves ordinary non-Minister sponsorship paid",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"support");const duplicate=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand"),other=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"hand");
  for(const card of [duplicate,other])expect(s.engine.project(HUMAN).legalActions.some(a=>a.id.startsWith("anytime-free:sponsor:")&&a.id.includes(`:${card.id}:`))).toBe(false);
  expect(s.engine["sponsorCost"](s.seat,s.catalog.get(other.definitionId)!,undefined,s.subject.id)).toBeGreaterThan(0);
 });
 it("free entry can nest a free promotion in its sponsorship response and restore both parents after snapshot",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand"),parent=JSON.stringify(s.engine.state.pending);
  const action=s.engine.project(HUMAN).legalActions.find(a=>a.id.startsWith("anytime-free:sponsor:")&&a.id.includes(`:${minister.id}:`))!;must(command(s.engine,HUMAN,"freeCharacterEntry",{actionId:action.id}));
  expect(s.engine.state.pending?.resume.flow).toBe("response");const restored=emperorSnapshot(s),promotion=restored.project(HUMAN).legalActions.find(a=>a.id.startsWith("anytime-free:promote:")&&a.id.includes(`:${minister.id}:`))!;
  must(command(restored,HUMAN,"freeCharacterEntry",{actionId:promotion.id}));expect(restored.state.instances[minister.id].zone).toBe("innerCircle");
  while(restored.state.pending?.resume.flow==="response")must(play(restored,restored.state.pending.chooserSeat,"decline"));
  expect(JSON.stringify(restored.state.pending)).toBe(parent);expect(restored.state.freeCharacterEntries).toBeUndefined();expect(s.subject.rotated).toBe(false);
 });

 it("447 rejects a changed mark inventory and unoffered transfer tokens",()=>{
  const s=emperorSetup();s.prior.marks.destiny=2;must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));const decisionId=s.engine.state.pending!.decisionId;
  expect(command(s.engine,HUMAN,"submitChoice",{decisionId,optionIds:["mark:destiny:99"]}).ok).toBe(false);
  s.prior.marks.destiny=1;expect(command(s.engine,HUMAN,"submitChoice",{decisionId,optionIds:["mark:destiny:0"]}).ok).toBe(false);expect(s.subject.zone).toBe("hand");
 });
 it("II converts Babylon 5 Standard Victory but never bypasses standard eligibility",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);s.seat.influenceRating=10;s.other.influenceRating=9;s.engine.state.babylon5Influence=20;s.engine["checkVictory"]();expect(s.engine.state.winners).toContainEqual({seatId:HUMAN,method:"major-emperor"});
  const t=emperorSetup("owner:449");emperorReplace(t);t.seat.influenceRating=20;t.other.influenceRating=19;t.seat.standardVictoryEligible=false;t.engine["checkVictory"]();expect(t.engine.state.winners.some(w=>w.seatId===HUMAN)).toBe(false);
 });
 it("native event reversal restores II text and free permissions without replaying entry",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);s.host.zone="innerCircle";s.seat.ambassadorInstanceId=s.host.id;s.subject.marks.shadow=1;const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand"),event=injectCard(s.engine,NARN,s.catalog.get("owner:1521")!,"hand");
  must(chooseAction(s.engine,NARN,`play:${event.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,s.subject.id));expect(s.engine["hostTextBlanked"](s.subject)).toBe(true);expect(s.engine.project(HUMAN).legalActions.some(a=>a.id.startsWith("anytime-free:"))).toBe(false);
  const record=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===event.id)!,definition=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,reverse=injectCard(s.engine,HUMAN,definition,"hand");
  must(chooseAction(s.engine,HUMAN,`play:${reverse.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,record.id));expect(record.reversed).toBe(true);expect(s.engine["hostTextBlanked"](s.subject)).toBe(false);expect(s.engine.project(HUMAN).legalActions.some(a=>a.id.startsWith("anytime-free:")&&a.id.includes(`:${minister.id}:`))).toBe(true);
 });

 for(const retain of [false,true])it(`447 does not detach an ongoing grant from its ${retain?"retained":"discarded"} source`,()=>{
  const s=emperorSetup(),a=injectCard(s.engine,HUMAN,s.catalog.get("owner:125")!,"support");a.attachedTo=s.prior.id;s.engine["reconcileProvidedHostMarks"]();expect(s.prior.marks.conspiracy).toBe(1);
  must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));expect(s.engine.state.pending!.options.some(o=>o.id.startsWith("mark:conspiracy:"))).toBe(false);
  must(command(s.engine,HUMAN,"submitChoice",{decisionId:s.engine.state.pending!.decisionId,optionIds:retain?[`attachment:${a.id}`]:[]}));expect(s.engine["markTotal"](s.subject,"conspiracy")).toBe(retain?1:0);
  if(retain){s.engine["removeInstance"](a,"discard");expect(s.engine["markTotal"](s.subject,"conspiracy")).toBe(0);}
 });

 it("447 offers only currently present independent contextual/temporary marks",()=>{
  const s=emperorSetup();s.host.suppressed=true;s.prior.temporaryMarkGrants=[{id:"expired",mark:"vorlon",amount:2,turn:s.engine.state.turn-1}];s.prior.contextualMarkGrants=[{id:"inactive-source",recipientGeneration:s.prior.entryGeneration,mark:"destiny",amount:2,purged:0,source:{id:s.host.id,generation:s.host.entryGeneration}}];
  must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));expect(s.engine.state.pending!.options.some(o=>o.id.startsWith("context:")||o.id.startsWith("temporary:"))).toBe(false);
 });

 it("an unrelated observer receives no private free-entry choices",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,"hand"),view=s.engine.project("seat-unrelated");
  expect(view.legalActions).toHaveLength(0);expect(view.legalActions.some(a=>a.id.includes(minister.id))).toBe(false);
 });

 for(const id of emperorIds)it(`${id} enforces the shared Mollari personality against another version`,()=>{
  const s=emperorSetup(id),other=injectCard(s.engine,NARN,s.catalog.get(id==="owner:448"?"owner:449":"owner:448")!,"innerCircle");
  expect(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");expect(s.engine.state.instances[other.id].zone).toBe("innerCircle");
 });
 it("removing one Emperor II printing also bars reentry by the other artwork",()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);s.engine["removeInstance"](s.subject,"removed");const other=injectCard(s.engine,HUMAN,s.catalog.get("owner:449")!,"hand");expect(s.engine["identityAllows"](s.catalog.get(other.definitionId)!)).toBe(false);
 });

 for(const reserved of ["event","sponsor-choice","promotion-choice"])it(`free entry does not double-enter a Minister reserved by ${reserved}`,()=>{
  const s=emperorSetup("owner:448");emperorReplace(s);const minister=injectCard(s.engine,HUMAN,s.catalog.get("owner:920")!,reserved==="promotion-choice"?"support":"hand"),action=s.engine.project(HUMAN).legalActions.find(a=>a.id.startsWith("anytime-free:")&&a.id.includes(`:${minister.id}:`))!;
  if(reserved==="event")minister.sponsorActionMode="affirm-alliance";
  else s.engine.state.pending={decisionId:"reserved-entry",chooserSeat:HUMAN,kind:"sponsor-pick",optional:false,visibility:"public",prompt:"Choose sponsor",publicPrompt:"Choose sponsor",options:[{id:s.subject.id,label:"Emperor"}],min:1,max:1,resume:{flow:reserved==="sponsor-choice"?"sponsor-pick":"promotion-fleet-discount",instanceId:minister.id}};
  expect(s.engine.project(HUMAN).legalActions.some(a=>a.id===action.id)).toBe(false);expect(command(s.engine,HUMAN,"freeCharacterEntry",{actionId:action.id}).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(0);expect(s.engine.state.instances[minister.id].zone).toBe(reserved==="promotion-choice"?"support":"hand");
 });

});

for(const restart of [false,true])it(`447 transfer ignores observer bookkeeping but preserves its contextual grant${restart?" after restart":""}`,()=>{
 const s=emperorSetup();s.prior.contextualMarkGrants=[{id:"observer",recipientGeneration:s.prior.entryGeneration,mark:"destiny",amount:2,purged:1,source:{id:s.host.id,generation:s.host.entryGeneration},untilTurn:s.engine.state.turn}];
 must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));
 const engine=restart?emperorSnapshot(s):s.engine,p=engine.state.pending!,grant=engine.state.instances[s.prior.id].contextualMarkGrants![0];expect(grant.gainWasActive).toBe(true);grant.gainPending=false;
 must(command(engine,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:["context:0:0"]}));
 const subject=engine.state.instances[s.subject.id];expect(subject.zone).toBe("innerCircle");expect(engine["markTotal"](subject,"destiny")).toBe(1);expect(subject.contextualMarkGrants![0].purged).toBe(1);
});
for(const field of ["purged","source","untilTurn"] as const)for(const restart of [false,true])it(`447 rejects semantic contextual ${field} mutation${restart?" after restart":""}`,()=>{
 const s=emperorSetup();s.prior.contextualMarkGrants=[{id:"semantic",recipientGeneration:s.prior.entryGeneration,mark:"destiny",amount:3,purged:0,source:{id:s.host.id,generation:s.host.entryGeneration},untilTurn:s.engine.state.turn}];
 must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));const engine=restart?emperorSnapshot(s):s.engine,p=engine.state.pending!,prior=engine.state.instances[s.prior.id],grant=prior.contextualMarkGrants![0],before=engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence;
 if(field==="source")grant.source!.generation++;else if(field==="purged")grant.purged++;else grant.untilTurn!++;
 expect(command(engine,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:["context:0:0"]}).ok).toBe(false);expect(engine.state.instances[s.subject.id].zone).toBe("hand");expect(engine.state.instances[s.prior.id].zone).toBe("innerCircle");expect(engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence).toBe(before);expect(engine.state.pending!.decisionId).toBe(p.decisionId);
});
