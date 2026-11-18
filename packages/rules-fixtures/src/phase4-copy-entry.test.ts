import {it} from "vitest";
import {copyEntrySetup,runShadowEntry,runShadowConflict,runShadowHistory,runDroneEntry,runChangeling,runMutualDefense,runChangelingSustain,runChangelingNamedCost,runCopyDeparture,runDroneIllegal,runMutualIllegal,runMutualUnblankable,runMutualSponsorDenied,runChangelingAmbassadorDenied} from "./copy-entry-fixtures";
import {runDroneRecovery,runShadowActualFleet} from "./copy-entry-fixtures";
import {runChangelingHostCancellation,runChangelingTheo} from "./copy-entry-fixtures";

for(const restart of [false,true]) {
  it(`owner:226 host owns the action and native Interference cancels its acquired text restart=${restart}`,()=>runChangelingHostCancellation(restart));
  it(`owner:226 Brother Theo permits exactly one neutralized host action restart=${restart}`,()=>runChangelingTheo(restart));
  it(`owner:1340 Shadow of a Shadow pays 10 Chaos and every native entry cost R2:p107:e8 restart=${restart}`,()=>runShadowEntry(copyEntrySetup("owner:1340"),restart));
  for(const id of ["owner:538","owner:1328","owner:1636"])it(`owner:1340 pays Chaos when revealing actual ${id} R2:p107:e7 restart=${restart}`,()=>runShadowConflict(restart,id));
  it(`owner:1340 once-use history survives both physical cards leaving, but permits a new physical copy restart=${restart}`,()=>runShadowHistory(restart));
  it(`owner:1340 sponsors actual Shadow Strike Fleet only after its four marks and native sponsor cost R2:p107:e8 restart=${restart}`,()=>runShadowActualFleet(restart));
  it(`owner:414 Drone Fleet snapshots a host-race fleet's printed values R2:p34:e10 restart=${restart}`,()=>runDroneEntry(copyEntrySetup("owner:414"),restart));
  it(`owner:414 copied Nova effect returns an actual Nova, never a Drone, for native General and discard costs restart=${restart}`,()=>{const s=copyEntrySetup("owner:414");runDroneEntry(s,restart,s.catalog.get("owner:1021")!);runDroneRecovery(s,restart);});
  it(`owner:226 Changeling Net replaces ordinary text while retaining bold traits R2:p17:e12 restart=${restart}`,()=>runChangeling(copyEntrySetup("owner:226"),restart));
  it(`owner:226 Changeling Net prevents all attack damage while rotated restart=${restart}`,()=>runChangeling(copyEntrySetup("owner:226"),restart,"shield"));
  it(`owner:226 Changeling Net tails removes rather than discards DuRog R2:p17:e11 restart=${restart}`,()=>runChangeling(copyEntrySetup("owner:226"),restart,"copy",undefined,true));
  it(`owner:226 named Rotate Sebastian cost remains unpayable R2:p103:e5 restart=${restart}`,()=>runChangelingNamedCost(restart));
  it(`owner:226 named Number One rotation plus influence cannot be paid by the copier R2:p103:e5 restart=${restart}`,()=>runChangelingNamedCost(restart,"owner:1028"));
  it(`owner:226 sustained Sycophant text transfers the host and enhancement R2:p17:e10 restart=${restart}`,()=>runChangelingSustain(restart,true));
  it(`owner:226 readying ends copied text before the Ready effect restart=${restart}`,()=>runChangelingSustain(restart,false));
  it(`owner:226 and owner:414 source departure restores raw printing restart=${restart}`,()=>runCopyDeparture(restart));
  it(`owner:953 native foreign fleet opposes even its controller's own conflict restart=${restart}`,()=>runMutualDefense(copyEntrySetup("owner:953",undefined,true),restart,"oppose"));
  it(`owner:953 another ISA member's war authorizes native fleet attack restart=${restart}`,()=>runMutualDefense(copyEntrySetup("owner:953",undefined,true),restart,"attack"));
  it(`owner:953 remains effective after a native Glitch restart=${restart}`,()=>runMutualUnblankable(restart));
  it(`owner:953 cannot be sponsored by a nonmember restart=${restart}`,()=>runMutualSponsorDenied(restart));
  it(`owner:226 cannot be sponsored on a current ambassador restart=${restart}`,()=>runChangelingAmbassadorDenied(restart));
  for(const mode of ["undefined","Drakh","limited"] as const)it(`owner:414 rejects ${mode} donor R2:p34:e10 restart=${restart}`,()=>runDroneIllegal(restart,mode));
  for(const mode of ["leader","membership","war","limited"] as const)it(`owner:953 rejects ${mode} authority R2:p76:e5 restart=${restart}`,()=>runMutualIllegal(restart,mode));
}
