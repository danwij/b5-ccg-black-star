import {it} from "vitest";
import {feintSetup,runFeint} from "./tactics-feint-fixtures";
for(const restart of [false,true])it(`Feint reinitiates the returned physical copy and grants first-support bonus (restart=${restart})`,()=>{runFeint(feintSetup(),restart);});
