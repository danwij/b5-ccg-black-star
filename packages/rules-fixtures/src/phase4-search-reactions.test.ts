import {describe,it} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {searchReactionIds,runSearchReaction} from "./search-reactions-fixtures";
describe("Search reactions / published-original-v1 / R1, R2:p110:e9",()=>{for(const id of searchReactionIds)for(const restart of [false,true])it(`${id} native commands${restart?" with restarted choices":""}`,()=>{runSearchReaction(serviceSetup(id),restart);});for(const restart of [false,true])it(`owner:574 native Crusade search${restart?" after restart":""}`,()=>runSearchReaction(serviceSetup("owner:574"),restart,"crusade"));});
