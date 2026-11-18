import {it,expect} from "vitest";
import {capturePublicState} from "../../engine-kernel/src/public-state-reconstruction";
import {startAction,HUMAN,NARN,cards} from "./helpers";

it("omits internal foreign action, payment, copy and hidden-zone provenance from public reconstruction",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,host=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
 const observations=[engine.project(HUMAN),engine.project(NARN)];
 const matchFields=["muddyExchange","premonitionReplays","privateZoneCustody","foreignCharacterAction","nativeCharacterActions","nativeCharacterRotations","characterPayments","paymentReceipts"];
 const cardFields=["eventDefinitionSnapshot","eventApplicationDraft","eventApplicationStart","eventApplicationActual","copiedApplication","premonitionStored"];
 // Poison each reviewed opaque field: its internal structure must never be
 // traversed by the public serializer, even on an otherwise visible card.
 for(const field of matchFields)(engine.state as unknown as Record<string,unknown>)[field]={privateCanary:`opaque-${field}`};
 for(const field of cardFields)(host as unknown as Record<string,unknown>)[field]={privateCanary:`opaque-${field}`};
 for(const observation of observations){
  const packet=capturePublicState(engine,observation.recipient,catalog,observation),text=JSON.stringify(packet);
  expect(text).not.toContain("opaque-");
  for(const field of matchFields)expect(packet.world).not.toHaveProperty(field);
 }
});
