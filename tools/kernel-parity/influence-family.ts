import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {BEHAVIORS, getBehavior} from "@b5/card-behaviors";
import {catalogMap, OWNER_POOL, isEnabled, starterDeck} from "@b5/card-catalog";
import {Engine} from "@b5/engine-kernel";
import {PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages} from "@b5/rules-original";
import type {MatchCommand} from "@b5/rules-api";

type Exchange = {request: Record<string, unknown>; expected: unknown};
const args = process.argv.slice(2);
const addonMode = args[0] === "--addon";
if (addonMode) args.shift();
const binary = args[0];
assert.ok(binary);
const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
const roster = [
  {seatId:"a", factionId:"centauri", race:"Centauri", displayName:"A", designations:[]},
  {seatId:"b", factionId:"narn", race:"Narn", displayName:"B", designations:[]},
];
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const ok = (value: unknown) => ({ok:true,value:json(value)});
const addon = addonMode ? createRequire(import.meta.url)(resolve(binary)) : undefined;

function compare(name: string, exchanges: Exchange[]) {
  let actual: unknown[];
  if (addon) {
    let handle: number | undefined;
    const request = (body: unknown) => JSON.parse(addon.residentRequest(JSON.stringify(body)));
    try {
      actual = exchanges.map(({request: message}) => {
        if (message.op !== "load") return request({...message,handle});
        const opened = request({...message,op:"open"});
        if (!opened.ok) return opened;
        if (handle !== undefined) assert.deepEqual(request({op:"close",handle}),ok(null));
        handle = opened.value;
        return ok(null);
      });
    } finally {
      if (handle !== undefined) assert.deepEqual(request({op:"close",handle}),ok(null));
    }
  } else {
    const child = spawnSync(resolve(binary),[],{
      input:exchanges.map(row => JSON.stringify(row.request)).join("\n")+"\n",encoding:"utf8",maxBuffer:64*1024*1024,
    });
    assert.equal(child.status,0,child.stderr || String(child.error));
    actual = child.stdout.trimEnd().split("\n").map(line => JSON.parse(line));
  }
  assert.equal(actual.length,exchanges.length);
  for (const [index, row] of exchanges.entries()) {
    try {
      assert.deepEqual(actual[index],row.expected);
    } catch {
      const envelope = actual[index] as {value?: unknown};
      const expected = row.expected as {value?: unknown};
      if (row.request.op === "snapshot" && envelope?.value && expected?.value) {
        const a = envelope.value as Record<string,unknown>, e = expected.value as Record<string,unknown>;
        for (const key of new Set([...Object.keys(a),...Object.keys(e)])) {
          try { assert.deepEqual(a[key],e[key]); }
          catch { console.error(name,index,key,JSON.stringify(a[key])?.slice(0,650),JSON.stringify(e[key])?.slice(0,650)); }
        }
        assert.fail(name+" snapshot at "+index);
      }
      assert.deepEqual(actual[index],row.expected,name+" operation "+index+" "+JSON.stringify(row.request));
    }
  }
}

