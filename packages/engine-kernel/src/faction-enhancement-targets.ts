import type {CardInstance,MatchState} from "./model";

/** Trusted admission receipt, never an imported-text instruction or client permission. */
export interface IsaEnhancementRelay {
  hostId: string;
  hostGeneration: number;
}
export interface FactionEnhancementTargetContext {
  textActive(card:CardInstance):boolean;
  identity(card:CardInstance):string;
  defaultTarget?(card:CardInstance):string|undefined;
}
const inPlay=(card:CardInstance)=>["support","innerCircle","agenda"].includes(card.zone);

/** Membership is live; the physical host is generation-bound. Blanking the
 * enhancement itself does not remove its target. Consumers separately check
 * whether its effect text is active. Blanking the relay host stops its fan-out.
 */
function relaySeats(state:MatchState,source:CardInstance,context:FactionEnhancementTargetContext):string[]{
  const receipt=source.isaEnhancementRelay;
  if(!receipt || !inPlay(source) || source.attachedTo!==receipt.hostId || !state.isa.exists)return [];
  const host=state.instances[receipt.hostId];
  if(!host || !inPlay(host) || host.faceDown || host.entryGeneration!==receipt.hostGeneration || !context.textActive(host))return [];
  return [...new Set(state.isa.members)].filter(seat=>state.factions.some(faction=>faction.seatId===seat && !faction.eliminated));
}

/** R1 enhancement targeting / We Are One printed normal-copy exception.
 * Source admission must establish the receipt after checking the legal host,
 * normal cost, self/race exclusions and current member target requirements.
 * This resolver does not grant that admission or enable We Are One.
 */
export function factionEnhancementSeats(state:MatchState,source:CardInstance,context:FactionEnhancementTargetContext):string[]{
  if(!inPlay(source))return [];
  if(source.defenseTreaty?.generation === source.entryGeneration) return [...new Set(source.defenseTreaty.beneficiaries ?? source.defenseTreaty.seats)].filter(seat => state.factions.some(faction => faction.seatId === seat && !faction.eliminated));
  if(source.isaEnhancementRelay)return relaySeats(state,source,context);
  const target=source.enhancedFactionSeat??context.defaultTarget?.(source);
  if(!target || !state.factions.some(faction=>faction.seatId===target && !faction.eliminated))return [];
  const identity=context.identity(source);
  const relayedCopy=Object.values(state.instances).some(other=>other.id!==source.id && other.isaEnhancementRelay && context.identity(other)===identity && relaySeats(state,other,context).includes(target));
  return relayedCopy?[]:[target];
}
