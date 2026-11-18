import {it,expect} from "vitest";
import {leadersWorldsSetup,leadersWorldKosh,leadersWorldCitizen,leadersWorldHive,leadersWorldKoshIllegal,leadersWorldKoshVote} from "./leaders-worlds-fixtures";
for(const restart of [false,true]) {
  it(`Ambassador Kosh native sponsor, global requirements and nonparticipant strength restart=${restart}`,()=>leadersWorldKosh(leadersWorldsSetup("owner:69"),restart));
  it(`Ambassador Kosh requires both influence and faction marks restart=${restart}`,()=>leadersWorldKoshIllegal(restart));
  it(`Ambassador Kosh rotates for native Vorlon council ballot restart=${restart}`,()=>leadersWorldKoshVote(restart));
  it(`Citizen GKar native replacement retains attachments and grants race-faction participation permission restart=${restart}`,()=>leadersWorldCitizen(leadersWorldsSetup("owner:235"),restart));
  it(`The Hive native conversion adds fixed printed abilities and ends the donor character body restart=${restart}`,()=>leadersWorldHive(leadersWorldsSetup("owner:1491"),restart));
}

import {leadersWorldTheo, leadersWorldRoam, leadersWorldBurn} from "./leaders-worlds-fixtures";
for (const restart of [false, true]) {
  it(`Brother Theo permits one native Calenn action with zero abilities restart=${restart}`, () => leadersWorldTheo(leadersWorldsSetup("owner:173"), restart));
  it(`Roam the Stars retrieves after the native Trade Pact result restart=${restart}`, () => leadersWorldRoam(leadersWorldsSetup("owner:1257"), restart));
  it(`Let the Galaxy Burn sponsors into the recipient race at printed cost and declares war restart=${restart}`, () => leadersWorldBurn(leadersWorldsSetup("owner:795"), restart));
}

import {leadersWorldBackroom} from "./leaders-worlds-fixtures";
for(const restart of [false,true])for(const counter of [false,true])it(`Backroom Dealing owner:118 enhancement.backroom-dealing native absent-race vote and counterpayment restart=${restart} counter=${counter}`,()=>leadersWorldBackroom(leadersWorldsSetup("owner:118"),restart,counter));

import {leadersWorldTheoBuild,leadersWorldBurnConquest} from "./leaders-worlds-fixtures";
for(const restart of [false,true]) {
  it(`Brother Theo permits native Inner Circle build and consumes one grant restart=${restart}`,()=>leadersWorldTheoBuild(leadersWorldsSetup("owner:173"),restart));
  it(`Let the Galaxy Burn replaces native Shadow Assault conquest before transfer restart=${restart}`,()=>leadersWorldBurnConquest(leadersWorldsSetup("owner:795"),restart));
}

import {leadersWorldHiveBlankers} from "./leaders-worlds-fixtures";
for(const restart of [false,true])it(`Hive suppresses original Forced Impairment but accepts a newly attached blanker restart=${restart}`,()=>leadersWorldHiveBlankers(leadersWorldsSetup("owner:1491"),restart));

for(const restart of [false,true])it(`Burn removal preserves native Age of Conquest occurrence without a completed capture restart=${restart}`,()=>leadersWorldBurnConquest(leadersWorldsSetup("owner:795"),restart,true));

import {leadersWorldCitizenForeign,leadersWorldTheoMatheson} from "./leaders-worlds-fixtures";
for(const restart of [false,true]) {
  it(`Citizen GKar native foreign replacement uses actual prior-turn influence-loss receipt restart=${restart}`,()=>leadersWorldCitizenForeign(leadersWorldsSetup("owner:235"),restart));
  it(`Theo permits Matheson's fixed action bonus now and forbids sustaining next turn restart=${restart}`,()=>leadersWorldTheoMatheson(leadersWorldsSetup("owner:173"),restart));
}

for(const restart of [false,true]) {
  it(`Citizen GKar rejects today's loss from an older conflict then accepts its actual prior-turn loss restart=${restart}`,()=>leadersWorldCitizenForeign(leadersWorldsSetup("owner:235"),restart,true));
  it(`Citizen GKar accepts prior-turn native war loss without a printed card loss operation restart=${restart}`,()=>leadersWorldCitizenForeign(leadersWorldsSetup("owner:235"),restart,false,true));
}

import {leadersWorldHiveAmbassador} from "./leaders-worlds-fixtures";
for(const restart of [false,true])it(`The Hive cannot convert secondary Gaim Ambassador She'lah but may enhance her restart=${restart}`,()=>leadersWorldHiveAmbassador(leadersWorldsSetup("owner:1491"),restart));
