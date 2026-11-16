import {describe,it} from "vitest";
import {serviceSetup,runResponse} from "./responses-twenty-fixtures";
describe("responses twenty / R1 contingencies and R2 dated rules",()=>{for(const id of ["owner:263","owner:1442","owner:1142","owner:669","owner:700"]){it(id+" native",()=>runResponse(serviceSetup(id)));it(id+" restart",()=>runResponse(serviceSetup(id),true));}});
