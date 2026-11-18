import {it} from "vitest";
import {agendaVictoryIds,agendaVictorySetup,runAgendaVictory,nativeWarCrimes,onslaughtSearch,onslaughtLoss,peopleQuota,homeProtection,onslaughtToVictor} from "./agenda-victory-five-fixtures";
for(const id of agendaVictoryIds)for(const restart of [false,true])it(`${id} native agenda victory normal/restart=${restart} R1 and dated R2`,()=>{runAgendaVictory(agendaVictorySetup(id),restart);});

for(const restart of [false,true]){
 it(`War Crimes passed native vote doubles total support restart=${restart}`,()=>{nativeWarCrimes(agendaVictorySetup("owner:1652"),restart,undefined,true);});
 it(`Onslaught actual targeted Military win privately searches loyal fleet restart=${restart}`,()=>{onslaughtSearch(restart);});
 it(`Onslaught loss removes only old entry and permits later copy restart=${restart}`,()=>{onslaughtLoss(restart);});
 it(`Our Own People First dynamic quota preserves spent application through blanking restart=${restart}`,()=>{peopleQuota(restart);});
}

for(const restart of [false,true]){
 for(const mode of ["discard","replace","return"] as const)it(`SearchHome literal protection ${mode} preserves native permissions restart=${restart}`,()=>{homeProtection(mode,restart);});
 it(`Onslaught native To the Victor transfers and reverses Standard Victory restart=${restart}`,()=>{onslaughtToVictor(restart);});
}
