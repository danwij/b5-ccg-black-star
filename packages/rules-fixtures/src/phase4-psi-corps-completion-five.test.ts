import {it,expect} from "vitest";
import {setup,probePsi,psiRefs,teep,declare,win,veto,gestaltAttack,named,HUMAN,NARN,LEAGUE,must,play,chooseAction,injectCard,snapshot,conflictFor} from "./psi-corps-completion-five-fixtures";
for(const id of Object.keys(psiRefs))it(`${id} native complete mechanism`,()=>probePsi(setup(id).catalog.get(id)!));
for(const marks of [4,5])it(`Alfred Bester replacement requires five actual Conspiracy marks: ${marks}`,()=>{const s=setup("owner:54"),old=named(s,"Bester");s.host.marks.conspiracy=marks;expect(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`).ok).toBe(marks===5);if(marks===5)expect(s.engine.state.instances[old.id].zone).toBe("removed");});
it("Alfred Bester cannot be sponsored or directly put into play",()=>{const s=setup("owner:54");s.host.marks.conspiracy=10;expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`).ok).toBe(false);expect(()=>s.engine["enterPlay"](s.subject,"support",HUMAN,"putIntoPlay")).toThrow();});
for(const margin of [1,9,10,19,20])it(`Empathy uses completed tens, not fraction rounding: ${margin}`,()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,margin);expect(s.subject.zone).toBe(margin<10?"discard":"support");if(margin>=10)expect(s.subject.effectCounters?.empathy).toBe(Math.floor(margin/10));});
it("Psi Attack's first supporting character needs current Psi five",()=>{const s=setup("owner:1149"),target=teep(s),c=declare(s,target),low=teep(s,HUMAN,4),high=teep(s,HUMAN,5);expect(chooseAction(s.engine,HUMAN,`support:${low.id}:${c.id}`).ok).toBe(false);must(chooseAction(s.engine,HUMAN,`support:${high.id}:${c.id}`));must(chooseAction(s.engine,HUMAN,`support:${low.id}:${c.id}`));});
it("Be Seeing You may decline without consuming the card",()=>{const s=setup("owner:125","support"),before=s.seat.influenceRating;veto(s);must(play(s.engine,HUMAN,"decline"));expect(s.subject.zone).toBe("support");expect(s.seat.influenceRating).toBe(before+1);});
it("Gestalt may leave the reduced damage on the attacked member",()=>{const s=setup("owner:587"),{target,other}=gestaltAttack(s);must(play(s.engine,HUMAN,"keep"));expect(s.engine.state.instances[target.id].normalDamage).toBe(6);expect(s.engine.state.instances[other.id].normalDamage).toBe(0);});

