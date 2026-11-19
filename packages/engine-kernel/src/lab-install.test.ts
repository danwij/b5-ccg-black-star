import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import type { FactionSetup } from "@b5/rules-api";
import { Engine } from "./engine";

const seats: FactionSetup[] = [
  { seatId: "seat-1", race: "Human", factionId: "human-seat-1", designations: [], displayName: "Human" },
  { seatId: "seat-2", race: "Narn", factionId: "narn-seat-2", designations: [], displayName: "Narn" },
];

function engine(lab: boolean): Engine {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
  return new Engine("lab-match", manifest, seats, 11, { catalog: catalogMap(), lab });
}

describe("mechanic lab install", () => {
  it("refuses install on a normal match", () => {
    const match = engine(false);
    expect(() => match.installLab({ extraInfluence: 0, note: "", placements: [] })).toThrow(/mechanic lab/i);
    expect(match.state.status).toBe("setup");
  });

  it("puts cards into play through putIntoPlay and keeps hand and discard", () => {
    const match = engine(true);
    match.installLab({
      extraInfluence: 30,
      note: "event.dust · enabled",
      placements: [
        { key: "diplomat", definitionId: "fixture.human.diplomat", seatId: "seat-1", zone: "play" },
        { key: "dust", definitionId: "published.dust", seatId: "seat-1", zone: "hand" },
        { key: "cruiser", definitionId: "fixture.human.cruiser", seatId: "seat-1", zone: "discard" },
        { key: "narn", definitionId: "fixture.narn.diplomat", seatId: "seat-2", zone: "play" },
      ],
    });
    const diplomat = Object.values(match.state.instances).find((card) => card.definitionId === "fixture.human.diplomat");
    const dust = Object.values(match.state.instances).find((card) => card.definitionId === "published.dust");
    const cruiser = Object.values(match.state.instances).find((card) => card.definitionId === "fixture.human.cruiser");
    const ambassador = match.state.instances[match.state.factions[0]!.ambassadorInstanceId ?? ""];
    expect(diplomat?.zone).toBe("support");
    expect(diplomat?.lastEntryMethod).toBe("putIntoPlay");
    expect(diplomat?.faceDown).toBe(false);
    expect(dust?.zone).toBe("hand");
    expect(dust?.faceDown).toBe(true);
    expect(dust?.lastEntryMethod).toBeNull();
    expect(cruiser?.zone).toBe("discard");
    expect(cruiser?.faceDown).toBe(false);
    expect(ambassador?.zone).toBe("innerCircle");
    expect(ambassador?.definitionId).toBe("fixture.human.ambassador");
    expect(match.state.factions[0]?.influenceRating).toBe(4);
    expect(match.state.factions[0]?.temporaryInfluence).toBe(30);
    expect(match.state.phase).toBe("action");
    expect(match.state.status).toBe("playing");
    expect(match.state.pending?.chooserSeat).toBe("seat-1");
    expect(match.state.pending?.options.some((option) => option.id.startsWith("play:"))).toBe(true);
    expect(match.state.deckOrder["seat-1"]).toHaveLength(8);
    expect(Object.values(match.state.instances).filter((card) => card.ownerSeat === "seat-1" && card.zone === "deck")).toHaveLength(8);
    expect(match.state.lab).toBe(true);
    expect(match.state.labInstalled).toBe(true);
    expect(() => match.installLab({ extraInfluence: 0, note: "", placements: [] })).toThrow(/already been installed/i);
  });

  it("rejects an enhancement without a host and leaves the match uninstalled", () => {
    const match = engine(true);
    expect(() =>
      match.installLab({
        extraInfluence: 0,
        note: "",
        placements: [{ key: "waste", definitionId: "published.wastelands", seatId: "seat-1", zone: "play" }],
      }),
    ).toThrow(/host/i);
    expect(match.state.labInstalled).toBe(false);
    expect(match.state.status).toBe("setup");
    expect(Object.keys(match.state.instances)).toHaveLength(0);
  });

  it("attaches an enhancement to an in-play host on the same seat", () => {
    const match = engine(true);
    match.installLab({
      extraInfluence: 0,
      note: "",
      placements: [
        { key: "diplomat", definitionId: "fixture.human.diplomat", seatId: "seat-1", zone: "play" },
        { key: "waste", definitionId: "published.wastelands", seatId: "seat-1", zone: "play", hostKey: "diplomat" },
      ],
    });
    const diplomat = Object.values(match.state.instances).find((card) => card.definitionId === "fixture.human.diplomat");
    const waste = Object.values(match.state.instances).find((card) => card.definitionId === "published.wastelands");
    expect(waste?.attachedTo).toBe(diplomat?.id);
    expect(waste?.lastEntryMethod).toBe("putIntoPlay");
    expect(waste?.zone).toBe("support");
  });

  it("rejects a blocked card", () => {
    const match = engine(true);
    const reviewed = match["deps"].catalog.get("owner:1148")!;
    const blocked = {...structuredClone(reviewed),id:"fixture.unreviewed-lab-group",identityKey:"fixture.unreviewed-lab-group",
      coverageByRuleset:{...reviewed.coverageByRuleset,"published-original-v1":"blocked" as const},coverageNote:"Blocked: explicitly unreviewed test definition."};
    match["deps"].catalog.set(blocked.id,blocked);
    expect(() =>
      match.installLab({
        extraInfluence: 0,
        note: "",
        placements: [{ key: "blocked", definitionId: blocked.id, seatId: "seat-1", zone: "hand" }],
      }),
    ).toThrow(/cannot be placed/i);
    expect(match.state.status).toBe("setup");
    match["deps"].catalog.set(blocked.id,{...blocked,coverageByRuleset:{...blocked.coverageByRuleset,"published-original-v1":"enabled"}});
    expect(()=>match.installLab({extraInfluence:0,note:"",placements:[{key:"reviewed",definitionId:blocked.id,seatId:"seat-1",zone:"hand"}]})).not.toThrow();
  });
});
