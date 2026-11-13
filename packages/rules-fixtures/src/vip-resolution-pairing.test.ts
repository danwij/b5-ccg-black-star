import {it,expect} from "vitest";
import {participationSetup,probeParticipationEvent,participationContribution} from "./participation-events-five-fixtures";
// VIP adds support; Test Their Mettle doubles Diplomacy only during resolution (R1 Resolution / D01).
it("VIP Involvement adds five after Test Their Mettle doubles eight Diplomacy to sixteen",()=>{const setup=participationSetup("owner:1612"),s=probeParticipationEvent(setup.definition,setup.catalog.get("owner:1473")!);expect(s.seat.appliedInfluence).toBe(9);expect(s.engine.state.phase).toBe("resolution");expect(participationContribution(s)).toBe(21);});
