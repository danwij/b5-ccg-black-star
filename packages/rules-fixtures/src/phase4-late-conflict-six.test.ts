import {it} from "vitest";
import {lateConflictIds,lateConflictSetup,nativeLateDual,nativeLateConflict,nativeLateCancelled,nativeLateEntryLifetime,nativeLateSanctionReversal,nativeLateAdmissionRejected,nativeLateMachineTie,nativeLateOrderedCancellation,nativeLateSourceReentry} from "./late-conflict-six-fixtures";
for(const id of lateConflictIds)for(const restart of [false,true])it(`${id} distinct native conflicts and complete joint reward restart=${restart} R2p21e11`,()=>nativeLateConflict(lateConflictSetup(id),restart));
for(const restart of [false,true])it(`Sleeper requires both wins before any demotion or capture restart=${restart} R2p110e11`,()=>nativeLateDual(lateConflictSetup("owner:1366"),restart,undefined,true));

for(const id of ["owner:1191","owner:1366","owner:1487"])for(const restart of [false,true])it(`${id} cancellation affects only one native conflict restart=${restart} R2p21e11`,()=>nativeLateCancelled(id,restart));

for(const id of ["owner:1191","owner:1366","owner:1487"])for(const restart of [false,true])it(`${id} second independent native conflict can be lost restart=${restart}`,()=>nativeLateDual(lateConflictSetup(id),restart,undefined,false,true));
for(const id of ["owner:1191","owner:1366","owner:1487"])for(const restart of [false,true])it(`${id} two distinct native aftermath play histories restart=${restart} R2p21e11`,()=>nativeLateDual(lateConflictSetup(id),restart,undefined,false,false,true));

for(const restart of [false,true])it(`Tyranny binds only the original President entry after suppression restart=${restart}`,()=>nativeLateEntryLifetime(restart));
for(const restart of [false,true])it(`Mercy scheduled sanction receipt reverses once restart=${restart}`,()=>nativeLateSanctionReversal(restart));

for(const id of ["owner:29","owner:1572"])for(const restart of [false,true])it(`${id} To the Victor transfers the native converted aftermath and linked benefit restart=${restart}`,()=>nativeLateConflict(lateConflictSetup(id),restart,undefined,true));

for(const id of ["owner:458","owner:1191","owner:1487","owner:1572"])for(const restart of [false,true])it(`${id} native declaration rejects missing qualification without cost restart=${restart}`,()=>nativeLateAdmissionRejected(id,restart));

for(const restart of [false,true])it(`Sleeper neutralized acquisition discards the character and its attached cards restart=${restart} R2p110e11`,()=>nativeLateDual(lateConflictSetup("owner:1366"),restart,undefined,false,false,false,true));

for(const restart of [false,true])it(`Sleeper retains Approval of the Grey without re-promotion on acquisition restart=${restart} R2p9e11`,()=>nativeLateDual(lateConflictSetup("owner:1366"),restart,undefined,false,false,false,false,true));

for(const restart of [false,true])it(`Great Machine exact tied first conflict pays Babylon 5 despite unique second winner restart=${restart}`,()=>nativeLateMachineTie(restart));

for(const restart of [false,true])it(`Tyranny still becomes a Global Aftermath when President leaves before victory restart=${restart}`,()=>nativeLateConflict(lateConflictSetup("owner:1572"),restart,undefined,false,true));

for(const restart of [false,true])it(`Great Machine late cancellation after sibling cleanup pays and discards the retained source restart=${restart}`,()=>nativeLateOrderedCancellation(restart));

for(const restart of [false,true])it(`Mercy counts last-turn Military initiation canceled afterward but excludes pre-initiation cancellation restart=${restart}`,()=>nativeLateConflict(lateConflictSetup("owner:458"),restart,undefined,false,false,true));

for(const restart of [false,true])it(`Raid source reentry survives an older sibling cleanup and its current entry cleans normally restart=${restart}`,()=>nativeLateSourceReentry(restart));

for(const restart of [false,true])it(`Great Machine first sacrifice survives physical source departure and continuing conflict restart=${restart}`,()=>nativeLateSourceReentry(restart,true));
