import { describe, expect, it } from "vitest";
import type { ActivatedBehavior } from "@b5/card-behaviors";
import { cosmicTable, declineCosmicResponses, sponsorLocation, probeCosmicLocationType } from "./cosmic-locations-fixtures";
import { HUMAN, NARN, command, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { factionMarkCount } from "../../engine-kernel/src/stats";
import { openedConflict } from "./applied-opposition-fixtures";
import { setDirected } from "./tension-conflicts-fixtures";

function marks(engine:ReturnType<typeof cosmicTable>,seat:string,mark:"vorlon"|"shadow",amount:number){
  const ambassador=engine.state.instances[factionOf(engine,seat).ambassadorInstanceId!];
  ambassador.marks[mark]=amount;return ambassador;
}
function printed(engine:ReturnType<typeof cosmicTable>,behavior:string){
  return [...engine["deps"].catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]===behavior)!;
}
function space(){
  const engine=cosmicTable();marks(engine,HUMAN,"vorlon",3);
  return {engine,location:sponsorLocation(engine,HUMAN,"owner:1641")};
}
function returnChoice(){
  const engine=cosmicTable();marks(engine,NARN,"shadow",2);
  const location=sponsorLocation(engine,HUMAN,"owner:1732");
  const holder=marks(engine,HUMAN,"shadow",1);
  const ship=injectCard(engine,HUMAN,engine["deps"].catalog.get("owner:1334")!,"discard");
  injectCard(engine,HUMAN,engine["deps"].catalog.get("owner:1334")!,"discard");
  must(chooseAction(engine,HUMAN,`activate:${location.id}`));
  expect(engine.state.pending?.resume.flow).toBe("shadow-ship-return");
  const option=`${holder.id}|${ship.id}`;
  return {engine,location,holder,ship,option};
}

