import {it} from "vitest";
import {unexpectedSetup,runUnexpected} from "./tactics-unexpected-fixtures";
for(const restart of [false,true])it(`Unexpected Activity gives a foreign-owned conflict to the native target initiator (restart=${restart})`,()=>{runUnexpected(unexpectedSetup(),restart);});
