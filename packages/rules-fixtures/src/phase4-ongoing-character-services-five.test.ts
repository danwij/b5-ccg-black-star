import {describe,it} from "vitest";
import {serviceSetup,runOngoing} from "./ongoing-twenty-fixtures";
describe("character-services / published-original native commands and restart",()=>{for(const id of ["owner:815", "owner:438", "owner:850", "owner:763", "owner:1506"]){it(id+" native",()=>runOngoing(serviceSetup(id)));it(id+" restart",()=>runOngoing(serviceSetup(id),true));}});
