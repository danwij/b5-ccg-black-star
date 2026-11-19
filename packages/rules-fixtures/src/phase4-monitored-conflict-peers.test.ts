import {describe,it} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {probeMonitoredConflictPeer} from "./monitored-deal-conflict-peers";
const peers=["owner:1012","owner:1028","owner:1197","owner:1582","owner:34","owner:1021","owner:1286","owner:1307","owner:1618","owner:329","owner:1006","owner:110","owner:1265","owner:1537","owner:317"];
describe("Monitored actual sampled conflict/member recipes",()=>{
 for(const subject of ["owner:936","owner:1148"])for(const peer of peers)it(`${subject} with ${peer}`,()=>probeMonitoredConflictPeer(OWNER_POOL.find(card=>card.id===subject)!,OWNER_POOL.find(card=>card.id===peer)!));
});
