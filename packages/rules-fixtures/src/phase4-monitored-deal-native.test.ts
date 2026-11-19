import {describe,it,expect} from "vitest";
import {monitoredPlay,monitoredAccept,monitoredOppositionWarning,monitoredCommand,monitoredNativeSupport,monitoredNativeReversal,monitoredNativeVote,monitoredNativeDeadline,monitoredClippedPenaltyReversal,monitoredNativeAttack,HUMAN,NARN,serviceRestart} from "./monitored-deal-native-fixtures";
describe("Monitored Deal native lifecycle",()=>{
  for(const restart of [false,true]) {
    it(`native character attack warns before rotation and damage restart=${restart}`,()=>monitoredNativeAttack(restart));
    it(`native fleet attack warns before rotation and damage restart=${restart}`,()=>monitoredNativeAttack(restart,true));
    it(`native fleet attack outside a conflict shares the warning gate restart=${restart}`,()=>monitoredNativeAttack(restart,true,true));
    it(`clipped penalty reversal preserves independent later gains and one shared charge restart=${restart}`,()=>monitoredClippedPenaltyReversal(restart));
    it(`native whole ballot unit fulfills a vote promise restart=${restart}`,()=>monitoredNativeVote(restart));
    it(`wrong native ballot warns before any cost restart=${restart}`,()=>monitoredNativeVote(restart,true));
    it(`last legal promised action forfeiture warns the actual closing promisor restart=${restart}`,()=>monitoredNativeDeadline(restart,true));
    it(`another player closing the round causes objective inability only restart=${restart}`,()=>monitoredNativeDeadline(restart,false));
    it(`live own support and exact completed commitment fulfill native promises restart=${restart}`,()=>monitoredNativeSupport(restart));
    it(`supplied strength cannot cover a live own support shortfall restart=${restart}`,()=>monitoredNativeSupport(restart,true));
    it(`explicit fulfillment executes an actual current native option restart=${restart}`,()=>monitoredNativeSupport(restart,false,true));
    it(`source reversal and re-reversal restore only direct rotation and future enforcement restart=${restart}`,()=>monitoredNativeReversal(restart));
    it(`warning cancels without cost or confirms one shared penalty restart=${restart}`,()=>{
      const {s,contractId,conflictId,before}=monitoredOppositionWarning(restart);
      const warning=s.engine.monitoredDealProjection(HUMAN).warning!;
      expect(s.engine.monitoredDealProjection(NARN).warning).toBeUndefined();
      const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:warning.key});
      expect(result.ok,JSON.stringify(result)).toBe(true);
      expect(s.seat.influenceRating).toBe(before.rating-2);
      expect(s.host.rotated).toBe(true);
      expect(s.engine.state.conflicts.find(conflict=>conflict.id===conflictId)!.commitments.some(entry=>entry.instanceId===s.hostId&&entry.role==="oppose")).toBe(true);
      expect(s.engine.state.monitoredDeals!.contracts.find(contract=>contract.id===contractId)!.status).toBe("ended");
    });
    it(`plays and grants one composer authorization after Yes restart=${restart}`,()=>{
      const {s,monitorId,sourceId,contextId}=monitoredPlay(undefined,true,restart);
      expect(contextId).toBeTruthy();
      expect(s.engine.state.instances[monitorId].rotated).toBe(true);
      expect(s.engine.state.instances[sourceId].zone).toBe("discard");
      const contract=monitoredAccept(s);
      expect(contract.terms.parties).toEqual([HUMAN,NARN]);
      expect(s.engine.monitoredDealProjection(NARN).contracts).toHaveLength(1);
      if(restart){serviceRestart(s);expect(s.engine.monitoredDealProjection(HUMAN).contracts[0].id).toBe(contract.id);}
    });
    it(`No retains printed rotation without any draft authorization restart=${restart}`,()=>{
      const {s,monitorId,sourceId}=monitoredPlay(undefined,false,restart);
      expect(s.engine.state.instances[monitorId].rotated).toBe(true);
      expect(s.engine.state.instances[sourceId].zone).toBe("discard");
      expect(s.engine.state.monitoredDeals?.contexts??[]).toEqual([]);
      expect(s.engine.monitoredDealProjection(HUMAN).contracts).toEqual([]);
    });
  }
});
