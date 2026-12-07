import { describe, it, expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { participationUpgradeIds, participationSetup, enterParticipation, opposeParticipation, probeParticipationUpgrade, participationCard, HUMAN, NARN, must, play, chooseAction, injectCard, statPeer, statRating } from "./participation-upgrade-fixtures";
import { factionOf } from "./helpers";
const wire = (value: unknown) => JSON.parse(JSON.stringify(value));
function fixed(s: ReturnType<typeof participationSetup>, option: string) {
  const p = s.engine.state.pending!;
  return s.engine.apply(p.chooserSeat, { matchId: s.engine.state.matchId, commandId: `participation-fixed-${option}`, expectedVersion: s.engine.state.version, kind: "submitChoice", args: { decisionId: p.decisionId, optionIds: [option] } });
}
function attackSubject(s: ReturnType<typeof participationSetup>, ability = "psi:psi") {
  const result = chooseAction(s.engine, NARN, `attack:${s.target.id}:${s.subject.id}:${s.conflict.id}`);
  return result.ok && s.engine.state.pending?.resume.flow === "attack-ability" ? play(s.engine, NARN, ability) : result;
}
describe("R1 participation / reviewed contextual fleet and character abilities", () => {
  for (const id of participationUpgradeIds) {
    it(`${id}: paid entry and full command mechanism`, () => { probeParticipationUpgrade(id); });
    it(`${id}: an unaffordable sponsorship cannot enable its behavior`, () => {
      const s = participationSetup(id); s.seat.appliedInfluence = s.seat.influenceRating;
      expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
    });
    it(`${id}: raw printed text and identity remain catalog data`, () => {
      const s = probeParticipationUpgrade(id); expect(s.engine["deps"].catalog.get(s.definition.id)).toEqual(s.definition);
    });
  }
  for (const mode of ["pre-attack", "leadership", "opposition"]) {
    it(`Combined Fleet: ${mode} is an explicit paid sponsorship choice`, () => {
      const s = participationSetup("owner:248"); enterParticipation(s, mode); expect(s.subject.fleetMode).toBe(mode); expect(s.seat.appliedInfluence).toBe(9);
    });
    it(`Combined Fleet: ${mode} saved choice replays with identical recipient views`, () => {
      const s = participationSetup("owner:248"); must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
      if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
      expect(s.engine.state.pending?.resume.flow).toBe("fleet-mode"); const saved = wire(s.engine.snapshot());
      const run = () => { must(fixed(s, mode)); return wire({ state: s.engine.snapshot(), own: s.engine.project(HUMAN), other: s.engine.project(NARN), spectator: s.engine.project("spectator") }); };
      const expected = run(); s.engine.restore(saved); expect(run()).toEqual(expected);
    });
  }
  it("Combined Fleet: stale sponsorship choice cannot select a replacement entry", () => {
    const s = participationSetup("owner:248"); must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); s.subject.entryGeneration++;
    expect(play(s.engine, HUMAN, "pre-attack").ok).toBe(false); expect(s.engine.state.instances[s.subject.id].fleetMode).toBeUndefined();
  });
  it("Combined Fleet: putting into play grants no sponsorship mode and resets an old choice", () => {
    const s = participationSetup("owner:248"); s.subject.fleetMode = "pre-attack"; s.engine.state.pending = null; s.engine["enterPlay"](s.subject, "support", HUMAN, "putIntoPlay");
    expect(s.subject.fleetMode).toBeUndefined(); expect(s.engine.snapshot().pending).toBeNull();
  });
  it("Combined Fleet: a character with no Leadership cannot bootstrap leadership from its bonus", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "leadership"); const peer = statPeer(s, "Human", "character", 0, HUMAN);
    expect(s.engine["actionOptions"](HUMAN).some(option => option.id === `lead:${peer.id}:${s.subject.id}`)).toBe(false);
    expect(chooseAction(s.engine, HUMAN, `lead:${peer.id}:${s.subject.id}`).ok).toBe(false); expect(s.engine.state.instances[peer.id].rotated).toBe(false);
  });
  it("Combined Fleet: a supporting character with Leadership has the same legal lead command as an Inner Circle character", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "leadership"); const peer = statPeer(s, "Human", "character", 3, HUMAN);
    expect(s.engine["actionOptions"](HUMAN).some(option => option.id === `lead:${peer.id}:${s.subject.id}`)).toBe(true);
    must(chooseAction(s.engine, HUMAN, `lead:${peer.id}:${s.subject.id}`)); expect(statRating(s, peer, "leadership")).toBe(5);
  });
  it("Combined Fleet: pre-attack damage reduces the opposing fleet's simultaneous attack strength", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "pre-attack"); must(opposeParticipation(s)); const strength = statRating(s, s.subject, "military");
    must(attackSubject(s)); expect(s.target.normalDamage).toBe(strength + 1); expect(s.subject.normalDamage).toBe(0); expect(s.subject.severeDamage).toBe(19 - strength);
  });
  it("Combined Fleet: pre-attack damage is absent when another mode is selected", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "opposition"); must(opposeParticipation(s)); const strength = statRating(s, s.subject, "military");
    must(attackSubject(s)); expect(s.target.normalDamage).toBe(strength); expect(s.subject.normalDamage).toBe(0); expect(s.subject.severeDamage).toBe(20 - strength);
  });
  it("Combined Fleet: blanking suspends its pre-attack effect", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "pre-attack"); s.subject.suppressed = true; must(opposeParticipation(s)); const strength = statRating(s, s.subject, "military");
    must(attackSubject(s)); expect(s.target.normalDamage).toBe(strength);
  });
  it("Combined Fleet: leading characters gain Leadership and the fleet receives the resulting leadership bonus", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "leadership"); s.sponsor.rotated = false;
    const leadership = statRating(s, s.sponsor, "leadership"), military = statRating(s, s.subject, "military");
    must(chooseAction(s.engine, HUMAN, `lead:${s.sponsor.id}:${s.subject.id}`)); expect(statRating(s, s.sponsor, "leadership")).toBe(leadership + 2); expect(statRating(s, s.subject, "military")).toBe(military + leadership + 2);
    s.subject.suppressed = true; expect(statRating(s, s.sponsor, "leadership")).toBe(leadership); s.subject.suppressed = false;
    s.engine["removeInstance"](s.subject, "discard"); expect(statRating(s, s.sponsor, "leadership")).toBe(leadership);
  });
  it("Combined Fleet: +4 is resolution opposition, not Military, and is specific to the targeted controller", () => {
    const s = probeParticipationUpgrade("owner:248"), entry = s.conflict.commitments.find(c => c.instanceId === s.subject.id)!;
    const military = statRating(s, s.subject, "military"); expect(s.engine["contribution"](entry, s.conflict)).toBe(military + 4);
    s.conflict.targetFactionSeat = NARN; expect(s.engine["contribution"](entry, s.conflict)).toBe(military);
    s.conflict.targetFactionSeat = HUMAN; s.subject.suppressed = true; expect(s.engine["contribution"](entry, s.conflict)).toBe(military);
    s.subject.suppressed = false; s.subject.neutralized = true; expect(s.engine["contribution"](entry, s.conflict)).toBe(0);
  });
  it("Combined Fleet: choice survives control transfer without selecting another mode", () => {
    const s = participationSetup("owner:248"); enterParticipation(s, "opposition"); s.engine["transferControl"](s.subject, NARN, {}); expect(s.subject.fleetMode).toBe("opposition");
  });
  it("Combined Fleet: departed and replaced entries provide no old conflict contribution", () => {
    const s = probeParticipationUpgrade("owner:248"), entry = s.conflict.commitments.find(entry => entry.instanceId === s.subject.id)!;
    s.engine["removeInstance"](s.subject, "discard"); expect(s.engine["contribution"](entry, s.conflict)).toBe(0);
    s.engine["enterPlay"](s.subject, "support", HUMAN, "putIntoPlay"); expect(s.engine["contribution"](entry, s.conflict)).toBe(0); expect(s.subject.fleetMode).toBeUndefined();
  });
  it("Gordon: only Psi Corps characters can attack him", () => {
    const s = participationSetup("owner:595"); enterParticipation(s); must(opposeParticipation(s));
    expect(attackSubject(s).ok).toBe(false);
    const def = s.engine["deps"].catalog.get(s.target.definitionId)!; s.engine["deps"].catalog.set(def.id, { ...def, boldTraits: ["Psi Corps Character."] }); must(attackSubject(s)); expect(s.engine.state.instances[s.subject.id].neutralized).toBe(true); expect(s.engine.state.instances[s.subject.id].severeDamage).toBe(16);
  });
  it("Gordon: a fleet with a Psi Corps label is not a Psi Corps character", () => {
    const s = participationSetup("owner:595"), fleet = statPeer(s, "Human", "fleet", 20, NARN), def = s.engine["deps"].catalog.get(fleet.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, boldTraits: ["Psi Corps"] }); expect(s.engine["cannotBeAttacked"](s.subject, fleet)).toBe(true);
  });
  it("Gordon: blanking removes his attack restriction and contextual bonuses", () => {
    const s = probeParticipationUpgrade("owner:595"); s.subject.suppressed = true; expect(statRating(s)).toBe(2); expect(s.engine["cannotBeAttacked"](s.subject, s.target)).toBe(false);
  });
  it("Gordon: the target must be a non-Psi Corps teep, not merely a character", () => {
    const s = probeParticipationUpgrade("owner:595"), def = s.engine["deps"].catalog.get(s.target.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, boldTraits: ["Psi Corps Character."] }); expect(statRating(s)).toBe(2);
    s.engine["deps"].catalog.set(def.id, { ...def, printedAbilities: { diplomacy: 20, psi: 0 } }); expect(statRating(s)).toBe(2);
  });
  it("Gordon: Latent Telepath qualifies even though the target has no printed Psi", () => {
    const s = probeParticipationUpgrade("owner:595"), def = s.engine["deps"].catalog.get(s.target.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, printedAbilities: { diplomacy: 20, psi: 0 } }); expect(statRating(s)).toBe(2);
    const latent = injectCard(s.engine, NARN, OWNER_POOL.find(card => card.name === "Latent Telepath")!, "support"); latent.attachedTo = s.target.id;
    expect(statRating(s)).toBe(4);
  });
  it("Gordon: damage reducing target current Psi does not turn a teep into a mundane", () => {
    const s = probeParticipationUpgrade("owner:595"); s.target.normalDamage = 20; expect(statRating(s)).toBe(4);
  });
  it("Gordon: target departure or a new target entry withdraws the bonus", () => {
    const s = probeParticipationUpgrade("owner:595"); s.target.entryGeneration++; expect(statRating(s)).toBe(2);
    s.target.entryGeneration--; s.engine["removeInstance"](s.target, "discard"); expect(statRating(s)).toBe(2);
  });
  it("Gordon: leadership participation counts, but participation in a different conflict does not", () => {
    const s = probeParticipationUpgrade("owner:595"), entry = s.conflict.commitments.find(c => c.instanceId === s.subject.id)!;
    entry.role = "leader"; expect(statRating(s)).toBe(4); s.conflict.targetCardId = null; expect(statRating(s)).toBe(2);
  });
  it("Harriman Gray: full Psi opposition is participation and can contest a war", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.conflict.commitments = []; s.conflict.war = true; must(opposeParticipation(s));
    s.engine["scoreConflict"](s.conflict); expect(s.conflict.opposition).toBe(7); expect(s.conflict.contested).toBe(true);
  });
  it("Harriman Gray: permission does not allow supporting a Military conflict", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${s.conflict.id}`).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });
  it("Harriman Gray: With an Iron Fist still restricts participants (R2:p49:e4 principle)", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); const border = OWNER_POOL.find(card => card.name === "With an Iron Fist")!;
    s.conflict.behaviorId = border.behaviorRefsByRuleset["published-original-v1"]; expect(opposeParticipation(s).ok).toBe(false);
  });
  it("Harriman Gray: blanking removes permission to join via Psi", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.subject.suppressed = true; expect(opposeParticipation(s).ok).toBe(false);
  });
  it("Harriman Gray: another granted participation ability remains a meaningful player choice", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.conflict.alternateOppositionAbilities = ["leadership"];
    must(opposeParticipation(s)); expect(s.subject.rotated).toBe(false); expect(s.engine.state.pending?.resume.flow).toBe("participation-ability");
    must(play(s.engine, HUMAN, "leadership:leadership:full")); const entry = s.conflict.commitments.find(entry => entry.instanceId === s.subject.id)!;
    expect(entry.sourceAbility).toBe("leadership"); expect(entry.asAbility).toBe("leadership"); expect(s.engine["contribution"](entry, s.conflict)).toBe(2);
  });
  it("Harriman Gray: actual conversion to Military remains distinct from participation using Psi", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.subject.abilityConversions = [{ source: "psi", as: "military", untilTurn: s.engine.state.turn }];
    must(opposeParticipation(s)); must(play(s.engine, HUMAN, "military:psi:full")); const entry = s.conflict.commitments.find(entry => entry.instanceId === s.subject.id)!;
    expect(entry.sourceAbility).toBe("psi"); expect(entry.asAbility).toBe("military"); const fleet = statPeer(s, "Narn", "fleet", 20, NARN);
    expect(s.engine["attackTargets"](fleet, s.conflict).some(card => card.id === s.subject.id)).toBe(true);
  });
  it("Harriman Gray: his own full-Psi permission is not halved by a separate half-Psi opposition permission", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.conflict.alternateOppositionAbilities = ["psi"]; s.conflict.halfAlternateOppositionAbilities = ["psi"];
    must(opposeParticipation(s)); const entry = s.conflict.commitments.find(entry => entry.instanceId === s.subject.id)!;
    expect(entry.halfContribution).not.toBe(true); expect(s.engine["contribution"](entry, s.conflict)).toBe(7);
  });
  it("Harriman Gray: saved participation ability choice replays with identical views", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.conflict.alternateOppositionAbilities = ["leadership"]; must(opposeParticipation(s)); const saved = wire(s.engine.snapshot());
    const run = () => { must(fixed(s, "psi:psi:full")); return wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), narn: s.engine.project(NARN), spectator: s.engine.project("spectator") }); };
    const expected = run(); s.engine.restore(saved); expect(run()).toEqual(expected);
  });
  it("Harriman Gray: a stale participation ability choice cannot rotate a new entry", () => {
    const s = participationSetup("owner:620"); enterParticipation(s); s.conflict.alternateOppositionAbilities = ["leadership"]; must(opposeParticipation(s)); s.subject.entryGeneration++;
    expect(play(s.engine, HUMAN, "psi:psi:full").ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });
  for (const ability of ["psi", "leadership"] as const) it(`Harriman Gray: attacker chooses ${ability}, defender retains his participating Psi`, () => {
    const s = probeParticipationUpgrade("owner:620"); must(attackSubject(s, `${ability}:${ability}`));
    expect(s.subject.normalDamage).toBe(0); expect(s.subject.severeDamage).toBe(13); expect(s.target.normalDamage).toBe(7); expect(s.conflict.commitments.find(c => c.instanceId === s.target.id && c.role === "attack")?.asAbility).toBe(ability);
  });
  it("Harriman Gray: Military cannot attack him when his participating ability is Psi", () => {
    const s = probeParticipationUpgrade("owner:620"), fleet = statPeer(s, "Narn", "fleet", 20, NARN);
    expect(s.engine["attackTargets"](fleet, s.conflict).some(c => c.id === s.subject.id)).toBe(false);
  });
  it("Harriman Gray: a returning entry cannot be attacked through the old participation", () => {
    const s = probeParticipationUpgrade("owner:620"); expect(s.engine["attackTargets"](s.target, s.conflict).some(card => card.id === s.subject.id)).toBe(true);
    s.engine["removeInstance"](s.subject, "discard"); s.engine["enterPlay"](s.subject, "support", HUMAN, "putIntoPlay");
    expect(s.engine["attackTargets"](s.target, s.conflict).some(card => card.id === s.subject.id)).toBe(false);
  });
  it("Harriman Gray: attack ability choice rejects a new entry without rotation or damage", () => {
    const s = probeParticipationUpgrade("owner:620"); must(chooseAction(s.engine, NARN, `attack:${s.target.id}:${s.subject.id}:${s.conflict.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("attack-ability"); s.subject.entryGeneration++;
    expect(play(s.engine, NARN, "leadership:leadership").ok).toBe(false); expect(s.engine.state.instances[s.target.id].rotated).toBe(false);
  });
  it("Harriman Gray: blanking while the attacker chooses removes the Leadership attack option", () => {
    const s = probeParticipationUpgrade("owner:620"); must(chooseAction(s.engine, NARN, `attack:${s.target.id}:${s.subject.id}:${s.conflict.id}`)); s.subject.suppressed = true;
    expect(play(s.engine, NARN, "leadership:leadership").ok).toBe(false); expect(s.engine.state.instances[s.target.id].rotated).toBe(false);
  });
  it("Harriman Gray: an attacker with only Leadership needs no redundant ability prompt", () => {
    const s = probeParticipationUpgrade("owner:620"), def = s.engine["deps"].catalog.get(s.target.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, printedAbilities: { leadership: 20 } });
    must(attackSubject(s)); expect(s.engine.state.pending?.resume.flow).not.toBe("attack-ability"); expect(s.conflict.commitments.find(c => c.instanceId === s.target.id && c.role === "attack")?.asAbility).toBe("leadership");
  });
  it("Harriman Gray: saved attacker choice replays with identical views", () => {
    const s = probeParticipationUpgrade("owner:620"); must(chooseAction(s.engine, NARN, `attack:${s.target.id}:${s.subject.id}:${s.conflict.id}`)); const saved = wire(s.engine.snapshot());
    const run = () => { must(fixed(s, "leadership:leadership")); return wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), narn: s.engine.project(NARN), spectator: s.engine.project("spectator") }); };
    const expected = run(); s.engine.restore(saved); expect(run()).toEqual(expected);
  });
  it("Mobilize Reserves: Homeworld Fleet and an unrestricted fleet are illegal hosts", () => {
    const s = participationSetup("owner:932"), home = injectCard(s.engine, HUMAN, participationCard("owner:650"), "support"), other = statPeer(s, "Human", "fleet", 20, HUMAN);
    expect(s.engine["enhancementAttachmentLegal"](s.subject, home)).toBe(false); expect(s.engine["enhancementAttachmentLegal"](s.subject, other)).toBe(false);
  });
  it("Mobilize Reserves: lifting home defense does not waive With an Iron Fist racial restrictions", () => {
    const s = participationSetup("owner:932"); enterParticipation(s); s.conflict.targetFactionSeat = NARN;
    const border = OWNER_POOL.find(card => card.name === "With an Iron Fist")!; s.conflict.behaviorId = border.behaviorRefsByRuleset["published-original-v1"];
    expect(opposeParticipation(s, s.host).ok).toBe(false);
  });
  for (const teardown of ["blank", "neutralize", "leave"]) it(`Mobilize Reserves: ${teardown} restores the restriction`, () => {
    const s = participationSetup("owner:932"); enterParticipation(s); s.conflict.targetFactionSeat = NARN; expect(s.engine["canParticipate"](s.host, s.conflict, "oppose")).toBe(true);
    if (teardown === "blank") s.subject.suppressed = true; else if (teardown === "neutralize") s.subject.neutralized = true; else s.engine["removeInstance"](s.subject, "discard");
    expect(s.engine["canParticipate"](s.host, s.conflict, "oppose")).toBe(false);
  });
  it("Mobilize Reserves: a blank home-defense fleet has no active restriction to lift", () => {
    const s = participationSetup("owner:932"); s.host.suppressed = true; expect(s.engine["enhancementAttachmentLegal"](s.subject, s.host)).toBe(false);
    s.conflict.targetFactionSeat = NARN; expect(s.engine["canParticipate"](s.host, s.conflict, "oppose")).toBe(true);
  });
  it("Mobilize Reserves: the attached permission follows the fleet's controller", () => {
    const s = participationSetup("owner:932"); enterParticipation(s); s.engine["transferControl"](s.host, NARN, {}); s.conflict.targetFactionSeat = HUMAN;
    expect(s.engine["canParticipate"](s.host, s.conflict, "oppose")).toBe(true);
  });
  it("Mobilize Reserves: saved attachment choice replays identically", () => {
    const s = participationSetup("owner:932"); injectCard(s.engine, HUMAN, participationCard("owner:1095"), "support");
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.pending?.resume.flow).toBe("attach-enhancement"); const saved = wire(s.engine.snapshot());
    const run = () => { must(fixed(s, s.host.id)); return wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), narn: s.engine.project(NARN), spectator: s.engine.project("spectator") }); };
    const expected = run(); s.engine.restore(saved); expect(run()).toEqual(expected);
  });
  it("Mobilize Reserves: Glitch removes permission and Not Meant to Be restores it through commands", () => {
    const s = participationSetup("owner:932"); enterParticipation(s); s.conflict.targetFactionSeat = NARN;
    const glitch = injectCard(s.engine, NARN, OWNER_POOL.find(card => card.name === "Glitch")!, "hand"); factionOf(s.engine, NARN).influenceRating = 50;
    must(chooseAction(s.engine, NARN, `play:${glitch.id}`)); if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, NARN, s.subject.id));
    expect(s.engine["canParticipate"](s.host, s.conflict, "oppose")).toBe(false);
    const reversal = injectCard(s.engine, HUMAN, [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.not-meant-to-be")!, "hand");
    const record = s.engine.state.eventPlays.find(record => record.sourceInstanceId === glitch.id)!;
    must(chooseAction(s.engine, HUMAN, `play:${reversal.id}`)); if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, record.id));
    expect(record.reversed).toBe(true); expect(s.engine["canParticipate"](s.host, s.conflict, "oppose")).toBe(true);
  });
  for (const id of ["owner:595", "owner:620", "owner:1424"]) it(`${id}: saved participation command replays to identical views`, () => {
    const s = participationSetup(id); enterParticipation(s); const option = `oppose:${s.subject.id}:${s.conflict.id}`;
    s.engine.state.pending = { decisionId: "participation-saved", chooserSeat: HUMAN, kind: "action", optional: false, visibility: "public", prompt: "Participate", publicPrompt: "Participate", options: [{ id: option, label: "Oppose" }], min: 1, max: 1, resume: { flow: "action" } };
    const saved = wire(s.engine.snapshot()), run = () => { must(fixed(s, option)); return wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), narn: s.engine.project(NARN), spectator: s.engine.project("spectator") }); };
    const expected = run(); s.engine.restore(saved); expect(run()).toEqual(expected);
  });
  for (const id of ["owner:595", "owner:620"]) it(`${id}: Interference cancels participation and reversal restores its contextual effects`, () => {
    const s = probeParticipationUpgrade(id), event = injectCard(s.engine, NARN, participationCard("owner:701"), "hand"); factionOf(s.engine, NARN).influenceRating = 50;
    must(chooseAction(s.engine, NARN, `play:${event.id}`)); if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, NARN, s.subject.id));
    expect(s.conflict.commitments.some(entry => entry.instanceId === s.subject.id)).toBe(false);
    if (id === "owner:595") expect(statRating(s)).toBe(2);
    const record = s.engine.state.eventPlays.find(play => play.sourceInstanceId === event.id)!; s.engine["reverseEventPlay"](HUMAN, record.id);
    expect(s.conflict.commitments.some(entry => entry.instanceId === s.subject.id)).toBe(true); if (id === "owner:595") expect(statRating(s)).toBe(4);
  });
  it("Supply Convoy: cannot attack or be attacked", () => {
    const s = probeParticipationUpgrade("owner:1424"); expect(attackSubject(s).ok).toBe(false); s.subject.rotated = false;
    expect(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.target.id}:${s.conflict.id}`).ok).toBe(false);
  });
  it("Supply Convoy: opposition strength does not make a war contested", () => {
    const s = participationSetup("owner:1424"); enterParticipation(s); s.conflict.commitments = []; s.conflict.war = true; s.conflict.initiationAutomaticSupport = 50; must(opposeParticipation(s)); s.engine["scoreConflict"](s.conflict);
    expect(s.conflict.contested).toBe(false); expect(s.conflict.won).toBe(true); expect(s.conflict.opposition).toBeGreaterThan(0);
  });
  it("Supply Convoy: resistance stacks per source (R2:p116:e1)", () => {
    const s = probeParticipationUpgrade("owner:1424"), fleet = statPeer(s, "Non-Aligned", "fleet", 20, HUMAN), second = injectCard(s.engine, HUMAN, s.definition, "support");
    for (const card of [fleet, second]) s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: card.id, seatId: HUMAN, role: "support", entryGeneration: card.entryGeneration });
    expect(s.engine["resist"](fleet, 5)).toBe(3); second.suppressed = true; expect(s.engine["resist"](fleet, 5)).toBe(4); s.engine["removeInstance"](s.subject, "discard"); expect(s.engine["resist"](fleet, 5)).toBe(5);
  });
  it("Supply Convoy: only own Non-Aligned co-participant fleets receive resistance", () => {
    const s = probeParticipationUpgrade("owner:1424"), own = statPeer(s, "Non-Aligned", "fleet", 20, HUMAN), enemy = statPeer(s, "Non-Aligned", "fleet", 20, NARN), human = statPeer(s, "Human", "fleet", 20, HUMAN);
    for (const card of [own, enemy, human]) s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: card.id, seatId: card.controllerSeat, entryGeneration: card.entryGeneration });
    expect(s.engine["resist"](own, 5)).toBe(4); expect(s.engine["resist"](enemy, 5)).toBe(5); expect(s.engine["resist"](human, 5)).toBe(5);
    s.conflict.type = "intrigue"; expect(s.engine["resist"](own, 5)).toBe(5);
  });
  it("Supply Convoy: canceled conflict or a new fleet entry supplies no aura", () => {
    const s = probeParticipationUpgrade("owner:1424"), peer = statPeer(s, "Non-Aligned", "fleet", 20, HUMAN);
    s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: peer.id, entryGeneration: peer.entryGeneration }); expect(s.engine["resist"](peer, 5)).toBe(4);
    peer.entryGeneration++; expect(s.engine["resist"](peer, 5)).toBe(5); peer.entryGeneration--; s.conflict.status = "canceled"; expect(s.engine["resist"](peer, 5)).toBe(5);
  });
  it("Supply Convoy: resistance does not absorb direct non-attack damage", () => {
    const s = probeParticipationUpgrade("owner:1424"), peer = statPeer(s, "Non-Aligned", "fleet", 20, HUMAN);
    s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: peer.id, entryGeneration: peer.entryGeneration });
    s.engine["damage"](peer, 5, false); expect(peer.normalDamage).toBe(5);
  });
  it("Supply Convoy: blanking removes its uncontested exception", () => {
    const s = participationSetup("owner:1424"); enterParticipation(s); s.conflict.commitments = []; s.conflict.war = true; must(opposeParticipation(s)); s.subject.suppressed = true;
    s.engine["scoreConflict"](s.conflict); expect(s.conflict.contested).toBe(true);
  });
});
