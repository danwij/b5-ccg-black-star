import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { configureKernelBackend } from "./kernel-backend";
import { advanceTutorial, applyTutorialCommand, createTutorialEngine, tutorialObservation, tutorialView } from "./tutorial";

const addon = process.env.B5_RUST_KERNEL_ADDON;
if (addon && process.env.B5_KERNEL_BACKEND === "typescript") {
  it("preserves native argument counts and types", () => {
    const native = createRequire(import.meta.url)(addon);
    const cases = [
      { method: "admit", args: [false, 7, 7], invalid: [false, "7", 7] },
      { method: "planInfluencePayment", args: [2, 3, 0, Infinity, 0, 0, true],
        invalid: [2, 3, 0, Infinity, 0, 0, 1] },
      { method: "residentRequest", args: ["{}"], invalid: [5] },
    ];
    for (const { method, args, invalid } of cases) {
      expect(() => native[method](...args)).not.toThrow();
      expect(() => native[method](...args.slice(0, -1))).toThrow(TypeError);
      expect(() => native[method](...args, "extra")).toThrow(TypeError);
      expect(() => native[method](...invalid)).toThrow(TypeError);
    }
  });

  it("replays the same guided match in both modes through payment and restart", () => {
    const initial = createTutorialEngine().engine.snapshot();

    function playTutorial() {
      const { engine } = createTutorialEngine();
      engine.restore(initial);
      const trace = [];
      let paid = false;
      for (let i = 0; i < 160; i++) {
        const tutorial = tutorialView(engine)!;
        if (tutorial.complete) {
          expect(paid).toBe(true);
          return trace;
        }
        if (i === 25) engine.restore(JSON.parse(JSON.stringify(engine.snapshot())));
        const actor = "seat-1";
        const before = engine.state.factions[0].appliedInfluence;
        let result;
        if (!tutorial.waitingForAction) {
          advanceTutorial(engine, tutorial.revision);
        } else {
          const view = tutorialObservation(engine, actor);
          const decision = view.pending!.decision!;
          result = applyTutorialCommand(engine, actor, {
            matchId: initial.matchId, commandId: `parity-${i}`, expectedVersion: view.version,
            kind: "submitChoice", args: {decisionId: decision.decisionId, optionIds: decision.options.map(o => o.id)},
          });
          expect(result.ok).toBe(true);
        }
        paid ||= engine.state.factions[0].appliedInfluence > before;
        trace.push(JSON.stringify({
          result, state: engine.snapshot(),
          views: [...engine.state.factions.map(seat => seat.seatId), "spectator"].map(seat => engine.project(seat)),
        }));
      }
      throw new Error("The guided match did not complete.");
    }

    const reference = playTutorial();
    expect(configureKernelBackend("rust", addon)).toBe("rust");
    const native = playTutorial();
    expect(native.length).toBe(reference.length);
    for (const [i, frame] of reference.entries()) expect(native[i] === frame, `Mismatch at step ${i+1}`).toBe(true);
  });
} else {
  it("selects the default TypeScript backend without requiring an addon", () => {
    expect(configureKernelBackend("typescript", "unused")).toBe("typescript");
    expect(() => configureKernelBackend("unknown")).toThrow("B5_KERNEL_BACKEND must be typescript or rust");
  });
}
