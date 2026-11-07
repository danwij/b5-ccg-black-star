import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {activeFreeTrade,cardTextBlanked,effectiveInfluenceRating,effectiveTraits} from "../../engine-kernel/src/stats";
import {conflictFor} from "./passive-wave-fixtures";
import {isaPolicySetup,sponsorIsa,isaTrade,winIsaTrade,HUMAN,NARN,must,play,chooseAction,injectCard,powerOf} from "./isa-policy-card-fixtures";
export const isaPolicyIds=["owner:321","owner:550","owner:1505","owner:1597","owner:1670"];
export function probeIsaPolicy(id:string,peer?:CardDefinition){
 const s=isaPolicySetup(id);
 if(id==="owner:550"||id==="owner:1597"){
  const relation=isaTrade(s);winIsaTrade(s);expect(s.subject.zone).toBe("support");expect(s.subject.uncontrolledGlobal).toBe(true);expect(s.engine["def"](s.subject).primaryType).toBe("aftermath");
  if(id==="owner:550"){expect(activeFreeTrade(s.engine.state,relation,s.catalog)).toBe(false);expect(effectiveInfluenceRating(s.engine.state,s.other,s.catalog)).toBe(52);s.engine.state.isa.members=[HUMAN];expect(effectiveInfluenceRating(s.engine.state,s.other,s.catalog)).toBe(50);}
  else {
   const c=conflictFor(s.engine,s.host.id,"military");c.commitments=[];c.behaviorId="conflict.affirmation-of-power";
   injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support");
   const before=s.engine["universalPolicemanOpposition"](c);
   if(peer?.primaryType==="fleet"){injectCard(s.engine,NARN,peer,"support");expect(s.engine["universalPolicemanOpposition"](c)).toBe(before+1);}
   if(peer?.primaryType==="conflict"){
    c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];const effect=getBehavior(c.behaviorId)?.conflict;c.type=effect?.conflictType??"diplomacy";c.alternateParticipationAbilities=["military"];c.targetFactionSeat=NARN;c.war=effect?.war??false;
    const losses=[...(effect?.onWin??[]),...(effect?.onLose??[]),...(effect?.winMarginOps?.ops??[])].some(op=>["loseInfluence","transferInfluenceFromTarget","transferInfluence","loseInfluenceExceptActor","initiatorLoseInfluence","initiatorLoseInfluenceIfSupportZero","loseInfluencePerFactionMarks","loseInfluencePerFactionDoomMarks"].includes(op.op));
    expect(s.engine["universalPolicemanOpposition"](c)).toBe(losses||c.war||effect?.rewardNonLeadingSidesLoseInfluence||effect?.exchangeOutcomeInfluence?before:0);
   }
   s.subject.suppressed=true;expect(s.engine["universalPolicemanOpposition"](c)).toBe(0);
  }
 }else{
  sponsorIsa(s);expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(id==="owner:321"?1:id==="owner:1505"?9:2);expect(s.host.rotated).toBe(true);
  if(id==="owner:321"){
   const definition=peer??{...s.catalog.get("owner:91")!,id:"fixture.isa.matrix-agenda",printedMarks:{vorlon:1}};s.catalog.set(definition.id,definition);const card=injectCard(s.engine,HUMAN,definition,definition.primaryType==="agenda"?"agenda":"support");
   const expected=definition.primaryType==="agenda" && (Boolean(definition.printedMarks.shadow||definition.printedMarks.vorlon||definition.printedVorlonRequirement)||["shadow","vorlon"].includes(getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])?.agenda?.requireMark??"")||!!definition.printedRace&&/\bcount\b/i.test(definition.effectiveTextByRuleset["published-original-v1"]??definition.printedText)) || ["Chosen of God","Defense in Depth","Full Mobilization","Seizing Advantage","Show the Colors","War Footing"].includes(definition.name);
   expect(cardTextBlanked(s.engine.state,card,s.catalog)).toBe(expected&&!definition.irrevocable);s.engine.state.isa.members=[NARN];if(!definition.irrevocable)expect(cardTextBlanked(s.engine.state,card,s.catalog)).toBe(false);
  }else if(id==="owner:1505"){
   const definition=peer??s.catalog.get("owner:1344")!,card=injectCard(s.engine,NARN,definition,"hand");const granted=definition.primaryType==="fleet"&&(definition.printedRace==="Babylon 5"||definition.subtypes.includes("Babylon 5"))||definition.boldTraits.some(t=>/\bRanger\b/i.test(t));
   const before=effectiveTraits(s.engine.state,card,definition,s.catalog);s.subject.suppressed=true;const after=effectiveTraits(s.engine.state,card,definition,s.catalog);if(granted&&!after.includes("ISA"))expect(before).toContain("ISA");else expect(before).toEqual(after);
  }else{
   if(peer){const card=injectCard(s.engine,HUMAN,peer,"hand");if(peer.primaryType!=="enhancement"||!peer.subtypes.some(t=>t.toLowerCase()==="faction")||(peer.printedRace&&peer.printedRace!=="Neutral")||getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.targetSelfFaction)expect(s.engine["legalIsaEnhancementHosts"](card)).toEqual([]);}
   const enhancement=injectCard(s.engine,HUMAN,s.catalog.get("owner:1543")!,"hand");s.host.rotated=false;must(chooseAction(s.engine,HUMAN,`sponsor:${enhancement.id}`));must(play(s.engine,HUMAN,`relay:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));s.seat.powerBonus=9;s.other.powerBonus=6;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);expect(powerOf(s.other,s.engine.state,s.catalog)).toBe(50);s.engine.state.isa.members=[HUMAN];expect(powerOf(s.other,s.engine.state,s.catalog)).toBe(56);
  }
 }
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));return s;
}
