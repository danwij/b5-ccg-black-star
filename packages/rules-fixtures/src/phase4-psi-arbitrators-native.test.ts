import {describe,it,expect} from "vitest";
import {monitoredSetup,monitoredPlay,HUMAN} from "./monitored-deal-native-fixtures";
import {action,settle} from "./ongoing-twenty-fixtures";
describe("Psi Arbitrators native boundaries",()=>{
  for(const restart of [false,true]) {
    it(`sponsors for eight and readies only the actual Monitored rotation restart=${restart}`,()=>{
      const s=monitoredSetup("owner:1148");
      const before=s.seat.appliedInfluence;
      action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
      expect(s.subject.zone).toBe("support");
      expect(s.seat.appliedInfluence-before).toBe(8);
      const result=monitoredPlay(s,true,restart,true);
      expect(s.engine.state.instances[result.monitorId].rotated).toBe(false);
      expect(s.subject.rotated).toBe(false);
      expect(s.engine.state.monitoredDeals!.contexts).toHaveLength(1);
      // The group's recovery action uses the top matching Monitored Deal.
      s.engine.state.actionOpportunitySeat=HUMAN;
      action(s,`activate:${s.subjectId}`);settle(s,restart);
      expect(s.subject.rotated).toBe(true);
      expect(s.engine.state.instances[result.sourceId].zone).toBe("hand");
    });
  }
});
