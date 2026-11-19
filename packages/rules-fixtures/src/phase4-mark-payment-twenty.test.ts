import {describe,expect,it,vi} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {markPaymentIds,runMarkPayment,runUnsungKosh,runUnsungIllegal,runAidEntries,runUnsungAttachment,runUnsungReversal,runUnsungProvidedTransition} from "./mark-payment-twenty-fixtures";
it("skips faction mark totals when Temporary Aid is inactive", () => {
  const s = serviceSetup("owner:1465");
  const total = vi.spyOn(s.engine as unknown as { factionMarkTotal: () => number }, "factionMarkTotal");
  try {
    expect(s.engine["aidActive"](s.seat.seatId)).toBe(false);
    expect(total).not.toHaveBeenCalled();
  } finally {
    total.mockRestore();
  }
});

describe("Temporary Aid and Unsung Hero / original / R2 1998-2000",()=>{for(const id of markPaymentIds)for(const restart of [false,true])it(`${id} native complete${restart?" after restart":""}`,()=>runMarkPayment(serviceSetup(id),restart));for(const restart of [false,true]){it(`Unsung observes provided-mark eligibility reactivation${restart?" after restart":""}`,()=>runUnsungProvidedTransition(restart));it(`Unsung recipient gain reverses through Not Meant to Be${restart?" after restart":""}`,()=>runUnsungReversal(restart));it(`Aid pays once for conflict and additional sponsor cost${restart?" after restart":""}`,()=>runAidEntries(restart));it(`Unsung diverts attached printed mark without source-leaving theft${restart?" after restart":""}`,()=>runUnsungAttachment(restart));it(`Unsung Hero redirects Kosh permanently, preserves purge debt${restart?" after restart":""}`,()=>runUnsungKosh(restart));it(`Unsung Hero preserves original gain eligibility${restart?" after restart":""}`,()=>runUnsungIllegal(restart));}});