for(const mark of ["destiny","conspiracy"] as const)it(`Alfred Bester uses actual Conspiracy replacement marks, not ${mark} substitution`,()=>{const s=setup("owner:54"),old=named(s,"Bester"),bridge=named(s,"Build Bridges");bridge.enhancedFactionSeat=HUMAN;s.host.marks[mark]=5;expect(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`).ok).toBe(mark==="conspiracy");});
it("Alfred transfers enhancements, contingencies, aftermaths and placed marks",()=>{const s=setup("owner:54"),old=named(s,"Bester");s.host.marks.conspiracy=5;old.marks.doom=2;const cards=[named(s,"Journalistic Integrity"),injectCard(s.engine,HUMAN,s.catalog.get("owner:125")!,"support"),injectCard(s.engine,HUMAN,s.catalog.get("owner:609")!,"support")];for(const c of cards)c.attachedTo=old.id;must(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`));expect(s.engine.state.instances[s.subject.id].marks.doom).toBe(2);for(const c of cards)expect(s.engine.state.instances[c.id].attachedTo).toBe(s.subject.id);});
it("Alfred's first deck conflict is discarded if it cannot be initiated; later conflicts are not substituted",()=>{const s=setup("owner:54","support"),bad=injectCard(s.engine,HUMAN,s.catalog.get("owner:1445")!,"deck"),good=injectCard(s.engine,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"deck");s.engine.state.deckOrder[HUMAN]=[bad.id,good.id];s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare-deck:${s.subject.id}:${s.subject.entryGeneration}`));expect(s.engine.state.instances[bad.id].zone).toBe("discard");expect(s.engine.state.instances[good.id].zone).toBe("deck");expect(s.engine.state.conflicts.some(c=>c.initiatorSeat===HUMAN)).toBe(false);expect(s.engine.state.deckDeclarationUses).toContainEqual({actor:HUMAN,turn:s.engine.state.turn,failed:true});});
it("Alfred's empty conflict search still rotates and consumes this turn's declarations",()=>{const s=setup("owner:54","support");for(const c of s.engine["deck"](HUMAN))if(s.catalog.get(c.definitionId)!.primaryType==="conflict")s.engine["moveZone"](c,"discard");s.engine.state.phase="conflict";s.seat.conflictDeclared=false;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare-deck:${s.subject.id}:${s.subject.entryGeneration}`));expect(s.subject.rotated).toBe(true);expect(s.engine["declarationSourceAvailable"](HUMAN,"declare:other")).toBe(false);});
for(const phase of ["action","resolution"])it(`Alfred cannot search outside Conflict round: ${phase}`,()=>{const s=setup("owner:54","support");s.engine.state.phase=phase as "action";expect(s.engine["canDeclareFromDeck"](HUMAN,s.subject)).toBe(false);if(phase==="action")expect(s.engine["immediateDeclarationOptions"](HUMAN).some(o=>o.id.startsWith("declare-deck:"))).toBe(false);});
it("Alfred cannot search after any earlier additional conflict or while blanked",()=>{const s=setup("owner:54","support");s.engine.state.phase="conflict";s.seat.conflictDeclared=false;const c=conflictFor(s.engine,s.host.id);c.declaredTurn=s.engine.state.turn;expect(s.engine["canDeclareFromDeck"](HUMAN,s.subject)).toBe(false);s.engine.state.conflicts=[];s.subject.suppressed=true;expect(s.engine["canDeclareFromDeck"](HUMAN,s.subject)).toBe(false);});
it("Alfred's first-deck conflict target choice survives exact snapshot restart",()=>{const s=setup("owner:54","support"),target=teep(s),alternative=teep(s,LEAGUE),first=injectCard(s.engine,HUMAN,s.catalog.get("owner:445")!,"deck");s.engine.state.deckOrder[HUMAN]=[first.id];s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare-deck:${s.subject.id}:${s.subject.entryGeneration}`));const restored=snapshot(s),cmd={matchId:s.engine.state.matchId,commandId:"psi-search-restart",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:s.engine.state.pending!.decisionId,optionIds:[`char-target:${target.id}`]}};must(s.engine.apply(HUMAN,cmd));must(restored.apply(HUMAN,cmd));expect(JSON.parse(JSON.stringify(restored.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));});
for(const margin of [1,6,7])it(`Be Seeing You compares the highest current supporter with margin ${margin}`,()=>{const s=setup("owner:125","support"),c=veto(s,margin),eligible=s.engine.state.pending?.resume.flow==="income-veto";expect(eligible).toBe(margin<=6);if(eligible)must(play(s.engine,HUMAN,"decline"));});
it("Be Seeing You cannot use automatic support without a participant",()=>{const s=setup("owner:125","support"),c=veto(s);c.commitments=[];c.strengthAdjustments=[{id:"automatic",sourceInstanceId:s.host.id,role:"support",amount:5}];expect(s.engine["incomeVetoSources"](c)).toEqual([]);});
it("Blanked Be Seeing You cannot veto; source departure removes its provided mark",()=>{const s=setup("owner:125","support");s.subject.suppressed=true;veto(s);expect(s.engine.state.pending?.resume.flow).not.toBe("income-veto");});
it("Be Seeing You rejects a stale source and does not deny influence",()=>{const s=setup("owner:125","support"),c=veto(s);s.subject.entryGeneration++;expect(play(s.engine,HUMAN,"use").ok).toBe(false);expect(s.engine.state.conflicts.find(x=>x.id===c.id)?.incomeVeto).not.toBe(true);});
it("Be Seeing You identifies a qualifying conflict even when its controller is winning it",()=>{
 const s=setup("owner:125","support"),c=veto(s);
 const name=s.catalog.get(s.engine.state.instances[c.cardInstanceId!].definitionId)!.name;
 expect(s.engine.state.pending?.prompt).toContain(name);
 expect(s.engine.state.pending?.publicPrompt).toContain(name);
 expect(s.engine.state.pending?.questionSourceId).toBe(s.subject.id);
 must(play(s.engine,HUMAN,"use"));
 expect(c.incomeVeto).toBe(true);
});

it("Be Seeing You skips a won conflict whose printed reward margin was missed",()=>{
 const s=setup("owner:125","support"),c=veto(s);
 c.rewardMargin=5;
 s.engine.state.pending=null;
 s.engine["resolveNextConflict"]();
 expect(c.won).toBe(true);
 expect(c.rewardThresholdMet).toBe(false);
 expect(s.engine.snapshot().pending?.resume.flow).not.toBe("income-veto");
 expect(s.subject.zone).toBe("support");
});

it.each(["owner:1151","owner:1152"])("Psi Corps Intelligence %s declares in the Conflict Round without offering an income veto [R2:p117:e8]",id=>{
 const s=setup("owner:125","support"),group=injectCard(s.engine,HUMAN,s.catalog.get(id)!,"support");
 const ordinary=injectCard(s.engine,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");
 s.subject.attachedTo=s.host.id;
 s.engine.state.phase="conflict";
 s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
 s.seat.conflictDeclared=false;
 s.engine["promptConflict"]();
 must(play(s.engine,HUMAN,`declare-inspection:${group.id}:${group.entryGeneration}`));
 expect(group.rotated).toBe(true);
 expect(s.seat.conflictDeclared).toBe(false);
 expect(s.engine.state.pending?.options.some(option=>option.id===`declare:${ordinary.id}`)).toBe(true);
 const c=s.engine.state.conflicts.find(entry=>entry.inspectionSourceId===group.id)!;
 // Bug 12 (R1 p. 12 step 2): the target is named at initiation, after reveal.
 s.engine["revealConflicts"]();
 must(play(s.engine,HUMAN,NARN));
 expect(c.targetFactionSeat).toBe(NARN);
 const supporter=teep(s,HUMAN,6);
 s.engine.state.phase="action";
 must(chooseAction(s.engine,HUMAN,`support:${supporter.id}:${c.id}`));
 s.engine.state.phase="resolution";
 s.engine.state.cursor=0;
 s.engine.state.resolutionQueue=[c.id];
 s.engine.state.pending=null;
 s.engine["resolveNextConflict"]();
 expect(c.won).toBe(true);
 expect(s.engine.snapshot().pending?.kind).toBe("hand-inspection");
 expect(s.subject.zone).toBe("support");
 expect(s.engine.state.operations.some(op=>op.conflictId===c.id && op.kind==="gainInfluence" && op.amount>0)).toBe(false);
});
it.each([
 ["owner:1151",false],["owner:1151",true],["owner:1152",false],["owner:1152",true],
] as const)("Psi Corps Intelligence %s initiates in the Action Round with ordinary declaration used=%s [R2:p2]",(id,usedOrdinary)=>{
 const s=setup("owner:125","support"),group=injectCard(s.engine,HUMAN,s.catalog.get(id)!,"support");
 if(usedOrdinary){
  const ordinary=injectCard(s.engine,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");
  s.engine.state.phase="conflict";
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
  s.seat.conflictDeclared=false;
  s.engine["promptConflict"]();
  must(play(s.engine,HUMAN,`declare:${ordinary.id}`));
  s.engine["revealConflicts"]();
  expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===ordinary.id && c.status==="initiated")).toBe(true);
 }else s.seat.conflictDeclared=false;
 const supporter=teep(s,HUMAN,6);
 s.engine.state.phase="action";
 s.engine.state.substep="actions";
 s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
 s.engine["promptAction"](false);
 const action=`declare-inspection:${group.id}:${group.entryGeneration}`;
 expect(s.engine.state.pending?.options.map(option=>option.id)).toEqual(expect.arrayContaining([action,`activate:${group.id}`]));
 expect(s.engine.project(HUMAN).legalActions.map(option=>option.id)).toContain(action);
 must(play(s.engine,HUMAN,action));
 expect(group.rotated).toBe(false);
 expect(s.engine.state.pending?.options.map(option=>option.id)).not.toContain(HUMAN);
 must(play(s.engine,HUMAN,NARN));
 expect(group.rotated).toBe(true);
 expect(s.engine.state.phase).toBe("action");
 expect(s.seat.conflictDeclared).toBe(usedOrdinary);
 expect(s.engine.state.pending?.chooserSeat).not.toBe(HUMAN);
 const c=s.engine.state.conflicts.find(conflict=>conflict.inspectionSourceId===group.id)!;
 expect(c).toMatchObject({status:"initiated",origin:"group",type:"psi",targetFactionSeat:NARN,initiatedPhase:"action",initiatedTurn:s.engine.state.turn});
 for(let i=1;i<s.engine["turnOrder"]().length;i++){
  const pending=s.engine.state.pending!;
  expect(pending.chooserSeat).not.toBe(HUMAN);
  must(play(s.engine,pending.chooserSeat,"pass"));
 }
 expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);
 expect(s.engine.state.pending?.options.map(option=>option.id)).not.toContain(action);
 must(play(s.engine,HUMAN,`support:${supporter.id}:${c.id}`));
 s.engine.state.phase="resolution";
 s.engine.state.cursor=0;
 s.engine.state.resolutionQueue=[c.id];
 s.engine.state.pending=null;
 s.engine["resolveNextConflict"]();
 expect(c.won).toBe(true);
 expect(s.engine.snapshot().pending?.kind).toBe("hand-inspection");
});
it("Be Seeing You optional response resumes identically after snapshot",()=>{const s=setup("owner:125","support");veto(s);const restored=snapshot(s),cmd={matchId:s.engine.state.matchId,commandId:"psi-veto-restart",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:s.engine.state.pending!.decisionId,optionIds:["use"]}};must(s.engine.apply(HUMAN,cmd));must(restored.apply(HUMAN,cmd));expect(JSON.parse(JSON.stringify(restored.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));});
it("Empathy cannot target a current ambassador",()=>{const s=setup(),target=s.engine.state.instances[s.other.ambassadorInstanceId!];expect(s.engine["reviewedConflictTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.conflict!,target.id)).toBe(false);});
it("Empathy's last counter rotates its host and discards the converted card",()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,10);must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.options.some(o=>o.id===target.id))must(play(s.engine,HUMAN,target.id));expect(target.rotated).toBe(true);expect(s.subject.zone).toBe("discard");});
it("Empathy cannot consume a counter to rotate an already rotated character",()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,20);target.rotated=true;expect(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].effectCounters?.empathy).toBe(2);});
it("Empathy source blanking suppresses actions and host departure removes its attachment",()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,20);s.subject.suppressed=true;expect(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`).ok).toBe(false);const current=s.engine.state.instances[target.id];s.engine["removeInstance"](current,"discard");expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");});
it("Empathy conversion benefit can be reversed without undoing other actions",()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,20);const receipt=s.engine.state.operations.find(o=>o.conflictId===c.id&&o.kind==="conflictConversion")!;expect(receipt).toBeDefined();s.engine["reverseBenefit"](receipt);expect(s.subject.zone).toBe("discard");expect(target.rotated).toBe(false);});
it("Psi Attack loses its lock permanently if the sustainer is neutralized and healed",()=>{const s=probePsi(setup("owner:1149").catalog.get("owner:1149")!),target=s.engine.state.instances[s.engine.state.conflicts[0].targetCardId!],source=Object.values(s.engine.state.instances).find(c=>c.sustainedAbility?.spec.readyLock)!;s.engine["markNeutralized"](source);source.neutralized=false;source.faceDown=false;expect(s.engine["hostReadyingBlocked"](target)).toBe(false);expect(s.engine["canSustainAbility"](source)).toBe(false);});
it("Psi Attack stops blocking a later target entry",()=>{const s=probePsi(setup("owner:1149").catalog.get("owner:1149")!),c=s.engine.state.conflicts[0],target=s.engine.state.instances[c.targetCardId!];s.engine["removeInstance"](target,"discard");s.engine["enterPlay"](target,"support",NARN,"returnToPlay");expect(s.engine["hostReadyingBlocked"](target)).toBe(false);});
it("Psi Attack's ready-lock benefit reverses independently of the original support rotation",()=>{const s=probePsi(setup("owner:1149").catalog.get("owner:1149")!),c=s.engine.state.conflicts[0],target=s.engine.state.instances[c.targetCardId!],receipt=s.engine.state.operations.find(o=>o.kind==="readyLock")!;s.engine["reverseBenefit"](receipt);expect(s.engine["hostReadyingBlocked"](target)).toBe(false);expect(s.engine.state.instances[receipt.targetInstanceId!].rotated).toBe(true);});
it("Gestalt allocation preserves total damage across multiple selected members",()=>{const s=setup("owner:587"),{target,other,a}=gestaltAttack(s);must(play(s.engine,HUMAN,other.id));must(play(s.engine,HUMAN,"2"));must(play(s.engine,HUMAN,"keep"));expect(s.engine.state.instances[target.id].normalDamage).toBe(4);expect(s.engine.state.instances[other.id].normalDamage).toBe(2);expect(s.engine.state.instances[a.id].normalDamage).toBe(5);});
it("Gestalt allocation resumes identically at its amount choice",()=>{const s=setup("owner:587"),{other}=gestaltAttack(s);must(play(s.engine,HUMAN,other.id));const restored=snapshot(s),cmd={matchId:s.engine.state.matchId,commandId:"psi-gestalt-restart",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:s.engine.state.pending!.decisionId,optionIds:["6"]}};must(s.engine.apply(HUMAN,cmd));must(restored.apply(HUMAN,cmd));expect(JSON.parse(JSON.stringify(restored.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));});
it("Gestalt rejects nonmembers and oversized allocations without damaging anyone",()=>{const s=setup("owner:587"),{target,other,a}=gestaltAttack(s);expect(play(s.engine,HUMAN,a.id).ok).toBe(false);must(play(s.engine,HUMAN,other.id));expect(play(s.engine,HUMAN,"7").ok).toBe(false);expect(s.engine.state.instances[target.id].normalDamage).toBe(0);expect(s.engine.state.instances[other.id].normalDamage).toBe(0);});
it("Gestalt's fixed-turn effect survives source departure but can be reversed",()=>{const s=setup("owner:587"),{c}=gestaltAttack(s),grant=s.engine.state.gestalts![0];s.engine["removeInstance"](s.engine.state.instances[s.subject.id],"discard");expect(s.engine["gestaltMembers"](grant)).toHaveLength(2);const receipt=s.engine.state.operations.find(o=>o.kind==="gestalt")!;s.engine["reverseBenefit"](receipt);expect(s.engine["gestaltMembers"](grant)).toHaveLength(0);});
it("Gestalt excludes Psi Corps, neutralized and withdrawn teeps and expires after the turn",()=>{const s=setup("owner:587"),{c,other}=gestaltAttack(s),grant=s.engine.state.gestalts![0];s.engine.state.instances[other.id].neutralized=true;expect(s.engine["gestaltMembers"](grant)).toHaveLength(1);s.engine.state.instances[other.id].neutralized=false;c.commitments=c.commitments.filter(e=>e.instanceId!==other.id);expect(s.engine["gestaltMembers"](grant)).toHaveLength(1);s.engine.state.turn++;expect(s.engine["gestaltMembers"](grant)).toHaveLength(0);});

