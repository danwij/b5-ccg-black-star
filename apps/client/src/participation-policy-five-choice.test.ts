import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {cardTargetOption} from "./card-actions";
import {decisionChoiceCard} from "./decision-card-choices";
import {participantSetup as setup,HUMAN,must,conflictFor,injectCard} from "../../../packages/rules-fixtures/src/participation-policy-five-fixtures";
function client(s:ReturnType<typeof setup>){const c=new MatchSession();c.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.engine.project(HUMAN);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));c.observation=s.engine.project(HUMAN);};return c;}
describe("Participation policy five MatchSession",()=>{
 it("chooses Level's target and conflict through the legal menu",async()=>{const s=setup("owner:797");conflictFor(s.engine,s.enemy.id,"intrigue");s.engine.state.conflicts.push(s.conflict);s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);const c=client(s);await c.chooseLegalAction(`play:${s.subject.id}`);await c.chooseLegalAction(s.character.id);expect(s.engine.state.pending?.resume.flow).toBe("event-target-conflict");await c.chooseLegalAction(s.conflict.id);s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);c.observation=s.engine.project(HUMAN);await c.chooseLegalAction(`support:${s.character.id}:${s.conflict.id}`);expect(s.conflict.commitments.find(e=>e.instanceId===s.character.id)?.asAbility).toBe("diplomacy");});
 it.each([true,false])("selects the conflict from its board card, physical=%s",async physical=>{
  const s=setup("owner:797");
  const printed=physical ? injectCard(s.engine,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"support") : undefined;
  if(printed) s.conflict.cardInstanceId=printed.id;
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine["promptAction"](false);
  const c=client(s), ref=printed?.id ?? `conflict-token:${s.conflict.id}`;
  await c.chooseLegalAction(`play:${s.subject.id}`);
  expect(c.observation?.pending?.decision?.prompt).toContain("Choose a character or fleet");
  expect(cardTargetOption(c.observation!,ref)).toBeUndefined();
  await c.chooseLegalAction(s.character.id);
  const observation=c.observation!;
  expect(observation.pending?.decision?.prompt).toContain(s.catalog.get(s.character.definitionId)!.name);
  const option=observation.pending?.decision?.options.find(entry=>entry.id===s.conflict.id);
  expect(option?.label).toContain("started by");
  if(printed) expect(option?.label).toContain(s.catalog.get(printed.definitionId)!.name);
  expect(decisionChoiceCard(observation,s.conflict.id)?.viewRef).toBe(ref);
  expect(cardTargetOption(observation,ref)).toBe(s.conflict.id);
  expect(s.seat.appliedInfluence).toBe(0);
  await c.chooseLegalAction(cardTargetOption(observation,ref)!);
  expect(s.seat.appliedInfluence).toBe(1);
  expect(s.engine.state.participationPolicies?.[0]).toMatchObject({targetId:s.character.id,conflictId:s.conflict.id});
 });
 it("selects a faction meeting Not Our Concern's unrest requirement",async()=>{const s=setup("owner:1017");s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);const c=client(s);await c.chooseLegalAction(`play:${s.subject.id}`);await c.chooseLegalAction(s.other.ambassadorInstanceId!);expect(s.engine.state.participationPolicies?.[0].actorSeat).toBe(s.other.seatId);expect(s.seat.appliedInfluence).toBe(5);});
});
