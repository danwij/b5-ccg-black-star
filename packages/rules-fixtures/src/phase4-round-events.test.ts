import {it} from "vitest";
import {roundEventIds,roundEventSetup,runRoundEvent} from "./round-event-fixtures";
for(const id of roundEventIds)for(const restart of [false,true])it(`${id} native round effect restart=${restart}`,()=>{runRoundEvent(roundEventSetup(id),restart);});
