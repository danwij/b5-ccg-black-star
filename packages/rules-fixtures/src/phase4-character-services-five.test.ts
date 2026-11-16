import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {characterServiceIds,runServiceBatch} from "./service-batch-fixtures";
describe("character services / published original native continuations",()=>{for(const id of characterServiceIds){it(id+" native",()=>runServiceBatch(serviceSetup(id)));it(id+" restart",()=>runServiceBatch(serviceSetup(id),true));}});