it("Alfred Bester's historical undefined-cost semantics do not rewrite supplied Cost=12 / R2:p125:e7",()=>{const s=setup("owner:54","support");expect(s.catalog.get("owner:54")!.printedCost).toBe(12);expect(s.catalog.get("owner:54")!.undefinedInfluenceCost).toBe(true);expect(s.engine["canPromote"](s.seat,s.subject)).toBe(false);});
it("Psi World remains an explicit exception to Alfred's ordinary replacement gate / R2:p94:e10",()=>{const s=setup("owner:54");s.engine["resolveBecomePsiCorps"](HUMAN);expect(s.engine.state.instances[s.engine.state.factions.find(f=>f.seatId===HUMAN)!.ambassadorInstanceId!].definitionId).toBe("owner:54");});
it("Be Seeing You is legally attached to an owned participant and provides one source-bound Conspiracy mark",()=>{const s=setup("owner:125"),peer=teep(s,HUMAN),foreign=teep(s,NARN),c=conflictFor(s.engine,peer.id,"psi");c.commitments[0].role="support";c.commitments.push({...c.commitments[0],instanceId:s.host.id});c.commitments.push({...c.commitments[0],instanceId:foreign.id,seatId:NARN});c.won=true;c.status="resolved";s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolutionQueue=[c.id];s.engine.state.cursor=0;s.engine.state.pending={decisionId:"seeing-after",chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:"Play"}],min:1,max:1,resume:{flow:"aftermath"}};must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));expect(play(s.engine,HUMAN,foreign.id).ok).toBe(false);must(play(s.engine,HUMAN,peer.id));expect(s.engine.state.instances[s.subject.id].attachedTo).toBe(peer.id);expect(s.engine["markTotal"](s.engine.state.instances[peer.id],"conspiracy")).toBe(1);s.engine["removeInstance"](s.engine.state.instances[s.subject.id],"discard");expect(s.engine["markTotal"](s.engine.state.instances[peer.id],"conspiracy")).toBe(0);});
it("Gestalt does not count a Psi Corps opponent",()=>{const s=setup("owner:587"),target=teep(s),cop=named(s,"Alfred Bester",NARN),c=conflictFor(s.engine,target.id,"psi");c.commitments.push({...c.commitments[0],instanceId:cop.id});s.engine.state.gestalts=[{id:"gestalt-members",actor:HUMAN,conflictId:c.id,turn:s.engine.state.turn}];expect(s.engine["gestaltMembers"](s.engine.state.gestalts[0]).map(x=>x.id)).toEqual([target.id]);});
it("Gestalt's influence payment is required before its effect exists",()=>{const s=setup("owner:587"),target=teep(s),c=conflictFor(s.engine,target.id,"psi");s.seat.appliedInfluence=s.seat.influenceRating;expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);expect(s.engine.state.gestalts??[]).toHaveLength(0);});