describe("cosmic location review / published-original-v1 / printed clauses and R1 marks",()=>{
  it.each(["owner:1030","owner:1360"])("commits %s against a natively declared Attack Outpost",id=>{
    const engine=cosmicTable();marks(engine,HUMAN,"vorlon",2);
    const location=sponsorLocation(engine,HUMAN,id);
    const peer=injectCard(engine,NARN,printed(engine,"conflict.attack-outpost"),"hand");
    setDirected(engine,NARN,HUMAN,3);
    engine.state.phase="conflict";engine.state.substep="declare";
    for(const seat of engine.state.factions)seat.conflictDeclared=false;
    engine.state.cursor=engine["turnOrder"]().indexOf(NARN);
    engine["promptConflict"]();
    expect(engine.state.pending?.options.some(option=>option.id===`declare:${peer.id}`)).toBe(true);
    must(play(engine,NARN,`declare:${peer.id}`));
    // The default preference may accept the sole legal location automatically.
    if(engine.state.pending?.options.some(option=>option.id===`loc-target:${location.id}`))must(play(engine,NARN,`loc-target:${location.id}`));
    const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===peer.id)!;
    expect(conflict.targetLocationId).toBe(location.id);
    expect(conflict.commitments.some(entry=>entry.instanceId===location.id && entry.role==="oppose")).toBe(true);
    expect(engine["conflictStrength"](conflict).opposition).toBe(id==="owner:1030"?20:50);
  });
  it("lets the Sleeping location's controller order the simultaneously discarded hand",()=>{
    const engine=cosmicTable();marks(engine,NARN,"shadow",2);
    sponsorLocation(engine,NARN,"owner:1367");
    const first=injectCard(engine,NARN,engine["deps"].catalog.get("fixture.narn.cruiser")!,"hand");
    const second=injectCard(engine,NARN,engine["deps"].catalog.get("fixture.narn.diplomat")!,"hand");
    sponsorLocation(engine,HUMAN,"owner:1732",false);
    declineCosmicResponses(engine);
    expect(engine.state.pending?.resume.flow).toMatch(/^discard-(command-)?order$/);
    expect(engine.state.pending?.chooserSeat).toBe(NARN);
    expect(engine.state.instances[first.id].zone).toBe("discard");
    expect(engine.state.instances[second.id].zone).toBe("discard");
    engine.restore(engine.snapshot());
    for(let guard=0; guard<20 && /^discard-(command-)?order$/.test(String(engine.state.pending?.resume.flow)); guard++){
      const pending=engine.state.pending!;
      must(play(engine,pending.chooserSeat,pending.options.some(option=>option.id===second.id)?second.id:pending.options[0].id));
    }
    expect(engine.state.pending?.resume.flow).not.toMatch(/^discard-(command-)?order$/);
    expect(engine.state.discardOrder![NARN].indexOf(second.id)).toBeLessThan(engine.state.discardOrder![NARN].indexOf(first.id));
  });
  it("matrix fleet probe exercises the positive Observation Post interaction",()=>{
    const engine=cosmicTable();
    const fleet=[...engine["deps"].catalog.values()].find(card=>card.primaryType==="fleet" && card.printedRace==="Vorlon")!;
    probeCosmicLocationType(engine["deps"].catalog.get("owner:1030")!,fleet,"fleet");
  });

  it("matrix conflict probe exercises Attack Outpost against Sigma 957",()=>{
    const engine=cosmicTable();
    probeCosmicLocationType(engine["deps"].catalog.get("owner:1360")!,printed(engine,"conflict.attack-outpost"),"conflict");
  });

  it("matrix immunity probe exercises Sponsor Rebels against Vorlon Space",()=>{
    const engine=cosmicTable();
    probeCosmicLocationType(engine["deps"].catalog.get("owner:1641")!,printed(engine,"conflict.sponsor-rebels"),"conflict");
  });

  it("matrix character probe makes the sampled character the Doom recipient",()=>{
    const engine=cosmicTable();
    probeCosmicLocationType(engine["deps"].catalog.get("owner:1367")!,engine["deps"].catalog.get("fixture.human.diplomat")!,"character");
  });
  it("offers Vorlon Space rotation natively without deleting the next action choice",()=>{
    const engine=cosmicTable();marks(engine,HUMAN,"vorlon",3);
    must(command(engine,HUMAN,"setPreference",{autoDeclineOptional:false}));
    const location=sponsorLocation(engine,HUMAN,"owner:1641");
    declineCosmicResponses(engine);
    expect(engine.state.pending?.resume.flow).toBe("elder-location-rotate");
    const before=engine.state.vorlonInfluence;
    engine.restore(engine.snapshot());
    must(play(engine,HUMAN,`loc:${location.id}:vorlon`));
    expect(engine.state.instances[location.id].rotated).toBe(true);
    expect(engine.state.vorlonInfluence).toBe(before+1);
    expect(engine.state.pending?.resume.flow).toBe("action");
  });

  it("rejects a later Vorlon Space entry answering an earlier rotation offer",()=>{
    const engine=cosmicTable();marks(engine,HUMAN,"vorlon",3);
    must(command(engine,HUMAN,"setPreference",{autoDeclineOptional:false}));
    const location=sponsorLocation(engine,HUMAN,"owner:1641");
    declineCosmicResponses(engine);
    engine.restore(engine.snapshot());
    engine.state.instances[location.id].entryGeneration++;
    const before=engine.state.vorlonInfluence;
    expect(play(engine,HUMAN,`loc:${location.id}:vorlon`).ok).toBe(false);
    expect(engine.state.vorlonInfluence).toBe(before);
    expect(engine.state.instances[location.id].rotated).toBe(false);
  });

  it.each(["source-leaves","source-blanked","source-neutralized","holder-entry","ship-entry"] as const)("revalidates Shadow Ship return after %s",change=>{
    const {engine,location,holder,ship,option}=returnChoice();
    engine.restore(engine.snapshot());
    if(change==="source-leaves")engine["moveZone"](engine.state.instances[location.id],"discard");
    if(change==="source-blanked")engine.state.instances[location.id].suppressed=true;
    if(change==="source-neutralized")engine.state.instances[location.id].neutralized=true;
    if(change==="holder-entry")engine.state.instances[holder.id].entryGeneration++;
    if(change==="ship-entry")engine.state.instances[ship.id].entryGeneration++;
    expect(play(engine,HUMAN,option).ok).toBe(false);
    expect(engine.state.instances[holder.id].marks.shadow).toBe(1);
    expect(engine.state.instances[ship.id].zone).toBe("discard");
  });

  it("completes a restored Shadow Ship return once with the original entries",()=>{
    const {engine,holder,ship,option}=returnChoice();
    engine.restore(engine.snapshot());must(play(engine,HUMAN,option));
    expect(engine.state.instances[holder.id].marks.shadow).toBe(0);
    expect(engine.state.instances[ship.id].zone).toBe("hand");
    expect(engine.state.instances[ship.id].ownerSeat).toBe(HUMAN);
  });

  it("excludes untargetable locations from generic targeting and activation",()=>{
    const {engine,location}=space();
    expect(engine["targetsFor"](NARN,"any-in-play").some(card=>card.id===location.id)).toBe(false);
    const source=injectCard(engine,NARN,engine["deps"].catalog.get("fixture.narn.diplomat")!,"support");
    const action:ActivatedBehavior={rotate:true,target:"any-in-play",validateTargets:true,ops:[{op:"dealDamage",amount:1,attack:false}]};
    expect(engine["activatedTargetLegal"](NARN,source,action,location)).toBe(false);
  });

  it("does not sponsor Salvage Yard onto immune Vorlon Space",()=>{
    const {engine,location}=space();
    const yard=injectCard(engine,HUMAN,printed(engine,"enhancement.salvage-yard"),"hand");
    expect(engine["enhancementAttachmentLegal"](yard,location)).toBe(false);
  });

  it("does not accept immune Vorlon Space as a Surgical Strike asset",()=>{
    const {engine,location}=space();
    engine.state.relations.push({id:"review-war",kind:"war",parties:[HUMAN,NARN]});
    expect(engine["conflictAssetLegal"](NARN,location,engine["behavior"](injectCard(engine,NARN,printed(engine,"conflict.surgical-strike"),"hand"))!.conflict!)).toBe(false);
  });

  it("lets the sponsor's fleet attack an opposing uncontrolled Observation Post",()=>{
    const engine=cosmicTable();marks(engine,HUMAN,"vorlon",2);
    const location=sponsorLocation(engine,HUMAN,"owner:1030");
    const conflict=openedConflict(engine,{id:"uncontrolled-defense",type:"military",targetLocationId:location.id});
    engine["commitTargetedLocationOpposition"](conflict);
    const fleet=injectCard(engine,HUMAN,engine["deps"].catalog.get("fixture.human.cruiser")!,"support");
    expect(engine["attackTargets"](fleet,conflict).some(card=>card.id===location.id)).toBe(true);
    must(chooseAction(engine,HUMAN,`attack:${fleet.id}:${location.id}:${conflict.id}`));
    expect(engine.state.instances[location.id].normalDamage).toBeGreaterThan(0);
  });

  it("shows Observation Post Strife in the same public and faction accounting as combat",()=>{
    const engine=cosmicTable();marks(engine,HUMAN,"vorlon",2);
    const fleet=injectCard(engine,NARN,[...engine["deps"].catalog.values()].find(card=>card.primaryType==="fleet"&&card.printedRace==="Vorlon")!,"support");
    const before=factionMarkCount(engine.state,factionOf(engine,NARN),"strife",engine["deps"].catalog);
    sponsorLocation(engine,HUMAN,"owner:1030");
    expect(factionMarkCount(engine.state,factionOf(engine,NARN),"strife",engine["deps"].catalog)).toBe(before+1);
    const view=engine.project(NARN).cards.find(card=>card.viewRef===fleet.id)!;
    expect(view.marks.strife).toBe(engine["markTotal"](fleet,"strife"));
  });

  it("depletes Observation Post's Strife when purged instead of regenerating it",()=>{
    const engine=cosmicTable();marks(engine,HUMAN,"vorlon",2);
    const fleet=injectCard(engine,NARN,[...engine["deps"].catalog.values()].find(card=>card.primaryType==="fleet"&&card.printedRace==="Vorlon")!,"support");
    const before=engine["markTotal"](fleet,"strife");
    const location=sponsorLocation(engine,HUMAN,"owner:1030");
    engine["applyOps"](NARN,location,[{op:"purgeMark",mark:"strife",amount:before+1}],[fleet.id]);
    expect(engine["markTotal"](fleet,"strife")).toBe(0);
    engine.restore(engine.snapshot());
    expect(engine["purgeableMarkTotal"](engine.state.instances[fleet.id],"strife")).toBe(0);
  });
});
