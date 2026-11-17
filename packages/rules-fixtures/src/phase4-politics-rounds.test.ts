import {it} from "vitest";
import {politicsIds,politicsSetup,runPolitics,nativePath,pacificationQuotaAndNeutralization,pacificationToVictor,colonyToVictor,asylumChosenGate,asylumRequestDecline} from "./politics-rounds-fixtures";
for(const id of politicsIds)for(const restart of [false,true])it(`${id} native politics normal/restart=${restart} R1 + dated R2`,()=>{runPolitics(politicsSetup(id),restart);});
for(const restart of [false,true])it(`Path forced surrender respects Home ambassador asylum exception restart=${restart} R1p30/R2p123e2`,()=>{nativePath(politicsSetup("owner:1501"),restart,true);});

for(const restart of [false,true])it(`Pacification quota and neutralization permanently end sustain restart=${restart} R2:p84:e5/p93:e12`,()=>{pacificationQuotaAndNeutralization(restart);});

for(const restart of [false,true])it(`To the Victor transfers Pacification beneficiary while actual supporters sustain restart=${restart} R1/R2`,()=>{pacificationToVictor(restart);});

for(const restart of [false,true])it(`To the Victor transfers actual Colony token/capture to third faction, preserving later captures restart=${restart} R1/R2`,()=>{colonyToVictor(restart);});

for(const restart of [false,true])it(`Surrender asylum does not offer a new major-race supporter forbidden by Chosen restart=${restart} R1p25`,()=>{asylumChosenGate(restart);});

for(const restart of [false,true])it(`Surrendering player may decline the optional asylum request restart=${restart} R1p25`,()=>{asylumRequestDecline(restart);});
