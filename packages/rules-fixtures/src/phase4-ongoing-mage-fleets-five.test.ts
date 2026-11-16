import {describe,it} from "vitest";
import {serviceSetup,runOngoing} from "./ongoing-twenty-fixtures";
describe("mage-fleets / published-original native commands and restart",()=>{for(const id of ["owner:571", "owner:572", "owner:575", "owner:470", "owner:407"]){it(id+" native",()=>runOngoing(serviceSetup(id)));it(id+" restart",()=>runOngoing(serviceSetup(id),true));}});
