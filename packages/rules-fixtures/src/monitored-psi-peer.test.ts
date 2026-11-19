import {describe,it} from "vitest";
import {preparePsiMonitoredPeer,psiSequentialCommitWitness} from "./monitored-psi-peer-fixtures";
describe("Psi Arbitrators actual native peer foundation",()=>{
  for(const restart of [false,true])it(`owner:1148 native sponsor, initial ready, ordered recovery and unrelated rotation restart=${restart}`,()=>{
    preparePsiMonitoredPeer(undefined,restart);
  });
  for(const restart of [false,true])it(`rotated Psi group readies sequential exact commitments without erasing action credit restart=${restart}`,()=>{
    psiSequentialCommitWitness(restart);
  });
});
