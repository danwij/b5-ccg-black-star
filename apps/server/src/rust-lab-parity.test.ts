import { catalogMap } from "@b5/card-catalog";
import { Engine, type LabInstallRequest } from "@b5/engine-kernel";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { describe, expect, it } from "vitest";
import { GameGateway } from "./gateway";
import { configureServerKernel } from "./kernel-backend";
import { loadRustLab } from "./rust-match-authority";
import { MemoryMatchStore } from "./store";

const addon = process.env.B5_RUST_KERNEL_ADDON;
const catalog = catalogMap();
const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
const fresh = () => new Engine("lab-parity", manifest, ["Human", "Narn"].map((race, index) => ({
  seatId: `seat-${index + 1}`, race, factionId: race.toLowerCase(), designations: [], displayName: race,
})), 11, { catalog, lab: true });

// Every printing placed alone on both engines, in play where it can be. A Rust refusal for an
// untranslated engine path is coverage, counted apart from divergences.
describe.skipIf(!addon)("Rust mechanic lab", () => {
  it("installs each catalog printing as TypeScript does", () => {
    const install = loadRustLab(addon!);
    const diverged: string[] = [];
    let matched = 0, unsupported = 0;
    for (const definitionId of catalog.keys()) {
      for (const zone of ["play", "hand"] as const) {
        const request: LabInstallRequest = { extraInfluence: 5, note: "parity",
          placements: [{ key: "subject", definitionId, seatId: "seat-1", zone, hostKey: "ambassador:seat-1" }] };
        const engine = fresh(), start = engine.snapshot();
        let expected: unknown, refusal: string | undefined;
        try { engine.installLab(request); expected = JSON.parse(JSON.stringify(engine.state)); }
        catch (error) { refusal = (error as Error).message; }
        try {
          const actual = JSON.parse(JSON.stringify(install(start, request)));
          expect(refusal).toBeUndefined();
          expect(actual).toEqual(expected);
          matched += 1;
        } catch (error) {
          const message = (error as Error).message;
          if (message === refusal) matched += 1;
          else if (message.startsWith("not translated yet")) unsupported += 1;
          else diverged.push(`${definitionId} ${zone}: ${message.slice(0, 600)}`);
        }
      }
    }
    console.log({ matched, unsupported, diverged: diverged.length });
    expect(diverged.slice(0, 5)).toEqual([]);
  }, 900_000);

  it("opens a lab on rust-resident, plays a command and switches seats", async () => {
    const { authority } = configureServerKernel("rust-resident", addon);
    const gateway = new GameGateway(new MemoryMatchStore(), undefined, undefined, undefined, authority);
    const admin = gateway.openSession("Admin");
    const created = await gateway.handle(admin.token, { type: "createLab", displayName: "Admin", subjectId: "", races: ["Human", "Narn"], extraInfluence: 3, placements: [] });
    expect(created.direct.filter(message => message.type === "error")).toEqual([]);
    const engine = gateway.engineForSeat(admin.token)!;
    const matchId = engine.state.matchId;
    const pass = async (commandId: string) => {
      const pending = engine.state.pending!;
      const result = await gateway.handle(admin.token, { type: "submitCommand", command: { matchId, commandId,
        expectedVersion: engine.state.version, kind: "submitChoice", args: { decisionId: pending.decisionId, optionIds: ["pass"] } } });
      expect(result.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: true }));
    };
    await pass("lab-pass-1");
    await gateway.handle(admin.token, { type: "setLabSeat", matchId, seatId: "seat-2" } as never);
    await pass("lab-pass-2");
    expect(engine.state.labViewSeat).toBe("seat-2");
  });
});
