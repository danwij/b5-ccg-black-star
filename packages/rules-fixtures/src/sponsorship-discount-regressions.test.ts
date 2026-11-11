import { Engine } from "@b5/engine-kernel";
import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { ambassador, declareDiscount, discountTable, enableSponsorshipDiscounts, findDiscountConflict, handCharacter, mediaDiplomat, paySponsor, probeSponsorshipDiscountType, sponsorQuote, winDiscount } from "./sponsorship-discount-fixtures";
import { actionSetup, addCharacter, answer, diplomacyDiscount, pending, playEvent } from "./sponsor-action-fixtures";

describe("published-original-v1 native sponsorship conflict conversion", () => {
  for(const id of ["owner:136","owner:290","owner:696","owner:1633"])it(`${id} declares, supports and resolves through commands`,()=>{
    const engine=discountTable(),supporter=ambassador(engine);supporter.marks={vorlon:4,conspiracy:2};supporter.printedDelta.intrigue=20;
    const card=declareDiscount(engine,id);must(play(engine,HUMAN,`declare:${card.id}`));
    for(let n=0;n<4 && engine.state.pending?.resume.flow==="declare";n++)must(play(engine,engine.state.pending.chooserSeat,"decline"));
    const conflict=findDiscountConflict(engine,card);
    engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);
    const option=`support:${supporter.id}:${conflict.id}`;expect(engine.state.pending?.options.some(o=>o.id===option)).toBe(true);must(play(engine,HUMAN,option));
    expect(engine.state.instances[supporter.id].rotated).toBe(true);
    for(let n=0;n<100 && conflict.status!=="resolved";n++){
      const choice=engine.state.pending;if(!choice)throw Error("Missing native resolution choice");
      const pass=choice.options.find(o=>["pass","decline","none"].includes(o.id));if(!pass)throw Error(`Unexpected ${choice.resume.flow}`);must(play(engine,choice.chooserSeat,pass.id));
    }
    expect(conflict.status).toBe("resolved");expect(conflict.won).toBe(true);
    expect(engine.state.instances[card.id].convertedCardType).toBe("enhancement");expect(engine.state.instances[card.id].enhancedFactionSeat).toBe(HUMAN);
    if(id==="owner:136")expect(engine.state.instances[supporter.id].marks.doom).toBe(1);
  });
});

describe("actual Media type-interaction peers",()=>{
  for(const [name,id,type] of [["Media Circus","owner:890","group"],["Biased Reporting","owner:132","enhancement"]] as const)it(`uses the actual ${name} peer`,()=>{
    const engine=discountTable(),catalog=engine["deps"].catalog;
    probeSponsorshipDiscountType(catalog.get("owner:696")!,catalog.get(id)!,type);
  });
});

function mediaSetup() {
  const engine = discountTable();
  ambassador(engine).marks = { conspiracy: 2 };
  winDiscount(engine, "owner:696", 1);
  engine.state.phase = "action";
  const media = injectCard(engine, NARN, mediaDiplomat(engine), "support");
  media.printedDelta = { diplomacy: 3, intrigue: 4, leadership: 4 };
  const fleet = injectCard(engine, NARN, engine["deps"].catalog.get("fixture.narn.cruiser")!, "support");
  const conflict = conflictFor(engine, fleet.id, "military");
  return { engine, media, fleet, conflict };
}

describe("Information Control participation regressions (R1 participant characters)", () => {
  it("keeps permission across a serialized participation-ability choice", () => {
    const { engine, media, conflict } = mediaSetup();
    conflict.type = "diplomacy";
    conflict.behaviorId = "conflict.resist-the-vorlons";
    conflict.alternateParticipationAbilities = ["diplomacy", "intrigue"];
    conflict.commitments = [];
    must(chooseAction(engine, NARN, `oppose:${media.id}:${conflict.id}`));
    must(play(engine, HUMAN, "allow"));
    expect(engine.state.pending?.resume.flow).toBe("participation-ability");
    const restored = new Engine(engine.state.matchId, engine.state.manifest, [], 1, { catalog: engine["deps"].catalog }, structuredClone(engine.snapshot()));
    expect(restored.project(HUMAN)).toEqual(engine.project(HUMAN));
    expect(restored.project(NARN)).toEqual(engine.project(NARN));
    must(play(restored, NARN, restored.state.pending!.options[0].id));
    expect(restored.state.conflicts.find(c => c.id === conflict.id)!.commitments.some(c => c.instanceId === media.id)).toBe(true);
    expect(restored.state.instances[media.id].rotated).toBe(true);
  });

  it("asks before a Media character leads a fleet already participating", () => {
    const { engine, media, fleet, conflict } = mediaSetup();
    must(chooseAction(engine, NARN, `lead:${media.id}:${fleet.id}`));
    expect(engine.state.pending?.resume.flow).toBe("media-participation");
    must(play(engine, HUMAN, "deny"));
    expect(media.rotated).toBe(false);
    expect(conflict.commitments.some(c => c.instanceId === media.id)).toBe(false);
  });

  it("asks for an existing Media leader before its fleet participates", () => {
    const { engine, media, fleet, conflict } = mediaSetup();
    conflict.commitments = [];
    must(chooseAction(engine, NARN, `lead:${media.id}:${fleet.id}`));
    expect(media.rotated).toBe(true);
    must(chooseAction(engine, NARN, `oppose:${fleet.id}:${conflict.id}`));
    expect(engine.state.pending?.resume.flow).toBe("media-participation");
    must(play(engine, HUMAN, "deny"));
    expect(fleet.rotated).toBe(false);
    expect(conflict.commitments).toEqual([]);
  });
});

