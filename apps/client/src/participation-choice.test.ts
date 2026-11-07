import { describe, it, expect } from "vitest";
import { MatchSession } from "./match-session";
import { layoutMatchTable, hitTable } from "./table-layout";
import { participationSetup, enterParticipation, probeParticipationUpgrade, chooseAction, HUMAN, NARN, must, play } from "../../../packages/rules-fixtures/src/participation-upgrade-fixtures";
function adapter(s: ReturnType<typeof participationSetup>, actor: string) {
  const session = new MatchSession(); session.observation = s.engine.project(actor);
  session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
  session["send"] = message => {
    if (message.type !== "submitCommand") throw new Error("Expected choice");
    must(s.engine.apply(actor, message.command)); session.observation = s.engine.project(actor);
  };
  return session;
}
describe("contextual fleet choices through the table session", () => {
  it("Harriman Gray: player selects between his own and another granted participation ability", async () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.conflict.alternateOppositionAbilities = ["leadership"];
    must(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${s.conflict.id}`)); const session = adapter(s, HUMAN);
    await session.chooseLegalAction("leadership:leadership:full");
    expect(s.conflict.commitments.find(entry => entry.instanceId === s.subject.id)?.sourceAbility).toBe("leadership");
  });
  for (const mode of ["pre-attack", "leadership", "opposition"]) it(`Combined Fleet: player selects ${mode} through MatchSession`, async () => {
    const s = participationSetup("owner:248"); must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.pending?.resume.flow).toBe("fleet-mode"); expect(s.subject.fleetMode).toBeUndefined();
    const session = adapter(s, HUMAN);
    for (const width of [390, 1280]) {
      const layout = layoutMatchTable(width, 844, session.choiceObservation()!);
      const hit = layout.hits.find(hit => hit.id === `action:${mode}`)!;
      expect(hit).toBeDefined(); expect(hitTable(layout.hits, hit.x + hit.w / 2, hit.y + hit.h / 2)?.id).toBe(hit.id);
    }
    await session.chooseLegalAction(mode); expect(s.subject.fleetMode).toBe(mode); expect(s.seat.appliedInfluence).toBe(9);
  });
  for (const ability of ["psi", "leadership"]) it(`Harriman Gray: attacker chooses ${ability} through MatchSession`, async () => {
    const s = probeParticipationUpgrade("owner:620"); must(chooseAction(s.engine, NARN, `attack:${s.target.id}:${s.subject.id}:${s.conflict.id}`));
    expect(s.target.rotated).toBe(false); expect(s.engine.state.pending?.resume.flow).toBe("attack-ability");
    const session = adapter(s, NARN); await session.chooseLegalAction(`${ability}:${ability}`);
    expect(s.target.rotated).toBe(true); expect(s.conflict.commitments.find(entry => entry.instanceId === s.target.id && entry.role === "attack")?.asAbility).toBe(ability);
  });
});
