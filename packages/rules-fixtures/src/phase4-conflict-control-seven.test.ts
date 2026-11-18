import {it} from "vitest";
import {controlSetup,nativeAlien,nativeAnarchy,nativeWeakness,nativePsychedelic,nativeHeart,nativeTreaty,nativeLoyalties,nativeControlAdmission,nativeLoyaltyAmbassador,nativeAlienCirculation,nativeWeaknessCancellation,nativeControlTheft,nativeControlBetterPlace,nativeAnarchyAttachments,nativeHeartLorien,nativeLoyaltiesReversal,nativeLoyaltiesLaterEntry} from "./conflict-control-seven-fixtures";
for(const restart of [false,true]) {
  it(`Alien Takeover converts on ten margin and bars promotion restart=${restart}`,()=>nativeAlien(controlSetup("owner:56"),restart));
  it(`Alien Takeover ordinary win below ten does not convert restart=${restart}`,()=>nativeAlien(controlSetup("owner:56"),restart,undefined,true));
  it(`Anarchy lets target choose a species ambassador restart=${restart}`,()=>nativeAnarchy(controlSetup("owner:71"),restart));
  it(`Anarchy no eligible ambassador demotes only other Inner Circle characters restart=${restart}`,()=>nativeAnarchy(controlSetup("owner:71"),restart,undefined,false));
  it(`Learn Their Weakness provides nonparticipant Shadow-only Psi aid restart=${restart}`,()=>nativeWeakness(controlSetup("owner:784"),restart));
  it(`Learn Their Weakness neutralizes aid character with fleet restart=${restart}`,()=>nativeWeakness(controlSetup("owner:784"),restart,undefined,true));
  it(`Psychedelic Program owner purges to choose actual participant side restart=${restart}`,()=>nativePsychedelic(controlSetup("owner:1159"),restart));
  it(`Psychedelic Program decline preserves side and marks restart=${restart}`,()=>nativePsychedelic(controlSetup("owner:1159"),restart,undefined,true));
  it(`Strike Heart elder loss grants only Lorien sponsorship restart=${restart}`,()=>nativeHeart(controlSetup("owner:1414"),restart));
  it(`Strike Heart failure uses own assistant and retains Psi restart=${restart}`,()=>nativeHeart(controlSetup("owner:1414"),restart,true,true));
  it(`Strike Heart failure cannot use foreign assistant restart=${restart}`,()=>nativeHeart(controlSetup("owner:1414"),restart,true,true,true));
  it(`Strike Heart failure without assistant eliminates faction restart=${restart}`,()=>nativeHeart(controlSetup("owner:1414"),restart,true));
  it(`Defense Treaty grants fleet action authority until tension five restart=${restart}`,()=>nativeTreaty(controlSetup("owner:337"),restart));
}
for(const restart of [false,true]) {
  it(`Conflicting Loyalties pays ten then compares native promotion bids restart=${restart}`,()=>nativeLoyalties(controlSetup("owner:262"),restart));
  it(`Conflicting Loyalties tied paid promotions discard both copies restart=${restart}`,()=>nativeLoyalties(controlSetup("owner:262"),restart,undefined,true));
}
for(const restart of [false,true]) {
  for(const id of ["owner:56","owner:71","owner:1159","owner:1414","owner:337"]) it(`${id} native declaration rejects missing qualification unchanged restart=${restart}`,()=>nativeControlAdmission(id,restart));
  it(`Strike Heart additionally requires three ambassador Destiny Marks restart=${restart}`,()=>nativeControlAdmission("owner:1414",restart,true));
  it(`Conflicting Loyalties protects an otherwise sponsor-eligible actual ambassador restart=${restart}`,()=>nativeLoyaltyAmbassador(restart));
  it(`Conflicting Loyalties permits paid bid on a character that cannot promote restart=${restart}`,()=>nativeLoyalties(controlSetup("owner:262"),restart,undefined,false,true));
}
for(const restart of [false,true]) {
  it(`Alien Takeover hosted faction reinitiates and transfers on an ordinary one-point win restart=${restart}`,()=>nativeAlienCirculation(restart));
  it(`Alien Takeover continues for another faction under It Stops Here until reaching its watched faction restart=${restart} R2p6e10`,()=>nativeAlienCirculation(restart,true));
  it(`Learn Their Weakness native cancellation, repeat ban, and reversal preserve action lifetime restart=${restart}`,()=>nativeWeaknessCancellation(restart));
}
for(const restart of [false,true]) {
  it(`Psychedelic Program allocates two required Conspiracy purges across holders under Fate Awaits restart=${restart}`,()=>nativePsychedelic(controlSetup("owner:1159"),restart,undefined,false,true));
  it(`Psychedelic Program persists without initiation marks and cannot force a side without a purge restart=${restart}`,()=>nativePsychedelic(controlSetup("owner:1159"),restart,undefined,false,false,true));
}
for(const id of ["owner:784","owner:1159","owner:337"] as const) for(const restart of [false,true]) {
  it(`${id} To the Victor transfers the actual converted benefit while preserving owner and original relations restart=${restart}`,()=>nativeControlTheft(id,restart));
}
for(const id of ["owner:56","owner:71","owner:784","owner:1159","owner:337"] as const) for(const restart of [false,true]) {
  it(`${id} Psi-only A Better Place eligibility and separately labeled scoped receipt reversal restart=${restart}`,()=>nativeControlBetterPlace(id,restart));
}
for(const restart of [false,true]) {
  it(`Anarchy moves ambassador-only hidden and visible attachments and provider marks, retaining physical-character effects restart=${restart} R2p8e10`,()=>nativeAnarchyAttachments(restart));
  it(`Strike Heart permits native paid Lorien sponsorship after source discard without free promotion restart=${restart}`,()=>nativeHeartLorien(restart));
  it(`Conflicting Loyalties native event reversal restores original row and rotation while retaining both payments restart=${restart}`,()=>nativeLoyaltiesReversal(restart));
  it(`Conflicting Loyalties settlement preserves the later Change of Heart entry restart=${restart}`,()=>nativeLoyaltiesLaterEntry(restart));
  it(`Defense Treaty never supplies literal control for New Priorities discard costs restart=${restart} R2p29e10`,()=>nativeTreaty(controlSetup("owner:337"),restart,undefined,true));
}
