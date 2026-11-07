import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { HeuristicAgent, createComputerPlayer, BUILTIN_COMPUTER_PLAYERS, DEFAULT_PLAYER_ID, BASELINE_PLAYER_ID } from "@b5/engine-kernel";
import type { LegalDecisionDescription } from "@b5/rules-api";
import { HUMAN, startAction } from "./helpers";

function scenario() {
  const view = startAction().project(HUMAN);
  const own = view.factions.find(f => f.seatId === HUMAN)!;
  own.influenceRating = own.availableInfluence = own.power = 10;
  const definition = catalogMap().get("owner:39")!;
  const rule = getBehavior(definition.behaviorRefsByRuleset[view.manifest.rulesetId])!.conflict!;
  const required = rule.automaticOpposition + Math.max(1, rule.rewardMargin ?? 1);
  const supporter = { ...view.cards[0], viewRef: "supporter", controllerSeat: HUMAN, zone: "innerCircle" as const, primaryType: "character" as const, rotated: false, neutralized: false, hidden: false, abilities: { [rule.conflictType]: required } };
  const recruit = { ...supporter, viewRef: "recruit", zone: "hand" as const, printedCost: 1, abilities: { diplomacy: 20, intrigue: 20 } };
  view.cards = [supporter];
  view.hand = [{ ...view.hand[0], viewRef: "income", definitionId: definition.id, primaryType: "conflict" }, recruit];
  const policy = new HeuristicAgent(catalogMap().values());
  function input(kind: string, options: LegalDecisionDescription["options"]) {
    const decision: LegalDecisionDescription = { decisionId: "plan-test", chooserSeat: HUMAN, kind, min: 1, max: 1, optional: false, prompt: "Choose", options };
    view.pending = { decisionId: decision.decisionId, chooserSeat: HUMAN, youAreChooser: true, publicPrompt: "Choose", decision };
    return { observation: view, decision, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
  }
  const choose = async (kind: string, options: LegalDecisionDescription["options"]) => (await policy.decide(input(kind, options))).command.args.optionIds;
  return { view, supporter, recruit, required, rule, input, choose };
}
const option = (id: string) => ({ id, label: id });
function live(s: ReturnType<typeof scenario>) {
  s.view.hand = s.view.hand.filter(c => c.viewRef !== "income");
  s.view.conflicts = [{ id: "planned", initiatorSeat: HUMAN, type: s.rule.conflictType, status: "initiated", faceDown: false, resolveFirst: false, support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null,
    currentStrength: { basis: "current-phase", support: 0, opposition: s.rule.automaticOpposition, requiredMargin: Math.max(1, s.rule.rewardMargin ?? 1) } }];
}
describe("conflict reward and recruitment plan", () => {
  it("does not treat ten influence as sufficient when the reward margin is unreachable", async () => {
    const s = scenario();
    s.supporter.abilities = { [s.rule.conflictType]: s.required - 1 };
    expect(await s.choose("declare", [option("declare:income"), option("decline")])).toEqual(["decline"]);
    s.supporter.abilities = { [s.rule.conflictType]: s.required };
    expect(await s.choose("declare", [option("declare:income"), option("decline")])).toEqual(["declare:income"]);
  });
  it("follows a declared reward plan before recruiting with its only supporter", async () => {
    const s = scenario();
    expect(await s.choose("declare", [option("declare:income"), option("decline")])).toEqual(["declare:income"]);
    live(s);
    const options = [
      { ...option("sponsor:recruit"), sponsorshipQuotes: [{ sponsorRef: "supporter", cost: 1 }] },
      { ...option("support:supporter:planned"), participationStrength: s.required }, option("pass")
    ];
    const old = createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p => p.id === BASELINE_PLAYER_ID)!, catalogMap().values());
    expect((await old.decide(s.input("action", options))).command.args.optionIds).toEqual(["sponsor:recruit"]);
    expect(await s.choose("action", options)).toEqual(["support:supporter:planned"]);
    s.view.conflicts[0].currentStrength!.support = s.required;
    s.supporter.rotated = true;
    expect(await s.choose("action", [{ ...option("sponsor:recruit"), sponsorshipQuotes: [{ sponsorRef: "faction", cost: 1 }] }, option("pass")])).toEqual(["sponsor:recruit"]);
  });
  it("can recruit first when faction sponsorship preserves all planned support", async () => {
    const s = scenario(); live(s);
    expect(await s.choose("action", [
      { ...option("sponsor:recruit"), sponsorshipQuotes: [{ sponsorRef: "supporter", cost: 1 }, { sponsorRef: "faction", cost: 2 }] },
      { ...option("support:supporter:planned"), participationStrength: s.required }, option("pass")
    ])).toEqual(["sponsor:recruit"]);
    expect(await s.choose("sponsor-pick", [{ ...option("supporter"), influenceCost: 1 }, { ...option("faction"), influenceCost: 2 }])).toEqual(["faction"]);
  });
  it("pays a small extra sponsorship cost to preserve a live supporter", async () => {
    const s = scenario(); live(s);
    expect(await s.choose("sponsor-pick", [{ ...option("supporter"), influenceCost: 1 }, { ...option("faction"), influenceCost: 2 }])).toEqual(["faction"]);
    // Once opposing actions remove the contest, stop reserving the character.
    s.view.conflicts[0].status = "resolved";
    expect(await s.choose("sponsor-pick", [{ ...option("supporter"), influenceCost: 1 }, { ...option("faction"), influenceCost: 2 }])).toEqual(["supporter"]);
  });
  it("registers the new policy while retaining the original version", () => {
    const definitions = catalogMap().values();
    expect(createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p => p.id === "heuristic-0.66.0")!, definitions).agentVersion).toBe("0.66.0");
    expect(createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p => p.id === BASELINE_PLAYER_ID)!, catalogMap().values()).agentVersion).toBe("0.65.0");
  });
});