for(const sustain of [true,false])it(`Psi Attack uses native Ready sustain decisions: ${sustain}`,()=>{const s=probePsi(setup("owner:1149").catalog.get("owner:1149")!),source=Object.values(s.engine.state.instances).find(c=>c.sustainedAbility?.spec.readyLock)!,target=s.engine.state.instances[s.engine.state.conflicts[0].targetCardId!];s.engine.state.phase="ready";s.engine.state.turn++;s.engine["continueReadySustain"]();expect(s.engine.state.pending?.kind).toBe("sustain");must(play(s.engine,HUMAN,sustain?`sustain:${source.id}`:"sustain:none"));expect(s.engine.state.instances[source.id].rotated).toBe(sustain);expect(s.engine.state.instances[target.id].rotated).toBe(sustain);});
it("Be Seeing You counts a doubled supporting ability during resolution / R2:p12:e5-e8",()=>{const s=setup("owner:125","support"),c=veto(s,9);const doubled={...s.catalog.get("fixture.conflict.diplomacy")!,id:"seeing-trade-pact",identityKey:"seeing-trade-pact",behaviorRefsByRuleset:{"published-original-v1":"conflict.trade-pact"}};s.catalog.set(doubled.id,doubled);c.behaviorId="conflict.trade-pact";c.multiSide=false;c.cardInstanceId=injectCard(s.engine,HUMAN,doubled,"support").id;c.strengthAdjustments=[{id:"opposition",sourceInstanceId:s.host.id,role:"oppose",amount:3}];expect(s.engine["contribution"](c.commitments[0],c)).toBe(12);expect(s.engine["incomeVetoSources"](c).map(x=>x.id)).toContain(s.subject.id);});
it("Empathy's converted action resumes from snapshot with the same counter payment",()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,20);const restored=snapshot(s),choice={decisionId:"empathy-restart-action",chooserSeat:HUMAN,kind:"action" as const,optional:false,visibility:"public" as const,prompt:"Action",publicPrompt:"Action",options:[{id:`activate:${s.subject.id}`,label:"Use Empathy"}],min:1,max:1,resume:{flow:"action"}};s.engine.state.pending=structuredClone(choice);restored.state.pending=structuredClone(choice);const cmd={matchId:s.engine.state.matchId,commandId:"psi-empathy-restart",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:choice.decisionId,optionIds:[`activate:${s.subject.id}`]}};must(s.engine.apply(HUMAN,cmd));must(restored.apply(HUMAN,cmd));expect(JSON.parse(JSON.stringify(restored.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));});