describe("sponsorship payment regressions (printed Black Market and Vorlon Dreams)", () => {
  it("retains Black Market on The Rangers' alternate Babylon 5 fleet admission",()=>{
    const engine=discountTable(),source=winDiscount(engine,"owner:136",1),catalog=engine["deps"].catalog;
    engine.state.isa.exists=true;engine.state.isa.members=[HUMAN,NARN];
    injectCard(engine,HUMAN,catalog.get("owner:1505")!,"support");
    const fleet=injectCard(engine,HUMAN,catalog.get("owner:1516")!,"hand");
    source.suppressed=true;const bare=Number(sponsorQuote(engine,engine["def"](fleet),ambassador(engine).id));source.suppressed=false;
    expect(paySponsor(engine,fleet,ambassador(engine))).toBe(Math.max(0,bare-1));
    expect(fleet.zone).toBe("support");expect(ambassador(engine).rotated).toBe(true);
  });

  it("uses the highest active same-race unrest (owner-reviewed Court the Rebellious rule)", () => {
    const engine=discountTable(),source=winDiscount(engine,"owner:290",5);
    const narn=factionOf(engine,NARN);narn.unrest=2;
    engine.state.factions.push({...structuredClone(narn),seatId:"narn-home",unrest:5});
    engine.state.factions.push({...structuredClone(narn),seatId:"eliminated-narn",unrest:9,eliminated:true});
    const recruit=handCharacter(engine,"fixture.narn.diplomat");
    source.suppressed=true;const bare=Number(sponsorQuote(engine,engine["def"](recruit),ambassador(engine).id));source.suppressed=false;
    expect(paySponsor(engine,recruit,ambassador(engine))).toBe(Math.max(0,bare-5));
    expect(recruit.zone).toBe("support");
  });

  it("counts the ambassador Affirm Alliance rotates for its sponsorship", () => {
    const s = actionSetup("owner:37");
    enableSponsorshipDiscounts(s.engine);
    const source = winDiscount(s.engine, "owner:136", 1);
    const recruit = addCharacter(s, "Human", "hand", 8);
    s.sponsor.rotated = false;
    source.suppressed = true;
    const bare = Number(sponsorQuote(s.engine,s.engine["def"](recruit),"faction"));
    source.suppressed = false;
    const expected = Math.max(0,bare-diplomacyDiscount(s)-1);
    s.engine.state.phase = "action";
    const before = s.seat.appliedInfluence;
    must(playEvent(s));
    if (pending(s)?.resume.flow === "sponsor-action-target") answer(s, `sponsor:${recruit.id}`);
    while (pending(s)?.resume.flow === "acolyte-use") answer(s,"decline");
    expect(recruit.zone).toBe("support");
    expect(s.sponsor.rotated).toBe(true);
    expect(s.seat.appliedInfluence-before).toBe(expected);
  });

  it("offers the Vorlon purge during one sponsorship, without a separate action or a turn-wide discount", () => {
    const engine = discountTable();
    ambassador(engine).marks = { vorlon: 4 };
    const source = winDiscount(engine,"owner:1633",1);
    const recruit = handCharacter(engine,"fixture.narn.diplomat");
    engine.state.phase = "action";
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    engine["promptAction"](false);
    expect(engine.state.pending?.options.some(option=>option.id.startsWith("vorlon-dream:"))).toBe(false);
    const bare = Number(sponsorQuote(engine,engine["def"](recruit),ambassador(engine).id));
    const before = factionOf(engine,HUMAN).appliedInfluence;
    must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
    if(engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine,HUMAN,ambassador(engine).id));
    expect(engine.state.pending?.resume.flow).toBe("vorlon-dream-mark");
    engine.restore(engine.snapshot());
    must(play(engine,HUMAN,ambassador(engine).id));
    expect(engine.state.instances[recruit.id].zone).toBe("support");
    expect(factionOf(engine,HUMAN).appliedInfluence-before).toBe(Math.max(0,bare-3));
    expect(ambassador(engine).marks.vorlon).toBe(3);
    const next = handCharacter(engine,"fixture.centauri.diplomat");
    const live = sponsorQuote(engine,engine["def"](next),"faction");
    engine.state.instances[source.id].suppressed = true;
    expect(sponsorQuote(engine,engine["def"](next),"faction")).toBe(live);
  });

  it("offers a Vorlon discount when the undiscounted sponsorship is unaffordable", () => {
    const engine=discountTable();ambassador(engine).marks={vorlon:4};winDiscount(engine,"owner:1633",1);
    const recruit=handCharacter(engine,"fixture.narn.diplomat"),seat=factionOf(engine,HUMAN);
    const bare=Number(sponsorQuote(engine,engine["def"](recruit),ambassador(engine).id));
    seat.influenceRating=bare-3;seat.appliedInfluence=0;
    expect(paySponsor(engine,recruit,ambassador(engine),ambassador(engine).id)).toBe(bare-3);
    expect(ambassador(engine).marks.vorlon).toBe(3);
    expect(recruit.zone).toBe("support");
  });

  it("keeps Affirm Alliance's discounted target affordable through the Vorlon choice",()=>{
    const s=actionSetup("owner:37");enableSponsorshipDiscounts(s.engine);ambassador(s.engine).marks={vorlon:4};winDiscount(s.engine,"owner:1633",1);
    const recruit=addCharacter(s,"Narn","hand",8),bare=Number(sponsorQuote(s.engine,s.engine["def"](recruit),"faction"));
    const expected=Math.max(0,bare-diplomacyDiscount(s)-3);s.seat.influenceRating=expected;s.seat.appliedInfluence=0;s.engine.state.phase="action";
    expect(s.engine["vorlonDreamPotential"](s.seat,recruit,"sponsor")).toBe(3);
    expect(s.engine["sponsorActionTargets"](HUMAN,"affirm-alliance")).toContainEqual({id:recruit.id,action:"sponsor"});
    must(playEvent(s));if(pending(s)?.resume.flow==="sponsor-action-target")answer(s,`sponsor:${recruit.id}`);
    if(pending(s)?.resume.flow==="vorlon-dream-mark")answer(s,ambassador(s.engine).id); // A sole affordable mark is resolved automatically.
    expect(recruit.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(expected);expect(ambassador(s.engine).marks.vorlon).toBe(3);
    expect(s.engine.state.operations.filter(op=>op.kind==="markGrant" && op.amount<0)).toEqual([]); // The paid purge is a cost, outside event benefits.
  });

  it("does not offer a purge while Ulkesh Kosh prevents paying it",()=>{
    const engine=discountTable();ambassador(engine).marks={vorlon:4};const source=winDiscount(engine,"owner:1633",1);
    injectCard(engine,NARN,engine["deps"].catalog.get("owner:1573")!,"support");
    const recruit=handCharacter(engine,"fixture.narn.diplomat"),bare=Number(sponsorQuote(engine,engine["def"](recruit),ambassador(engine).id));
    engine.state.phase="action";const before=factionOf(engine,HUMAN).appliedInfluence;must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
    if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,ambassador(engine).id));
    expect(engine.state.pending?.resume.flow).not.toBe("vorlon-dream-mark");
    expect(engine.state.instances[recruit.id].zone).toBe("support");expect(factionOf(engine,HUMAN).appliedInfluence-before).toBe(bare);
    expect(ambassador(engine).marks.vorlon).toBe(4);expect(source.turnSponsorDiscount).toBeUndefined();
  });

  it("rejects a stale chosen mark holder without applying influence or purging a replacement entry", () => {
    const engine=discountTable();ambassador(engine).marks={vorlon:4};winDiscount(engine,"owner:1633",1);
    const holder=handCharacter(engine,"fixture.human.diplomat");holder.zone="support";holder.marks={vorlon:1};
    const recruit=handCharacter(engine,"fixture.narn.diplomat");
    engine.state.phase="action";must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
    if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,ambassador(engine).id));
    expect(engine.state.pending?.resume.flow).toBe("vorlon-dream-mark");
    holder.entryGeneration++;
    const before=factionOf(engine,HUMAN).appliedInfluence;
    expect(play(engine,HUMAN,holder.id).ok).toBe(false);
    expect(factionOf(engine,HUMAN).appliedInfluence).toBe(before);
    expect(ambassador(engine).marks.vorlon).toBe(4);
    expect(engine.state.instances[holder.id].marks.vorlon).toBe(1);
    expect(engine.state.instances[recruit.id].zone).toBe("hand");
  });

  it("rejects a saved Vorlon payment after its source is blanked, without charging",()=>{
    const engine=discountTable();ambassador(engine).marks={vorlon:4};const source=winDiscount(engine,"owner:1633",1);
    const recruit=handCharacter(engine,"fixture.narn.diplomat");engine.state.phase="action";must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
    if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,ambassador(engine).id));
    expect(engine.state.pending?.resume.flow).toBe("vorlon-dream-mark");source.suppressed=true;
    const before=factionOf(engine,HUMAN).appliedInfluence;expect(play(engine,HUMAN,ambassador(engine).id).ok).toBe(false);
    expect(factionOf(engine,HUMAN).appliedInfluence).toBe(before);expect(ambassador(engine).marks.vorlon).toBe(4);expect(engine.state.instances[recruit.id].zone).toBe("hand");
  });
});
