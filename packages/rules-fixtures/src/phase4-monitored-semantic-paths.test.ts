import {describe,it,expect} from "vitest";
import {tensionKey} from "../../engine-kernel/src/model";
import {monitoredSetup,monitoredPlay,monitoredAccept,monitoredCommand,HUMAN,NARN,serviceRestart} from "./monitored-deal-native-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
import {put,action,pick,settle} from "./ongoing-twenty-fixtures";
describe("Monitored semantic boundaries across native source paths",()=>{
 for(const restart of [false,true]) {
  it(`voluntary printed war keeps legal offers and warns before payment restart=${restart}`,()=>{
    const {s}=monitoredPlay(undefined,true,restart);
    monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"peace",kind:"no-war",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
    s.seat.unrest=3;s.engine.state.tensions[tensionKey("Human","Narn")]=5;
    const event=put(s,HUMAN,s.catalog.get("owner:1657")!,"hand");
    const before=s.engine.snapshot();
    expect(s.engine["actionOptions"](HUMAN,false).some(option=>option.id===`play:${event.id}`)).toBe(true);
    s.engine.project(HUMAN);s.engine.project(NARN);expect(s.engine.snapshot()).toEqual(before);
    const applied=s.seat.appliedInfluence,rating=s.seat.influenceRating;
    action(s,`play:${event.id}`);
    for(let n=0;n<20&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
      const pending=s.engine.snapshot().pending!;const chosen=pending.options.find(option=>option.id===`pair:${HUMAN}|${NARN}`)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
    }
    expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");expect(s.seat.appliedInfluence).toBe(applied);
    expect(s.engine.state.relations.some(relation=>relation.kind==="war")).toBe(false);
    const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});expect(result.ok,JSON.stringify(result)).toBe(true);settle(s,restart);
    expect(s.seat.influenceRating).toBe(rating-2);expect(s.seat.appliedInfluence-applied).toBe(5);
    expect(s.engine.state.relations.some(relation=>relation.kind==="war"&&relation.parties.includes(HUMAN)&&relation.parties.includes(NARN))).toBe(true);
  });
  it(`Number One's supplied opposition is a voluntary action without participant credit restart=${restart}`,()=>{
    const s=monitoredSetup(),card=put(s,HUMAN,s.catalog.get("owner:1028")!,"hand"),conflict=serviceConflict(s,"intrigue");
    action(s,`sponsor:${card.id}`);settle(s,restart,s.hostId);monitoredPlay(s,true,restart);
    monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"no-opposition",kind:"no-opposition",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
    const applied=s.seat.appliedInfluence,rating=s.seat.influenceRating;
    action(s,`activate:${card.id}`);
    for(let n=0;n<20&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
      const pending=s.engine.snapshot().pending!;
      const plans=pending.resume.plansAvailable as Array<{role:string}>|undefined;
      const opposite=plans?.findIndex(plan=>plan.role==="oppose");
      const id=opposite!==undefined&&opposite>=0?String(opposite):pending.options.find(option=>option.id===conflict.id)?.id??pending.options.find(option=>option.id==="decline")?.id??pending.options[0].id;pick(s,id,restart);
    }
    expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");expect(s.seat.appliedInfluence).toBe(applied);expect(s.engine.state.instances[card.id].rotated).toBe(false);
    const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});expect(result.ok,JSON.stringify(result)).toBe(true);settle(s,restart);
    expect(s.seat.influenceRating).toBe(rating-2);expect(s.seat.appliedInfluence).toBe(applied-2+5);
    expect(s.engine.state.paymentReceipts!.at(-1)!.amount).toBe(5);
    expect(s.engine.state.conflicts.find(item=>item.id===conflict.id)!.suppliedStrength).toContainEqual(expect.objectContaining({instanceId:card.id,role:"oppose",seatId:HUMAN}));
    expect(s.engine.state.conflicts.find(item=>item.id===conflict.id)!.commitments.some(entry=>entry.instanceId===card.id)).toBe(false);
  });
  it(`Hidden Pressures attributes an opposing foreign character to its real director restart=${restart}`,()=>{
    const s=monitoredSetup(),conflict=serviceConflict(s,"diplomacy"),target=put(s,NARN,s.make("monitored-hidden-target","character",{diplomacy:2}),"support"),rotator=put(s,HUMAN,s.make("monitored-hidden-rotator","character",{diplomacy:5}),"support");
    action(s,`support:${target.id}:${conflict.id}`,NARN);monitoredPlay(s,true,restart);
    monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"no-opposition",kind:"no-opposition",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
    const event=put(s,HUMAN,s.catalog.get("owner:637")!,"hand"),applied=s.seat.appliedInfluence,rating=s.seat.influenceRating,other=s.other.influenceRating;
    action(s,`play:${event.id}`);
    for(let n=0;n<25&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
      const pending=s.engine.snapshot().pending!;
      const chosen=pending.options.find(option=>option.id===target.id||option.id===`flip:${rotator.id}:${conflict.id}:oppose`)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
    }
    expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");expect(s.seat.appliedInfluence).toBe(applied);expect(s.engine.state.instances[rotator.id].rotated).toBe(false);
    if(restart)serviceRestart(s);
    const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});expect(result.ok,JSON.stringify(result)).toBe(true);settle(s,restart);
    expect(s.seat.influenceRating).toBe(rating-2);expect(s.other.influenceRating).toBe(other);expect(s.seat.appliedInfluence-applied).toBe(5);
    expect(s.engine.state.instances[target.id].controllerSeat).toBe(NARN);
    expect(s.engine.state.conflicts.find(item=>item.id===conflict.id)!.commitments.find(entry=>entry.instanceId===target.id)).toMatchObject({role:"oppose",monitoredCause:{actor:HUMAN,origin:"voluntary"}});
  });
 }
});

  for(const restart of [false,true]) {
    it(`actual targeted declaration warns before hidden source reveal restart=${restart}`,()=>{
      const {s}=monitoredPlay(undefined,true,restart);
      const target=put(s,NARN,s.make("monitored-declaration-target","character",{intrigue:2}),"support"),card=put(s,HUMAN,s.catalog.get("owner:110")!,"hand");
      monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"no-targeted",kind:"no-targeted-conflict",types:["intrigue"],obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
      s.engine.state.turn++;s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine.state.pending=null;
      for(const seat of s.engine.state.factions){seat.conflictDeclared=false;delete seat.printedConflictDeclinedTurn;delete seat.openDeclarationsDeclinedTurn;seat.appliedInfluence=0;}
      s.engine["promptConflict"]();const rating=s.seat.influenceRating;
      pick(s,`declare:${card.id}`,restart);
      for(let n=0;n<20&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
        const pending=s.engine.snapshot().pending!,chosen=pending.options.find(option=>option.id===target.id)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
      }
      expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");expect(s.engine.state.instances[card.id].zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(0);
      const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});expect(result.ok,JSON.stringify(result)).toBe(true);
      const conflict=s.engine.state.conflicts.find(item=>item.cardInstanceId===card.id)!;
      expect(conflict.targetCardId).toBe(target.id);expect(conflict.type).toBe("intrigue");expect(s.seat.influenceRating).toBe(rating-2);
    });
    it(`mandatory native war primitive is not vetoed and does not buy out future duties restart=${restart}`,()=>{
      const {s}=monitoredPlay(undefined,true,restart);
      monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[
        {id:"no-war",kind:"no-war",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}},
        {id:"no-opposition",kind:"no-opposition",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}},
      ]});
      const rating=s.seat.influenceRating;
      s.engine["declareWar"](HUMAN,NARN,"forced");
      expect(s.engine.snapshot().pending?.resume.flow).not.toBe("monitored-breach");expect(s.seat.influenceRating).toBe(rating-2);
      expect(s.engine.state.monitoredDeals!.contracts[0].progress.map(progress=>progress.status)).toEqual(["due","due"]);
      if(restart)serviceRestart(s);
      const conflict=serviceConflict(s,"diplomacy");action(s,`oppose:${s.hostId}:${conflict.id}`);
      expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");
      const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});expect(result.ok,JSON.stringify(result)).toBe(true);
      expect(s.seat.influenceRating).toBe(rating-2);expect(s.engine.state.monitoredDeals!.contracts[0].status).toBe("ended");expect(s.engine.state.monitoredDeals!.contracts[0].penalties).toHaveLength(1);
    });
  }