it("Psi Attack tracks the initiator's first rotated character rather than an allied supporter",()=>{const s=setup("owner:1149"),target=teep(s),c=declare(s,target),ally=teep(s,LEAGUE,4),low=teep(s,HUMAN,4),high=teep(s,HUMAN,5);must(chooseAction(s.engine,LEAGUE,`support:${ally.id}:${c.id}`));expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.psiInitialSupport).toBeUndefined();expect(chooseAction(s.engine,HUMAN,`support:${low.id}:${c.id}`).ok).toBe(false);must(chooseAction(s.engine,HUMAN,`support:${high.id}:${c.id}`));expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.psiInitialSupport!.id).toBe(high.id);});

it("Empathy's legal menu respects a live host rotation prohibition before paying counters",()=>{const s=setup(),target=teep(s),c=declare(s,target);win(s,c,20);const blocked=named(s,"Burnt Out",NARN);blocked.attachedTo=target.id;target.marks.doom=1;expect(s.engine["canRotateCard"](target,HUMAN)).toBe(false);expect(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].effectCounters?.empathy).toBe(2);});

it("Psi Attack records and reverses both printed result benefits without undoing the paid support rotation",()=>{const s=probePsi(setup("owner:1149").catalog.get("owner:1149")!),c=s.engine.state.conflicts[0],target=s.engine.state.instances[c.targetCardId!],source=s.engine.state.instances[c.psiInitialSupport!.id],benefits=s.engine.state.operations.filter(o=>o.conflictId===c.id&&["readyLock","forcedRotation"].includes(o.kind));expect(benefits.map(o=>o.kind).sort()).toEqual(["forcedRotation","readyLock"]);for(const op of benefits)s.engine["reverseBenefit"](op);expect(target.rotated).toBe(false);expect(s.engine["hostReadyingBlocked"](target)).toBe(false);expect(source.rotated).toBe(true);});