function playTrace(behaviorId: string, cost: number, mode: "normal" | "reverse" | "unsupported" | "unaffordable" | "mark" | "reverse-mark" | "power" | "babylon" | "examine" | "isa" | "puppeteer" = "normal", reloadChoices = true, printing?: string) {
  const catalog = catalogMap();
  const fixture = catalog.get("fixture.event.gain-one");
  assert.ok(fixture);
  const definitionId = printing ?? "fixture.event.influence-probe";
  if (printing) {
    assert.equal(catalog.get(printing)?.behaviorRefsByRuleset[manifest.rulesetId],behaviorId);
  } else catalog.set(definitionId,{...fixture,id:definitionId,identityKey:definitionId,name:"Influence Probe",printedCost:cost,
    behaviorRefsByRuleset:{...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:behaviorId}});
  const reversing = mode === "reverse" || mode === "reverse-mark";
  const matchRoster = reversing
    ? [...roster,{seatId:"c",factionId:"human",race:"Human",displayName:"C",designations:[]}]
    : roster;
  const decks = matchRoster.map(seat => starterDeck(seat.race,manifest.deckMinimum));
  function addOpeningEvent(index: number, definition: string) {
    const filler = decks[index].cards.find(entry => entry.definitionId === fixture.id && entry.count > 1) ?? decks[index].cards.find(entry => entry.count > 1);
    assert.ok(filler && filler.count > 1);
    filler.count--;
    decks[index].cards.push({definitionId:definition,count:1});
  }
  if (!decks[0].cards.some(entry => entry.definitionId === definitionId)) addOpeningEvent(0,definitionId);
  const fundingDefinition = "fixture.event.fund-power";
  if (mode === "power" && cost > 0) {
    catalog.set(fundingDefinition,{...fixture,id:fundingDefinition,identityKey:fundingDefinition,
      behaviorRefsByRuleset:{...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:"event.gain-5"}});
    addOpeningEvent(0,fundingDefinition);
  }
  const joinDefinition = "fixture.event.join-isa";
  if (mode === "isa" && !decks[1].cards.some(entry=>entry.definitionId===joinDefinition)) {
    addOpeningEvent(1,joinDefinition);
  }
  if (reversing) addOpeningEvent(2,"published.not-meant-to-be");
  if (mode === "puppeteer") addOpeningEvent(1,"published.not-meant-to-be");
  const deckCatalogOrder = [...new Set(decks.flatMap(deck => deck.cards.map(card => card.definitionId)))].sort((a,b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(deckCatalogOrder.map(id => [id,catalog.get(id)]));
  let engine = new Engine("resident-influence-family",manifest,matchRoster,mode === "power" && cost > 0 ? 20 : 83,{catalog});
  const exchanges: Exchange[] = [];
  const snapshot = () => json(engine.snapshot());
  function reload() {
    const state = snapshot();
    engine = new Engine(state.matchId,state.manifest,[],1,{catalog},json(state));
    exchanges.push({request:{op:"load",snapshot:state,eventCatalog,deckCatalogOrder},expected:ok(null)});
  }
  function views() {
    for (const {seatId:recipient} of matchRoster) {
      const {manifest,version,cards,hand,pending,opponentHandCounts,deckCounts} = engine.project(recipient,false);
      const ref = ({viewRef,definitionId,hidden}: typeof cards[number]) => ({viewRef,definitionId,hidden});
      const byRef = new Map(cards.map(card => [card.viewRef,ref(card)]));
      const ordered = Object.values(engine.state.instances).flatMap(instance => {
        const visible = byRef.get(instance.id) ?? byRef.get(instance.secretKey);
        return visible ? [visible] : [];
      });
      assert.equal(ordered.length,cards.length);
      const expected = {recipient,manifest,version,cards:ordered,hand:hand.map(ref),opponentHandCounts,deckCounts,
        pending:pending && {decisionId:pending.decisionId,chooserSeat:pending.chooserSeat,
          youAreChooser:pending.youAreChooser,publicPrompt:pending.publicPrompt,decisionVisible:pending.decision!==null}};
      exchanges.push({request:{op:"seat-visibility",recipient},expected:ok(expected)});
      exchanges.push({request:{op:"project-events",recipient},expected:ok(engine.projectEvents(recipient))});
    }
  }
  function command(actor: string, kind: string, args: Record<string,unknown> = {}, expectedOk = true) {
    const command: MatchCommand = {matchId:engine.state.matchId,commandId:"influence-"+exchanges.length,
      expectedVersion:engine.state.version,kind,args};
    const before = snapshot();
    const result = engine.apply(actor,command);
    assert.equal(result.ok,expectedOk,JSON.stringify(result));
    const after = snapshot();
    if (!expectedOk) {
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})});
    exchanges.push({request:{op:"snapshot"},expected:ok(snapshot())});
    return result;
  }
  function choice(option: string, expectedOk = true) {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(entry => entry.id === option),expectedOk,choice.name+" "+option);
    command(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[option]},expectedOk);
  }
  function card(actor: string, id: string) {
    const instance = Object.values(engine.state.instances).find(card => card.ownerSeat === actor && card.definitionId === id);
    assert.ok(instance,id);
    return instance.id;
  }
  function advance(test: () => boolean) {
    for (let step = 0; !test(); step++) {
      const option = engine.state.pending?.options.find(entry => ["pass","decline","none","done","sustain:none"].includes(entry.id));
      assert.ok(option && step < 20, engine.state.pending?.prompt);
      choice(option.id);
    }
  }
  reload();
  for (const seat of matchRoster) command(seat.seatId,"acknowledge");
  for (const [i, seat] of matchRoster.entries()) command(seat.seatId,"submitDeck",{deck:decks[i]});
  const source = card("a",definitionId);
  const reverse = reversing ? card("c","published.not-meant-to-be") : card("b",fixture.id);
  const secondary = card("b",mode === "puppeteer" ? "published.not-meant-to-be" : mode === "isa" ? joinDefinition : fixture.id);
  for (const [index, seat] of matchRoster.entries()) {
    const prefix = "fixture." + seat.race.toLowerCase();
    command(seat.seatId,"selectOpening",{ambassadorId:card(seat.seatId,prefix+".ambassador"),
      otherIds:[index === 0 && mode === "power" && cost > 0 ? card("a",fundingDefinition) : [source,secondary,reverse][index],
        card(seat.seatId,prefix+".cruiser"),card(seat.seatId,prefix+".diplomat")]});
  }
  advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
  if (mode === "puppeteer") {
    // Seed the same permission boundary as nativePuppeteer in the TypeScript
    // fixtures. Rust still refuses this operation, so compare its atomic
    // fallback separately from the TypeScript transcript.
    const [director,controller] = engine.state.factions;
    assert.ok(director.ambassadorInstanceId);
    const ambassador=engine.state.instances[director.ambassadorInstanceId];
    ambassador.marks.shadow=6;
    director.influenceRating=9;
    controller.influenceRating=18;
    const hostId=card("b","fixture.narn.diplomat");
    const target=engine.state.instances[hostId];
    assert.equal(target.zone,"hand");
    const other=Object.values(engine.state.instances).find(entry=>entry.id!==hostId &&
      entry.ownerSeat==="b" && entry.zone==="deck" && entry.definitionId===target.definitionId);
    assert.ok(other);
    engine.state.deckOrder.b=engine.state.deckOrder.b.filter(id=>id!==other.id);
    for (const character of [target,other]) {
      character.zone="innerCircle";
      character.faceDown=false;
    }
    engine["promptAction"](false);
    assert.ok(!engine.state.pending?.options.some(entry=>entry.id==="play:"+source));
    ambassador.marks.shadow=7;
    engine["promptAction"](false);

    exchanges.length=0;
    let commandIndex=0;
    const transcript: unknown[]=[];
    function submit(option: string, expectedOk: boolean) {
      const pending=engine.state.pending;
      assert.ok(pending && pending.chooserSeat==="a");
      assert.equal(pending.options.some(entry=>entry.id===option),expectedOk);
      const before=snapshot();
      const command: MatchCommand={matchId:before.matchId,commandId:`puppeteer-${commandIndex++}`,
        expectedVersion:before.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[option]}};
      if (expectedOk) {
        exchanges.push({request:{op:"load",snapshot:before,eventCatalog,deckCatalogOrder},expected:ok(null)});
        views();
        exchanges.push({request:{op:"apply",actor:"a",command},expected:ok({status:"needs-gameplay"})},
          {request:{op:"snapshot"},expected:ok(before)});
      }
      if (reloadChoices) engine=new Engine(before.matchId,before.manifest,[],1,{catalog},json(before));
      const result=json(engine.apply("a",command));
      assert.equal(result.ok,expectedOk,JSON.stringify(result.error));
      const after=snapshot();
      if (!expectedOk) assert.deepEqual(after,{...before,receipts:{...before.receipts,[command.commandId]:result}});
      transcript.push({result,after,views:matchRoster.map(({seatId})=>json(engine.project(seatId)))});
    }

    const quote=engine.state.pending?.options.find(entry=>entry.id==="play:"+source);
    const price=catalog.get(target.definitionId)?.printedCost;
    assert.ok(price && quote);
    assert.equal(quote.influenceCost,price);
    submit(quote.id,true);
    assert.equal(engine.state.pending?.resume.flow,"target");
    assert.ok(controller.ambassadorInstanceId);
    submit(controller.ambassadorInstanceId,false);
    submit(hostId,true);
    const granted=snapshot();
    const frame=granted.foreignCharacterAction;
    const played=granted.eventPlays.at(-1);
    assert.ok(frame && played);
    assert.equal(granted.pending?.resume.flow,"foreign-character-action");
    assert.equal(played.sourceInstanceId,source);
    assert.equal(played.influencePaid,price);
    assert.equal(played.marksRequired,7);
    assert.deepEqual(played.applicationContext,{amount:price,effectTextPaid:price,printedPaid:0});
    const payment=granted.paymentReceipts?.find(receipt=>receipt.eventSourceId===source);
    assert.equal(payment?.payer,"a");
    assert.equal(payment?.amount,price);
    assert.equal(frame.eventPlayId,played.id);
    assert.equal(frame.director,"a");
    assert.equal(frame.payer,"a");
    assert.equal(frame.controller,"b");
    assert.equal(frame.targetId,hostId);
    assert.equal(frame.targetGeneration,target.entryGeneration);
    assert.equal(frame.rotationPrepaid,true);
    assert.equal(granted.instances[hostId].rotationSequence,frame.rotationSequence);
    assert.ok(granted.operations.some(entry=>played.operationIds.includes(entry.id) &&
      entry.kind==="forcedRotation" && entry.targetInstanceId===hostId &&
      entry.effectSequence===frame.rotationSequence && entry.reversible));

    submit("build:"+other.id,false);
    submit("build:"+hostId,true);
    const after=snapshot();
    assert.equal(after.foreignCharacterAction,undefined);
    assert.equal(after.factions[0].influenceRating,10);
    assert.equal(after.factions[0].appliedInfluence,price+3);
    assert.equal(after.factions[1].influenceRating,controller.influenceRating);
    assert.equal(after.factions[1].appliedInfluence,0);
    assert.equal(after.instances[hostId].controllerSeat,"b");
    assert.equal(after.instances[hostId].ownerSeat,"b");
    assert.equal(after.instances[hostId].rotationSequence,frame.rotationSequence);
    const finishedPlay=after.eventPlays.find(entry=>entry.id===played.id);
    assert.ok(finishedPlay);
    assert.ok(after.operations.some(entry=>finishedPlay.operationIds.includes(entry.id) &&
      entry.kind==="foreignCharacterAction" && entry.targetInstanceId===hostId &&
      entry.targetEntryGeneration===frame.targetGeneration));
    assert.ok(after.operations.some(entry=>entry.kind==="buildInfluence" &&
      entry.seatId==="a" && !entry.reversible));
    // The TypeScript build resumes Action while the foreign selection is
    // still scoped. B is automatically passed even with a funded reversal.
    assert.equal(after.instances[secondary].zone,"hand");
    assert.equal(after.eventPlays.find(entry=>entry.id===played.id)?.reversed,false);
    assert.equal(after.pending?.chooserSeat,"a");
    assert.ok(after.events.some(entry=>entry.sequence>played.sequence && entry.summary==="B passes."));
    assert.ok((after.lastChanceSequence.b ?? -1)>played.sequence);
    compare("Puppeteer at each unsupported Rust boundary",exchanges);
    return transcript;
  } else if (mode === "unsupported") {
    // Supply the TS checkpoint at the unsupported action to isolate Rust admission.
    exchanges.length = 0;
    reload();
    const initial = snapshot();
    assert.ok(initial.pending?.options.some(option => option.id === "play:"+source));
    const command = {matchId:initial.matchId, commandId:"unsupported-action",expectedVersion:initial.version,
      kind:"submitChoice", args:{decisionId:initial.pending?.decisionId,optionIds:["play:"+source]}};
    exchanges.push({request:{op:"apply",actor:"a",command},expected:ok({status:"needs-gameplay"})},
      {request:{op:"snapshot"},expected:ok(initial)});
  } else if (mode === "isa") {
    choice("build");
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option=>option.id==="play:"+secondary));
    const rejected = command("b","submitChoice",{decisionId:pending.decisionId,optionIds:["play:"+secondary]},false);
    assert.equal(rejected.error?.message,"The ISA does not exist.");
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    if (reloadChoices) reload();
    views();
    assert.equal(engine.state.pending?.options.find(option=>option.id==="play:"+source)?.influenceCost,0);
    choice("play:"+source);
    assert.deepEqual(engine.state.isa,{exists:true,founderSeat:"a",members:["a"]});
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    if (reloadChoices) reload();
    views();
    assert.equal(engine.state.pending?.options.find(option=>option.id==="play:"+secondary)?.influenceCost,0);
    choice("play:"+secondary);
    assert.deepEqual(engine.state.isa,{exists:true,founderSeat:"a",members:["a","b"]});
    assert.deepEqual(engine.state.eventPlays.slice(-2).map(play=>[play.influencePaid,play.operationIds]),[[0,[]],[0,[]]]);
    if (reloadChoices) reload();
    views();
    advance(() => engine.state.turn === 2);
    assert.deepEqual(engine.state.isa.members,["a","b"]);
  } else if (mode === "examine") {
    const playId = "play:"+source;
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option=>option.id===playId));
    const rejected = command("a","submitChoice",{decisionId:pending.decisionId,optionIds:[playId]},false);
    assert.equal(rejected.error?.message,"There is no build to examine.");
    choice("build");
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    if (reloadChoices) reload();
    views();
    const before = snapshot();
    const outcome = command("a","submitChoice",{decisionId:before.pending?.decisionId,optionIds:[playId]});
    assert.ok(outcome.events.some(event=>event.summary==="Building influence is not reversed."));
    assert.deepEqual(engine.state.operations,before.operations);
    assert.equal(engine.state.factions[0].influenceRating,before.factions[0].influenceRating);
    assert.equal(engine.state.factions[0].appliedInfluence,before.factions[0].appliedInfluence);
    const play = engine.state.eventPlays.find(entry=>entry.sourceInstanceId===source);
    assert.ok(play);
    assert.equal(play.influencePaid,0);
    assert.deepEqual(play.operationIds,[]);
    if (reloadChoices) reload();
    views();
    advance(() => engine.state.turn === 2);
  } else if (mode === "babylon") {
    const playId = "play:"+source;
    const actor = engine.state.factions[0];
    const ambassadorId = actor.ambassadorInstanceId;
    assert.ok(ambassadorId);
    const rotates = getBehavior(behaviorId)?.event?.ops.some(op => op.op === "rotateAmbassador");
    if (rotates) {
      choice("build");
      advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
      const pending = engine.state.pending;
      assert.ok(pending?.options.some(option => option.id === playId));
      const rejected = command("a","submitChoice",{decisionId:pending.decisionId,optionIds:[playId]},false);
      assert.equal(rejected.error?.message,"Your ambassador must be ready to rotate.");
      advance(() => engine.state.turn === 2);
      advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    }
    if (reloadChoices) reload();
    views();
    const rating = engine.state.factions[0].influenceRating;
    assert.equal(engine.state.pending?.options.find(option => option.id === playId)?.influenceCost,0);
    choice("play:"+secondary,false);
    choice(playId);
    const play = engine.state.eventPlays.find(entry => entry.sourceInstanceId === source);
    assert.ok(play);
    assert.equal(play.influencePaid,0);
    assert.deepEqual(play.operationIds,[]);
    assert.equal(engine.state.babylon5Influence,rotates ? 6 : 20);
    assert.equal(engine.state.babylonReachedTwentyBeforeShadowWar,rotates ? undefined : true);
    assert.equal(engine.state.factions[0].influenceRating,rating-Number(rotates));
    assert.equal(engine.state.instances[ambassadorId].rotated,Boolean(rotates));
    if (rotates) {
      const rotation = engine.state.nativeCharacterRotations?.at(-1);
      assert.equal(rotation?.id,ambassadorId);
      assert.equal(rotation?.sequence,engine.state.instances[ambassadorId].rotationSequence);
      assert.equal(rotation?.turn,engine.state.turn);
    }
    if (reloadChoices) reload();
    views();
    const playedOn = engine.state.turn;
    advance(() => engine.state.turn > playedOn || engine.state.status === "finished");
    views();
  } else if (mode === "power") {
    const label = "play:"+source;
    if (cost > 0) {
      choice(label,false);
      choice("play:"+card("a",fundingDefinition));
      advance(() => engine.state.turn === 2);
      assert.equal(engine.state.instances[source].zone,"hand");
      advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    }
    if (reloadChoices) reload();
    views();
    const openingPower = engine.state.factions[0].powerBonus;
    const openingRating = engine.state.factions[0].influenceRating;
    const ops = getBehavior(behaviorId)?.event?.ops;
    const power = ops?.find(op => op.op === "powerBonus");
    const loss = ops?.find(op => op.op === "loseInfluence");
    assert.ok(power);
    assert.equal(engine.state.pending?.options.find(option => option.id === label)?.influenceCost,cost);
    choice("play:"+secondary,false);
    choice(label);
    const seat = engine.state.factions[0];
    assert.equal(seat.powerBonus,openingPower+power.amount);
    assert.equal(seat.influenceRating,openingRating-(loss?.amount ?? 0));
    const play = engine.state.eventPlays.find(entry => entry.sourceInstanceId === source);
    assert.ok(play);
    assert.equal(play.influencePaid,cost);
    assert.equal(play.operationIds.length,1);
    const operation = engine.state.operations.find(op => op.id === play.operationIds[0]);
    assert.deepEqual(operation && [operation.kind,operation.amount,operation.reversible,operation.reversed],
      ["powerBonus",power.amount,false,false]);
    views();
    if (reloadChoices) reload();
    const playedOn = engine.state.turn;
    advance(() => engine.state.turn > playedOn);
    views();
  } else if (mode === "unaffordable") {
    choice("play:"+source,false);
  } else if (mode === "mark" || mode === "reverse-mark") {
    const op = getBehavior(behaviorId)?.event?.ops[0];
    assert.ok(op?.op === "addMark");
    const recipient = card("b","fixture.narn.ambassador");
    const count = engine.state.instances[recipient].marks[op.mark] ?? 0;
    const quote = engine.state.pending?.options.find(option => option.id === "play:"+source);
    assert.equal(quote?.influenceCost,cost);
    assert.ok(quote);
    choice(quote.id);
    views();
    if (reloadChoices) reload();
    choice(source,false);
    choice(recipient);
    views();
    assert.equal(engine.state.instances[recipient].marks[op.mark],count+op.amount);
    const play = engine.state.eventPlays.find(entry => entry.sourceInstanceId === source);
    assert.ok(play);
    assert.equal(play.influencePaid,cost);
    const receipt = engine.state.operations.find(entry => play.operationIds.includes(entry.id));
    assert.equal(receipt?.kind,"markGrant");
    assert.equal(receipt?.targetInstanceId,recipient);
    assert.equal(receipt?.amount,op.amount);
    if (reversing) {
      assert.equal(engine.state.pending?.chooserSeat,"b");
      choice("play:"+secondary);
      assert.equal(engine.state.pending?.chooserSeat,"c");
      choice("play:"+reverse);
      assert.equal(engine.state.pending?.kind,"target");
      views();
      if (reloadChoices) reload();
      choice(play.id+"-missing",false);
      choice(play.id);
      views();
      assert.equal(engine.state.operations.find(entry => entry.id === receipt?.id)?.reversed,true);
      assert.equal(engine.state.instances[recipient].marks[op.mark] ?? 0,count);
    }
    advance(() => engine.state.turn === 2);
    if (reloadChoices) reload();
  } else {
    const quote = engine.state.pending?.options.find(option => option.id === "play:"+source);
    assert.equal(quote?.influenceCost,cost);
    const rating = engine.state.factions[0].influenceRating;
    const applied = engine.state.factions[0].appliedInfluence;
    choice("play:"+reverse,false);
    choice("play:"+source);
    const op = getBehavior(behaviorId)?.event?.ops[0];
    assert.ok(op && (op.op === "loseInfluence" || op.op === "gainInfluence"));
    const delta = op.op === "loseInfluence" ? -Math.min(op.amount,Math.max(0,rating-3)) : op.amount;
    assert.equal(engine.state.factions[0].influenceRating,rating+delta);
    assert.equal(engine.state.factions[0].appliedInfluence,Math.max(0,applied+cost+Math.min(delta,0)));
    const play = engine.state.eventPlays.find(play => play.sourceInstanceId === source);
    assert.ok(play && play.influencePaid === cost);
    assert.equal(play.operationIds.length,op.op === "loseInfluence" ? 0 : 1);
    if (mode === "reverse") {
      assert.equal(engine.state.pending?.chooserSeat,"b");
      choice("play:"+secondary);
      assert.equal(engine.state.pending?.chooserSeat,"c");
      const reverseQuote = engine.state.pending?.options.find(option => option.id === "play:"+reverse);
      assert.ok(reverseQuote?.reversalChoices?.some(option => option.playId === play.id && option.influenceCost === cost));
      views();
      choice(reverseQuote.id);
      assert.equal(engine.state.pending?.kind,"target");
      views();
      reload();
      choice(play.id+"-missing",false);
      choice(play.id);
      views();
      assert.equal(engine.state.eventPlays.find(entry => entry.id === play.id)?.reversed,true);
      assert.equal(engine.state.factions[0].influenceRating,rating);
      assert.equal(engine.state.paymentReceipts?.find(receipt => receipt.eventSourceId === reverse)?.amount,cost);
      assert.equal(engine.state.paymentReceipts?.find(receipt => receipt.eventSourceId === source)?.refunded,false);
    }
    advance(() => engine.state.turn === 2);
    reload();
  }
  compare(behaviorId+" "+mode,exchanges);
  if (mode === "mark" || mode === "reverse-mark") {
    console.log(behaviorId+" "+mode+(reloadChoices ? " with reload" : " resident without reload"));
  }
}
const family = BEHAVIORS.filter(behavior => behavior.event?.ops.length === 1 &&
  ["gainInfluence","loseInfluence"].includes(behavior.event.ops[0].op) &&
  !behavior.event.requireFreeTrade && !behavior.event.requireFactionMarks);
