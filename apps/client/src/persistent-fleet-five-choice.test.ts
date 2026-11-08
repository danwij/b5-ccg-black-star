import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {fleetResultSetup as setup,scoreFleetResult as score,resultPeer as peer,ensureResultAgenda,startAidWar,shieldForMove,resultAbility as ability,HUMAN,must} from "../../../packages/rules-fixtures/src/persistent-fleet-five-fixtures";
function client(s:ReturnType<typeof setup>){const c=new MatchSession();c.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.engine.project(HUMAN);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));c.observation=s.engine.project(HUMAN);};return c;}
function open(s:ReturnType<typeof setup>){s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);return client(s);}
describe("Persistent fleet five MatchSession",()=>{
 it.each([["intrigue", 7], ["diplomacy", 4]] as const)("47 lets a character with Intrigue 7 and Diplomacy 4 explicitly choose %s", async (source, strength) => {
  const s = setup("owner:47"), character = peer(s, "character");
  character.printedDelta.intrigue = 4; // Printed Intrigue 3 + 4 = 7; Diplomacy remains 4.
  s.seat.conflictDeclared = false;
  s.engine.state.phase = "conflict";
  s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine["promptConflict"]();
  const session = client(s);
  await session.chooseLegalAction(`declare:${s.subject.id}`);
  if (s.engine.state.pending?.resume.flow === "faction-conflict-target") {
   await session.chooseLegalAction(s.engine.state.pending.options[0].id);
  }
  const conflict = s.engine.state.conflicts.find(c => c.cardInstanceId === s.subject.id)!;
  expect(conflict.type).toBe("intrigue");
  s.engine.state.phase = "action";
  s.engine.state.substep = "action";
  s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine["promptAction"](false);
  session.observation = s.engine.project(HUMAN);
  const support = `support:${character.id}:${conflict.id}`;
  expect(session.observation.legalActions.some(action => action.id === support)).toBe(true);
  await session.chooseLegalAction(support);
  expect(character.rotated).toBe(false);
  expect(conflict.commitments).toHaveLength(0);
  expect(s.engine.state.pending?.resume.flow).toBe("participation-ability");
  expect(session.observation!.legalActions.map(action => action.label).sort()).toEqual(["diplomacy", "intrigue"]);
  const choice = session.observation!.legalActions.find(action => action.label === source)!;
  await session.chooseLegalAction(choice.id);
  expect(character.rotated).toBe(true);
  expect(conflict.commitments).toContainEqual(expect.objectContaining({ instanceId: character.id,
   role: "support", sourceAbility: source, asAbility: source }));
  expect(s.engine["publicConflictStrength"](conflict)!.support).toBe(strength);
 });
 it("47 lets its initiator choose the target's loss instead of personal gain",async()=>{const s=setup("owner:47");score(s);await client(s).chooseLegalAction("lose");expect(s.other.influenceRating).toBe(29);expect(s.seat.influenceRating).toBe(30);});
 it("292 lets the player choose which legal own card receives the enhancement",async()=>{const s=setup("owner:292"),a=peer(s),b=peer(s),moved=shieldForMove(s,a.id),c=open(s);await c.chooseLegalAction(`play:${s.subject.id}`);if(s.engine.state.pending?.resume.flow==="target")await c.chooseLegalAction(moved.id);await c.chooseLegalAction(b.id);expect(moved.attachedTo).toBe(b.id);});
 it("358 is declared as a conflict and does not grant its power early",async()=>{const s=setup("owner:358");ensureResultAgenda(s);s.seat.conflictDeclared=false;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();await client(s).chooseLegalAction(`declare:${s.subject.id}`);expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===s.subject.id)).toBe(true);expect(s.subject.convertedCardType).toBeUndefined();});
 it("641 lets the initiator choose an owned fleet in the Conflict Round",async()=>{const s=setup("owner:641"),a=peer(s),b=peer(s);s.seat.conflictDeclared=false;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();const c=client(s);await c.chooseLegalAction(`declare:${s.subject.id}`);await c.chooseLegalAction(`fleet-target:${b.id}`);expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)?.targetCardId).toBe(b.id);expect(a.zone).toBe("support");});
 it("1325 requires an explicit two-mark confirmation before boosting the chosen fleet",async()=>{const s=setup("owner:1325");score(s);s.host.marks={shadow:3};s.engine.state.shadowInfluence=11;const fleet=peer(s);startAidWar(s,fleet.id);const c=open(s);await c.chooseLegalAction(`activate:${s.subject.id}`);if(s.engine.state.pending?.resume.flow==="activate-target")await c.chooseLegalAction(fleet.id);const choices=s.engine.state.pending!.options.slice(1,3);for(const choice of choices)await c.chooseLegalAction(`local:selection:toggle:${choice.id}`);expect(ability(s,fleet.id)).toBe(12);await c.chooseLegalAction("local:selection:confirm");expect(ability(s,fleet.id)).toBe(18);expect(s.engine["markTotal"](s.host,"shadow")).toBe(1);});
});