it("Alfred's successful search permits John Sheridan's separately authorized targeted Action-round conflict",()=>{const s=probePsi(setup("owner:54").catalog.get("owner:54")!),extra=injectCard(s.engine,HUMAN,s.catalog.get("owner:445")!,"hand"),sheridan=named(s,"John Sheridan"),target=teep(s),secret=named(s,"Secret Strike",HUMAN,"hand");s.engine.state.phase="action";expect(s.engine["eventPlayLegal"](HUMAN,secret)).toBe(false);expect(s.engine["immediateDeclarationOptions"](HUMAN).some(o=>o.id.startsWith("declare-deck:"))).toBe(false);must(chooseAction(s.engine,HUMAN,`activate:${sheridan.id}`));if(s.engine.state.pending?.resume.flow==="immediate-declaration-source")must(play(s.engine,HUMAN,`declare:${extra.id}`));expect(s.engine.state.pending?.resume.flow).toBe("character-conflict-target");must(play(s.engine,HUMAN,`char-target:${target.id}`));const conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===extra.id)!;expect(conflict.targetCardId).toBe(target.id);expect(conflict.status).toBe("initiated");expect(sheridan.rotated).toBe(true);win(s,conflict,20);expect(s.engine.state.instances[extra.id].effectCounters?.empathy).toBe(2);});

