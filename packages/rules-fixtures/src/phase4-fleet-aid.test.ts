import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, command, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { fleetAidIds, fleetAidCard, fleetAidSetup, fleetMilitary, useFleetAid, probeFleetAid } from "./fleet-aid-fixtures";
const supportIds = fleetAidIds.filter(id => id !== "owner:405");
const ready = (s: ReturnType<typeof fleetAidSetup>) => (s.engine as unknown as { beginReady(): void }).beginReady();
const neutralize = (s: ReturnType<typeof fleetAidSetup>) => (s.engine as unknown as { markNeutralized(card: typeof s.peer): void }).markNeutralized(s.peer);
describe("fleet aid / R1 sustain, R2 Support Fleets 1998-12-22 and Centauri 1998-01-01", () => {
  it.each(fleetAidIds)("%s completes paid sponsorship and printed mechanism", id => probeFleetAid(fleetAidCard(id)));
  it.each(supportIds)("%s gives another faction's same-race fleet +2 without participating", id => {
    const s = fleetAidSetup(id); const before = fleetMilitary(s); useFleetAid(s);
    expect(fleetMilitary(s)).toBe(before + 2);
    expect(s.peer.controllerSeat).toBe(NARN);
    expect(s.conflict.commitments.some(value => value.instanceId === s.subject.id)).toBe(false);
    expect(s.conflict.commitments.some(value => value.instanceId === s.peer.id)).toBe(true);
  });
  it.each(supportIds)("%s rejects self, wrong race, character, departed target and rotated source", id => {
    for (const variant of ["self", "race", "character", "departed", "rotated"]) {
      const s = fleetAidSetup(id);
      const target = variant === "self" ? s.subject : variant === "character" ? cards(s.engine.state, HUMAN, "fixture.human.ambassador")[0] : s.peer;
      if (variant === "race") target.definitionId = catalogMap().get(s.definition.printedRace === "Human" ? "fixture.narn.cruiser" : "fixture.human.cruiser")!.id;
      if (variant === "departed") target.zone = "discard";
      if (variant === "rotated") s.subject.rotated = true;
      const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
      if (result.ok && s.engine.state.pending?.resume.flow === "activate-target") expect(s.engine.state.pending.options.some(option => option.id === target.id)).toBe(false);
      else if (result.ok) expect(s.engine.state.instances[s.subject.id].sustainedAbility?.targets.some(ref => ref.id === target.id) ?? false).toBe(false);
      else expect(result.ok).toBe(false);
    }
  });
  it.each(supportIds)("%s readies to end aid; sustaining preserves it without stacking", id => {
    const s = fleetAidSetup(id); const before = fleetMilitary(s); useFleetAid(s);
    must(command(s.engine, HUMAN, "setPreference", { autoDeclineOptional: false })); ready(s);
    must(play(s.engine, HUMAN, `sustain:${s.subject.id}`)); expect(fleetMilitary(s)).toBe(before + 2);
    ready(s); must(play(s.engine, HUMAN, "sustain:none")); expect(fleetMilitary(s)).toBe(before);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });
  it.each(supportIds)("%s recipient neutralization cascades to aid fleet and its leader", id => {
    const s = fleetAidSetup(id); const leader = cards(s.engine.state, HUMAN, "fixture.human.ambassador")[0];
    leader.leaderOf = s.subject.id; leader.rotated = true;
    useFleetAid(s); neutralize(s);
    expect(s.subject.neutralized).toBe(true); expect(leader.neutralized).toBe(true);
  });
  it.each(supportIds)("%s direct discard does not count as recipient neutralization", id => {
    const s = fleetAidSetup(id); useFleetAid(s); s.peer.zone = "discard";
    must(chooseAction(s.engine, HUMAN, "pass")); expect(s.subject.neutralized).toBe(false);
  });
  it.each(supportIds)("%s source interruption permanently tears down its grant", id => {
    const s = fleetAidSetup(id); const before = fleetMilitary(s); useFleetAid(s); s.subject.neutralized = true;
    must(chooseAction(s.engine, HUMAN, "pass")); expect(fleetMilitary(s)).toBe(before);
    s.engine.state.instances[s.subject.id].neutralized = false; expect(fleetMilitary(s)).toBe(before);
  });
  it.each(supportIds)("%s restores deterministic aid/neutralization from a snapshot", id => {
    const s = fleetAidSetup(id); useFleetAid(s); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    neutralize(s); const outcome = () => { const { receipts, ...state } = s.engine.snapshot(); return state; }; const first = outcome();
    s.engine.restore(snapshot); s.peer = s.engine.state.instances[s.peer.id]; neutralize(s); expect(outcome()).toEqual(first);
  });
  it.each(supportIds)("%s enforces its exact support and attack prohibitions", id => {
    const s = fleetAidSetup(id);
    const canSupport = id === "owner:1426";
    expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${s.conflict.id}`).ok).toBe(canSupport);
    const other = fleetAidSetup(id);
    // Put the source into opposition through the real action path; ready it for the separate attack.
    must(chooseAction(other.engine, HUMAN, `oppose:${other.subject.id}:${other.conflict.id}`));
    other.subject.rotated = false;
    expect(chooseAction(other.engine, HUMAN, `attack:${other.subject.id}:${other.peer.id}:${other.conflict.id}`).ok).toBe(id === "owner:1429");
  });
  it.each(supportIds)("%s active ability creates no reversible event", id => {
    const s = fleetAidSetup(id); useFleetAid(s); expect(s.engine.state.eventPlays).toHaveLength(0);
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand");
    expect(chooseAction(s.engine, NARN, `play:${reversal.id}`).ok).toBe(false);
  });
  it("Drakh Armada counts controlled bold ambassadors, not race alone or another faction's cards", () => {
    const engine = startAction(); const seat = factionOf(engine, HUMAN); seat.race = "Drakh"; seat.influenceRating = 50; seat.drakh=true;engine.state.instances[seat.ambassadorInstanceId!].loyaltyRace="Drakh";
    for (const id of ["owner:286", "owner:880", "owner:1348"]) { const c = injectCard(engine, HUMAN, fleetAidCard(id), "support"); c.neutralized = true; c.suppressed = true; }
    injectCard(engine, NARN, fleetAidCard("owner:1348"), "support");
    const subject = injectCard(engine, HUMAN, fleetAidCard("owner:405"), "hand");
    must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
    if (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, cards(engine.state, HUMAN, "fixture.human.ambassador")[0].id));
    expect(seat.appliedInfluence).toBe(12); expect(subject.zone).toBe("support");
  });
  it("Drakh Armada heals normal damage only, without readying or healing severe damage", () => {
    const s = fleetAidSetup("owner:405"); s.subject.normalDamage = 3; s.subject.severeDamage = 1;
    ready(s); expect(s.subject.normalDamage).toBe(2); expect(s.subject.severeDamage).toBe(1);
  });
  it.each(supportIds)("%s rejects activation while blanked and tears down on source departure", id => {
    const s = fleetAidSetup(id); s.subject.suppressed = true;
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = false;
    const before = fleetMilitary(s); useFleetAid(s); s.engine.state.instances[s.subject.id].zone = "discard";
    must(chooseAction(s.engine, HUMAN, "pass")); expect(fleetMilitary(s)).toBe(before);
  });
  it.each(supportIds)("%s immediately neutralizes when choosing an already-neutralized fleet", id => {
    const s = fleetAidSetup(id); s.peer.neutralized = true; useFleetAid(s);
    expect(s.subject.neutralized).toBe(true);
  });
  it.each(supportIds)("%s ended or stale aid cannot neutralize its source", id => {
    for (const variant of ["ready", "generation"]) {
      const s = fleetAidSetup(id); useFleetAid(s);
      if (variant === "ready") s.subject.rotated = false; else s.peer.entryGeneration++;
      neutralize(s); expect(s.subject.neutralized).toBe(false);
    }
  });
  it("independent Multiple support fleets stack without merging their actions", () => {
    const s = fleetAidSetup("owner:1427"); const before = fleetMilitary(s); useFleetAid(s);
    const second = injectCard(s.engine, HUMAN, s.definition, "support");
    must(chooseAction(s.engine, HUMAN, `activate:${second.id}`));
    if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id));
    expect(fleetMilitary(s)).toBe(before + 4);
    second.rotated = false; must(chooseAction(s.engine, HUMAN, "pass")); expect(fleetMilitary(s)).toBe(before + 2);
    neutralize(s); expect(s.subject.neutralized).toBe(true); expect(second.neutralized).toBe(false);
  });
  it("Drakh Armada refuses insufficient payment without rotation or expenditure", () => {
    const engine = startAction(); factionOf(engine, HUMAN).race = "Drakh"; factionOf(engine, HUMAN).influenceRating = 17;
    const card = injectCard(engine, HUMAN, fleetAidCard("owner:405"), "hand");
    const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
    expect(chooseAction(engine, HUMAN, `sponsor:${card.id}`).ok).toBe(false);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0); expect(sponsor.rotated).toBe(false);
  });
  it("Drakh Armada's Ready healing is disabled by blanking, and snapshot replay is stable", () => {
    const s = fleetAidSetup("owner:405"); s.subject.normalDamage = 3; s.subject.suppressed = true;
    ready(s); expect(s.subject.normalDamage).toBe(3);
    s.subject.suppressed = false; const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    ready(s); const first = s.engine.state.instances[s.subject.id].normalDamage;
    s.engine.restore(snapshot); ready(s); expect(s.engine.state.instances[s.subject.id].normalDamage).toBe(first); expect(first).toBe(2);
  });

  it("pending fleet target choice survives serialization and rechecks a departed target before rotation", () => {
    const s = fleetAidSetup("owner:1427");
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("activate-target");
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    s.engine.restore(snapshot);
    s.engine.state.instances[s.peer.id].zone = "discard";
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.peer.id));
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  });

});
