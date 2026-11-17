import {describe,it} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {reactionIds,runReaction} from "./reactions-twenty-fixtures";
describe("Twenty reaction cards / published-original-v1 / R1 and dated R2",()=>{for(const id of reactionIds)for(const restart of [false,true])it(`${id} native effect${restart?" after restarted choices":""}`,()=>{runReaction(serviceSetup(id),restart);});});
