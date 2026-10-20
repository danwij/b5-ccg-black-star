import {expect} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {HUMAN,NARN,must,play} from "./helpers";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const conversionIds=["owner:141","owner:900","owner:803","owner:977","owner:441"];
const refs:Record<string,string>={"owner:141":"character.black-ops-consultant","owner:900":"character.michael-garibaldi","owner:803":"character.lieutenant-tewart","owner:977":"character.navigator-robertson","owner:441":"character.elric"};
export const conversionCard=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
export function conversionSetup(id:string) {
 const s=factionStatSetup(id);s.seat.race="Human";
 expect(s.definition.coverageByRuleset["published-original-v1"]).toBe("enabled");
 expect(s.definition.behaviorRefsByRuleset["published-original-v1"]).toBe(refs[id]);
 return s;
}
export function enterConversion(s:ReturnType<typeof conversionSetup>) {enterFactionStat(s);}
export function probeAbilityConversion(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=conversionSetup(definition.id);enterConversion(s);
 const other=counterpart ? injectCard(s.engine,NARN,counterpart,"support") : undefined;
 if(other)other.marks={};
 if(definition.id==="owner:141") {
  const target=other&&counterpart?.primaryType==="character"?other:statPeer(s,"Human","character",4,HUMAN);
  must(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id));
  if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));
  expect(target.abilityConversions).toMatchObject([{source:"leadership",as:"intrigue",untilTurn:s.engine.state.turn}]);
 } else if(definition.id==="owner:900") {
  const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id,"intrigue");c.initiatorSeat=NARN;c.commitments[0].role="support";
  must(chooseAction(s.engine,HUMAN,`oppose:${s.subject.id}:${c.id}`));
  expect(s.engine["contribution"](c.commitments.find(e=>e.instanceId===s.subject.id)!,c)).toBe(6);
 } else if(definition.id==="owner:803"||definition.id==="owner:977") {
  expect(s.subject.loyaltyRace).toBe("Human");
  const fleet=other&&counterpart?.primaryType==="fleet"?other:statPeer(s,"Human","fleet",10,HUMAN);fleet.controllerSeat=HUMAN;fleet.neutralized=false;fleet.rotated=false;
  // A counterpart fleet may have its own participation restrictions; the permission itself remains live.
  must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${fleet.id}`));
  const enemy=statPeer(s),type=definition.id==="owner:803"?"diplomacy":"leadership",c=conflictFor(s.engine,enemy.id,type);
  const use=s.engine["participationAbility"](fleet,c);expect(use.source).toBe("military");expect(use.as).toBe("military");
  if(!counterpart||counterpart.primaryType!=="fleet") {must(chooseAction(s.engine,HUMAN,`support:${fleet.id}:${c.id}`));expect(c.commitments.find(e=>e.instanceId===s.subject.id)?.role).toBe("leader");}
 } else {
  expect(s.engine["effectiveBoldTraits"](s.subject)).toEqual(expect.arrayContaining(["Techno-mage","Seeress"]));
  if(other&&counterpart) {
   other.controllerSeat=HUMAN;other.marks.shadow=1;
   if(counterpart.primaryType==="event"||counterpart.primaryType==="conflict") {other.zone="hand";other.faceDown=true;must(chooseAction(s.engine,HUMAN,"pass"));expect(s.subject.zone).toBe("support");}
   else {must(chooseAction(s.engine,HUMAN,"pass"));expect(s.subject.zone).toBe("discard");return s;}
  }
  s.engine.state.shadowWar=true;must(chooseAction(s.engine,HUMAN,"pass"));expect(s.subject.zone).toBe("discard");
 }
 return s;
}
