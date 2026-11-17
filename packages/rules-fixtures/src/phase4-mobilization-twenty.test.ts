import {describe,it} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {mobilizationIds,runMobilization} from "./mobilization-twenty-fixtures";
describe("Marks, sponsorship and permission cards / R1 and dated R2 / published-original-v1",()=>{for(const id of mobilizationIds)for(const restart of [false,true])it(`${id} native behavior${restart?" with restarted choices":""}`,()=>{runMobilization(serviceSetup(id),restart);});});