it("Alfred's failed search prohibits even separately authorized later Action-round declarations",()=>{const s=setup("owner:54","support");s.engine.state.phase="action";s.engine.state.deckDeclarationUses=[{actor:HUMAN,turn:s.engine.state.turn,failed:true}];injectCard(s.engine,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");expect(s.engine["immediateDeclarationOptions"](HUMAN)).toHaveLength(0);expect(s.engine["declarationSourceAvailable"](HUMAN,"declare:card")).toBe(false);});

it("Be Seeing You removes and restores its provided mark with source blanking, not host blanking / R1 Marks",()=>{const s=setup("owner:125","support");s.subject.attachedTo=s.host.id;s.engine["reconcileProvidedHostMarks"]();expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(1);s.engine["applyOps"](HUMAN,s.host,[{op:"suppressTextUntilEot",anyCard:true}],[s.subject.id]);expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);s.subject.textSuppressions=[];s.engine["reconcileProvidedHostMarks"]();expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(1);s.host.suppressed=true;expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(1);});
it("A purged provided mark followed by another gained mark still loses one when Be Seeing You leaves / R1 Marks",()=>{const s=setup("owner:125","support");s.subject.attachedTo=s.host.id;s.engine["reconcileProvidedHostMarks"]();s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"conspiracy",amount:1}],[s.host.id]);expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);s.engine["applyOps"](HUMAN,s.subject,[{op:"addMark",mark:"conspiracy",amount:1}],[s.host.id]);expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(1);s.engine["removeInstance"](s.subject,"discard");expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);});
it("Losing an already purged Be Seeing You mark with no other mark causes no extra penalty",()=>{const s=setup("owner:125","support");s.subject.attachedTo=s.host.id;s.engine["reconcileProvidedHostMarks"]();s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"conspiracy",amount:1}],[s.host.id]);s.engine["removeInstance"](s.subject,"discard");expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);expect(s.host.marks.conspiracy??0).toBe(0);});
it("Be Seeing You triggers John Sheridan's first-new-mark bonus but only its provided mark leaves with it",()=>{const s=setup("owner:125","support"),john=named(s,"John Sheridan");s.subject.attachedTo=john.id;s.engine["reconcileProvidedHostMarks"]();expect(s.engine["markTotal"](john,"conspiracy")).toBe(2);s.engine["removeInstance"](s.subject,"discard");expect(s.engine["markTotal"](john,"conspiracy")).toBe(1);});
it("Alfred transfers an active Be Seeing You grant without duplicating its physical mark",()=>{const s=setup("owner:54"),old=named(s,"Bester"),seeing=injectCard(s.engine,HUMAN,s.catalog.get("owner:125")!,"support");seeing.marks={};seeing.attachedTo=old.id;s.engine["reconcileProvidedHostMarks"]();expect(old.marks.conspiracy).toBe(1);s.host.marks.conspiracy=5;must(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`));expect(s.subject.marks.conspiracy).toBe(1);expect(seeing.providedHostMarksState?.hostId).toBe(s.subject.id);s.engine["removeInstance"](seeing,"discard");expect(s.subject.marks.conspiracy).toBe(0);});
