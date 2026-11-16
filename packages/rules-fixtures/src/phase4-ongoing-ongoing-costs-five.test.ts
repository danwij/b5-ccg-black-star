import {describe,it} from "vitest";
import {serviceSetup,runOngoing} from "./ongoing-twenty-fixtures";
describe("ongoing-costs / published-original native commands and restart",()=>{for(const id of ["owner:153", "owner:580", "owner:715", "owner:1145", "owner:1114"]){it(id+" native",()=>runOngoing(serviceSetup(id)));it(id+" restart",()=>runOngoing(serviceSetup(id),true));}});
