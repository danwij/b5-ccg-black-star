import {describe,it} from "vitest";
import {serviceSetup,runOngoing} from "./ongoing-twenty-fixtures";
describe("conflict-rewards / published-original native commands and restart",()=>{for(const id of ["owner:879", "owner:179", "owner:1451", "owner:862", "owner:938"]){it(id+" native",()=>runOngoing(serviceSetup(id)));it(id+" restart",()=>runOngoing(serviceSetup(id),true));}});
