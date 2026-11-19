import {it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {probeMonitoredDealPeer} from "./monitored-deal-peer-fixtures";
// Reviewed actual defaults from the complete hypothetical enabled1716 owner pool.
const peers=[
 "owner:1001","owner:1024","owner:1232","owner:1536","owner:315",
 "owner:1007","owner:1313","owner:1508","owner:378","owner:63",
 "owner:1030","owner:120","owner:1367","owner:1440","owner:1731",
 "owner:1000","owner:1224","owner:1391","owner:1507","owner:428",
 "owner:1","owner:1104","owner:1282","owner:1563","owner:274",
 "owner:1003","owner:1004","owner:1229","owner:1551","owner:247",
 "owner:1005","owner:1343","owner:1595","owner:399","owner:618",
];
const catalog=catalogMap();
for(const subject of ["owner:936","owner:1148"])for(const id of peers)
 it(`native monitored subject ${subject} uses actual ${id} (${catalog.get(id)!.name})`,()=>probeMonitoredDealPeer(catalog.get(subject)!,catalog.get(id)!));