for (const behavior of family) {
  assert.ok(behavior.event);
  playTrace(behavior.id,behavior.event.influenceCost);
}
playTrace("event.gain-2@cost=3",3,"reverse");
playTrace("event.lose-7@cost=2",2);
playTrace("fixture.agenda-round.doom",0,"reverse-mark");
playTrace("fixture.agenda-round.doom",0,"reverse-mark",false);
playTrace("fixture.agenda-round.destiny",0,"mark");
const copied = "copied-text:" + JSON.stringify({donor:"event.gain-2@cost=2", namedRotation:false});
playTrace(copied,2);
playTrace("event.gain-2@cost=99",99,"unaffordable");
playTrace("event.draw-2@cost=2",2,"unsupported");
playTrace("fixture.omen.gain",0,"unsupported");
playTrace("event.conspiracy",1,"unsupported");
playTrace("event.attack-damage",0,"unsupported");
playTrace("event.damage-1",0,"unsupported");
const owner = OWNER_POOL.filter(card => {
  const ops = getBehavior(card.behaviorRefsByRuleset[manifest.rulesetId])?.event?.ops;
  return isEnabled(card,manifest.rulesetId) && ops?.length && ops.every(op =>
    op.op === "gainInfluence" || op.op === "loseInfluence");
});
assert.deepEqual(owner.map(card => card.id),["owner:1556"]); // Exercised by comparePaidTradeWindfall in resident-finish.ts.
console.log(family.length + " plain behavior definitions activated through native resident commands");





