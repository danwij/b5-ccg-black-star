import {prepareDiscardOrder,finishDiscardOrder} from "../../../engine-kernel/src/discard-order";
import type { CardDefinition, ZoneName } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";

/** Materialize an owner-pool (or fixture) definition into the match for matrix probes. */
export function injectCard(
  engine: Engine,
  seat: string,
  definition: CardDefinition,
  zone: ZoneName = "support",
): CardInstance {
  if(zone === "discard")engine["reconcileDiscardLedger"]();
  const serial = engine.state.nextSerial++;
  // Instance ids must not contain ":" — several engine option parsers split on ":".
  const safeDef = definition.id.replace(/:/g, "-");
  const instance: CardInstance = {
    id: `matrix-${safeDef}-${serial}`,
    definitionId: definition.id,
    ownerSeat: seat,
    controllerSeat: seat,
    zone,
    rotated: false,
    neutralized: false,
    neutralizedAtTurn: null,
    normalDamage: 0,
    severeDamage: 0,
    marks: { ...definition.printedMarks },
    entryGeneration: 1,
    secretKey: `matrix-${serial}`,
    faceDown: zone === "hand" || zone === "deck",
    attachedTo: null,
    linkedInstanceId: null,
    freeReplaceWithName: null,
    suppressedBoldTraits: [],
    leaderOf: null,
    sustainLeadership: false,
    continuous: [],
    printedDelta: {},
    zeroed: false,
    resolutionDouble: false,
    chaos: 0,
    suppressed: false,
    capturedFromSeat: null,
    captureMethod: null,
    controlUntilEotPriorSeat: null,
    suppressionClearedUntilEot: false,
    suppressedUntilTurn: null,
    temporaryUntilEndOfTurn: false,
    dustNeutralizeAtEot: false,
    dustStartedZeroPsi: false,
    storedInstanceIds: [],
    storedOnInstanceId: null,
    lastEntryMethod: zone === "hand" ? null : "putIntoPlay",
  };
  engine.state.instances[instance.id] = instance;
  if(zone === "discard")finishDiscardOrder(engine.state,prepareDiscardOrder(engine.state,[instance.id]),{});
  return instance;
}

export function putInPlay(engine: Engine, seat: string, definition: CardDefinition): CardInstance {
  const zone = definition.primaryType === "character" ? "innerCircle" : "support";
  const instance = injectCard(engine, seat, definition, zone);
  instance.faceDown = false;
  return instance;
}