for (const [id,cost,printing] of [["event.power-bonus",0,undefined],["event.power-minus-1",0,undefined],["event.lose-1-power-plus-1",8,"owner:822"]] as const) {
  for (const resume of [false,true]) {
    playTrace(id,cost,"power",resume,printing);
    console.log(id + (resume ? " after reload" : " without reload"));
  }
}

for (const [behavior,printing] of [
  ["event.babylon-twenty","fixture.event.babylon"],
  ["event.rotate-amb-lose-1-b5-2","owner:533"],
] as const) {
  for (const resume of [false,true]) {
    playTrace(behavior,0,"babylon",resume,printing);
    console.log(behavior + (resume ? " after reload" : " without reload"));
  }
}

for (const resume of [false,true]) {
  playTrace("event.try-reverse-build",0,"examine",resume);
  console.log("event.try-reverse-build" + (resume ? " after reload" : " without reload"));
}

for (const resume of [false,true]) {
  playTrace("event.found-isa",0,"isa",resume,"fixture.event.isa");
  console.log("ISA founding and membership" + (resume ? " after reload" : " without reload"));
}

const puppeteerLive = playTrace("event.puppeteer",0,"puppeteer",false,"owner:1171");
const puppeteerResumed = playTrace("event.puppeteer",0,"puppeteer",true,"owner:1171");
assert.deepEqual(puppeteerResumed,puppeteerLive);
console.log("Puppeteer TypeScript command transcript matches after every reload; all three Rust boundaries are atomic");
