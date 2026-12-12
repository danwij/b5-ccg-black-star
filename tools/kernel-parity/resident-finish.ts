import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine, currentAbility, type MatchState } from "@b5/engine-kernel";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import type { ChoiceOption, MatchCommand } from "@b5/rules-api";
import { createTutorialEngine } from "../../apps/server/src/tutorial";
import { firstDifference, json, ok, recordFixtureCheckpoint, recordFixtureCommand, seatVisibility, type Exchange, type Request } from "./fixture";

const args = process.argv.slice(2);
const useAddon = args[0] === "--addon";
if (useAddon) args.shift();
const [binary, ...files] = args;
if (!binary) throw new Error("Pass the kernel-parity executable or --addon <file> followed by optional saved snapshots.");
const catalog = catalogMap();
const loadWithCatalog = (snapshot: MatchState, definitions=catalog) =>
  new Engine(snapshot.matchId, snapshot.manifest, [], 1, {catalog:definitions}, json(snapshot));
const load = (snapshot: MatchState) => loadWithCatalog(snapshot);
const addon: {residentRequest(input: string):string} | undefined =
  useAddon ? createRequire(import.meta.url)(resolve(binary)) : undefined;
const requestNative = (request:Request) => JSON.parse(addon!.residentRequest(JSON.stringify(request)));

function throughAddon(exchanges:Exchange[]) {
  let handle: number | undefined;
  try {
    return exchanges.map(({request})=>{
      if (request.op !== "load") return requestNative({...request,handle});
      const result = requestNative({...request,op:"open"});
      if (!result.ok) return result;
      if (handle !== undefined) assert.deepStrictEqual(requestNative({op:"close",handle}),ok(null));
      handle=result.value;
      return ok(null);
    });
  } finally {
    if (handle !== undefined) assert.deepStrictEqual(requestNative({op:"close",handle}),ok(null));
  }
}

function throughProcess(exchanges: Exchange[]) {
  const child = spawnSync(resolve(binary), [], {
    input: exchanges.map(({request}) => JSON.stringify(request)).join("\n") + "\n",
    encoding: "utf8",
    maxBuffer: 96 * 1024 * 1024,
  });
  if (child.status !== 0) throw new Error(String(child.error ?? child.stderr ?? child.status));
  if (child.stderr) process.stderr.write(child.stderr);
  return child.stdout.trimEnd().split("\n").map(l => JSON.parse(l));
}

function check(name: string, exchanges: Exchange[]) {
  const actual = addon ? throughAddon(exchanges) : throughProcess(exchanges);
  assert.equal(actual.length, exchanges.length);
  for (const [i, {request, expected, inspect}] of exchanges.entries()) {
    const envelope = actual[i] as {value?: unknown};
    try { assert.deepStrictEqual(envelope, expected); inspect?.(envelope.value); }
    catch (error) {
      const prior = exchanges.slice(0,i+1).findLast(row=>row.request.op==="apply");
      const command = prior?.request.command as MatchCommand | undefined;
      const context = prior?.context;
      const description = [context?.phase,context?.flow,command?.kind,command?.commandId,
        command?.args?.optionIds].filter(value=>value!==undefined).join(" / ");
      const detail = firstDifference(expected,envelope) ?? String(error).split("\n")[0];
      throw new Error(`${name}: mismatch at ${i+1} (${request.op}) ${description}\n${detail}`);
    }
  }
  console.log(`${name}: ${actual.length} matching operations`);
}

if (files[0] === "--fixture") {
  const [, file] = files;
  if (!file || files.length !== 2) throw new Error("Pass exactly one fixture trace after --fixture.");
  const trace = JSON.parse(readFileSync(file,"utf8")) as { name: string; exchanges: Exchange[] };
  if (!trace.exchanges?.length || trace.exchanges[0]?.request.op !== "load") {
    throw new Error("The fixture trace must start with a checkpoint.");
  }
  check(trace.name, trace.exchanges);
  process.exit(0);
}

function compareReconstructionVisibility(saved: MatchState, sourceId: string) {
  const source = saved.instances[sourceId];
  const owner = source.ownerSeat;
  const peer = saved.factions.find(seat=>seat.seatId!==owner)!.seatId;
  const queue: Exchange[] = [];
  const open = (snapshot: MatchState) => queue.push({request:{op:"load",snapshot},expected:ok(null)});
  const projection = (recipient: string): Request => ({op:"reconstruction-visibility",recipient});
  const reject = (engine: Engine, recipient: string, message: string) => {
    assert.throws(()=>engine.projectReconstructionVisibility(recipient),{message});
    queue.push({request:projection(recipient),expected:{ok:false,error:message}});
  };
  open(saved);
  reject(load(saved),owner,"Reconstruction visibility requires a quiet state.");

  const quiet = json(saved);
  quiet.pending = null;
  const addCard = (id: string, fields: Partial<MatchState["instances"][string]>) => {
    const card = {...source,id,secretKey:`secret-${id}`,...fields};
    quiet.instances[id] = card;
    return card;
  };
  const privateHand = addCard("visibility-hand",{zone:"hand",faceDown:true});
  const submitted = addCard("visibility-submitted",{zone:"submitted"});
  const revealed = addCard("visibility-revealed",{zone:"hand",faceDown:true});
  revealed.revealedHandKey = revealed.secretKey;
  const declared = addCard("visibility-public-declaration",{zone:"hand",faceDown:true});
  declared.publicDeclarationKey = declared.secretKey;
  const transferred = addCard("visibility-custody",{zone:"hand"});
  const stale = addCard("visibility-stale",{zone:"hand",revealedHandKey:"stale-secret-key"});
  quiet.privateZoneCustody = {
    ...quiet.privateZoneCustody,
    [transferred.id]:{seatId:peer,generation:transferred.entryGeneration},
    [stale.id]:{seatId:peer,generation:stale.entryGeneration+1},
  };
  const discard = addCard("visibility-discard",{zone:"discard",faceDown:true});
  const neutralized = addCard("visibility-neutralized",{zone:"support",faceDown:true,neutralized:true});
  const attached = addCard("visibility-attached",{zone:"support",faceDown:true,attachedTo:sourceId});
  const recalled = addCard("visibility-recalled",{zone:"outside",faceDown:false});
  recalled.responseRecalled = {generation:recalled.entryGeneration,sourceId,sourceGeneration:source.entryGeneration,tokens:1,lastReadyTurn:0};
  addCard("visibility-stale-recall",{zone:"outside",responseRecalled:{...recalled.responseRecalled,generation:recalled.entryGeneration+1}});
  const committed = addCard("visibility-committed",{zone:"submitted",faceDown:false});
  quiet.discardEventPlay = {eventId:committed.id,sourceId,eventGeneration:committed.entryGeneration,
    sourceGeneration:source.entryGeneration,actor:owner,discardOwner:owner,committed:true};
  const hiddenDeck = quiet.instances[quiet.deckOrder[owner][0]];
  assert.equal(hiddenDeck.zone,"deck");

  const reference = load(quiet);
  const snapshot = json(reference.snapshot());
  open(snapshot);
  const ownerView = json(reference.projectReconstructionVisibility(owner));
  const peerView = json(reference.projectReconstructionVisibility(peer));
  const refs = (cards: typeof ownerView.cards) => cards.map(card=>card.viewRef);
  for (const card of [source,attached,neutralized,recalled,committed]) {
    assert.ok(refs(ownerView.cards).includes(card.id),card.id);
  }
  for (const card of [source,attached,privateHand,submitted,stale,hiddenDeck]) {
    assert.ok(!refs([...peerView.cards,...peerView.hand]).some(ref=>ref===card.id||ref===card.secretKey),card.id);
  }
  for (const card of [revealed,declared,neutralized,recalled,committed]) {
    assert.ok(refs(peerView.cards).includes(card.id),card.id);
  }
  assert.deepStrictEqual(peerView.cards.find(card=>card.viewRef===discard.secretKey),
    {viewRef:discard.secretKey,hidden:true});
  assert.ok(refs(peerView.hand).includes(transferred.id));
  assert.ok(!refs(ownerView.hand).includes(transferred.id));
  assert.deepStrictEqual(refs(ownerView.hand).slice(-1),[submitted.id]);
  assert.ok(!refs(ownerView.cards).includes(revealed.id));
  assert.equal(ownerView.deckCounts[owner],quiet.deckOrder[owner].length);
  reject(reference,"spectator","Unknown reconstruction recipient.");
  reject(reference,"missing","Unknown reconstruction recipient.");
  for (const view of [ownerView,peerView]) queue.push({request:projection(view.recipient),expected:ok(view)});

  const alternate = json(snapshot);
  alternate.instances[privateHand.id].definitionId = revealed.definitionId === "fixture.human.officer"
    ? "fixture.human.ambassador" : "fixture.human.officer";
  alternate.instances[hiddenDeck.id].definitionId = alternate.instances[privateHand.id].definitionId;
  alternate.deckOrder[owner].reverse();
  const alternateRef = load(alternate);
  assert.deepStrictEqual(json(alternateRef.projectReconstructionVisibility(peer)),peerView);
  assert.notDeepStrictEqual(json(alternateRef.projectReconstructionVisibility(owner)),ownerView);
  open(json(alternateRef.snapshot()));
  queue.push({request:projection(peer),expected:ok(peerView)});
  queue.push({request:projection(owner),expected:ok(json(alternateRef.projectReconstructionVisibility(owner)))});

  alternate.discardEventPlay!.committed = false;
  const uncommitted = load(alternate);
  open(json(uncommitted.snapshot()));
  for (const recipient of [owner,peer]) {
    const view = json(uncommitted.projectReconstructionVisibility(recipient));
    assert.ok(!refs([...view.cards,...view.hand]).includes(committed.id));
    queue.push({request:projection(recipient),expected:ok(view)});
  }
  check("quiet reconstruction visibility and hidden-information boundaries",queue);
}

function compareSeatVisibility(saved: MatchState, sourceId: string) {
  const source = saved.instances[sourceId];
  const owner = source.ownerSeat;
  const chooser = saved.factions.find(seat=>seat.seatId!==owner)!.seatId;
  const recipients = [...saved.factions.map(seat=>seat.seatId),"spectator"];
  const queue: Exchange[] = [];
  const open = (snapshot: MatchState) => {
    const engine = load(snapshot);
    queue.push({request:{op:"load",snapshot:json(engine.snapshot())},expected:ok(null)});
    return new Map(recipients.map(recipient=>{
      const view = seatVisibility(engine,recipient);
      queue.push({request:{op:"seat-visibility",recipient},expected:ok(view)});
      return [recipient,view];
    }));
  };
  open(saved);
  queue.push({request:{op:"seat-visibility",recipient:"missing"},
    expected:{ok:false,error:"Unknown visibility recipient."}});

  for (const zone of ["hand","deck","support"] as const) {
    const snapshot = json(saved);
    const cards = Array.from({length:5},(_,i)=>{
      const id = `visibility-${zone}-${i}`;
      const card: MatchState["instances"][string] = {...source,id,zone,secretKey:`secret-${id}`,faceDown:true,
        attachedTo:zone==="support"?sourceId:null,neutralized:false};
      snapshot.instances[id] = card;
      if (zone==="deck") snapshot.deckOrder[owner].push(id);
      return card;
    });
    const entries = cards.map(card=>({id:card.id,key:card.secretKey,generation:card.entryGeneration}));
    entries[1].key = "stale-secret-key";
    entries[2].generation++;
    cards[4].zone = "outside";
    snapshot.pending = {...snapshot.pending!,chooserSeat:chooser,kind:"hand-inspection",visibility:"chooser",
      questionSourceId:undefined,prompt:"Private review",publicPrompt:"Reviewing cards.",options:[{id:"done",label:"Finished reviewing"}],
      resume:{flow:"hand-inspection",cards:entries,page:0,...(zone==="hand"?{}:{zone})}};
    let first: ReturnType<typeof open> | undefined;
    for (const page of [0,1]) {
      snapshot.pending.resume.page = page;
      const views = open(snapshot);
      const inspected = cards.filter(card=>views.get(chooser)!.cards.some(ref=>ref.viewRef===card.id));
      assert.deepStrictEqual(inspected,[cards[page*3]]);
      assert.equal(views.get(chooser)!.pending!.decisionVisible,true);
      for (const recipient of recipients.filter(seat=>seat!==chooser)) {
        const view = views.get(recipient)!;
        assert.equal(view.pending!.decisionVisible,false);
        if (first) assert.deepStrictEqual(view,first.get(recipient));
      }
      assert.ok(views.get("spectator")!.cards.every(ref=>!cards.some(card=>ref.viewRef===card.id)));
      first ??= views;
    }
  }
  check("live visibility across inspection pages and recipients",queue);
}

function compare(name: string, input: MatchState, inspectSettlement?: (state: MatchState) => void) {
  let reference = load(input);
  const actor = input.factions[0].seatId;
  const recipients = [...input.factions.map(seat=>seat.seatId),"spectator"];
  const queue: Exchange[] = [];
  const ask = (request: Request,value:unknown,inspect?:Exchange["inspect"]) => queue.push({request,expected:ok(value),inspect});
  const checkpoint = () => {
    const snapshot = json(reference.snapshot());
    const views = recipients.map(recipient=>json(reference.project(recipient)));
    ask({op:"snapshot"},snapshot,actual=>{
      assert.equal(JSON.stringify(actual),JSON.stringify(snapshot));
      const resumed = load(actual as MatchState);
      for(const [i, recipient] of recipients.entries()) assert.deepStrictEqual(json(resumed.project(recipient)),views[i]);
    });
    ask({op:"decision-stamp"},json(reference.decisionStamp()));
    const {version,status,phase,winners}=views.at(-1)!;
    ask({op:"finished-view"},status==="finished" && phase==="finished" ? {version,status,phase,winners} : null);
  };
  const cmd=(commandId:string, expectedVersion=reference.state.version):MatchCommand=>({
    matchId:reference.state.matchId,commandId,expectedVersion,kind:"finishGame",
    args:{actorId:input.factions[1]?.seatId},  // The trusted actor decides who concedes.
  });
  function apply(seat: string, command: MatchCommand) {
    const result = json(reference.apply(seat,command));
    ask({op:"apply",actor:seat,command},{status:"recorded",result});
    checkpoint();
    return result;
  }

  const eventCatalog = Object.fromEntries([...new Set(input.eventPlays.map(play=>play.definitionId))]
    .flatMap(id => catalog.has(id) ? [[id, catalog.get(id)]] : []));
  ask({op:"load",snapshot:json(reference.snapshot()),eventCatalog},null);
  checkpoint();
  ask({op:"apply",actor,command:{...cmd("different-match"),matchId:"some-other-match"}},null);
  queue.at(-1)!.expected={ok:false,error:"command names a different match"};
  ask({op:"apply",actor,command:{...cmd("unsupported-action"),kind:"submitChoice"}},{status:"needs-gameplay"});
  checkpoint();
  assert.equal(apply("spectator",cmd("outsider-finish")).error?.code,"auth");
  assert.equal(apply(actor,cmd("stale-finish",reference.state.version+1)).error?.code,"stale-version");
  const finish = cmd("native-finish");
  assert.equal(apply(actor,finish).ok,true);
  assert.equal(reference.state.status,"finished");
  inspectSettlement?.(reference.snapshot());

  const checkpointState = json(reference.snapshot());
  ask({op:"load",snapshot:checkpointState,eventCatalog},null);
  reference=load(checkpointState);
  checkpoint();
  const version = reference.state.version;
  assert.equal(apply(actor,finish).ok,true);
  assert.equal(reference.state.version,version);
  assert.equal(apply(actor,cmd("second-finish")).ok,true);
  assert.equal(reference.state.version,version+1);
  check(name,queue);
}

const tutorial = createTutorialEngine().engine;
assert.ok(tutorial.state.pending);
compare("pending tutorial concession",json(tutorial.snapshot()));
const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
const multiplayer=new Engine("resident-three-seats",manifest,[
  {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
  {seatId:"b",factionId:"minbari",race:"Minbari",displayName:"B",designations:[]},
  {seatId:"c",factionId:"narn",race:"Narn",displayName:"C",designations:[]},
],7,{catalog});

function compareEventHistory(initial: MatchState) {
  const snapshot = json(initial);
  const queue: Exchange[] = [];
  const ask = (request: Request,value: unknown) => queue.push({request,expected:ok(json(value))});
  const [actor,peer] = snapshot.factions.map(seat=>seat.seatId);
  const publicStart = {sequence:++snapshot.sequence,type:"public",summary:"Public before the decision"};
  const privateActor = {sequence:++snapshot.sequence,type:"review",summary:"Private review",seatId:actor,
    data:{visibility:"chooser",cards:["first-private-card"]}};
  const privatePeer = {sequence:++snapshot.sequence,type:"chooser",summary:"Other private review",seatId:peer,
    data:{visibility:"chooser"}};
  const orphaned = {sequence:++snapshot.sequence,type:"chooser",summary:"Former seat",seatId:"missing",
    data:{visibility:"chooser"}};
  const unaddressed = {sequence:++snapshot.sequence,type:"chooser",summary:"Unaddressed",
    data:{visibility:"chooser"}};
  const publicEnd = {sequence:++snapshot.sequence,type:"chooser",summary:"Public after the decision",
    data:{visibility:"public",commandActorSeatId:actor}};
  snapshot.events.push(publicStart,privateActor,privatePeer,orphaned,unaddressed,publicEnd);
  let reference = load(snapshot);
  const history = () => {
    const events = new Map([actor,peer,"spectator","missing",null].map(recipient=>{
      const projected = json(reference.projectEvents(recipient));
      ask({op:"project-events",recipient},projected);
      return [recipient,projected];
    }));
    const replays = new Map((["public","seat","audit"] as const).map(audience=>{
      const replay = json(reference.exportReplay(audience));
      ask({op:"export-replay",audience},replay);
      return [audience,replay];
    }));
    return {events,replays};
  };
  ask({op:"load",snapshot:reference.snapshot()},null);
  const before = history();
  assert.deepStrictEqual(before.events.get(actor)!.slice(-3),[publicStart,privateActor,publicEnd]);
  assert.deepStrictEqual(before.events.get(peer)!.slice(-3),[publicStart,privatePeer,publicEnd]);
  assert.deepStrictEqual(before.events.get("spectator")!.slice(-2),[publicStart,publicEnd]);
  assert.deepStrictEqual(before.events.get("missing"),before.events.get(null));
  assert.deepStrictEqual(before.replays.get("public")!.events,before.events.get(null));
  assert.deepStrictEqual(before.replays.get("seat")!.events,before.events.get(null));
  assert.deepStrictEqual(before.replays.get("audit")!.events,snapshot.events);

  const alternate = json(snapshot);
  alternate.events.find(event=>event.sequence===privateActor.sequence)!.data!.cards = ["other-private-card"];
  reference = load(alternate);
  ask({op:"load",snapshot:reference.snapshot()},null);
  const changed = history();
  for (const recipient of [peer,"spectator","missing",null]) {
    assert.deepStrictEqual(changed.events.get(recipient),before.events.get(recipient));
  }
  assert.notDeepStrictEqual(changed.events.get(actor),before.events.get(actor));
  for (const audience of ["public","seat"] as const) assert.deepStrictEqual(changed.replays.get(audience),before.replays.get(audience));

  const command: MatchCommand = {matchId:snapshot.matchId,commandId:"replay-concede",
    expectedVersion:reference.state.version,kind:"finishGame",args:{}};
  const result = reference.apply(actor,command);
  assert.equal(result.ok,true);
  ask({op:"apply",actor,command},{status:"recorded",result});
  const finished = history();
  assert.deepStrictEqual(finished.replays.get("audit")!.winners,reference.state.winners);
  assert.equal(finished.replays.get("audit")!.finalVersion,command.expectedVersion+1);
  assert.ok(finished.replays.get("public")!.events.length > before.replays.get("public")!.events.length);
  const resumed = json(reference.snapshot());
  ask({op:"load",snapshot:resumed},null);
  reference = load(resumed);
  assert.deepStrictEqual(history(),finished);
  check("recipient event history and replay audiences through restart",queue);
}
compareEventHistory(multiplayer.snapshot());

function compareAcknowledgments(initial: MatchState) {
  let reference = load(initial);
  const queue: Exchange[] = [];
  function ask(request: Request, value: unknown) { queue.push({request,expected:ok(value)}); }
  function snapshot() { ask({op:"snapshot"},json(reference.snapshot())); }
  function apply(seat: string, command: MatchCommand) {
    const result = json(reference.apply(seat,command));
    assert.equal(result.ok,true);
    ask({op:"apply",actor:seat,command},{status:"recorded",result});
    snapshot();
  }
  const command = (id: string, kind: string = "acknowledge", args: Record<string,unknown> = {}): MatchCommand => ({
    matchId:initial.matchId,commandId:id,expectedVersion:reference.state.version,kind,args,
  });
  ask({op:"load",snapshot:json(reference.snapshot())},null);
  const enable = command("setup-enable-preference","setPreference",{autoDeclineOptional:true,actorId:"b"});
  apply("a",enable);
  assert.deepStrictEqual(reference.state.preferences,{a:{autoDeclineOptional:true}});
  const first = command("ack-first");
  apply("a",first);
  assert.deepStrictEqual(reference.state.currentArgs,{});
  assert.deepStrictEqual(reference.state.acknowledged,{a:true});
  const saved = json(reference.snapshot());
  ask({op:"load",snapshot:saved},null);
  reference = load(saved);
  apply("a",first);
  apply("a",enable);
  assert.equal(reference.state.version,saved.version);
  apply("a",command("setup-default-preference","setPreference"));
  assert.deepStrictEqual(reference.state.preferences,{a:{autoDeclineOptional:false}});
  apply("b",command("ack-second"));
  apply("c",command("ack-third"));
  assert.deepStrictEqual(reference.state.acknowledged,{a:true,b:true,c:true});
  assert.equal(reference.state.phase,"setup");
  ask({op:"apply",actor:"a",command:command("unported-deck","submitDeck")},{status:"needs-gameplay"});
  snapshot();
  apply("a",command("end-setup","finishGame"));
  assert.equal(reference.state.status,"finished");
  check("resident setup acknowledgments through restart",queue);
}
const predeck = json(multiplayer.snapshot());
compareAcknowledgments(predeck);

function comparePausedPreferences(saved: MatchState) {
  const queue: Exchange[] = [];
  const ask = (request:Request,value:unknown) => queue.push({request,expected:ok(json(value))});
  const actor = saved.pending!.chooserSeat;
  for (const continuation of ["damageCommandContinuation","discardCommandContinuation","guardedDiscardContinuation"] as const) {
    const checkpoint = Object.assign(json(saved),{[continuation]:{}});
    checkpoint.factions[0].reactionBudgetQuote = {cardId:"previous-quote",amount:1,active:true};
    let reference = load(checkpoint);
    const command: MatchCommand = {matchId:saved.matchId,commandId:"paused-pref",expectedVersion:saved.version,
      kind:"setPreference",args:{autoDeclineOptional:true}};
    const verify = () => {
      const result = reference.apply(actor,command);
      assert.deepStrictEqual(result.error,{code:"illegal",message:"Finish the pending rule decision before changing preferences."});
      assert.equal(result.version,saved.version);
      assert.deepStrictEqual(json(reference.state.pending),json(saved.pending));
      assert.deepStrictEqual(reference.state.preferences,saved.preferences);
      assert.equal(reference.state.factions[0].reactionBudgetQuote,undefined);
      ask({op:"apply",actor,command},{status:"recorded",result});
      ask({op:"snapshot"},reference.snapshot());
    };
    ask({op:"load",snapshot:reference.snapshot()},null);
    verify();
    reference = load(reference.snapshot());
    ask({op:"load",snapshot:reference.snapshot()},null);
    verify();
  }
  check("preference rejection during suspended rules through restart",queue);
}
comparePausedPreferences(tutorial.snapshot());

function compareSubmissions(initial: MatchState) {
  let reference = load(initial);
  const queue: Exchange[] = [];
  const human = starterDeck("Human",initial.manifest.deckMinimum);
  const minbari = starterDeck("Minbari",initial.manifest.deckMinimum);
  const nonAligned = starterDeck("Non-Aligned",initial.manifest.deckMinimum);
  const known = [...catalog.values()];
  const ruleset = initial.manifest.rulesetId;
  const disabled = known.find(card=>card.coverageByRuleset[ruleset] !== "enabled")!;
  const crusade = known.find(card=>card.coverageByRuleset[ruleset]==="enabled"
    && getBehavior(card.behaviorRefsByRuleset[ruleset])?.crusade)!;
  const counted = human.cards.find(entry=>!catalog.get(entry.definitionId)?.startingAmbassador)!;
  const withoutAmbassador = human.cards.filter(entry=>!catalog.get(entry.definitionId)?.startingAmbassador);
  const nonAlignedAmbassadors = nonAligned.cards.filter(entry=>catalog.get(entry.definitionId)?.startingAmbassador);
  assert.equal(nonAlignedAmbassadors.length,2);
  const nonAlignedIdentities = new Set(nonAligned.cards.map(entry=>catalog.get(entry.definitionId)!.identityKey));
  const oneSpecies = {...nonAligned,cards:[
    ...nonAligned.cards.filter(entry=>entry.definitionId!==nonAlignedAmbassadors[1].definitionId),
  ].map(entry=>entry.definitionId===nonAlignedAmbassadors[0].definitionId ? {...entry,count:1} : entry)};
  let vacancies = nonAligned.cards.reduce((total,entry)=>total+entry.count,0)
    - oneSpecies.cards.reduce((total,entry)=>total+entry.count,0);
  for (const card of known) {
    if (!vacancies) break;
    if (card.coverageByRuleset[ruleset] !== "enabled" || card.startingAmbassador ||
        nonAlignedIdentities.has(card.identityKey) || getBehavior(card.behaviorRefsByRuleset[ruleset])?.crusade) continue;
    oneSpecies.cards.push({definitionId:card.id,count:1});
    nonAlignedIdentities.add(card.identityKey);
    vacancies--;
  }
  assert.equal(vacancies,0);
  const addCard = (definitionId:string,count:number) => ({...human,cards:[...human.cards,{definitionId,count}]});
  const cases: Array<{deck:unknown; message:string}> = [
    {deck:null,message:"Choose a valid deck."},
    {deck:{...human,cards:[{...counted,count:-1}]},message:"Each deck entry needs a card and a positive whole-number count."},
    {deck:{...human,cards:[{...counted,count:0.5}]},message:"Each deck entry needs a card and a positive whole-number count."},
    {deck:minbari,message:"The deck race does not match the seat."},
    {deck:addCard("unknown-deck-card",1),message:"The deck contains an unknown card."},
    {deck:addCard(disabled.id,1),message:`${disabled.name} is not enabled for this ruleset.`},
    {deck:addCard(counted.definitionId,Number.MAX_SAFE_INTEGER),message:"The deck card count is too large."},
    {deck:{...human,cards:[]},message:`Original constructed requires at least ${initial.manifest.deckMinimum} cards.`},
    {deck:addCard(counted.definitionId,3),message:"A deck can include at most three copies of a card identity."},
    {deck:addCard(crusade.id,2),message:"A faction can include only one A Crusade setup enhancement."},
    {deck:{...human,cards:[...withoutAmbassador,{definitionId:crusade.id,count:1}]},message:"The deck needs one legal starting ambassador."},
  ];
  const ids = [...new Set([...human.cards,...minbari.cards,...nonAligned.cards,...oneSpecies.cards].map(card=>card.definitionId)
    .concat(disabled.id,crusade.id))];
  const deckCatalogOrder = ids.sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  const ask = (request:Request,value:unknown,inspect?:Exchange["inspect"]) =>
    queue.push({request,expected:ok(value),inspect});
  const checkpoint = () => {
    const snapshot = json(reference.snapshot());
    ask({op:"snapshot"},snapshot,actual=>{
      assert.equal(JSON.stringify(actual),JSON.stringify(snapshot));
    });
  };
  const open = () => ask({op:"load",snapshot:json(reference.snapshot()),eventCatalog,deckCatalogOrder},null);
  const command = (id:string,kind:string,args:Record<string,unknown>):MatchCommand=>({
    matchId:initial.matchId,commandId:id,expectedVersion:reference.state.version,kind,args,
  });
  function apply(seat:string, cmd:MatchCommand, message?:string) {
    const result=json(reference.apply(seat,cmd));
    assert.equal(result.error?.message,message);
    assert.equal(result.ok,message===undefined);
    ask({op:"apply",actor:seat,command:cmd},{status:"recorded",result});
    checkpoint();
  }

  open();
  apply("a",command("deck-before-ack","submitDeck",{deck:human}),"Acknowledge the manifest before submitting a deck.");
  apply("a",command("deck-acka","acknowledge",{}));
  apply("b",command("deck-ackb","acknowledge",{}));
  apply("c",command("deck-ackc","acknowledge",{}));
  for (const [i,{deck,message}] of cases.entries()) {
    // Confirm fixture assumptions about precedence before comparing receipts.
    assert.equal(reference.validateDeck("a",deck),message,`validation case ${i}`);
    apply("a",command(`deck-invalid-${i}`,"submitDeck",{deck}),message);
  }
  apply("c",command("deck-one-species","submitDeck",{deck:oneSpecies}),"Non-Aligned needs two species ambassadors.");
  assert.deepStrictEqual(reference.state.instances,{});
  const accepted = command("deck-valid","submitDeck",{deck:human});
  apply("a",accepted);
  apply("a",command("deck-set-preference","setPreference",{autoDeclineOptional:"on"}));
  assert.equal(reference.state.preferences.a.autoDeclineOptional,true);
  const beforeRestart = json(reference.snapshot());
  reference=load(beforeRestart);
  open();
  apply("a",accepted);
  assert.equal(reference.state.version,beforeRestart.version);
  apply("b",command("deck-second-seat","submitDeck",{deck:minbari}));
  const preserved = Object.values(reference.snapshot().instances).filter(card=>card.ownerSeat==="b");
  apply("a",command("deck-replace","submitDeck",{deck:{...human,cards:[...human.cards].reverse()}}));
  assert.deepStrictEqual(Object.values(json(reference.snapshot()).instances).filter(card=>card.ownerSeat==="b"),json(preserved));
  assert.equal(reference.state.randomState,initial.randomState);
  assert.deepStrictEqual(reference.state.randomLog,initial.randomLog);
  assert.ok(Object.keys(beforeRestart.instances).every(id=>!Object.hasOwn(reference.state.instances,id)));
  apply("c",command("deck-two-species","submitDeck",{deck:nonAligned}));
  assert.equal(reference.state.substep,"decks");
  reference.state.configFrozen = true;
  open();
  apply("a",command("deck-locked","submitDeck",{deck:human}),"Decks are locked.");
  check("resident deck validation, submit, replace and restart",queue);
}
const deckLobby = new Engine("resident-decks",manifest,[
  {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
  {seatId:"b",factionId:"minbari",race:"Minbari",displayName:"B",designations:[]},
  {seatId:"c",factionId:"non-aligned",race:"Non-Aligned",displayName:"C",designations:[]},
],7,{catalog});
compareSubmissions(json(deckLobby.snapshot()));

function compareOpenings(race: string, seed: number, options: {
  ambassador?: {
    definitionId: string;
    count?: 0 | 3 | 4;
    homeFaction?: boolean;
    result?: "unsupported" | "requires-home-faction";
    influence?: number;
    unrest?: number;
    gambler?: boolean;
    completeCatalog?: boolean;
    sinclair?: "before" | "after";
    replace?: boolean;
    play?: boolean;
    coupGate?: boolean;
  };
  privateRandom?: NonNullable<MatchState["privateRandom"]>;
  invalidRandom?: boolean;
  priorityConflict?: boolean;
  reconstructionVisibility?: boolean;
  participation?: "win" | "tie" | "opposed";
  normalDamage?: boolean;
  conflictDamage?: "normal" | "neutralized" | "attack" | "attack-wounds";
  keepDamageTargetResident?: boolean;
  forcePassAfter?: "participation" | "attack" | "damage" | "civil-war";
  warDuringConflict?: boolean;
  wartimeQueue?: "mixed" | "priority" | "reciprocal" | "shared-defender" | "reunification" | "printed-military";
  generatedWarFleet?: "single" | "opposing" | "mutual" | "fragile" | "same-controller";
  forcePassOnEntry?: "ready" | "automatic-ready" | "declaration";
  turnOne?: "all-decline" | "after-declines" | "tie" | "declaration-skip";
} = {}) {
  const {ambassador:variant,privateRandom,invalidRandom,turnOne,priorityConflict,participation,normalDamage,conflictDamage,forcePassAfter,forcePassOnEntry} = options;
  const retiredGambler = variant?.replace && variant.gambler;
  const definitions=normalDamage || conflictDamage || forcePassOnEntry || retiredGambler || options.generatedWarFleet || options.warDuringConflict
    ? new Map(catalog) : catalog;
  if (retiredGambler) {
    // Seed 101 draws this card first from the replacement deck.
    const drawn = definitions.get("fixture.event.war")!;
    definitions.set(drawn.id,{...drawn,printedMarks:{...drawn.printedMarks,doom:1}});
  }
  const attackFixture=conflictDamage==="attack" || conflictDamage==="attack-wounds";
  if (conflictDamage==="normal" || attackFixture) {
    const ambassador=definitions.get("fixture.human.ambassador")!;
    definitions.set(ambassador.id,{...ambassador,printedAbilities:{
      ...ambassador.printedAbilities,diplomacy:4,psi:conflictDamage==="attack-wounds"?5:0,
    }});
  }
  if (normalDamage) {
    // Keep the existing printed action rules and use a fixture ambassador
    // whose Psi exceeds the shared Injury event's three damage.
    const ambassador=definitions.get("fixture.human.ambassador")!;
    definitions.set(ambassador.id,{...ambassador,printedAbilities:{...ambassador.printedAbilities,intrigue:4,psi:4}});
    const conflict=definitions.get("fixture.conflict.first")!;
    const id="fixture.conflict.damaged-intrigue";
    definitions.set(id,{...conflict,id,identityKey:id});
  }
  const fillerId="fixture.human.damage-replay-filler";
  const laterFillerId=`${fillerId}-later`;
  if (normalDamage || conflictDamage || forcePassOnEntry || options.warDuringConflict) {
    const filler=definitions.get("fixture.human.officer")!;
    definitions.set(fillerId,{...filler,id:fillerId,identityKey:fillerId});
    if (conflictDamage==="attack-wounds") {
      definitions.set(laterFillerId,{...filler,id:laterFillerId,identityKey:laterFillerId});
    }
  }
  const load = (snapshot: MatchState) => loadWithCatalog(snapshot,definitions);
  const name = variant ? `${variant.definitionId} opening${variant.replace?" and replacement":variant.play?" through Ready":""}, fixture ${seed}`
    : options.wartimeQueue ? `Wartime settlement queue with ${options.wartimeQueue}`
    : options.warDuringConflict ? "Civil war during active Diplomacy through the next wartime settlement"
    : `${race} multi-seat opening with ${privateRandom ? "private RNG" : "legacy RNG"}, fixture ${seed}${priorityConflict?" with a priority conflict":""}${participation?` with participation ${participation}`:""}${normalDamage?" and normal damage":""}${conflictDamage?` with conflict damage (${conflictDamage})`:""}${forcePassAfter?` with forced passes after ${forcePassAfter}`:""}${forcePassOnEntry?` and on Action Round entry from ${forcePassOnEntry}`:""}`;
  let reference = new Engine(`resident-opening-${seed}`,manifest,[
    {seatId:"a",factionId:"first",race,displayName:"A",designations:variant?.homeFaction?["home-faction"]:[]},
    {seatId:"b",factionId:"rival",race:variant?.sinclair||turnOne==="tie"&&participation!=="opposed"?"Human":"Narn",displayName:"B",designations:[]},
    {seatId:"c",factionId:turnOne==="declaration-skip"?"minbari":"human",race:turnOne==="declaration-skip"?"Minbari":"Human",displayName:"C",designations:[]},
  ],seed,{catalog:definitions});
  if (privateRandom) reference.state.privateRandom = {...privateRandom};
  const initial = json(reference.snapshot());
  const queue: Exchange[] = [];
  const ask = (request:Request,value:unknown,inspect?:Exchange["inspect"]) =>
    queue.push({request,expected:ok(value),inspect});
  const snapshot = () => {
    const state = json(reference.snapshot());
    const recipients = ["a","b","c","spectator"];
    const views = recipients.map(recipient=>json(reference.project(recipient)));
    ask({op:"snapshot"},state,actual=>{
      // TypeScript inserts some reveal fields into preexisting undefined slots
      // on live objects. Those slots are absent when loading a JSON checkpoint.
      const normalized = (checkpoint: MatchState) => ["action","draw","ready","conflict"].includes(checkpoint.phase)
        ? {...checkpoint,conflicts:checkpoint.conflicts.map(conflict=>Object.fromEntries(Object.entries(conflict).sort(([a],[b])=>a.localeCompare(b))))}
        : checkpoint;
      assert.equal(JSON.stringify(normalized(actual as MatchState)),JSON.stringify(normalized(state)));
      const resumed = load(actual as MatchState);
      for (const [i,recipient] of recipients.entries()) {
        const view = json(resumed.project(recipient));
        assert.deepStrictEqual(view,views[i]);
        if (privateRandom) {
          const wire = JSON.stringify(view);
          assert.ok(!wire.includes('"privateRandom"') && !wire.includes('"randomLog"') && !wire.includes('"randomState"'));
          assert.ok(!wire.includes(privateRandom.key));
        }
      }
    });
  };
  const command = (id:string,kind:string,args:Record<string,unknown>):MatchCommand=>({
    matchId:reference.state.matchId,commandId:id,expectedVersion:reference.state.version,kind,args,
  });
  function apply(seat:string, cmd:MatchCommand, message?:string) {
    const result = json(reference.apply(seat,cmd));
    assert.equal(result.error?.message,message);
    assert.equal(result.ok,message===undefined);
    ask({op:"apply",actor:seat,command:cmd},{status:"recorded",result});
    snapshot();
  }
  function blocked(seat:string,cmd:MatchCommand) {
    ask({op:"apply",actor:seat,command:cmd},{status:"needs-gameplay"});
    snapshot();
  }

  const firstDeck = starterDeck(race,initial.manifest.deckMinimum);
  if (normalDamage) firstDeck.cards = firstDeck.cards.flatMap(entry=>
    entry.definitionId==="fixture.human.officer"
      ? [{definitionId:"fixture.conflict.damaged-intrigue",count:1},{...entry,count:entry.count-1}]
      : [entry]);
  if (variant) firstDeck.cards = firstDeck.cards.map(entry=>
    definitions.get(entry.definitionId)?.startingAmbassador ? {...entry,definitionId:variant.definitionId} : entry);
  if (variant?.coupGate) firstDeck.cards = firstDeck.cards.flatMap(entry=>
    entry.definitionId==="fixture.human.cruiser"
      ? [{...entry,count:entry.count-1},{definitionId:"owner:1130",count:1}] : [entry]);
  const secondDeck = starterDeck(variant?.sinclair||turnOne==="tie"&&participation!=="opposed"?"Human":"Narn",initial.manifest.deckMinimum);
  if (variant?.sinclair) secondDeck.cards = secondDeck.cards.map(entry=>
    definitions.get(entry.definitionId)?.startingAmbassador ? {...entry,definitionId:"owner:731"} : entry);
  const lastDeck = starterDeck(turnOne==="declaration-skip"?"Minbari":"Human",initial.manifest.deckMinimum);
  const printedWarCard = options.wartimeQueue==="printed-military" ? "fixture.human.wartime-printed" : undefined;
  if (printedWarCard) {
    const military = definitions.get("fixture.conflict.military")!;
    definitions.set(printedWarCard,{...military,id:printedWarCard,identityKey:printedWarCard});
    secondDeck.cards = secondDeck.cards.map(entry=>entry.definitionId==="fixture.conflict.diplomacy"
      ? {...entry,definitionId:printedWarCard}:entry);
  }
  const priorityWarCard = options.wartimeQueue==="priority" ? "fixture.human.wartime-priority" : undefined;
  if (priorityWarCard) {
    const priority = definitions.get("fixture.conflict.first")!;
    definitions.set(priorityWarCard,{...priority,id:priorityWarCard,identityKey:priorityWarCard});
    secondDeck.cards = secondDeck.cards.map(entry=>entry.definitionId==="fixture.conflict.diplomacy"
      ? {...entry,definitionId:priorityWarCard}:entry);
  }
  const diplomacyFor = (seat:string) => seat==="b"
    ? priorityWarCard??printedWarCard??"fixture.conflict.diplomacy"
    : "fixture.conflict.diplomacy";
  if (conflictDamage==="attack-wounds") {
    lastDeck.cards=lastDeck.cards.map(entry=>entry.definitionId==="fixture.event.force-war"
      ? {...entry,definitionId:laterFillerId}:entry);
  }
  if (normalDamage || conflictDamage || forcePassOnEntry || options.warDuringConflict) {
    const replacedIds=normalDamage
      ? ["fixture.aftermath.won","fixture.event.reverse-gain","fixture.event.vote"]
      : ["fixture.event.cancel","fixture.event.boost","fixture.event.end-civil-war"];
    for (const [deck,replaced] of [
      [firstDeck,replacedIds[0]],
      [secondDeck,replacedIds[1]],
      [lastDeck,options.wartimeQueue==="reunification"||printedWarCard?undefined:replacedIds[2]],
    ] as const) {
      deck.cards=deck.cards.map(entry=>entry.definitionId===replaced
        ? {...entry,definitionId:fillerId} : entry);
    }
  }
  const mutualFleetAttack = options.generatedWarFleet==="mutual";
  const fragileFleetAttack = options.generatedWarFleet==="fragile";
  const sameFleetController = options.generatedWarFleet==="same-controller";
  const twoWarFleets = mutualFleetAttack || fragileFleetAttack || sameFleetController ||
    options.generatedWarFleet==="opposing";
  const heavyFleet = "fixture.human.war-fleet-heavy";
  const escortFleet = "fixture.human.war-fleet-escort";
  if (twoWarFleets) {
    const cruiser = definitions.get("fixture.human.cruiser")!;
    definitions.set(heavyFleet,{...cruiser,id:heavyFleet,identityKey:heavyFleet,
      name:"Heavy Battle Fleet",printedAbilities:{...cruiser.printedAbilities,military:mutualFleetAttack?3:fragileFleetAttack?4:5}});
    secondDeck.cards=secondDeck.cards.map(entry=>entry.definitionId==="fixture.human.cruiser"
      ? {...entry,definitionId:heavyFleet}:entry);
  }
  if (options.generatedWarFleet) {
    // Preserve card positions in the seeded draw while isolating the generated war.
    for (const [deck, replacements] of [
      [firstDeck, ["fixture.event.cancel","fixture.event.vote"]],
      [secondDeck, ["fixture.event.boost","fixture.event.reverse-gain","fixture.event.end-civil-war"]],
      [lastDeck, ["fixture.event.end-civil-war","fixture.event.force-war"]],
    ] as const) {
      const filler = definitions.get("fixture.human.officer")!;
      deck.cards = deck.cards.map(entry=>{
        const index = replacements.findIndex(id=>id===entry.definitionId);
        if (index < 0) {
          if (!sameFleetController || ["character","fleet","conflict"].some(type=>type===definitions.get(entry.definitionId)?.primaryType)
            || (deck===firstDeck && entry.definitionId==="fixture.event.war")) {
            return entry;
          }
          const id = "fixture.human.same-fleet-filler-"+entry.definitionId;
          definitions.set(id,{...filler,id,identityKey:id});
          return {...entry,definitionId:id};
        }
        if (sameFleetController && deck===secondDeck && index===0) {
          const cruiser = definitions.get("fixture.human.cruiser")!;
          definitions.set(escortFleet,{...cruiser,id:escortFleet,identityKey:escortFleet,
            name:"Battle Fleet Escort",printedCost:2,printedAbilities:{...cruiser.printedAbilities,military:2}});
          return {...entry,definitionId:escortFleet};
        }
        const id = "fixture.human.war-fleet-filler-"+index;
        definitions.set(id,{...filler,id,identityKey:id});
        return {...entry,definitionId:id};
      });
    }
  }
  const replacement = starterDeck(race,initial.manifest.deckMinimum);
  const ids = [...new Set([...firstDeck.cards,...secondDeck.cards,...lastDeck.cards,
    ...(variant?.replace?replacement.cards:[])].map(entry=>entry.definitionId))];
  const completeCatalog = variant?.completeCatalog ?? false;
  const eventCatalog = completeCatalog ? Object.fromEntries(definitions)
    : Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  const deckCatalogOrder = Object.keys(eventCatalog).sort((a,b)=>a.localeCompare(b));
  const loadArgs = {eventCatalog,deckCatalogOrder,completeCatalog};
  const open = () => ask({op:"load",snapshot:json(reference.snapshot()),...loadArgs},null);
  open();
  apply("a",command("opening-no-deck","selectOpening",{}),"Submit a deck first.");
  apply("a",command("opening-ack-a","acknowledge",{}));
  apply("b",command("opening-ack-b","acknowledge",{}));
  apply("c",command("opening-ack-c","acknowledge",{}));
  apply("c",command("opening-deck-c","submitDeck",{deck:lastDeck}));
  apply("a",command("opening-deck-a","submitDeck",{deck:firstDeck}));
  apply("b",command("opening-deck-b","submitDeck",{deck:secondDeck}));
  const ownedBy = (seat: string) => Object.values(reference.state.instances).filter(card=>card.ownerSeat===seat);
  const owned = ownedBy("a");
  const ambassadors = owned.filter(card=>definitions.get(card.definitionId)?.startingAmbassador);
  const ambassador = ambassadors[0];
  const second = ambassadors.find(card =>
    definitions.get(card.definitionId)?.species[0]!==definitions.get(ambassador.definitionId)?.species[0]);
  const eligibleCards = (cards: typeof owned) => cards.filter(card=>{
    if (card.definitionId===fillerId || card.definitionId===laterFillerId) return false;
    const def = definitions.get(card.definitionId)!;
    const rule = getBehavior(def.behaviorRefsByRuleset[initial.manifest.rulesetId]);
    return !def.startingAmbassador && !rule?.event?.forbidOpening && rule?.character?.characterPolicy !== "sprach"
      && !rule?.contingency?.openingTypeExempt;
  });
  const distinctCards = (choices: typeof owned, count: number) => {
    const byType = new Map(choices.map(card=>[definitions.get(card.definitionId)!.primaryType,card.id]));
    const ids = [...byType.values()].slice(0,count);
    assert.equal(ids.length,count);
    return ids;
  };
  const forcedOpening = (seat: string, cards: typeof owned) => [
    "fixture.human.aide", seat!=="a"?(seat==="b"&&twoWarFleets?heavyFleet:"fixture.human.cruiser"):
      forcePassAfter==="damage"?"fixture.event.direct-damage":
        forcePassAfter==="civil-war"?"fixture.event.war":"fixture.human.cruiser",
    diplomacyFor(seat),
  ].map(definitionId=>cards.find(card=>card.definitionId===definitionId)!.id);
  const openingFor = (seat: string) => {
    const cards = ownedBy(seat);
    const ambassador = cards.find(card=>definitions.get(card.definitionId)!.startingAmbassador)!;
    const otherIds = distinctCards(eligibleCards(cards),3);
    if (turnOne==="tie" || (turnOne==="after-declines" || turnOne==="declaration-skip") && seat==="b") {
      const id = priorityConflict && seat==="c" ? "fixture.conflict.first" : diplomacyFor(seat);
      otherIds[2] = cards.find(card=>card.definitionId===id)!.id;
    } else if (turnOne==="all-decline" || variant?.play) {
      const race = reference.state.factions.find(faction=>faction.seatId===seat)!.race.toLowerCase();
      otherIds.splice(0,3,...[
        race==="human"?"fixture.human.aide":`fixture.${race}.diplomat`,
        `fixture.${race}.cruiser`,variant?.play && variant.definitionId==="owner:565" && seat==="c"
          ? "fixture.event.direct-damage" : "fixture.event.gain-one",
      ].map(definitionId=>cards.find(card=>card.definitionId===definitionId)!.id));
    }
    if (participation) otherIds[1] = cards.find(card=>card.definitionId==="fixture.event.gain-one")!.id;
    if (conflictDamage) otherIds[1] = cards.find(card=>card.definitionId==="fixture.event.direct-damage")!.id;
    if (forcePassAfter) otherIds.splice(0,3,...forcedOpening(seat,cards));
    return {ambassadorId:ambassador.id,otherIds};
  };
  const choices = eligibleCards(owned);
  const count = variant?.count ?? 3;
  const otherIds = distinctCards(choices,count);
  if (variant?.play) {
    const prefix = `fixture.${race.toLowerCase()}`;
    const ids = [`${prefix}.diplomat`,variant.coupGate?"owner:1130":`${prefix}.cruiser`,"fixture.conflict.diplomacy"];
    if (count===4) ids.push("fixture.event.gain-one");
    otherIds.splice(0,count,...ids.map(id=>choices.find(card=>card.definitionId===id)!.id));
  } else if (turnOne==="tie" || turnOne==="declaration-skip") {
    otherIds[2] = choices.find(card=>card.definitionId==="fixture.conflict.diplomacy")!.id;
  } else if (turnOne==="all-decline" && !variant?.replace) {
    otherIds[2] = choices.find(card=>card.definitionId==="fixture.event.gain-one")!.id;
  }
  if (participation) otherIds[1] = choices.find(card=>card.definitionId==="fixture.event.gain-one")!.id;
  if (conflictDamage) otherIds[1] = choices.find(card=>card.definitionId==="fixture.event.direct-damage")!.id;
  if (forcePassAfter) otherIds.splice(0,3,...forcedOpening("a",owned));
  const selection = {ambassadorId:ambassador.id,otherIds,...(second?{secondaryAmbassadorId:second.id}:{})};
  const rival = Object.values(reference.state.instances).find(card=>card.ownerSeat==="b")!;
  apply("a",command("opening-foreign","selectOpening",{...selection,ambassadorId:rival.id}),"Choose a starting ambassador from the deck.");
  apply("a",command("opening-not-ambassador","selectOpening",{...selection,ambassadorId:choices[0].id}),"That card is not this faction's starting ambassador.");
  if (variant?.result==="requires-home-faction") {
    apply("a",command("opening-home-faction-only","selectOpening",selection),"That starting ambassador requires a Home Faction.");
    check(name,queue);
    return;
  }
  if (count===0) {
    apply("a",command("opening-extra-card","selectOpening",{...selection,otherIds:[choices[0].id]}),
      "This ambassador has no other opening cards.");
  } else {
    apply("a",command("opening-too-few","selectOpening",{...selection,otherIds:otherIds.slice(1)}),
      count===4?"Choose four opening cards besides the ambassador.":"Choose three opening cards besides the ambassador.");
    apply("a",command("opening-repeat-card","selectOpening",{...selection,otherIds:otherIds.map((id,i)=>i===1?otherIds[0]:id)}),
      count===4?"Choose four different physical opening cards.":"Choose three different physical opening cards.");
    const sameType = choices.find(card=>card.id!==otherIds[0] &&
      definitions.get(card.definitionId)!.primaryType===definitions.get(reference.state.instances[otherIds[0]].definitionId)!.primaryType)!;
    assert.ok(sameType);
    apply("a",command("opening-repeat-type","selectOpening",{...selection,otherIds:otherIds.map((id,i)=>i===1?sameType.id:id)}),
      count===4?"The four opening cards need distinct primary types.":"The three opening cards need distinct primary types.");
  }
  if (race==="Non-Aligned") {
    assert.ok(second);
    apply("a",command("opening-no-species","selectOpening",{...selection,secondaryAmbassadorId:undefined}),"Choose a secondary species ambassador.");
    apply("a",command("opening-same-card","selectOpening",{...selection,secondaryAmbassadorId:ambassador.id}),
      "The secondary ambassador must be another starting ambassador.");
  }
  apply("a",command("opening-not-crusade","selectOpening",{...selection,crusadeId:choices[0].id}),
    "That card is not a Crusade setup enhancement.");

  const accepted = command("opening-accept","selectOpening",selection);
  const sinclairRejection = "Captain Sheridan treats Jeffrey Sinclair as already replaced.";
  if (invalidRandom) {
    const before = json(reference.snapshot());
    apply("a",accepted,"Invalid private random state.");
    const saved = json(reference.snapshot());
    const {receipts,...after} = saved;
    assert.ok(receipts[accepted.commandId]);
    const {receipts:priorReceipts,...original} = before;
    assert.deepStrictEqual(receipts,{...priorReceipts,[accepted.commandId]:receipts[accepted.commandId]});
    assert.deepStrictEqual(after,original);
    reference = load(saved);
    open();
    apply("a",accepted,"Invalid private random state.");
  } else if (variant?.result==="unsupported") {
    blocked("a",accepted);
    apply("b",command("opening-before-special","selectOpening",openingFor("b")));
    blocked("a",command("opening-special-after-rival","selectOpening",selection));
  } else if (variant?.replace) {
    apply("a",accepted);
    const original = json(reference.snapshot());
    const submit = command("opening-replace-special","submitDeck",{deck:replacement});
    apply("a",submit);
    assert.equal(reference.state.openingsSelected.a,false);
    assert.equal(reference.state.instances[ambassador.id],undefined);
    assert.deepStrictEqual(json(reference.state.factions[0]),original.factions[0]);
    assert.deepStrictEqual(reference.state.bannedIdentityKeys,original.bannedIdentityKeys);
    const replaced = json(reference.snapshot());
    reference = load(replaced);
    open();
    apply("a",submit);
    assert.equal(reference.state.version,replaced.version);
    if (variant.gambler) {
      const invalid = json(reference.snapshot());
      invalid.factions[0].roundGambler!.id = ownedBy("a")[0].id;
      ask({op:"load",snapshot:invalid,...loadArgs},null);
      ask({op:"apply",actor:"b",command:command("opening-corrupt-gambler","setPreference",{})},{status:"needs-gameplay"});
      ask({op:"snapshot"},invalid);
      open();
    }
    if (variant.sinclair) {
      apply("b",command("opening-sinclair-after-retirement","selectOpening",openingFor("b")),sinclairRejection);
    }
    apply("a",command("opening-reopen-special","selectOpening",openingFor("a")));
    assert.equal(reference.state.factions[0].influenceRating,original.factions[0].influenceRating);
    assert.equal(reference.state.factions[0].unrest,original.factions[0].unrest);
    assert.deepStrictEqual(reference.state.factions[0].roundGambler,original.factions[0].roundGambler);
    const reopened = json(reference.snapshot());
    reference = load(reopened);
    open();
    if (variant.sinclair) {
      apply("b",command("opening-sinclair-after-reopen","selectOpening",openingFor("b")),sinclairRejection);
      const ordinaryHuman = starterDeck("Human",initial.manifest.deckMinimum);
      apply("b",command("opening-sinclair-deck-replaced","submitDeck",{deck:ordinaryHuman}));
      assert.equal(reference.state.sinclairAssumedReplaced,true);
      assert.deepStrictEqual(reference.state.bannedIdentityKeys,original.bannedIdentityKeys);
    }
    apply("b",command("opening-after-special-b","selectOpening",openingFor("b")));
    apply("c",command("opening-after-special-c","selectOpening",openingFor("c")));
    assert.equal(reference.state.phase,"action");
    if (variant.gambler) {
      for (let i=0;reference.state.phase==="action";i++) {
        assert.ok(i<3);
        apply(reference.state.pending!.chooserSeat,command(`opening-after-special-pass-${i}`,"pass",{}));
      }
      assert.equal(reference.state.phase,"draw");
      for (let i=0;reference.state.factions[0].roundGambler!.cardsDrawn===0;i++) {
        assert.ok(i<6);
        const draw = reference.state.pending!;
        assert.ok(draw.kind==="discard" || draw.kind==="buy");
        reference = load(json(reference.snapshot()));
        open();
        apply(draw.chooserSeat,command(`opening-after-special-draw-${i}`,"submitChoice",{
          decisionId:draw.decisionId,optionIds:[draw.kind==="discard"?"none":"decline"],
        }));
      }
      assert.equal(reference.state.factions[0].roundGambler!.cardsDrawn,1);
      assert.equal(reference.state.factions[0].roundGambler!.id,ambassador.id);
      assert.equal(reference.state.factions[0].roundGambler!.marksSeen,true);
      reference = load(json(reference.snapshot()));
      open();
      const purchase = reference.state.pending!;
      assert.equal(purchase.kind,"buy");
      assert.equal(purchase.chooserSeat,"a");
      apply("a",command("opening-after-special-purchase","submitChoice",{decisionId:purchase.decisionId,optionIds:["buy"]}));
      assert.equal(reference.state.factions[0].roundGambler!.cardsDrawn,2);
      assert.equal(reference.state.factions[0].roundGambler!.marksSeen,true);
    }
    check(name,queue);
    return;
  } else if (variant?.sinclair==="before") {
    const sinclair = command("opening-sinclair-first","selectOpening",openingFor("b"));
    apply("b",sinclair);
    reference = load(json(reference.snapshot()));
    open();
    apply("b",sinclair);
    apply("a",command("opening-sheridan-too-late","selectOpening",selection),sinclairRejection);
    assert.equal(reference.state.sinclairAssumedReplaced,undefined);
    assert.deepStrictEqual(reference.state.bannedIdentityKeys,[]);
    apply("c",command("opening-after-refusal","selectOpening",openingFor("c")));
  } else if (variant?.sinclair==="after") {
    apply("a",accepted);
    const afterSheridan = json(reference.snapshot());
    const expectedBans = [...new Set([...catalog.values()].filter(def=>def.name==="Jeffrey Sinclair").map(def=>def.identityKey))];
    assert.ok(expectedBans.includes(definitions.get("owner:731")!.identityKey));
    assert.equal(afterSheridan.sinclairAssumedReplaced,true);
    assert.equal(afterSheridan.sheridanSucceededSinclair,true);
    assert.deepStrictEqual(afterSheridan.bannedIdentityKeys,expectedBans);
    reference = load(afterSheridan);
    open();
    apply("a",accepted);
    const sinclair = command("opening-sinclair-too-late","selectOpening",openingFor("b"));
    apply("b",sinclair,sinclairRejection);
    assert.equal(reference.state.instances[sinclair.args.ambassadorId as string].zone,"submitted");
    apply("c",command("opening-after-replacement","selectOpening",openingFor("c")));
    const invalidHistory = json(reference.snapshot());
    invalidHistory.bannedIdentityKeys.pop();
    ask({op:"load",snapshot:invalidHistory,...loadArgs},null);
    ask({op:"apply",actor:"b",command:command("opening-inconsistent-history","selectOpening",openingFor("b"))},{status:"needs-gameplay"});
    ask({op:"snapshot"},invalidHistory);
  } else {
    apply("a",accepted);
    assert.equal(reference.state.phase,"setup");
    assert.equal(reference.state.instances[ambassador.id].zone,"innerCircle");
    const seat = reference.state.factions[0];
    if (variant?.influence !== undefined) assert.equal(seat.influenceRating,variant.influence);
    if (variant?.unrest !== undefined) assert.equal(seat.unrest,variant.unrest);
    if (variant?.gambler) {
      assert.deepStrictEqual(seat.roundGambler,{id:ambassador.id,generation:ambassador.entryGeneration,cardsDrawn:0,marksSeen:false});
    }
    if (completeCatalog) {
      assert.equal(reference.state.sinclairAssumedReplaced,true);
      assert.equal(reference.state.sheridanSucceededSinclair,true);
      assert.ok(reference.state.bannedIdentityKeys.includes(definitions.get("owner:731")!.identityKey));
    }
    assert.equal(ownedBy("a").filter(card=>card.zone==="hand").length,count+(second?1:0));
    assert.equal(reference.state.deckOrder.a.length,owned.length-count-1-(second?1:0));
    assert.equal(reference.state.randomLog.length,reference.state.deckOrder.a.length-1);
    if (privateRandom) {
      const nonce = Buffer.alloc(8);
      nonce.writeBigUInt64BE(BigInt(privateRandom.counter));
      const firstWord = createHmac("sha256",Buffer.from(privateRandom.key,"hex"))
        .update("b5/game-random/v1\0").update(nonce).digest().readUInt32BE();
      assert.equal(reference.state.randomLog[0],`shuffle:a:${firstWord}`);
      assert.equal(reference.state.privateRandom!.counter,privateRandom.counter+reference.state.randomLog.length);
    }
    assert.deepStrictEqual(reference.project("spectator").hand,[]);
    const saved = json(reference.snapshot());
    reference = load(saved);
    open();
    apply("a",accepted);
    assert.equal(reference.state.version,saved.version);
    apply("a",command("opening-repeat-seat","selectOpening",selection),"Choose a starting ambassador from the deck.");
    const middleSelection = openingFor("b");
    apply("b",command("opening-middle-foreign","selectOpening",{...middleSelection,otherIds:[ambassador.id,...middleSelection.otherIds.slice(1)]}),
      "Opening cards must come from the remaining deck.");
    const middle = command("opening-middle","selectOpening",middleSelection);
    apply("b",middle);
    assert.equal(reference.state.turn,0);
    assert.deepStrictEqual(reference.state.deckOrder.a,saved.deckOrder.a);
    assert.equal(reference.state.instances[middleSelection.ambassadorId].zone,"innerCircle");
    assert.equal(reference.state.randomLog.length,saved.randomLog.length+reference.state.deckOrder.b.length-1);
    if (privateRandom) {
      assert.equal(reference.state.privateRandom!.counter,privateRandom.counter+reference.state.randomLog.length);
    }
    const twoOpened = json(reference.snapshot());
    reference = load(twoOpened);
    open();
    apply("b",middle);
    assert.equal(reference.state.version,twoOpened.version);
    apply("c",command("opening-final-invalid","selectOpening",{}),"Choose a starting ambassador from the deck.");
    const finalOpening = command("opening-final","selectOpening",openingFor("c"));
    const ready = json(reference.snapshot());
    const completeReference = load(ready);
    assert.equal(completeReference.apply("c",finalOpening).ok,true);
    assert.equal(completeReference.state.turn,1);
    if (turnOne) assert.equal(completeReference.state.pending?.kind,turnOne==="all-decline"?"action":"declare");
    if (variant?.play) {
      apply("c",finalOpening);
      const started = json(reference.snapshot());
      reference = load(started);
      open();
      const choose = (id:string, option:string) => {
        const pending = reference.state.pending!;
        assert.ok(pending.options.some(entry=>entry.id===option));
        const cmd = command(id,"submitChoice",{decisionId:pending.decisionId,optionIds:[option]});
        apply(pending.chooserSeat,cmd);
        return cmd;
      };
      assert.equal(reference.state.pending?.chooserSeat,"a");
      const conflictCard = otherIds[2];
      choose("ambassador-declares",`declare:${conflictCard}`);
      for (let i=0;reference.state.pending!.chooserSeat!=="a";i++) {
        assert.ok(i<3);
        assert.equal(reference.state.pending!.kind,"action");
        choose(`ambassador-peer-pass-${i}`,"pass");
      }
      const conflict = reference.state.conflicts[0];
      assert.equal(conflict.status,"initiated");
      const viewMarks = () => reference.project("spectator").cards.find(
        card=>card.definitionId===ambassador.definitionId,
      )?.marks;
      const printedMarks = definitions.get(ambassador.definitionId)!.printedMarks;
      assert.deepStrictEqual(viewMarks(),printedMarks);
      assert.deepStrictEqual(reference.state.instances[ambassador.id].marks,{});
      if (variant.coupGate) {
        const coup = otherIds[1];
        assert.equal(reference.state.factions[0].unrest,2);
        assert.ok(reference.state.pending!.options.every(option=>option.id!==`sponsor:${coup}`));
        const pending = reference.state.pending!;
        apply("a",command("ambassador-coup-blocked","submitChoice",{
          decisionId:pending.decisionId,optionIds:[`sponsor:${coup}`],
        }),"That is not a legal choice.");
        assert.equal(reference.state.instances[coup].zone,"hand");
      }
      const support = `support:${ambassador.id}:${conflict.id}`;
      const strength = definitions.get(ambassador.definitionId)!.printedAbilities.diplomacy;
      const option = reference.state.pending!.options.find(entry=>entry.id===support);
      assert.ok(option && "participationStrength" in option);
      assert.equal(option.participationStrength,strength);
      const submitted = choose("ambassador-supports",support);
      assert.equal(reference.state.instances[ambassador.id].rotated,true);
      assert.equal(reference.state.conflicts[0].commitments[0].instanceId,ambassador.id);
      const committed = json(reference.snapshot());
      reference = load(committed);
      open();
      apply("a",submitted);
      assert.equal(reference.state.version,committed.version);
      if (variant.definitionId==="owner:565") {
        assert.equal(reference.state.pending?.chooserSeat,"c");
        const injury = ownedBy("c").find(card=>card.zone==="hand" && card.definitionId==="fixture.event.direct-damage")!;
        choose("ambassador-opponent-plays-injury",`play:${injury.id}`);
        assert.equal(reference.state.pending?.kind,"target");
        reference = load(json(reference.snapshot()));
        open();
        choose("ambassador-takes-injury",ambassador.id);
        assert.equal(reference.state.instances[ambassador.id].normalDamage,3);
        assert.equal(reference.state.instances[ambassador.id].neutralized,false);
        for (let i=0;reference.state.phase==="action";i++) {
          assert.ok(i<3);
          choose(`ambassador-injury-pass-${i}`,"pass");
        }
        assert.equal(reference.state.phase,"draw");
        assert.equal(reference.state.conflicts[0].support,1);
        reference = load(committed);
        open();
      }
      for (let i=0;reference.state.phase==="action";i++) {
        assert.ok(i<3);
        choose(`ambassador-pass-${i}`,"pass");
      }
      assert.equal(reference.state.phase,"draw");
      assert.equal(reference.state.conflicts[0].support,strength);
      assert.equal(reference.state.conflicts[0].won,true);
      assert.deepStrictEqual(reference.state.conflicts[0].markedParticipantsAtResolution,[
        {seatId:"a",role:"support",destiny:printedMarks.destiny??0,doom:printedMarks.doom??0},
      ]);
      for (let i=0;reference.state.phase==="draw";i++) {
        assert.ok(i<6);
        const draw = reference.state.pending!;
        assert.ok(draw.kind==="buy" || draw.kind==="discard");
        choose(`ambassador-draw-${i}`,draw.kind==="buy"?"decline":"none");
      }
      assert.equal(reference.state.turn,2);
      assert.equal(reference.state.instances[ambassador.id].rotated,false);
      assert.deepStrictEqual(viewMarks(),printedMarks);
      reference = load(json(reference.snapshot()));
      open();
      for (let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
        assert.ok(i<5);
        const next = reference.state.pending!;
        choose(`ambassador-next-turn-${i}`,next.kind==="declare"?"decline":"pass");
      }
      const rating = reference.state.factions[0].influenceRating;
      choose("ambassador-next-turn-build",`build:${ambassador.id}`);
      assert.equal(reference.state.factions[0].influenceRating,rating+1);
      assert.equal(reference.state.instances[ambassador.id].rotated,true);
      check(name,queue);
      return;
    }
    if (turnOne==="tie" && ready.privateRandom) {
      const nearExhaustion = json(ready);
      // Allow the final deck shuffle plus exactly one initiative draw.
      nearExhaustion.privateRandom!.counter = Number.MAX_SAFE_INTEGER - completeReference.state.deckOrder.c.length;
      reference = load(nearExhaustion);
      open();
      apply("c",command("turn-one-rng-exhausted","selectOpening",finalOpening.args),"Invalid private random state.");
      assert.equal(reference.state.turn,0);
      assert.deepStrictEqual(reference.state.randomLog,nearExhaustion.randomLog);
      assert.deepStrictEqual(reference.state.privateRandom,nearExhaustion.privateRandom);
      reference = load(ready);
      open();
    }
    if (completeReference.state.pending?.kind==="declare") {
      apply("c",finalOpening);
      const started = json(reference.snapshot());
      assert.equal(started.configFrozen,true);
      assert.equal(started.phase,"conflict");
      if (turnOne==="after-declines") {
        assert.equal(started.pending!.chooserSeat,"b");
        assert.equal(started.cursor,2);
        assert.deepStrictEqual(started.factions.filter(seat=>seat.conflictDeclared).map(seat=>seat.seatId),["a","c"]);
      }
      if (turnOne==="tie") {
        const draws = started.randomLog.slice(-3).map((entry,index)=>{
          const seatId = started.factions[index].seatId;
          assert.ok(entry.startsWith(`initiative:${seatId}:`));
          return {seatId,word:Number(entry.split(":")[2])};
        });
        assert.deepStrictEqual(started.initiative,draws.sort((a,b)=>a.word-b.word).map(entry=>entry.seatId));
        assert.equal(started.cursor,0);
      }
      reference = load(started);
      open();
      apply("c",finalOpening);
      assert.equal(reference.state.version,started.version);
      ask({op:"decision-stamp"},{version:started.version,decisionId:started.pending!.decisionId});
      if (turnOne==="tie" || turnOne==="declaration-skip") {
        const first = reference.state.pending!;
        const conflict = first.options.find(option=>option.id.startsWith("declare:"))!.id;
        const source = conflict.slice("declare:".length);
        const answer = (id:string, optionIds:string[], decisionId = first.decisionId) =>
          command(id,"submitChoice",{decisionId,optionIds});
        if (forcePassAfter==="civil-war") {
          const order = started.initiative;
          for (const seat of order) {
            const declaration = options.warDuringConflict && seat===first.chooserSeat?conflict:"decline";
            apply(seat,answer(`forced-war-decline-${seat}`,[declaration],reference.state.pending!.decisionId));
          }
          const opponent = order[(order.indexOf("a")+1)%order.length];
          let built = false;
          for (let i=0;i<order.length*2;i++) {
            const action = reference.state.pending!;
            if (built && action.chooserSeat==="a") break;
            const option: "build" | "pass" = !built && action.chooserSeat===opponent?"build":"pass";
            built ||= option==="build";
            apply(action.chooserSeat,answer(`forced-war-setup-${i}`,[option],action.decisionId));
          }
          const action = reference.state.pending!;
          assert.ok(built);
          assert.equal(action.chooserSeat,"a");
          const event = action.options.find(option=>option.id.startsWith("play:"))!;
          apply("a",answer("forced-war-open",[event.id],action.decisionId));
          const pending = reference.state.pending!;
          const target = reference.state.factions.find(seat=>seat.seatId===opponent)!.ambassadorInstanceId!;
          const trigger = answer("forced-war-target",[target],pending.decisionId);
          reference = load(json(reference.snapshot()));
          open();
          const beforeWar = reference.snapshot();
          const start = reference.state.events.length;
          apply("a",trigger);
          const events = reference.state.events.slice(start);
          assert.deepStrictEqual(reference.state.civilWarRaces,["Human"]);
          assert.equal(reference.state.relations.length,3);
          assert.equal(events.at(-2)?.summary,"A determined choice was resolved automatically.");
          assert.equal(events.at(-2)?.seatId,opponent);
          assert.equal(events.at(-1)?.data?.commandActorSeatId,"a");
          assert.equal(reference.state.pending!.kind,"action");
          assert.notEqual(reference.state.pending!.chooserSeat,opponent);
          const after = json(reference.snapshot());
          reference = load(after);
          open();
          apply("a",trigger);
          assert.deepStrictEqual(json(reference.snapshot()),after);
          if (options.warDuringConflict) {
            const ordinary=beforeWar.conflicts.at(-1)!;
            assert.equal(ordinary.type,"diplomacy");
            assert.equal(ordinary.status,"initiated");
            assert.deepEqual(after.conflicts,beforeWar.conflicts);
            assert.deepEqual(after.eventPlays.at(-1)?.conflictIds,[ordinary.id]);
            assert.deepEqual(after.paymentReceipts,beforeWar.paymentReceipts);
            assert.ok(after.factions.every(faction=>faction.unrest===2));
            const choose = (tag:string, option?:string) => {
              const pending = reference.snapshot().pending!;
              const choice=option ?? (pending.kind==="action"?"pass":pending.kind==="discard"?"none":"decline");
              assert.ok(pending.options.some(entry=>entry.id===choice),JSON.stringify({tag,choice,pending}));
              const cmd=answer(tag,[choice],pending.decisionId);
              apply(pending.chooserSeat,cmd);
              return cmd;
            };
            const support=after.pending!.options.find(option=>option.id.startsWith("support:"));
            assert.ok(support);
            choose("active-war-support-diplomacy",support.id);
            for (let step=0;reference.snapshot().phase==="action";step++) {
              assert.ok(step<6);
              choose("active-war-diplomacy-pass-"+step);
            }
            const settled=json(reference.snapshot());
            const diplomacy=settled.conflicts.at(-1)!;
            assert.equal(diplomacy.status,"resolved");
            assert.ok(diplomacy.support>0);
            assert.equal(diplomacy.won,true);
            reference=load(settled);
            open();
            for (let step=0;reference.snapshot().turn===1;step++) {
              assert.ok(step<8);
              choose("active-war-diplomacy-draw-"+step);
            }
            assert.equal(reference.snapshot().turn,2);
            assert.deepEqual(reference.snapshot().conflicts.at(-1),diplomacy);
            const declaring=json(reference.snapshot());
            reference=load(declaring);
            open();
            const declare=choose("active-war-next-declaration","declare-war");
            const targeting=json(reference.snapshot());
            const target=targeting.pending!.options.find(option=>option.id.startsWith("war-seat:"));
            assert.ok(target);
            reference=load(targeting);
            open();
            apply(declaring.pending!.chooserSeat,declare);
            assert.deepEqual(reference.snapshot(),targeting);
            choose("active-war-next-target",target.id);
            const queue=options.wartimeQueue;
            for (let step=0;reference.snapshot().phase==="conflict";step++) {
              assert.ok(step<4);
              const pending=reference.snapshot().pending!;
              let option:string|undefined;
              if (pending.resume.flow==="war-target" && queue==="printed-military") {
                assert.deepEqual(pending.options.map(choice=>choice.id),["war-seat:a","war-seat:c"]);
                assert.equal(pending.resume.conflictPartial.war,false);
                reference=load(json(reference.snapshot()));
                open();
                option="war-seat:c";
              } else if (pending.resume.flow==="war-target") {
                option=queue==="shared-defender"?target.id:"war-seat:a";
              } else if ((queue==="reciprocal" && pending.chooserSeat==="b")
                || (queue==="shared-defender" && pending.chooserSeat==="c")) {
                option="declare-war";
              } else if (pending.chooserSeat==="b" && (queue==="mixed" || queue==="priority" || queue==="reunification" || queue==="printed-military")) {
                option=pending.options.find(option=>option.id.startsWith("declare:"))?.id;
                assert.ok(option);
              }
              choose("active-war-next-declaration-"+step,option);
            }
            const active=json(reference.snapshot()).conflicts.filter(conflict=>conflict.status==="initiated");
            assert.equal(active.length,queue?2:1);
            assert.equal(active[0].origin,"war");
            if (queue==="printed-military") {
              assert.equal(active[1].type,"military");
              assert.equal(active[1].war,false);
              assert.equal(active[1].targetFactionSeat,"c");
            }
            let settle: { actor:string; command:MatchCommand }|undefined;
            let reunified = false;
            for (let step=0;reference.snapshot().phase==="action";step++) {
              assert.ok(step<8);
              const actor=reference.snapshot().pending!.chooserSeat;
              if ((queue==="reunification" || queue==="printed-military") && actor==="c" && !reunified) {
                const reunification=ownedBy(actor).find(card=>card.zone==="hand"
                  && card.definitionId==="fixture.event.end-civil-war");
                assert.ok(reunification);
                const command=choose("active-war-reunify","play:"+reunification.id);
                const peace=json(reference.snapshot());
                assert.deepEqual(peace.relations,[]);
                assert.deepEqual(peace.civilWarRaces,[]);
                assert.ok(peace.factions.every(seat=>seat.unrest===1));
                assert.deepEqual(peace.conflicts.filter(conflict=>conflict.status==="initiated"),active);
                assert.deepEqual(peace.eventPlays.at(-1)?.conflictIds,active.map(conflict=>conflict.id));
                reference=load(peace);
                open();
                apply(actor,command);
                assert.deepEqual(reference.snapshot(),peace);
                reunified=true;
                continue;
              }
              const command=choose("active-war-military-pass-"+step);
              settle={actor,command};
            }
            const next=json(reference.snapshot());
            const resolved=next.conflicts.filter(conflict=>conflict.resolvedTurn===2);
            assert.equal(resolved.length,active.length);
            const expectedOrder=queue==="priority"?[active[1].id,active[0].id]:active.map(conflict=>conflict.id);
            assert.deepEqual(next.resolutionQueue,expectedOrder);
            assert.deepEqual(next.conflicts[0],diplomacy);
            if (queue==="reunification" || queue==="printed-military") {
              assert.ok(reunified);
              assert.deepEqual(next.eventPlays.at(-2),after.eventPlays.at(-1));
              assert.deepEqual(next.relations,[]);
              assert.equal(next.tensions["Human->Human"],3);
              assert.equal(next.changeLog.at(-1)?.tensionKey,"Human->Human");
            } else {
              assert.deepEqual(next.eventPlays.at(-1),after.eventPlays.at(-1));
              assert.deepEqual(next.relations,after.relations);
            }
            const rewards=next.operations.filter(op=>op.kind==="gainInfluence"&&op.effectTurn===2);
            const expectedRewards=queue==="reciprocal"?active.map(conflict=>conflict.id):[active[0].id];
            assert.deepEqual(rewards.map(op=>op.conflictId),expectedRewards);
            if (queue==="shared-defender") {
              assert.equal(resolved[1].targetFactionSeat,resolved[0].targetFactionSeat);
              assert.equal(resolved[1].won,true);
              assert.equal(next.factions.find(seat=>seat.seatId===resolved[1].targetFactionSeat)?.influenceRating,3);
            }
            reference=load(next);
            open();
            assert.ok(settle);
            apply(settle.actor,settle.command);
            assert.deepEqual(reference.snapshot(),next);
            if (queue) {
              for (let step=0;reference.snapshot().turn===2;step++) {
                assert.ok(step<8);
                choose("active-war-after-military-"+step);
              }
              const third=json(reference.snapshot());
              assert.equal(third.turn,3);
              reference=load(third);
              open();
              if (queue==="reunification" || queue==="printed-military") {
                assert.equal(third.warObservedTurn,2);
                assert.ok(!third.pending?.options.some(option=>option.id==="declare-war"));
                choose("active-war-third-turn-declaration");
              } else choose("active-war-third-turn-declaration","declare-war");
            } else choose("active-war-after-military");
          }
          if (options.generatedWarFleet) {
            const choose = (tag:string, option?:string) => {
              const pending = reference.snapshot().pending!;
              const choice = option ?? (pending.kind==="action"?"pass":pending.kind==="discard"?"none":"decline");
              assert.ok(pending.options.some(entry=>entry.id===choice),JSON.stringify({tag,choice,pending}));
              const cmd = answer(tag,[choice],pending.decisionId);
              apply(pending.chooserSeat,cmd);
              return cmd;
            };
            const nextTurn = (turn:number) => {
              for (let i=0;reference.snapshot().turn===turn;i++) {
                assert.ok(i<12);
                choose("generated-war-advance-"+turn+"-"+i);
              }
              assert.equal(reference.snapshot().turn,turn+1);
            };
            const fleetAction = (turn:number, seat=opponent, label="") => {
              for (let i=0;reference.snapshot().pending?.kind!=="action" || reference.snapshot().pending?.chooserSeat!==seat;i++) {
                assert.ok(i<8);
                choose("generated-war-fleet-action-"+turn+"-"+label+i);
              }
              assert.equal(reference.snapshot().turn,turn);
            };
            nextTurn(1);
            fleetAction(2);
            const ship=ownedBy(opponent).find(card=>card.zone==="hand" && card.definitionId==="fixture.human.cruiser")!;
            assert.ok(ship);
            choose("generated-war-sponsor-fleet","sponsor:"+ship.id);
            const heavy = ownedBy("b").find(card=>card.zone==="hand" && card.definitionId===heavyFleet);
            const heavyLeader = reference.snapshot().factions.find(seat=>seat.seatId==="b")!.ambassadorInstanceId!;
            if (twoWarFleets) {
              assert.notEqual(opponent,"b");
              assert.ok(heavy);
              fleetAction(2,"b","heavy-");
              choose("opposing-war-sponsor-heavy","sponsor:"+heavy.id);
            }
            nextTurn(2);
            fleetAction(3);
            choose("generated-war-lead-fleet","lead:"+target+":"+ship.id);
            const escort = ownedBy("b").find(card=>card.zone==="hand" && card.definitionId===escortFleet);
            if (sameFleetController) {
              assert.ok(escort);
              assert.ok(heavy);
              fleetAction(3,"b","escort-");
              choose("same-controller-sponsor-escort","sponsor:"+escort.id);
              nextTurn(3);
              choose("same-controller-sustain-first","sustain:"+target);
              fleetAction(4,"b","lead-heavy-");
              choose("same-controller-lead-heavy","lead:"+heavyLeader+":"+heavy.id);
              nextTurn(4);
            } else {
              if (heavy) {
                fleetAction(3,"b","heavy-");
                choose("opposing-war-lead-heavy","lead:"+heavyLeader+":"+heavy.id);
              }
              nextTurn(3);
            }
            const warTurn = sameFleetController ? 5 : 4;
            assert.equal(reference.snapshot().pending?.kind,"sustain");
            reference=load(json(reference.snapshot()));
            open();
            if (heavy) {
              const leaders = new Map([["b",heavyLeader],[opponent,target]]);
              for(let i=0;i<2;i++){
                const decision = reference.snapshot().pending!;
                assert.equal(decision.kind,"sustain");
                choose("opposing-war-sustain-"+i,"sustain:"+leaders.get(decision.chooserSeat));
                reference=load(json(reference.snapshot()));
                open();
              }
              for(let i=0;reference.snapshot().pending?.chooserSeat!=="b";i++){
                assert.ok(i<2);
                choose("opposing-war-declare-advance-"+i);
              }
              choose("opposing-war-declare","declare-war");
              reference=load(json(reference.snapshot()));
              open();
              choose("opposing-war-target","war-seat:"+opponent);
              fleetAction(warTurn,"b","attacker-");
              const uncommitted=json(reference.snapshot());
              const conflict=uncommitted.conflicts.at(-1)!;
              const tensionKey=uncommitted.factions.find(seat=>seat.seatId===opponent)!.factionId+"->"+
                uncommitted.factions.find(seat=>seat.seatId==="b")!.factionId;
              const ratings=uncommitted.factions.map(seat=>seat.influenceRating);
              choose("opposing-war-support","support:"+heavy.id+":"+conflict.id);
              fleetAction(warTurn,opponent,"defender-");
              const attack = reference.snapshot().pending!.options.find(entry=>entry.id==="attack:"+ship.id+":"+heavy.id+":"+conflict.id);
              assert.deepEqual(attack,{id:"attack:"+ship.id+":"+heavy.id+":"+conflict.id,label:"Attack Heavy Battle Fleet with Battle Fleet."});
              assert.ok(!reference.snapshot().pending!.options.some(entry=>entry.id==="attack:"+ship.id+":"+heavyLeader+":"+conflict.id));
              const canCommit = json(reference.snapshot());
              if (sameFleetController) {
                assert.ok(escort);
                choose("same-controller-defender-pass","pass");
                fleetAction(warTurn,"b","commit-escort-");
                const supportEscort="support:"+escort.id+":"+conflict.id;
                assert.ok(reference.snapshot().pending?.options.some(option=>option.id===supportEscort));
                const commit=choose("same-controller-escort-support",supportEscort);
                const joined=json(reference.snapshot());
                assert.deepEqual(joined.conflicts.at(-1)?.commitments.map(entry=>[entry.role,entry.instanceId]),[
                  ["support",heavy.id],["leader",heavyLeader],["support",escort.id],
                ]);
                reference=load(joined);
                open();
                apply("b",commit);
                assert.deepEqual(json(reference.snapshot()),joined);
                fleetAction(warTurn,opponent,"attack-two-");
                const attackEscort="attack:"+ship.id+":"+escort.id+":"+conflict.id;
                const attacks=reference.snapshot().pending!.options.filter(option=>option.id.startsWith("attack:"));
                assert.deepEqual(attacks.map(option=>option.id).sort(),[attack!.id,attackEscort].sort());
                const strikeCheckpoint=json(reference.snapshot());
                choose("same-controller-oppose","oppose:"+ship.id+":"+conflict.id);
                for(let i=0;reference.snapshot().phase==="action";i++){
                  assert.ok(i<4);
                  choose("same-controller-pass-"+i);
                }
                const settled=json(reference.snapshot());
                const outcome=settled.conflicts.at(-1)!;
                assert.equal(outcome.supportingParticipantCount,3);
                assert.deepEqual(outcome.resolvedSupportBySeat,{b:8});
                assert.deepEqual(outcome.resolvedOppositionBySeat,{[opponent]:4});
                assert.equal(outcome.won,true);
                assert.equal(outcome.contested,true);
                reference=load(settled);
                open();
                nextTurn(warTurn);
                for(let i=0;i<2;i++){
                  assert.equal(reference.snapshot().pending?.kind,"sustain");
                  choose("same-controller-release-"+i,"sustain:none");
                  reference=load(json(reference.snapshot()));
                  open();
                }
                assert.deepEqual(reference.snapshot().conflicts.at(-1),outcome);
                assert.equal(reference.snapshot().instances[heavy.id].rotated,false);
                assert.equal(reference.snapshot().instances[escort.id].rotated,false);
                choose("same-controller-next-declaration");
                fleetAction(warTurn+1,"b","reassign-escort-");
                choose("same-controller-lead-escort","lead:"+heavyLeader+":"+escort.id);
                fleetAction(warTurn+1,opponent,"lead-again-");
                choose("same-controller-renew-opposing-lead","lead:"+target+":"+ship.id);
                nextTurn(warTurn+1);
                for(let i=0;i<2;i++){
                  const pending=reference.snapshot().pending!;
                  assert.equal(pending.kind,"sustain");
                  choose("same-controller-renew-sustain-"+i,"sustain:"+leaders.get(pending.chooserSeat));
                }
                for(let i=0;reference.snapshot().pending?.chooserSeat!=="b";i++){
                  assert.ok(i<2);
                  choose("same-controller-second-declare-advance-"+i);
                }
                choose("same-controller-second-war","declare-war");
                reference=load(json(reference.snapshot()));
                open();
                choose("same-controller-second-war-target","war-seat:"+opponent);
                const secondWar=reference.snapshot().conflicts.at(-1)!;
                fleetAction(warTurn+2,"b","unled-heavy-");
                const heavySupport="support:"+heavy.id+":"+secondWar.id;
                const heavyQuote=reference.snapshot().pending?.options.find(option=>option.id===heavySupport);
                assert.ok(heavyQuote && "participationStrength" in heavyQuote);
                assert.equal(heavyQuote.participationStrength,5);
                choose("same-controller-unled-heavy-support",heavySupport);
                fleetAction(warTurn+2,opponent,"opposition-");
                choose("same-controller-renew-oppose","oppose:"+ship.id+":"+secondWar.id);
                fleetAction(warTurn+2,"b","led-escort-");
                const ledEscort="support:"+escort.id+":"+secondWar.id;
                const escortQuote=reference.snapshot().pending?.options.find(option=>option.id===ledEscort);
                assert.ok(escortQuote && "participationStrength" in escortQuote);
                assert.equal(escortQuote.participationStrength,3);
                choose("same-controller-led-escort-support",ledEscort);
                for(let i=0;reference.snapshot().phase==="action";i++){
                  assert.ok(i<4);
                  choose("same-controller-second-war-pass-"+i);
                }
                const secondOutcome=json(reference.snapshot().conflicts.at(-1)!);
                assert.deepEqual(secondOutcome.resolvedSupportBySeat,{b:8});
                assert.equal(secondOutcome.supportingParticipantCount,3);
                nextTurn(warTurn+2);
                for(let i=0;i<2;i++){
                  assert.equal(reference.snapshot().pending?.kind,"sustain");
                  choose("same-controller-second-release-"+i,"sustain:none");
                }
                reference=load(json(reference.snapshot()));
                open();
                assert.deepEqual(reference.snapshot().conflicts.at(-1),secondOutcome);
                choose("same-controller-second-next-declaration");

                for (const [targetFleet, score, damage, lost] of [
                  [escort,6,2,escort],
                  [heavy,4,6,ship],
                ] as const) {
                  const tag="same-controller-strike-"+targetFleet.id;
                  reference=load(strikeCheckpoint);
                  open();
                  const strike=choose(tag,"attack:"+ship.id+":"+targetFleet.id+":"+conflict.id);
                  const struck=json(reference.snapshot());
                  assert.equal(struck.instances[ship.id].normalDamageTaken?.amount,damage);
                  assert.equal(struck.instances[lost.id].neutralized,true);
                  assert.equal(struck.attackHistory?.at(-1)?.targetId,targetFleet.id);
                  reference=load(struck);
                  open();
                  apply(opponent,strike);
                  for(let i=0;reference.snapshot().phase==="action";i++){
                    assert.ok(i<4);
                    choose(tag+"-pass-"+i);
                  }
                  const settledAttack=json(reference.snapshot());
                  assert.equal(settledAttack.instances[lost.id].zone,"discard");
                  assert.equal(settledAttack.conflicts.at(-1)?.supportingParticipantCount,3);
                  assert.deepEqual(settledAttack.conflicts.at(-1)?.resolvedSupportBySeat,{b:score});
                  assert.deepEqual(settledAttack.conflicts.at(-1)?.resolvedOppositionBySeat,{[opponent]:0});
                  reference=load(settledAttack);
                  open();
                  choose(tag+"-draw");
                }
                check("two fleets under the same controller in a generated war",queue);
                return;
              }
              for (const role of mutualFleetAttack||fragileFleetAttack?[]:["oppose","support"] as const) {
                reference=load(canCommit);
                open();
                const tag = "opposing-war-defender-"+role;
                const contested = role==="oppose";
                const committed=choose(tag,role+":"+ship.id+":"+conflict.id);
                const joined=json(reference.snapshot());
                assert.deepEqual(joined.conflicts.at(-1)?.commitments.map(entry=>[entry.role,entry.instanceId]),[
                  ["support",heavy.id],["leader",heavyLeader],[role,ship.id],["leader",target],
                ]);
                reference=load(joined);
                open();
                apply(opponent,committed);
                assert.deepStrictEqual(json(reference.snapshot()),joined);
                for(let i=0;reference.snapshot().phase==="action";i++){
                  assert.ok(i<3);
                  choose(tag+"-pass-"+i);
                }
                const settled=json(reference.snapshot());
                const outcome=settled.conflicts.at(-1)!;
                assert.equal(settled.phase,"draw");
                assert.equal(outcome.won,true);
                assert.equal(outcome.contested,contested);
                assert.equal(outcome.support,contested?6:10);
                assert.equal(outcome.opposition,contested?4:0);
                assert.equal(outcome.supportingParticipantCount,contested?2:4);
                assert.deepEqual(outcome.resolvedSupportBySeat,contested?{b:6}:{b:6,[opponent]:4});
                assert.deepEqual(outcome.resolvedOppositionBySeat,contested?{[opponent]:4}:{});
                const expectedRatings=uncommitted.factions.map((seat,index)=>ratings[index]+
                  (contested?0:seat.seatId==="b"?1:seat.seatId===opponent?-1:0));
                assert.deepEqual(settled.factions.map(seat=>seat.influenceRating),expectedRatings);
                assert.equal(settled.factions.find(seat=>seat.seatId===opponent)?.lastTargetOfWonWarTurn,4);
                assert.equal(settled.tensions[tensionKey],(uncommitted.tensions[tensionKey]??2)+1);
                const rewards=settled.operations.filter(operation=>operation.conflictId===outcome.id);
                assert.deepEqual(rewards.map(operation=>[operation.kind,operation.amount]),contested?[]:[["gainInfluence",1]]);
                reference=load(settled);
                open();
                for(let i=0;reference.snapshot().turn===4;i++){
                  assert.ok(i<7);
                  choose(tag+"-draw-"+i);
                }
                for(let i=0;i<2;i++){
                  assert.equal(reference.snapshot().pending?.kind,"sustain");
                  choose(tag+"-release-"+i,"sustain:none");
                  reference=load(json(reference.snapshot()));
                  open();
                }
                assert.deepStrictEqual(reference.snapshot().conflicts.at(-1),outcome);
                assert.equal(reference.snapshot().instances[ship.id].rotated,false);
                assert.equal(reference.snapshot().instances[heavy.id].rotated,false);
                choose(tag+"-next-declaration");
              }
              reference=load(canCommit);
              open();
              const strike=choose("opposing-war-fleet-strike",attack!.id);
              const struck=json(reference.snapshot());
              assert.equal(struck.instances[heavy.id].normalDamage,mutualFleetAttack?0:4);
              assert.equal(struck.instances[heavy.id].neutralized,mutualFleetAttack);
              assert.equal(struck.instances[heavyLeader].neutralized,mutualFleetAttack);
              assert.equal(struck.instances[ship.id].severeDamage,mutualFleetAttack?0:fragileFleetAttack?1:2);
              assert.equal(struck.instances[ship.id].neutralized,true);
              assert.equal(struck.instances[target].neutralized,true);
              assert.deepEqual(struck.neutralizationHistory?.map(entry=>[entry.id,entry.generation]),[
                ...(mutualFleetAttack?[[heavy.id,2],[heavyLeader,1]]:[]),
                [ship.id,2],[target,1],
              ]);
              const combat = struck.attackHistory?.at(-1);
              assert.equal(combat?.damage,4);
              assert.equal(combat?.targetMilitary,mutualFleetAttack?4:fragileFleetAttack?5:6);
              assert.equal(combat?.neutralized,mutualFleetAttack);
              if (mutualFleetAttack) {
                assert.deepEqual(combat?.neutralizedTargets,[{id:heavy.id,generation:2,seatId:"b",type:"fleet"}]);
                assert.deepEqual(struck.agendaVictoryLosses?.at(-1),{id:heavy.id,generation:2,seat:"b",turn:4,military:3});
              }
              assert.deepEqual(struck.conflicts.at(-1)?.commitments.map(entry=>[entry.role,entry.instanceId]),[
                ["support",heavy.id],["leader",heavyLeader],["attack",ship.id],["leader",target],
              ]);
              reference=load(struck);
              open();
              apply(opponent,strike);
              assert.deepStrictEqual(json(reference.snapshot()),struck);
              for(let i=0;reference.snapshot().phase==="action";i++){
                assert.ok(i<3);
                choose("opposing-war-strike-pass-"+i);
              }
              const casualties=json(reference.snapshot());
              assert.equal(casualties.phase,"draw");
              assert.equal(casualties.instances[ship.id].zone,"discard");
              assert.equal(casualties.instances[ship.id].entryGeneration,3);
              assert.equal(casualties.discardOrder?.[opponent]?.[0],ship.id);
              assert.equal(casualties.instances[heavy.id].zone,mutualFleetAttack?"discard":"support");
              assert.equal(casualties.instances[heavy.id].entryGeneration,mutualFleetAttack?3:2);
              if (mutualFleetAttack) {
                assert.equal(casualties.discardOrder?.b?.[0],heavy.id);
              }
              assert.equal(casualties.conflicts.at(-1)?.support,mutualFleetAttack?0:fragileFleetAttack?1:2);
              assert.equal(casualties.conflicts.at(-1)?.contested,true);
              assert.equal(casualties.conflicts.at(-1)?.won,!mutualFleetAttack);
              reference=load(casualties);
              open();
              for(let i=0;reference.snapshot().turn===4;i++){
                assert.ok(i<7);
                choose("opposing-war-strike-draw-"+i);
              }
              if (mutualFleetAttack) {
                assert.equal(reference.snapshot().phase,"conflict");
                assert.equal(reference.snapshot().instances[heavyLeader].leaderOf,null);
              } else {
                assert.equal(reference.snapshot().pending?.kind,"sustain");
                assert.equal(reference.snapshot().pending?.chooserSeat,"b");
                assert.ok(reference.snapshot().pending?.options.every(option=>option.id==="sustain:none"||option.id==="sustain:"+heavyLeader));
                reference=load(json(reference.snapshot()));
                open();
                const sustain = json(reference.snapshot());
                const sustainOption = sustain.pending!.options.find(option=>option.id==="sustain:"+heavyLeader)!;
                assert.deepEqual(sustainOption,{
                  id:"sustain:"+heavyLeader,
                  leadershipSustain:{sourceRef:heavyLeader,fleets:[
                    {targetRef:heavy.id,atRiskWithoutLeadership:fragileFleetAttack,leadership:1},
                  ]},
                  label:"Sustain "+definitions.get(sustain.instances[heavyLeader].definitionId)!.name,
                });
                if (fragileFleetAttack) {
                  choose("fragile-war-strike-sustain",sustainOption.id);
                  const kept=json(reference.snapshot());
                  assert.equal(kept.instances[heavy.id].neutralized,false);
                  assert.equal(kept.instances[heavy.id].normalDamage,4);
                  assert.equal(kept.instances[heavyLeader].leaderOf,heavy.id);
                  reference=load(kept);
                  open();
                  choose("fragile-war-sustained-next-declaration");
                  reference=load(sustain);
                  open();
                }
                choose("opposing-war-strike-release","sustain:none");
              }
              assert.equal(reference.snapshot().instances[ship.id].neutralized,true);
              assert.equal(reference.snapshot().instances[target].leaderOf,null);
              assert.equal(reference.snapshot().instances[heavy.id].rotated,mutualFleetAttack);
              assert.equal(reference.snapshot().instances[heavy.id].normalDamage,mutualFleetAttack||fragileFleetAttack?0:4);
              assert.equal(reference.snapshot().instances[heavy.id].neutralized,mutualFleetAttack||fragileFleetAttack);
              assert.equal(reference.snapshot().instances[heavyLeader].neutralized,mutualFleetAttack);
              if (fragileFleetAttack) {
                assert.deepEqual(reference.snapshot().neutralizationHistory,[{id:heavy.id,generation:2,seatId:"b",turn:5}]);
              }
              reference=load(json(reference.snapshot()));
              open();
              choose("opposing-war-strike-next-declaration");
              if (fragileFleetAttack) {
                for (let i=0;reference.snapshot().phase!=="draw";i++) {
                  assert.ok(i<10);
                  choose("fragile-war-next-turn-pass-"+i);
                }
                const cleaned=json(reference.snapshot());
                assert.equal(cleaned.turn,5);
                assert.equal(cleaned.instances[heavy.id].zone,"discard");
                assert.equal(cleaned.instances[heavy.id].entryGeneration,3);
                assert.equal(cleaned.instances[heavy.id].lastDamageTurn,4);
                assert.equal(cleaned.instances[heavy.id].neutralizedAtTurn,5);
                assert.equal(cleaned.discardOrder?.b?.[0],heavy.id);
                reference=load(cleaned);
                open();
                nextTurn(5);
                assert.equal(reference.snapshot().instances[heavy.id].rotated,false);
                assert.deepEqual(reference.snapshot().neutralizationHistory,[]);
              }
              check(mutualFleetAttack?"mutual fleet neutralization in a generated war":
                fragileFleetAttack?"Ready releases or protects a damaged war fleet":"multiple fleets in a generated war",queue);
              return;
            }
            choose("generated-war-sustain-fleet","sustain:"+target);
            const declarer = reference.snapshot().pending!.chooserSeat;
            assert.notEqual(declarer,opponent);
            choose("generated-war-declare","declare-war");
            reference=load(json(reference.snapshot()));
            open();
            choose("generated-war-target","war-seat:"+opponent);
            fleetAction(4);
            const readyToJoin=json(reference.snapshot());
            const fleetConflict=readyToJoin.conflicts.at(-1)!;
            const defenderRating=readyToJoin.factions.find(seat=>seat.seatId===opponent)!.influenceRating;
            const initiatorRating=readyToJoin.factions.find(seat=>seat.seatId===declarer)!.influenceRating;
            const tensionKey=readyToJoin.factions.find(seat=>seat.seatId===opponent)!.factionId+"->"+
              readyToJoin.factions.find(seat=>seat.seatId===declarer)!.factionId;
            for (const role of ["support","oppose"]) {
              reference=load(readyToJoin);
              open();
              const participation=choose("generated-war-join-"+role,role+":"+ship.id+":"+fleetConflict.id);
              const joined=json(reference.snapshot());
              assert.deepEqual(joined.conflicts.at(-1)?.commitments.map(entry=>[entry.instanceId,entry.role]),[[ship.id,role],[target,"leader"]]);
              reference=load(joined);
              open();
              apply(opponent,participation);
              assert.deepStrictEqual(json(reference.snapshot()),joined);
              for(let i=0;reference.snapshot().phase==="action";i++) {
                assert.ok(i<3);
                choose("generated-war-pass-"+role+"-"+i);
              }
              const settled=json(reference.snapshot());
              const outcome=settled.conflicts.at(-1)!;
              const won=role==="support";
              assert.equal(settled.phase,"draw");
              assert.equal(outcome.contested,!won);
              assert.equal(outcome.won,won);
              assert.equal(outcome.support,won?4:0);
              assert.equal(outcome.opposition,won?0:4);
              assert.equal(settled.factions.find(seat=>seat.seatId===opponent)?.influenceRating,defenderRating-Number(won));
              assert.equal(settled.factions.find(seat=>seat.seatId===declarer)?.influenceRating,initiatorRating+Number(won));
              assert.equal(settled.factions.find(seat=>seat.seatId===opponent)?.lastTargetOfWonWarTurn,won?4:undefined);
              assert.equal(settled.tensions[tensionKey],(readyToJoin.tensions[tensionKey]??2)+1);
              const tampered=json(settled);
              tampered.tensions[tensionKey]=readyToJoin.tensions[tensionKey]??2;
              const draw=settled.pending!;
              const freeDraw=answer("generated-war-stale-tension-"+role,["none"],draw.decisionId);
              ask({op:"load",snapshot:tampered,...loadArgs},null);
              ask({op:"apply",actor:draw.chooserSeat,command:freeDraw},{status:"needs-gameplay"});
              ask({op:"snapshot"},tampered);
              reference=load(settled);
              open();
              for(let i=0;reference.snapshot().turn===4;i++) {
                assert.ok(i<7);
                choose("generated-war-draw-"+role+"-"+i);
              }
              assert.equal(reference.snapshot().pending?.kind,"sustain");
              choose("generated-war-release-"+role,"sustain:none");
              assert.deepStrictEqual(reference.snapshot().conflicts.at(-1),outcome);
              reference=load(json(reference.snapshot()));
              open();
              choose("generated-war-continue-"+role);
            }
          }
          check(options.generatedWarFleet?"led fleet in a generated war":name,queue);
          return;
        }
        apply(started.initiative[1],answer("declare-wrong-seat",[conflict]),"It is not your decision.");
        apply(first.chooserSeat,answer("declare-stale",[conflict],"dec-old"),"That decision is no longer current.");
        apply(first.chooserSeat,answer("declare-empty",[]),"Choose a legal number of options.");
        apply(first.chooserSeat,answer("declare-hidden",["declare:unknown"]),"That is not a legal choice.");
        const declaration = answer("declare-basic",[conflict]);
        apply(first.chooserSeat,declaration);
        assert.equal(reference.state.conflicts[0].status,"declared");
        assert.equal(reference.state.conflicts[0].cardInstanceId,source);
        assert.equal(reference.state.instances[source].zone,"support");
        assert.equal(reference.state.instances[source].faceDown,true);
        assert.equal(reference.state.factions.find(seat=>seat.seatId===first.chooserSeat)!.appliedInfluence,0);
        const afterDeclaration = json(reference.snapshot());
        if (options.reconstructionVisibility) {
          compareReconstructionVisibility(afterDeclaration,source);
          compareSeatVisibility(afterDeclaration,source);
        }
        if (turnOne==="declaration-skip") {
          assert.deepStrictEqual(started.initiative,["a","c","b"]);
          assert.equal(afterDeclaration.pending!.chooserSeat,"b");
          assert.equal(afterDeclaration.factions[2].recaptureDeclinedTurn,1);
        }
        reference = load(afterDeclaration);
        open();
        apply(first.chooserSeat,declaration);
        assert.equal(reference.state.version,afterDeclaration.version);
        if (turnOne==="tie") {
          const second = reference.state.pending!;
          const decline = answer("declare-decline",["decline"],second.decisionId);
          const altered = json(reference.snapshot());
          altered.conflicts[0].faceDown = false;
          ask({op:"load",snapshot:altered,...loadArgs},null);
          ask({op:"apply",actor:second.chooserSeat,command:decline},{status:"needs-gameplay"});
          ask({op:"snapshot"},altered);
          open();
          apply(second.chooserSeat,decline);
          assert.equal(reference.state.conflicts.length,1);
          assert.equal(reference.state.factions.find(seat=>seat.seatId===second.chooserSeat)!.recaptureDeclinedTurn,1);
          reference = load(afterDeclaration);
          open();
          const secondConflict = second.options.find(option=>option.id.startsWith("declare:"))!.id;
          apply(second.chooserSeat,answer("declare-second-basic",[secondConflict],second.decisionId));
          assert.deepStrictEqual(reference.state.conflicts.map(conflict=>conflict.initiatorSeat),
            [first.chooserSeat,second.chooserSeat]);
          reference = load(json(reference.snapshot()));
          open();
        }
        const last = reference.state.pending!;
        const finalOption = turnOne==="declaration-skip" || forcePassOnEntry && forcePassOnEntry!=="declaration"
          ? last.options.find(option=>option.id.startsWith("declare:"))!.id : "decline";
        const lastAnswer = answer("declare-final-answer",[finalOption],last.decisionId);
        const expectedRevealOrder = reference.state.conflicts.map(conflict=>conflict.initiatorSeat);
        if (finalOption!=="decline") expectedRevealOrder.push(last.chooserSeat);
        const beforeReveal = reference.state.events.length;
        apply(last.chooserSeat,lastAnswer);
        assert.equal(reference.state.phase,"action");
        assert.equal(reference.state.pending?.chooserSeat,started.initiative[0]);
        assert.deepStrictEqual(reference.state.conflicts.map(conflict=>conflict.initiatorSeat),expectedRevealOrder);
        assert.ok(reference.state.conflicts.every(conflict=>conflict.status==="initiated" && !conflict.faceDown
          && !reference.state.instances[conflict.cardInstanceId!].faceDown));
        assert.deepStrictEqual(reference.state.events.slice(beforeReveal).map(event=>event.summary),
          reference.state.conflicts.map(conflict=>
            `${reference.state.factions.find(seat=>seat.seatId===conflict.initiatorSeat)!.displayName} reveals a ${conflict.type} conflict.`));
        const revealed = json(reference.snapshot());
        reference = load(revealed);
        open();
        apply(last.chooserSeat,lastAnswer);
        assert.equal(reference.state.version,revealed.version);
        if (forcePassAfter) {
          const eventStart = () => reference.state.events.length;
          const finish = (root: string, request: MatchCommand, resultingPhase: "action" | "draw", count: number) => {
            const start = eventStart();
            apply(root,request);
            assert.equal(reference.state.phase,resultingPhase);
            const events = reference.state.events.slice(start);
            const passes = events.filter((event,index)=>event.summary==="A determined choice was resolved automatically."
              && /^. passes\.$/.test(events[index+1]?.summary??""));
            assert.equal(passes.length,count);
            assert.ok(passes.every(event=>event.data?.commandActorSeatId===root));
            const after = json(reference.snapshot());
            reference = load(after);
            open();
            apply(root,request);
            assert.deepStrictEqual(json(reference.snapshot()),after);
          };
          const conflictId = reference.state.conflicts[0].id;
          const support = (pending: NonNullable<MatchState["pending"]>) =>
            pending.options.find(option=>option.id.startsWith("support:") && option.conflictId===conflictId)!;
          if (forcePassAfter==="damage") {
            const order = reference.state.initiative;
            const victimSeat = order[(order.indexOf("a")+1)%order.length];
            let victim: string | undefined;
            for (let i=0;i<order.length*2;i++) {
              const action = reference.state.pending!;
              if (victim && action.chooserSeat==="a") break;
              const picked = !victim && action.chooserSeat===victimSeat ? support(action).id : "pass";
              if (picked!=="pass") victim=picked.split(":")[1];
              apply(action.chooserSeat,answer(`forced-damage-setup-${i}`,[picked],action.decisionId));
            }
            assert.ok(victim);
            const action = reference.state.pending!;
            assert.equal(action.chooserSeat,"a");
            const event = action.options.find(option=>option.id.startsWith("play:"))!;
            apply("a",answer("forced-damage-open",[event.id],action.decisionId));
            const aimed = reference.state.pending!;
            reference=load(json(reference.snapshot()));
            open();
            finish("a",answer("forced-damage-target",[victim],aimed.decisionId),"action",1);
            assert.equal(reference.state.instances[victim].neutralized,true);
            assert.equal(reference.state.lastChanceSequence[victimSeat],reference.state.factions.find(seat=>seat.seatId===victimSeat)!.lastPassSequence);
            if (forcePassOnEntry) {
              if (forcePassOnEntry==="automatic-ready") {
                for (const actor of order) {
                  apply(actor,command(`entry-automatic-draw-${actor}`,"setPreference",{autoDeclineOptional:true}));
                }
              }
              let entryCommand: {before: MatchState; actor: string; command: MatchCommand} | undefined;
              const advance = (id: string, option: string) => {
                const pending = reference.state.pending!;
                entryCommand = {
                  before: json(reference.snapshot()), actor: pending.chooserSeat,
                  command: answer(id,[option],pending.decisionId),
                };
                apply(entryCommand.actor,entryCommand.command);
              };
              for (let i=0;reference.state.phase==="action" && reference.state.turn===1;i++) {
                assert.ok(i<order.length);
                advance(`entry-pass-before-draw-${i}`,"pass");
              }
              for (let i=0;reference.state.phase==="draw" && reference.state.turn===1;i++) {
                assert.ok(i<order.length*2);
                advance(`entry-pass-draw-${i}`,reference.state.pending!.kind==="buy"?"decline":"none");
              }
              assert.equal(reference.state.turn,2);
              assert.equal(reference.state.initiative[0],victimSeat);
              assert.equal(reference.state.phase,forcePassOnEntry==="declaration"?"conflict":"action");
              for (let i=0;reference.state.pending!.kind==="declare";i++) {
                assert.ok(i<order.length);
                advance(`entry-pass-declaration-${i}`,"decline");
              }
              assert.ok(entryCommand);
              const {before, actor,command: trigger} = entryCommand;
              assert.equal(reference.state.pending!.kind,"action");
              assert.notEqual(reference.state.pending!.chooserSeat,victimSeat);
              const events = reference.state.events.slice(before.events.length);
              assert.equal(events.at(-2)?.summary,"A determined choice was resolved automatically.");
              assert.equal(events.at(-2)?.seatId,victimSeat);
              assert.equal(events.at(-1)?.data?.commandActorSeatId,actor);
              assert.equal(reference.state.lastChanceSequence[victimSeat],events.at(-1)?.sequence);
              const after = json(reference.snapshot());
              reference = load(before);
              open();
              apply(actor,trigger);
              assert.deepStrictEqual(json(reference.snapshot()),after);
              const pending = reference.state.pending!;
              apply(pending.chooserSeat,answer("entry-pass-resume",["pass"],pending.decisionId));
              if (forcePassOnEntry==="declaration") {
                reference = load(before);
                open();
                const declaration = reference.state.pending!;
                const option = declaration.options.find(option=>option.id.startsWith("declare:"))!;
                const reveal = answer("entry-forced-after-reveal",[option.id],declaration.decisionId);
                apply(actor,reveal);
                assert.equal(reference.state.phase,"action");
                assert.notEqual(reference.state.pending!.chooserSeat,victimSeat);
                assert.equal(reference.state.conflicts.at(-1)?.status,"initiated");
                const generated = reference.state.events.slice(before.events.length);
                const revealed = generated.findIndex(event=>event.summary.includes("reveals a diplomacy conflict"));
                assert.ok(revealed>=0);
                assert.equal(generated[revealed+1]?.seatId,victimSeat);
                assert.equal(generated[revealed+2]?.data?.commandActorSeatId,actor);
              }
              reference = load(after);
              open();
              apply(actor,trigger);
              assert.deepStrictEqual(json(reference.snapshot()),after);
            }
          } else {
            for (let i=0;i<2;i++) {
              const action = reference.state.pending!;
              apply(action.chooserSeat,answer(`forced-participation-${i}`,[support(action).id],action.decisionId));
            }
            const action = reference.state.pending!;
            const option = forcePassAfter==="participation" ? support(action)
              : action.options.find(option=>option.id.startsWith("attack:") && option.id.endsWith(`:${conflictId}`))!;
            assert.ok(option);
            finish(action.chooserSeat,answer("forced-final-action",[option.id],action.decisionId),"draw",3);
            assert.equal(reference.state.conflicts[0].status,"resolved");
          }
          check(name,queue);
          return;
        }
        if (conflictDamage) {
          const participant=reference.state.pending!;
          const role=conflictDamage==="neutralized"?"oppose":"support";
          const join=participant.options.find(option=>option.id.startsWith(role+":"))!;
          assert.ok(join);
          const target=join.id.split(":")[1];
          apply(participant.chooserSeat,answer("active-injury-join",[join.id],participant.decisionId));
          const attacker=reference.state.pending!;
          if (attackFixture) {
            const neutralized=conflictDamage==="attack";
            if (!neutralized) {
              const beforeEvent=json(reference.snapshot());
              const injury=attacker.options.find(option=>option.id.startsWith("play:")
                && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.direct-damage");
              assert.ok(injury);
              apply(attacker.chooserSeat,answer("mixed-first-event",[injury.id],attacker.decisionId));
              const targeted=reference.state.pending!;
              apply(targeted.chooserSeat,answer("mixed-first-injury",[target],targeted.decisionId));
              assert.equal(reference.state.instances[target].normalDamage,3);
              const afterEvent=reference.state.pending!;
              const counter=afterEvent.options.find(option=>option.id.startsWith("attack:") && option.id.split(":")[2]===target);
              assert.ok(counter);
              reference=load(json(reference.snapshot()));
              open();
              apply(afterEvent.chooserSeat,answer("mixed-first-attack",[counter.id],afterEvent.decisionId));
              assert.equal(reference.state.instances[counter.id.split(":")[1]].normalDamage,1);
              assert.equal(reference.state.instances[target].severeDamage,2);
              assert.equal(reference.state.instances[target].normalDamageTaken?.amount,7);
              reference=load(json(reference.snapshot()));
              open();
              for (let i=0;i<3;i++) {
                const action=reference.state.pending!;
                apply(action.chooserSeat,answer(`mixed-first-pass-${i}`,["pass"],action.decisionId));
              }
              assert.equal(reference.state.conflicts.find(entry=>entry.id===join.conflictId)?.status,"resolved");
              const draw=reference.state.pending!;
              apply(draw.chooserSeat,answer("mixed-first-draw",["none"],draw.decisionId));
              reference=load(beforeEvent);
              open();
            }
            const attack=attacker.options.find(option=>option.id.startsWith("attack:"))!;
            assert.ok(attack);
            const source=attack.id.split(":")[1];
            reference=load(json(reference.snapshot()));
            open();
            const [,attackerId,targetId,conflictId] = attack.id.split(":");
            const strike=command("ordinary-attack","attack",{attackerId,targetId,conflictId});
            apply(attacker.chooserSeat,strike);
            assert.equal(reference.state.instances[source].neutralized,neutralized);
            assert.equal(reference.state.instances[target].neutralized,neutralized);
            assert.equal(reference.state.instances[source].normalDamageTaken?.amount,4);
            assert.equal(reference.state.instances[target].normalDamageTaken?.amount,4);
            const afterStrike=json(reference.snapshot());
            if (!neutralized) {
              const response=reference.state.pending!;
              const second=response.options.find(option=>option.id.startsWith("attack:") && option.id.split(":")[2]===target);
              assert.ok(second);
              const secondAttacker=second.id.split(":")[1];
              reference=load(afterStrike);
              open();
              const repeat=answer("ordinary-attack-repeat",[second.id],response.decisionId);
              apply(response.chooserSeat,repeat);
              const hit=reference.state.instances[target];
              assert.equal(hit.normalDamageTaken?.amount,8);
              assert.equal(hit.neutralized,true);
              assert.equal(hit.severeDamage,3);
              assert.equal(reference.state.instances[secondAttacker].normalDamageTaken,undefined);
              assert.deepStrictEqual(reference.state.attackHistory?.map(entry=>[entry.damage,entry.neutralized]),[[4,false],[4,true]]);
              const passed=reference.state.pending!;
              const resume=answer("ordinary-attack-repeat-pass-0",["pass"],passed.decisionId);
              const badOrder=json(reference.snapshot());
              badOrder.attackHistory!.reverse();
              ask({op:"load",snapshot:badOrder,...loadArgs},null);
              ask({op:"apply",actor:passed.chooserSeat,command:resume},{status:"needs-gameplay"});
              ask({op:"snapshot"},badOrder);
              reference=load(json(reference.snapshot()));
              open();
              apply(response.chooserSeat,repeat);
              apply(passed.chooserSeat,resume);
              for (let i=1;i<3;i++) {
                const choice=reference.state.pending!;
                apply(choice.chooserSeat,answer(`ordinary-attack-repeat-pass-${i}`,["pass"],choice.decisionId));
              }
              const twice=reference.state.conflicts.find(entry=>entry.id===join.conflictId)!;
              assert.equal(twice.status,"resolved");
              assert.equal(twice.attacks?.length,2);
              assert.equal(twice.casualtyNeutralizations?.length,1);
              assert.deepStrictEqual(twice.resolvedOppositionBySeat,{[attacker.chooserSeat]:0,[response.chooserSeat]:0});
              reference=load(json(reference.snapshot()));
              open();
              const draw=reference.state.pending!;
              apply(draw.chooserSeat,answer("ordinary-attack-repeat-draw",["none"],draw.decisionId));
              for (let i=0;i<5;i++) {
                const draw=reference.state.pending!;
                apply(draw.chooserSeat,answer(`ordinary-attack-repeat-ready-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
              }
              assert.equal(reference.state.turn,2);
              assert.equal(reference.state.instances[target].rotated,true);
              assert.equal(reference.state.instances[source].normalDamage,4);
              reference=load(json(reference.snapshot()));
              open();
              for (let i=0;reference.state.pending!.kind==="declare";i++) {
                const declaration=reference.state.pending!;
                apply(declaration.chooserSeat,answer(`ordinary-attack-repeat-decline-${i}`,["decline"],declaration.decisionId));
              }
              for (let i=0;reference.state.instances[source].normalDamage>0;i++) {
                assert.ok(i<3);
                const action=reference.state.pending!;
                const heal=action.options.find(option=>option.id===`heal:${source}`);
                apply(action.chooserSeat,answer(`ordinary-attack-repeat-recovery-${i}`,[heal?.id??"pass"],action.decisionId));
              }
              const recovery=reference.state.pending!;
              reference=load(json(reference.snapshot()));
              open();
              apply(recovery.chooserSeat,answer("ordinary-attack-repeat-resume",["pass"],recovery.decisionId));
              assert.deepStrictEqual(reference.state.conflicts.find(entry=>entry.id===join.conflictId),twice);
              reference=load(afterStrike);
              open();
            }
            const wrongAttack=json(afterStrike);
            wrongAttack.attackHistory!.at(-1)!.damage=3;
            const pending=afterStrike.pending!;
            ask({op:"load",snapshot:wrongAttack,...loadArgs},null);
            ask({op:"apply",actor:pending.chooserSeat,command:answer("ordinary-attack-corrupt",["pass"],pending.decisionId)},
              {status:"needs-gameplay"});
            ask({op:"snapshot"},wrongAttack);
            reference=load(json(reference.snapshot()));
            open();
            apply(attacker.chooserSeat,strike);
            for (let i=0;i<3;i++) {
              const choice=reference.state.pending!;
              apply(choice.chooserSeat,answer(`ordinary-attack-pass-${i}`,["pass"],choice.decisionId));
            }
            const result=reference.state.conflicts.find(entry=>entry.id===join.conflictId)!;
            assert.equal(result.status,"resolved");
            assert.equal(result.won,false);
            assert.equal(result.contested,true);
            assert.equal(result.support,0);
            assert.equal(result.opposition,0);
            assert.equal(result.casualtyNeutralizations?.length,neutralized?2:undefined);
            const draw=reference.state.pending!;
            reference=load(json(reference.snapshot()));
            open();
            apply(draw.chooserSeat,answer("ordinary-attack-draw",["none"],draw.decisionId));
            for (let i=0;i<5;i++) {
              const choice=reference.state.pending!;
              apply(choice.chooserSeat,answer(`ordinary-attack-ready-${i}`,[choice.kind==="buy"?"decline":"none"],choice.decisionId));
            }
            assert.equal(reference.state.turn,2);
            assert.ok([source,target].every(id=>reference.state.instances[id].neutralized===neutralized
              && reference.state.instances[id].rotated===neutralized));
            reference=load(json(reference.snapshot()));
            open();
            for (let i=0;reference.state.pending!.kind==="declare";i++) {
              const choice=reference.state.pending!;
              apply(choice.chooserSeat,answer(`ordinary-attack-turn-two-decline-${i}`,["decline"],choice.decisionId));
            }
            const choice=reference.state.pending!;
            assert.equal(choice.kind,"action");
            if (!neutralized) {
              const healed=new Set<string>();
              for (let i=0;healed.size<2;i++) {
                assert.ok(i<3);
                const recovery=reference.state.pending!;
                const heal=recovery.options.find(option=>option.id.startsWith("heal:"));
                if (heal) healed.add(heal.id.slice(5));
                reference=load(json(reference.snapshot()));
                open();
                apply(recovery.chooserSeat,answer(`ordinary-attack-recovery-${i}`,[heal?.id??"pass"],recovery.decisionId));
              }
              assert.deepStrictEqual(healed,new Set([source,target]));
              for (const id of healed) {
                assert.equal(reference.state.instances[id].normalDamage,0);
                assert.equal(reference.state.instances[id].beginningTurnPsi?.value,1);
                assert.equal(reference.state.instances[id].rotated,true);
              }
              const following=reference.state.pending!;
              const pass=answer("ordinary-attack-after-recovery",["pass"],following.decisionId);
              const wrongRecovery=json(reference.snapshot());
              wrongRecovery.sourceActions!.at(-1)!.generation=2;
              ask({op:"load",snapshot:wrongRecovery,...loadArgs},null);
              ask({op:"apply",actor:following.chooserSeat,command:pass},{status:"needs-gameplay"});
              ask({op:"snapshot"},wrongRecovery);
              reference=load(json(reference.snapshot()));
              open();
              apply(following.chooserSeat,pass);
              assert.deepStrictEqual(reference.state.conflicts.find(entry=>entry.id===join.conflictId),result);
              for (let i=1;i<3;i++) {
                const action=reference.state.pending!;
                apply(action.chooserSeat,answer(`ordinary-attack-recovery-pass-${i}`,["pass"],action.decisionId));
              }
              for (let i=0;i<6;i++) {
                const draw=reference.state.pending!;
                apply(draw.chooserSeat,answer(`ordinary-attack-recovery-ready-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
              }
              assert.equal(reference.state.turn,3);
              assert.deepStrictEqual(reference.state.conflicts.find(entry=>entry.id===join.conflictId),result);
              for (const id of healed) {
                assert.equal(reference.state.instances[id].normalDamage,0);
                assert.equal(reference.state.instances[id].beginningTurnPsi?.value,5);
                assert.equal(reference.state.instances[id].rotated,false);
              }
              let declared=false;
              for (let i=0;reference.state.pending!.kind==="declare";i++) {
                const declaration=reference.state.pending!;
                const later=declared?undefined:declaration.options.find(option=>option.id.startsWith("declare:")
                  && reference.state.instances[option.id.slice(8)]?.definitionId==="fixture.conflict.diplomacy");
                if (later) declared=true;
                apply(declaration.chooserSeat,answer(`ordinary-attack-later-declare-${i}`,[later?.id??"decline"],declaration.decisionId));
              }
              assert.ok(declared);
              const supporter=reference.state.pending!;
              const laterSupport=supporter.options.find(option=>option.id.startsWith("support:"));
              assert.ok(laterSupport);
              apply(supporter.chooserSeat,answer("ordinary-attack-later-support",[laterSupport.id],supporter.decisionId));
              const later=reference.state.pending!;
              const laterAttack=later.options.find(option=>option.id.startsWith("attack:"));
              assert.ok(laterAttack);
              reference=load(json(reference.snapshot()));
              open();
              const laterStrike=answer("ordinary-attack-later-strike",[laterAttack.id],later.decisionId);
              apply(later.chooserSeat,laterStrike);
              assert.deepStrictEqual(reference.state.attackHistory?.map(hit=>[hit.turn,hit.damage,hit.neutralized]),[[1,4,false],[3,4,false]]);
              for (const id of [laterAttack.id.split(":")[1],laterAttack.id.split(":")[2]]) {
                assert.equal(reference.state.instances[id].normalDamage,4);
                assert.deepStrictEqual(reference.state.instances[id].normalDamageTaken,{turn:3,amount:4});
                assert.equal(reference.state.instances[id].beginningTurnPsi?.value,5);
              }
              const beforeInjury=json(reference.snapshot());
              const nextAction=reference.state.pending!;
              const injury=nextAction.options.find(option=>option.id.startsWith("play:")
                && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.direct-damage");
              assert.ok(injury);
              apply(nextAction.chooserSeat,answer("mixed-damage-open",[injury.id],nextAction.decisionId));
              const injuryTarget=reference.state.pending!;
              const wounded=laterAttack.id.split(":")[2];
              const hit=answer("mixed-damage-apply",[wounded],injuryTarget.decisionId);
              reference=load(json(reference.snapshot()));
              open();
              apply(injuryTarget.chooserSeat,hit);
              assert.deepStrictEqual(reference.state.instances[wounded].normalDamageTaken,{turn:3,amount:7});
              assert.equal(reference.state.instances[wounded].neutralized,true);
              assert.equal(reference.state.instances[wounded].severeDamage,2);
              assert.equal(reference.state.attackHistory?.length,2);
              const mixedCheckpoint=json(reference.snapshot());
              const changedWound=json(mixedCheckpoint);
              changedWound.instances[wounded].normalDamageTaken!.amount=6;
              const nextAfterInjury=mixedCheckpoint.pending!;
              ask({op:"load",snapshot:changedWound,...loadArgs},null);
              ask({op:"apply",actor:nextAfterInjury.chooserSeat,
                command:answer("mixed-damage-bad-total",["pass"],nextAfterInjury.decisionId)},{status:"needs-gameplay"});
              ask({op:"snapshot"},changedWound);
              reference=load(json(reference.snapshot()));
              open();
              apply(injuryTarget.chooserSeat,hit);
              for (let i=0;i<3;i++) {
                const action=reference.state.pending!;
                apply(action.chooserSeat,answer(`mixed-damage-pass-${i}`,["pass"],action.decisionId));
              }
              const mixed=reference.state.conflicts.at(-1)!;
              assert.equal(mixed.status,"resolved");
              assert.equal(mixed.casualtyNeutralizations?.[0]?.id,wounded);
              assert.deepStrictEqual(reference.state.conflicts.find(entry=>entry.id===join.conflictId),result);
              const drawAfterEvent=reference.state.pending!;
              reference=load(json(reference.snapshot()));
              open();
              apply(drawAfterEvent.chooserSeat,answer("mixed-damage-draw",["none"],drawAfterEvent.decisionId));
              for (let i=0;i<5;i++) {
                const draw=reference.state.pending!;
                apply(draw.chooserSeat,answer(`mixed-damage-ready-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
              }
              assert.equal(reference.state.turn,4);
              assert.equal(reference.state.instances[wounded].beginningTurnPsi?.value,0);
              assert.equal(reference.state.instances[wounded].severeDamage,2);
              assert.deepStrictEqual(reference.state.conflicts.at(-1),mixed);
              reference=load(beforeInjury);
              open();
              const staleRound=json(reference.snapshot());
              staleRound.instances[laterAttack.id.split(":")[1]].normalDamageTaken!.turn=1;
              const nextAfterStrike=staleRound.pending!;
              ask({op:"load",snapshot:staleRound,...loadArgs},null);
              ask({op:"apply",actor:nextAfterStrike.chooserSeat,
                command:answer("ordinary-attack-stale-round",["pass"],nextAfterStrike.decisionId)},{status:"needs-gameplay"});
              ask({op:"snapshot"},staleRound);
              reference=load(json(reference.snapshot()));
              open();
              apply(later.chooserSeat,laterStrike);
              for (let i=0;i<3;i++) {
                const action=reference.state.pending!;
                apply(action.chooserSeat,answer(`ordinary-attack-later-pass-${i}`,["pass"],action.decisionId));
              }
              assert.equal(reference.state.conflicts.at(-1)?.status,"resolved");
              assert.deepStrictEqual(reference.state.conflicts.find(entry=>entry.id===join.conflictId),result);
              const lateDraw=reference.state.pending!;
              reference=load(json(reference.snapshot()));
              open();
              apply(lateDraw.chooserSeat,answer("ordinary-attack-later-draw",["none"],lateDraw.decisionId));
            } else {
              apply(choice.chooserSeat,answer("ordinary-attack-turn-two-pass",["pass"],choice.decisionId));
            }
            check(name,queue);
            return;
          }
          const injury=attacker.options.find(option=>option.id.startsWith("play:")
            && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.direct-damage");
          assert.ok(injury);
          assert.equal(injury.influenceCost,0);
          apply(attacker.chooserSeat,answer("active-injury-open",[injury.id],attacker.decisionId));
          const prompt=reference.state.pending;
          assert.ok(prompt && prompt.resume.flow==="target");
          if (!options.keepDamageTargetResident) {
            reference=load(json(reference.snapshot()));
            open();
          }
          for (const recipient of ["a","b","c"]) {
            ask({op:"seat-visibility",recipient},seatVisibility(reference,recipient));
            ask({op:"project-events",recipient},json(reference.projectEvents(recipient)));
          }
          const beforeInvalid=json(reference.snapshot());
          const unoffered=injury.id.slice("play:".length);
          assert.ok(!prompt.options.some(option=>option.id===unoffered));
          const illegal=answer("active-injury-invalid",[unoffered],prompt.decisionId);
          apply(prompt.chooserSeat,illegal,"That is not a legal choice.");
          const rejectedReceipt=reference.snapshot().receipts[illegal.commandId];
          assert.deepEqual(json(reference.snapshot()),{...beforeInvalid,
            receipts:{...beforeInvalid.receipts,[illegal.commandId]:json(rejectedReceipt)}});
          apply(prompt.chooserSeat,answer("active-injury-effect",[target],prompt.decisionId));
          assert.deepEqual(reference.state.eventPlays.at(-1)?.operationIds,[]);
          assert.equal(reference.state.eventPlays.at(-1)?.influencePaid,0);
          assert.equal(reference.state.instances[target].neutralized,conflictDamage==="neutralized");
          assert.equal(reference.state.instances[target].normalDamage,conflictDamage==="normal"?3:0);
          const conflict=reference.state.conflicts.find(entry=>entry.id===join.conflictId)!;
          assert.equal(conflict.commitments[0]?.instanceId,target);
          assert.deepStrictEqual(reference.state.eventPlays.at(-1)?.conflictIds,reference.state.conflicts.map(entry=>entry.id));
          if (conflictDamage==="neutralized") {
            const checkpoint=json(reference.snapshot());
            const corrupted=checkpoint.conflicts.find(entry=>entry.id===join.conflictId)!;
            corrupted.neutralizedCharacterEntries![0].generation=2;
            const action=checkpoint.pending!;
            ask({op:"load",snapshot:checkpoint,...loadArgs},null);
            ask({op:"apply",actor:action.chooserSeat,command:answer("bad-active-injury",["pass"],action.decisionId)},
              {status:"needs-gameplay"});
            ask({op:"snapshot"},checkpoint);
          }
          reference=load(json(reference.snapshot()));
          open();
          for (let i=0;i<3;i++) {
            const action=reference.state.pending!;
            apply(action.chooserSeat,answer(`active-injury-pass-${i}`,["pass"],action.decisionId));
          }
          const result=reference.state.conflicts.find(entry=>entry.id===join.conflictId)!;
          assert.equal(result.status,"resolved");
          assert.equal(result.support,conflictDamage==="normal"?1:0);
          assert.equal(result.opposition,0);
          assert.equal(result.contested,conflictDamage==="neutralized");
          assert.equal(result.won,conflictDamage==="normal");
          if (conflictDamage==="neutralized") {
            assert.deepStrictEqual(result.recoveryNeutralizations,[{id:target,generation:1,seatId:participant.chooserSeat,type:"character"}]);
            assert.deepStrictEqual(result.neutralizedCharacterEntries,[{id:target,generation:1,seatId:participant.chooserSeat,multiple:false}]);
          }
          reference=load(json(reference.snapshot()));
          open();
          const draw=reference.state.pending!;
          apply(draw.chooserSeat,answer("active-injury-draw",["none"],draw.decisionId));
          for (let i=0;i<5;i++) {
            const choice=reference.state.pending!;
            apply(choice.chooserSeat,answer(`active-injury-ready-${i}`,[choice.kind==="buy"?"decline":"none"],choice.decisionId));
          }
          assert.equal(reference.state.turn,2);
          assert.equal(reference.state.instances[target].rotated,conflictDamage==="neutralized");
          assert.deepStrictEqual(reference.state.conflicts.find(entry=>entry.id===join.conflictId),result);
          reference=load(json(reference.snapshot()));
          open();
          for (let i=0;reference.state.pending!.kind==="declare";i++) {
            const choice=reference.state.pending!;
            apply(choice.chooserSeat,answer(`active-injury-following-decline-${i}`,["decline"],choice.decisionId));
          }
          for (let i=0;i<3;i++) {
            const action=reference.state.pending!;
            apply(action.chooserSeat,answer(`active-injury-following-pass-${i}`,["pass"],action.decisionId));
          }
          assert.equal(reference.state.phase,"draw");
          const followingDraw=reference.state.pending!;
          apply(followingDraw.chooserSeat,answer("active-injury-following-draw",["none"],followingDraw.decisionId));
          check(name,queue);
          return;
        }
        if (turnOne==="tie") {
          const activeConflicts = revealed.conflicts.map(conflict=>conflict.id);
          const modified = json(revealed);
          modified.conflicts[0].automaticOpposition = 1;
          ask({op:"load",snapshot:modified,...loadArgs},null);
          ask({op:"apply",actor:revealed.pending!.chooserSeat,
            command:answer("resolve-unported-strength",["pass"],revealed.pending!.decisionId)},{status:"needs-gameplay"});
          ask({op:"snapshot"},modified);
          open();
          if (participation) {
            const first = reference.state.pending!;
            const support = first.options.find(option=>option.id.startsWith("support:"))!;
            const supportCommand = answer("conflict-support",[support.id],first.decisionId);
            apply(first.chooserSeat,supportCommand);
            assert.equal(reference.state.instances[support.id.split(":")[1]].rotated,true);
            assert.equal(reference.state.conflicts[0].commitments[0].role,"support");
            reference = load(json(reference.snapshot()));
            open();
            apply(first.chooserSeat,supportCommand);
            if (participation==="opposed" && reference.state.pending!.chooserSeat!=="b") {
              const other = reference.state.pending!;
              apply(other.chooserSeat,answer("conflict-third-seat-pass",["pass"],other.decisionId));
            }
            const next = reference.state.pending!;
            const attack = next.options.find(option=>option.id.startsWith("attack:"))!;
            assert.ok(attack);
            if (participation!=="win") {
              const oppose = next.options.find(option=>option.id.startsWith("oppose:") && option.conflictId===activeConflicts[0])!;
              apply(next.chooserSeat,answer("conflict-oppose",[oppose.id],next.decisionId));
              assert.deepStrictEqual(reference.state.conflicts[0].commitments.map(entry=>entry.role),["support","oppose"]);
            }
          }
          for (let i=0;i<started.initiative.length;i++) {
            const decision = reference.state.pending!;
            if (!participation) assert.equal(decision.chooserSeat,started.initiative[i]);
            apply(decision.chooserSeat,answer(`resolve-pass-${i}`,["pass"],decision.decisionId));
          }
          assert.equal(reference.state.phase,"draw");
          const expectedQueue = priorityConflict ? activeConflicts.slice().reverse() : activeConflicts;
          assert.deepStrictEqual(reference.state.resolutionQueue,expectedQueue);
          assert.deepStrictEqual(reference.state.aftermathMarks,started.initiative);
          for (const conflict of reference.state.conflicts) {
            const competed = participation && conflict.id===activeConflicts[0];
            const opposition = competed ? participation==="opposed" ? 3 : participation==="tie" ? 1 : 0 : 0;
            assert.equal(conflict.status,"resolved");
            assert.equal(conflict.won,Boolean(competed && participation==="win"));
            assert.equal(conflict.support,competed?1:0);
            assert.equal(conflict.opposition,opposition);
            assert.equal(conflict.contested,opposition>0);
            const source = reference.state.instances[conflict.cardInstanceId!];
            assert.equal(source.zone,"discard");
            assert.equal(source.entryGeneration,2);
            assert.ok(reference.state.discardOrder?.[source.ownerSeat]?.includes(source.id));
          }
          reference = load(json(reference.snapshot()));
          open();
          const drawDecision = reference.state.pending!;
          const top = reference.state.deckOrder[drawDecision.chooserSeat][0];
          apply(drawDecision.chooserSeat,answer("resolve-draw",["none"],drawDecision.decisionId));
          assert.equal(reference.state.instances[top].zone,"hand");
          if (participation) {
            const settled=json(reference.state.conflicts);
            for (let i=0;i<started.initiative.length*2;i++) {
              const decision = reference.state.pending!;
              const response=answer(`participation-draw-${i}`,[decision.kind==="buy"?"decline":"none"],decision.decisionId);
              if (reference.state.cursor===started.initiative.length-1 && decision.kind==="buy") {
                if (participation==="tie") apply(decision.chooserSeat,response);
                break;
              }
              apply(decision.chooserSeat,response);
            }
            if (participation==="tie") {
              assert.equal(reference.state.turn,2);
              assert.deepStrictEqual(reference.state.conflicts,settled);
              assert.deepStrictEqual(reference.state.participationHistory,[]);
              assert.ok(reference.state.factions.every(seat=>
                !reference.state.instances[seat.ambassadorInstanceId!].rotated));
              reference=load(json(reference.snapshot()));
              open();
              const declare=reference.state.pending!;
              const choice=declare.options.find(option=>option.id.startsWith("declare:"))!;
              const declaration=answer("second-round-declare",[choice.id],declare.decisionId);
              const altered=json(reference.snapshot());
              altered.conflicts[0].support+=1;
              ask({op:"load",snapshot:altered,...loadArgs},null);
              ask({op:"apply",actor:declare.chooserSeat,command:declaration},{status:"needs-gameplay"});
              ask({op:"snapshot"},altered);
              open();
              apply(declare.chooserSeat,declaration);
              const next=reference.state.pending!;
              const support=next.options.find(option=>option.id.startsWith("support:"))!;
              apply(next.chooserSeat,answer("second-round-support",[support.id],next.decisionId));
              assert.equal(reference.state.nativeCharacterActions?.at(-1)?.turn,2);
              assert.ok(reference.state.nativeCharacterActions?.some(entry=>entry.turn===1 && entry.actor===next.chooserSeat));
              assert.deepStrictEqual(reference.state.conflicts.slice(0,settled.length),settled);
              reference=load(json(reference.snapshot()));
              open();
              for (let i=0;i<started.initiative.length;i++) {
                const following=reference.state.pending!;
                apply(following.chooserSeat,answer(`second-round-pass-${i}`,["pass"],following.decisionId));
              }
              assert.equal(reference.state.phase,"draw");
              assert.deepStrictEqual(reference.state.conflicts.slice(0,settled.length),settled);
              assert.equal(reference.state.conflicts.at(-1)?.won,true);
              assert.equal(reference.state.conflicts.at(-1)?.resolvedTurn,2);
              reference=load(json(reference.snapshot()));
              open();
              for (let i=0;i<started.initiative.length*2;i++) {
                const draw=reference.state.pending!;
                const response=answer(`second-round-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId);
                apply(draw.chooserSeat,response);
              }
              assert.equal(reference.state.turn,3);
              assert.equal(reference.state.phase,"action");
              const pastConflicts=json(reference.state.conflicts);
              const priorActions=json(reference.state.sourceActions ?? []);
              const thirdRound=reference.state.pending!;
              const war=thirdRound.options.find(option=>option.id.startsWith("play:")
                && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.war");
              assert.ok(war);
              assert.deepStrictEqual(json(war),{
                id:war.id,influenceCost:0,label:"Play Fixture War Declaration. Influence 0.",
              });
              reference=load(json(reference.snapshot()));
              open();
              const beforeWar=json(reference.snapshot());
              const actor=thirdRound.chooserSeat;
              const play=answer("war-open",[war.id],thirdRound.decisionId);
              apply(actor,play);
              const warChoice=reference.state.pending!;
              assert.equal(warChoice.kind,"target");
              const source=war.id.slice(5);
              assert.equal(reference.state.instances[source].zone,"hand");
              assert.deepStrictEqual(reference.state.actionChances,beforeWar.actionChances);
              assert.deepStrictEqual(reference.state.relations,[]);
              const actorCard=reference.state.factions.find(seat=>seat.seatId===actor)!.ambassadorInstanceId!;
              const opponents=reference.state.initiative.filter(seat=>seat!==actor).map(seatId=>{
                const seat=reference.state.factions.find(entry=>entry.seatId===seatId)!;
                return {id:seat.ambassadorInstanceId,label:seat.displayName};
              });
              assert.deepStrictEqual(warChoice.options,opponents);
              const choosingWar=json(reference.snapshot());
              reference=load(choosingWar);
              open();
              apply(actor,play);
              const wrongSeat=reference.state.initiative.find(seat=>seat!==actor)!;
              apply(wrongSeat,answer("war-wrong-seat",[warChoice.options[0].id],warChoice.decisionId),"It is not your decision.");
              apply(actor,answer("war-stale-target",[warChoice.options[0].id],thirdRound.decisionId),"That decision is no longer current.");
              apply(actor,answer("war-cannot-target-self",[actorCard],warChoice.decisionId),"That is not a legal choice.");
              const corruptWar=json(reference.snapshot());
              corruptWar.pending!.resume.sourceGeneration=2;
              const target=answer("war-target",[warChoice.options[0].id],warChoice.decisionId);
              ask({op:"load",snapshot:corruptWar,...loadArgs},null);
              ask({op:"apply",actor,command:target},{status:"needs-gameplay"});
              ask({op:"snapshot"},corruptWar);
              open();
              apply(actor,target);
              assert.deepStrictEqual(reference.state.civilWarRaces,["Human"]);
              assert.deepStrictEqual(reference.state.relations.map(relation=>relation.parties),[["a","b"],["a","c"],["b","c"]]);
              assert.ok(reference.state.factions.every(seat=>seat.unrest===2));
              assert.deepStrictEqual(reference.state.paymentReceipts,beforeWar.paymentReceipts);
              assert.equal(reference.state.instances[source].zone,"discard");
              assert.equal(reference.state.eventPlays.at(-1)?.sourceInstanceId,source);
              reference=load(json(reference.snapshot()));
              open();
              apply(actor,target);
              const wartime=reference.state.pending!;
              const wartimePass=answer("war-next-action",["pass"],wartime.decisionId);
              const missingRelation=json(reference.snapshot());
              missingRelation.relations.pop();
              ask({op:"load",snapshot:missingRelation,...loadArgs},null);
              ask({op:"apply",actor:wartime.chooserSeat,command:wartimePass},{status:"needs-gameplay"});
              ask({op:"snapshot"},missingRelation);
              open();
              apply(wartime.chooserSeat,wartimePass);
              for (let i=1;i<started.initiative.length;i++) {
                const pass=reference.state.pending!;
                apply(pass.chooserSeat,answer(`war-pass-${i}`,["pass"],pass.decisionId));
              }
              assert.equal(reference.state.phase,"draw");
              reference=load(json(reference.snapshot()));
              open();
              for (let i=0;i<started.initiative.length*2;i++) {
                const draw=reference.state.pending!;
                if (i===0) {
                  const surrender=draw.options.find(option=>option.id.startsWith("surrender:"));
                  assert.ok(surrender);
                  blocked(draw.chooserSeat,answer("war-surrender",[surrender.id],draw.decisionId));
                }
                const response=answer(`war-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId);
                apply(draw.chooserSeat,response);
              }
              assert.equal(reference.state.turn,4);
              assert.equal(reference.state.warObservedTurn,4);
              assert.equal(reference.state.phase,"conflict");
              const declarationRound=json(reference.snapshot());
              const warDeclaration=reference.state.pending!;
              assert.ok(warDeclaration.options.some(option=>option.id==="declare-war"));
              reference=load(declarationRound);
              open();
              apply(warDeclaration.chooserSeat,answer("war-decline-turn-four",["decline"],warDeclaration.decisionId));
              assert.ok(reference.state.pending?.options.some(option=>option.id==="declare-war"));
              reference=load(declarationRound);
              open();
              apply(warDeclaration.chooserSeat,answer("war-declare-turn-four",["declare-war"],warDeclaration.decisionId));
              const warTarget=reference.state.pending!;
              assert.equal(warTarget.kind,"war-target");
              assert.deepStrictEqual(warTarget.options,[
                {id:"war-seat:a",label:"Attack A"},
                {id:"war-seat:b",label:"Attack B"},
              ]);
              assert.deepStrictEqual(reference.state.conflicts,pastConflicts);
              reference=load(json(reference.snapshot()));
              open();
              apply(warTarget.chooserSeat,answer("war-target-self-turn-four",
                [`war-seat:${warTarget.chooserSeat}`],warTarget.decisionId),"That is not a legal choice.");
              const aim=answer("war-target-turn-four",[warTarget.options[0].id],warTarget.decisionId);
              apply(warTarget.chooserSeat,aim);
              const declaredWar=reference.state.conflicts.at(-1)!;
              assert.equal(declaredWar.type,"military");
              assert.equal(declaredWar.status,"declared");
              assert.equal(declaredWar.warDefenderSeat,"a");
              assert.equal(declaredWar.initiationInfluenceCost,0);
              assert.deepStrictEqual(reference.state.conflicts.slice(0,-1),pastConflicts);
              reference=load(json(reference.snapshot()));
              open();
              apply(warTarget.chooserSeat,aim);
              const followingWar=reference.state.pending!;
              apply(followingWar.chooserSeat,answer("war-next-decline",["decline"],followingWar.decisionId));
              const lastWar=reference.state.pending!;
              apply(lastWar.chooserSeat,answer("war-reveal",["decline"],lastWar.decisionId));
              assert.equal(reference.state.phase,"action");
              assert.equal(reference.state.conflicts.at(-1)?.status,"initiated");
              assert.equal(reference.state.conflicts.at(-1)?.initiatedTurn,4);
              assert.equal(reference.state.conflicts.at(-1)?.cardInstanceId,null);
              const wartimeAction=reference.state.pending!;
              const injury=wartimeAction.options.find(option=>option.id.startsWith("play:")
                && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.direct-damage");
              assert.ok(injury);
              const possibleTargets=Object.values(reference.state.instances)
                .filter(card=>reference.state.factions.some(seat=>seat.ambassadorInstanceId===card.id))
                .map(card=>card.id);
              assert.deepStrictEqual(json(injury),{
                id:injury.id,influenceCost:0,targetRefs:possibleTargets,label:"Play Fixture Injury. Influence 0.",
              });
              assert.ok(wartimeAction.options.every(option=>!option.id.startsWith("support:")
                && !option.id.startsWith("oppose:")));
              reference=load(json(reference.snapshot()));
              open();
              const beforeInjury=json(reference.snapshot());
              const openInjury=answer("injury-open",[injury.id],wartimeAction.decisionId);
              apply(wartimeAction.chooserSeat,openInjury);
              const injuryTarget=reference.state.pending!;
              assert.equal(injuryTarget.kind,"target");
              assert.deepStrictEqual(injuryTarget.options.map(option=>option.id),possibleTargets);
              assert.equal(reference.state.instances[injury.id.slice(5)].zone,"hand");
              assert.deepStrictEqual(reference.state.actionChances,beforeInjury.actionChances);
              const injuryCheckpoint=json(reference.snapshot());
              reference=load(injuryCheckpoint);
              open();
              apply(wartimeAction.chooserSeat,openInjury);
              apply(injuryTarget.chooserSeat,answer("injury-invalid-target",[injury.id.slice(5)],injuryTarget.decisionId),
                "That is not a legal choice.");
              const injured=reference.state.factions.find(seat=>seat.seatId==="a")!.ambassadorInstanceId!;
              const chooseInjury=answer("injury-effect",[injured],injuryTarget.decisionId);
              const alteredTarget=json(reference.snapshot());
              (alteredTarget.pending!.resume.targetGenerations as Record<string,number>)[injured]=2;
              ask({op:"load",snapshot:alteredTarget,...loadArgs},null);
              ask({op:"apply",actor:injuryTarget.chooserSeat,command:chooseInjury},{status:"needs-gameplay"});
              ask({op:"snapshot"},alteredTarget);
              open();
              apply(injuryTarget.chooserSeat,chooseInjury);
              if (normalDamage) {
                assert.equal(reference.state.instances[injured].normalDamage,3);
                assert.equal(reference.state.instances[injured].neutralized,false);
                for (let i=0;i<3;i++) {
                  const action=reference.state.pending!;
                  apply(action.chooserSeat,answer(`normal-injury-pass-${i}`,["pass"],action.decisionId));
                }
                assert.equal(reference.state.phase,"draw");
                for (let i=0;i<6;i++) {
                  const draw=reference.state.pending!;
                  apply(draw.chooserSeat,answer(`normal-injury-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
                }
                assert.equal(reference.state.turn,5);
                assert.equal(reference.state.instances[injured].normalDamage,3);
                assert.deepStrictEqual(reference.state.events.at(-1)?.data?.initiative,{
                  turn:5,ranked:[
                    {seatId:"a",rating:3,abilities:[0,1,1,0]},
                    {seatId:"b",rating:4,abilities:[1,4,4,1]},
                    {seatId:"c",rating:5,abilities:[1,4,4,1]},
                  ],
                });
                assert.equal(reference.state.instances[injured].beginningTurnPsi?.value,1);
                const injuredReady=json(reference.snapshot());
                const declare=reference.state.pending!;
                const intrigue=declare.options.find(option=>option.id.startsWith("declare:")
                  && reference.state.instances[option.id.slice(8)]?.definitionId==="fixture.conflict.damaged-intrigue");
                assert.ok(intrigue);
                apply("a",answer("damaged-intrigue-declare",[intrigue.id],declare.decisionId));
                for (let i=0;i<2;i++) {
                  const pending=reference.state.pending!;
                  apply(pending.chooserSeat,answer(`damaged-intrigue-decline-${i}`,["decline"],pending.decisionId));
                }
                const damagedAction=reference.state.pending!;
                assert.equal(damagedAction.chooserSeat,"a");
                const support=damagedAction.options.find(option=>option.id.startsWith(`support:${injured}:`));
                assert.ok(support && "participationStrength" in support);
                assert.equal(support.participationStrength,1);
                reference=load(json(reference.snapshot()));
                open();
                apply("a",answer("damaged-intrigue-support",[support!.id],damagedAction.decisionId));
                for (let i=0;i<3;i++) {
                  const pending=reference.state.pending!;
                  apply(pending.chooserSeat,answer(`damaged-intrigue-pass-${i}`,["pass"],pending.decisionId));
                }
                const damagedResult=json(reference.state.conflicts.at(-1)!);
                assert.equal(damagedResult.status,"resolved");
                assert.equal(damagedResult.support,1);
                assert.equal(damagedResult.won,true);
                for (let i=0;i<6;i++) {
                  const draw=reference.state.pending!;
                  apply(draw.chooserSeat,answer(`damaged-intrigue-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
                }
                assert.equal(reference.state.turn,6);
                for (let i=0;i<3;i++) {
                  const declaration=reference.state.pending!;
                  apply(declaration.chooserSeat,answer(`damaged-intrigue-next-decline-${i}`,["decline"],declaration.decisionId));
                }
                const recover=reference.state.pending!;
                apply("a",answer("damaged-intrigue-heal",[`heal:${injured}`],recover.decisionId));
                assert.deepStrictEqual(reference.state.conflicts.at(-1),damagedResult);
                const next=reference.state.pending!;
                const resume=answer("damaged-intrigue-resume",["pass"],next.decisionId);
                const wrongScore=json(reference.snapshot());
                wrongScore.conflicts.at(-1)!.support=4;
                ask({op:"load",snapshot:wrongScore,...loadArgs},null);
                ask({op:"apply",actor:next.chooserSeat,command:resume},{status:"needs-gameplay"});
                ask({op:"snapshot"},wrongScore);
                reference=load(json(reference.snapshot()));
                open();
                apply(next.chooserSeat,resume);
                reference=load(injuredReady);
                open();
                for (let i=0;i<3;i++) {
                  const declaration=reference.state.pending!;
                  apply(declaration.chooserSeat,answer(`normal-injury-decline-${i}`,["decline"],declaration.decisionId));
                }
                const action=reference.state.pending!;
                assert.equal(action.chooserSeat,"a");
                const option=action.options.find(option=>option.id===`heal:${injured}`);
                assert.deepStrictEqual(option,{
                  id:`heal:${injured}`,label:"Heal Fixture Human Ambassador.",
                  recoveryChoices:[{sourceRef:injured,targetRef:injured,normalRemoved:3,severeRemoved:0,unneutralizes:false,influenceCost:0}],
                });
                apply("a",answer("normal-injury-heal",[option!.id],action.decisionId));
                assert.equal(reference.state.instances[injured].normalDamage,0);
                assert.equal(reference.state.instances[injured].beginningTurnPsi?.value,1);
                const healed=reference.state.pending!;
                reference=load(json(reference.snapshot()));
                open();
                apply(healed.chooserSeat,answer("normal-injury-healed-pass",["pass"],healed.decisionId));
                for (let i=1;i<3;i++) {
                  const action=reference.state.pending!;
                  apply(action.chooserSeat,answer(`normal-injury-healed-pass-${i}`,["pass"],action.decisionId));
                }
                assert.equal(reference.state.phase,"draw");
                for (let i=0;i<6;i++) {
                  const draw=reference.state.pending!;
                  apply(draw.chooserSeat,answer(`normal-injury-recovered-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
                }
                assert.equal(reference.state.turn,6);
                assert.equal(reference.state.instances[injured].normalDamage,0);
                assert.equal(reference.state.instances[injured].rotated,false);
                assert.equal(reference.state.instances[injured].beginningTurnPsi?.value,4);
                assert.deepStrictEqual(reference.state.factions.find(seat=>seat.seatId==="a")!.healRotations,[]);
                check(name,queue);
                return;
              }
              assert.equal(reference.state.instances[injury.id.slice(5)].zone,"discard");
              assert.equal(reference.state.instances[injured].neutralized,true);
              assert.equal(reference.state.instances[injured].normalDamage,0);
              assert.equal(reference.state.instances[injured].severeDamage,2);
              assert.deepStrictEqual(reference.state.neutralizationHistory,[{
                id:injured,generation:1,seatId:"a",turn:4,
              }]);
              assert.deepStrictEqual(reference.state.eventPlays.at(-1)?.conflictIds,[declaredWar.id]);
              assert.deepStrictEqual(reference.state.paymentReceipts,beforeInjury.paymentReceipts);
              const injuredCheckpoint=json(reference.snapshot());
              reference=load(injuredCheckpoint);
              open();
              apply(injuryTarget.chooserSeat,chooseInjury);
              const afterInjury=reference.state.pending!;
              const passAfterInjury=answer("injury-next-pass",["pass"],afterInjury.decisionId);
              const wrongDamage=json(reference.snapshot());
              wrongDamage.instances[injured].severeDamage=1;
              ask({op:"load",snapshot:wrongDamage,...loadArgs},null);
              ask({op:"apply",actor:afterInjury.chooserSeat,command:passAfterInjury},{status:"needs-gameplay"});
              ask({op:"snapshot"},wrongDamage);
              open();
              apply(afterInjury.chooserSeat,passAfterInjury);
              assert.equal(reference.state.pending!.chooserSeat,"a");
              assert.ok(reference.state.pending!.options.every(option=>
                !option.id.startsWith("build") && !option.id.startsWith("sponsor:")));
              const neutralizedActor=reference.state.pending!;
              apply(neutralizedActor.chooserSeat,answer("injury-neutralized-pass",["pass"],neutralizedActor.decisionId));
              const finalWarAction=reference.state.pending!;
              apply(finalWarAction.chooserSeat,answer("injury-war-resolution",["pass"],finalWarAction.decisionId));
              assert.equal(reference.state.phase,"draw");
              const militaryOutcome=reference.state.conflicts.at(-1)!;
              assert.equal(militaryOutcome.id,declaredWar.id);
              assert.equal(militaryOutcome.status,"resolved");
              assert.equal(militaryOutcome.contested,false);
              assert.equal(militaryOutcome.support,0);
              assert.equal(militaryOutcome.won,true);
              assert.equal(reference.state.factions.find(seat=>seat.seatId==="a")?.influenceRating,3);
              assert.equal(reference.state.factions.find(seat=>seat.seatId==="c")?.influenceRating,5);
              assert.equal(reference.state.tensions["first->human"],3);
              assert.equal(reference.state.tensions["human->first"],2);
              assert.equal(reference.state.operations.at(-1)?.conflictId,militaryOutcome.id);
              assert.equal(reference.state.operations.at(-1)?.amount,1);
              const warDrawCheckpoint=json(reference.snapshot());
              reference=load(warDrawCheckpoint);
              open();
              const warDiscard=reference.state.pending!;
              const freeDraw=answer("war-after-injury-free",["none"],warDiscard.decisionId);
              const wrongReward=json(reference.snapshot());
              wrongReward.operations.at(-1)!.amount=2;
              ask({op:"load",snapshot:wrongReward,...loadArgs},null);
              ask({op:"apply",actor:warDiscard.chooserSeat,command:freeDraw},{status:"needs-gameplay"});
              ask({op:"snapshot"},wrongReward);
              open();
              apply(warDiscard.chooserSeat,freeDraw);
              const warBuy=reference.state.pending!;
              const beforePurchase=json(reference.snapshot());
              apply(warBuy.chooserSeat,answer("war-after-injury-buy",["buy"],warBuy.decisionId));
              assert.equal(reference.state.instances[injured].severeDamage,2);
              reference=load(beforePurchase);
              open();
              apply(warBuy.chooserSeat,answer("war-after-injury-decline-buy",["decline"],warBuy.decisionId));
              for (let i=0;i<4;i++) {
                const draw=reference.state.pending!;
                const response=answer(`war-after-injury-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId);
                apply(draw.chooserSeat,response);
              }
              assert.equal(reference.state.turn,5);
              assert.equal(reference.state.phase,"conflict");
              assert.deepStrictEqual(reference.state.initiative,["a","b","c"]);
              assert.deepStrictEqual(reference.state.events.at(-1)?.data?.initiative,{
                turn:5,ranked:[
                  {seatId:"a",rating:3,abilities:[0,0,0,0]},
                  {seatId:"b",rating:4,abilities:[1,1,0,1]},
                  {seatId:"c",rating:5,abilities:[1,1,0,1]},
                ],
              });
              assert.deepStrictEqual(reference.state.neutralizationHistory,[]);
              assert.equal(reference.state.instances[injured].neutralized,true);
              assert.equal(reference.state.instances[injured].severeDamage,2);
              assert.equal(reference.state.instances[injured].neutralizedAtTurn,4);
              assert.equal(reference.state.warObservedTurn,5);
              assert.deepStrictEqual(reference.state.conflicts.at(-1),militaryOutcome);
              const postwarReady=json(reference.snapshot());
              reference=load(postwarReady);
              open();
              const secondWar=reference.state.pending!;
              apply(secondWar.chooserSeat,command("war-ready-preference-enable","setPreference",{autoDeclineOptional:true}));
              assert.equal(reference.state.pending!.decisionId,secondWar.decisionId);
              apply(secondWar.chooserSeat,command("war-ready-preference-disable","setPreference",{autoDeclineOptional:false}));
              const declareAgain=answer("war-after-ready-declare",["declare-war"],secondWar.decisionId);
              const badArchive=json(reference.snapshot());
              badArchive.operations.at(-1)!.amount=2;
              ask({op:"load",snapshot:badArchive,...loadArgs},null);
              ask({op:"apply",actor:secondWar.chooserSeat,command:declareAgain},{status:"needs-gameplay"});
              ask({op:"snapshot"},badArchive);
              open();
              apply(secondWar.chooserSeat,declareAgain);
              const secondWarTarget=reference.state.pending!;
              assert.equal(secondWarTarget.kind,"war-target");
              reference=load(json(reference.snapshot()));
              open();
              apply(secondWarTarget.chooserSeat,answer("war-after-ready-target",["war-seat:c"],secondWarTarget.decisionId));
              assert.equal(reference.state.conflicts.at(-1)?.warDefenderSeat,"c");
              assert.equal(reference.state.conflicts.at(-1)?.declaredTurn,5);
              assert.deepStrictEqual(reference.state.conflicts.at(-2),militaryOutcome);
              for (let i=0;i<2;i++) {
                const declaration=reference.state.pending!;
                assert.equal(declaration.kind,"declare");
                apply(declaration.chooserSeat,answer(`second-war-decline-${i}`,["decline"],declaration.decisionId));
              }
              const beforeHeal=json(reference.snapshot());
              const healPrompt=reference.state.pending!;
              const healOption=healPrompt.options.find(option=>option.id===`heal:${injured}`);
              assert.deepStrictEqual(healOption,{
                id:`heal:${injured}`,
                recoveryChoices:[{sourceRef:injured,targetRef:injured,normalRemoved:0,severeRemoved:1,unneutralizes:false,influenceCost:0}],
                label:"Heal Fixture Human Ambassador.",
              });
              reference=load(beforeHeal);
              open();
              const heal=answer("war-ambassador-heal",[healOption!.id],healPrompt.decisionId);
              apply(healPrompt.chooserSeat,heal);
              assert.equal(reference.state.instances[injured].severeDamage,1);
              assert.equal(reference.state.instances[injured].neutralized,true);
              assert.equal(reference.state.instances[injured].rotated,true);
              assert.deepStrictEqual(reference.state.factions.find(seat=>seat.seatId==="a")!.healRotations,[injured]);
              assert.equal(reference.state.sourceActions?.at(-1)?.key,"heal");
              assert.deepStrictEqual(reference.state.paymentReceipts,beforeHeal.paymentReceipts);
              const healed=json(reference.snapshot());
              const nextAfterHeal=reference.state.pending!;
              const nextPass=answer("war-heal-pass-0",["pass"],nextAfterHeal.decisionId);
              const badHeal=json(healed);
              badHeal.sourceActions!.at(-1)!.generation=2;
              ask({op:"load",snapshot:badHeal,...loadArgs},null);
              ask({op:"apply",actor:nextAfterHeal.chooserSeat,command:nextPass},{status:"needs-gameplay"});
              ask({op:"snapshot"},badHeal);
              reference=load(healed);
              open();
              apply(healPrompt.chooserSeat,heal);
              apply(nextAfterHeal.chooserSeat,nextPass);
              for (let i=1;i<3;i++) {
                const action=reference.state.pending!;
                apply(action.chooserSeat,answer(`war-heal-pass-${i}`,["pass"],action.decisionId));
              }
              assert.equal(reference.state.phase,"draw");
              for (let i=0;i<6;i++) {
                const draw=reference.state.pending!;
                apply(draw.chooserSeat,answer(`war-heal-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
              }
              assert.equal(reference.state.turn,6);
              assert.equal(reference.state.instances[injured].severeDamage,1);
              assert.equal(reference.state.instances[injured].rotated,true);
              assert.deepStrictEqual(reference.state.factions.find(seat=>seat.seatId==="a")!.healRotations,[]);
              const afterHealReady=json(reference.snapshot());
              reference=load(afterHealReady);
              open();
              const nextDeclaration=reference.state.pending!;
              apply(nextDeclaration.chooserSeat,answer("war-heal-next-declaration",["decline"],nextDeclaration.decisionId));

              reference=load(beforeHeal);
              open();
              for (let i=0;i<3;i++) {
                const action=reference.state.pending!;
                if (i===2) {
                  reference=load(json(reference.snapshot()));
                  open();
                }
                apply(action.chooserSeat,answer(`second-war-pass-${i}`,["pass"],action.decisionId));
              }
              assert.equal(reference.state.phase,"draw");
              const secondOutcome=reference.state.conflicts.at(-1)!;
              assert.equal(secondOutcome.status,"resolved");
              assert.equal(secondOutcome.won,true);
              assert.equal(secondOutcome.contested,false);
              assert.equal(reference.state.tensions["first->human"],3);
              assert.equal(reference.state.tensions["human->first"],3);
              assert.equal(reference.state.factions.find(seat=>seat.seatId==="a")!.influenceRating,4);
              assert.equal(reference.state.factions.find(seat=>seat.seatId==="c")!.influenceRating,4);
              assert.equal(reference.state.factions.find(seat=>seat.seatId==="c")!.lastTargetOfWonWarTurn,5);
              assert.deepStrictEqual(reference.state.operations.filter(op=>op.kind==="gainInfluence").map(op=>[op.conflictId,op.amount]),[
                [militaryOutcome.id,1],[secondOutcome.id,1],
              ]);
              assert.deepStrictEqual(reference.state.leadersWorldConflictLosses?.map(loss=>[loss.turn,loss.conflictId]),[
                [4,militaryOutcome.id],[5,secondOutcome.id],
              ]);
              const secondDraw=reference.state.pending!;
              const secondFree=answer("second-war-free",["none"],secondDraw.decisionId);
              const badTension=json(reference.snapshot());
              badTension.changeLog.at(-1)!.before=3;
              ask({op:"load",snapshot:badTension,...loadArgs},null);
              ask({op:"apply",actor:secondDraw.chooserSeat,command:secondFree},{status:"needs-gameplay"});
              ask({op:"snapshot"},badTension);
              reference=load(json(reference.snapshot()));
              open();
              apply(secondDraw.chooserSeat,secondFree);

              reference=load(postwarReady);
              open();
              for (const seat of ["a","b","c"]) {
                const declaration=reference.state.pending!;
                assert.equal(declaration.chooserSeat,seat);
                apply(seat,answer(`war-repeat-direction-${seat}`,[seat==="c"?"declare-war":"decline"],declaration.decisionId));
              }
              const repeatTarget=reference.state.pending!;
              apply("c",answer("war-repeat-target",["war-seat:a"],repeatTarget.decisionId));
              for (let i=0;i<3;i++) {
                const action=reference.state.pending!;
                apply(action.chooserSeat,answer(`war-repeat-pass-${i}`,["pass"],action.decisionId));
              }
              assert.equal(reference.state.phase,"draw");
              assert.equal(reference.state.tensions["first->human"],4);
              assert.equal(reference.state.tensions["human->first"],2);
              assert.deepStrictEqual(reference.state.factions.map(seat=>[seat.seatId,seat.influenceRating]),[
                ["a",3],["b",4],["c",5],
              ]);
              assert.equal(reference.state.factions.find(seat=>seat.seatId==="a")!.lastTargetOfWonWarTurn,5);
              assert.equal(reference.state.leadersWorldConflictLosses?.length,1);
              assert.equal(reference.state.operations.filter(op=>op.kind==="gainInfluence").length,1);
              assert.equal(reference.state.changeLog.at(-1)!.before,3);
              reference=load(json(reference.snapshot()));
              open();
              const repeatDraw=reference.state.pending!;
              apply(repeatDraw.chooserSeat,answer("war-repeat-free",["none"],repeatDraw.decisionId));
              reference=load(beforeWar);
              open();
              apply(thirdRound.chooserSeat,answer("third-round-first-pass",["pass"],thirdRound.decisionId));
              const build=reference.state.pending!;
              const unbuild=build.options.find(option=>option.id.startsWith("play:")
                && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.reverse-build");
              assert.ok(unbuild);
              apply(build.chooserSeat,answer("unbuild-no-source",[unbuild.id],build.decisionId),"There is no build to examine.");
              const builder=reference.state.factions.find(seat=>seat.seatId===build.chooserSeat)!.ambassadorInstanceId!;
              const previous=priorActions.slice().reverse().find(action=>action.sourceId===builder);
              assert.ok(previous && previous.turn===2);
              apply(build.chooserSeat,answer("third-round-build",["build"],build.decisionId));
              const receipt=reference.state.paymentReceipts?.at(-1);
              assert.equal(receipt?.ordinary,3);
              assert.equal(JSON.parse(receipt!.actionKey!)[6],previous.id);
              assert.deepStrictEqual(reference.state.sourceActions?.slice(0,-1),priorActions);
              assert.ok(reference.state.nativeCharacterActions?.every(entry=>entry.turn>=2));
              assert.deepStrictEqual(reference.state.conflicts,pastConflicts);
              reference=load(json(reference.snapshot()));
              open();
              const nextAction=reference.state.pending!;
              apply(nextAction.chooserSeat,answer("third-round-pass",["pass"],nextAction.decisionId));
              const secondPass=reference.state.pending!;
              apply(secondPass.chooserSeat,answer("third-round-pass-second",["pass"],secondPass.decisionId));
              const attempt=reference.state.pending!;
              assert.equal(attempt.chooserSeat,build.chooserSeat);
              reference=load(json(reference.snapshot()));
              open();
              const operations=json(reference.state.operations);
              const eventsBefore=reference.state.events.length;
              apply(attempt.chooserSeat,answer("third-round-unbuild",[unbuild.id],attempt.decisionId));
              assert.deepStrictEqual(reference.state.operations,operations);
              assert.equal(reference.state.instances[unbuild.id.slice(5)].zone,"discard");
              assert.deepStrictEqual(reference.state.events.slice(eventsBefore).map(event=>event.summary),[
                "Building influence is not reversed.",
                "A plays Fixture Unbuild.",
              ]);
              reference=load(json(reference.snapshot()));
              open();
              const victoryAction=reference.state.pending!;
              const babylon=victoryAction.options.find(option=>option.id.startsWith("play:")
                && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.babylon");
              assert.ok(babylon);
              apply(victoryAction.chooserSeat,answer("third-round-babylon",[babylon.id],victoryAction.decisionId));
              for (let i=0;i<started.initiative.length;i++) {
                const pass=reference.state.pending!;
                apply(pass.chooserSeat,answer(`third-round-final-pass-${i}`,["pass"],pass.decisionId));
              }
              assert.equal(reference.state.phase,"draw");
              reference=load(json(reference.snapshot()));
              open();
              for (let i=0;reference.state.phase==="draw";i++) {
                assert.ok(i<started.initiative.length*2);
                const draw=reference.state.pending!;
                apply(draw.chooserSeat,answer(`third-round-draw-${i}`,[draw.kind==="buy"?"decline":"none"],draw.decisionId));
              }
              assert.equal(reference.state.status,"finished");
              assert.deepStrictEqual(reference.state.winners,[{seatId:attempt.chooserSeat,method:"babylon-5"}]);
              assert.deepStrictEqual(reference.state.conflicts,pastConflicts);
              reference=load(json(reference.snapshot()));
              open();
              snapshot();
            }
          }
          if (!privateRandom && !priorityConflict && !participation) {
            for (let i=0;reference.state.phase==="draw";i++) {
              assert.ok(i<started.initiative.length*2);
              const decision = reference.state.pending!;
              apply(decision.chooserSeat,answer(`resolve-finish-draw-${i}`,[decision.kind==="buy"?"decline":"none"],decision.decisionId));
            }
            assert.equal(reference.state.turn,2);
            assert.deepStrictEqual(reference.state.conflicts.map(conflict=>conflict.id),activeConflicts);
            assert.ok(reference.state.conflicts.every(conflict=>conflict.status==="resolved"));
            assert.equal(reference.state.pending!.kind,"declare");
          }

          reference = load(started);
          open();
          for (const seatId of started.initiative) {
            const decision = reference.state.pending!;
            apply(seatId,answer(`round-decline-${seatId}`,["decline"],decision.decisionId));
          }
          assert.equal(reference.state.pending?.kind,"action");
          assert.equal(reference.state.conflicts.length,0);
        }
      }
      reference = load(ready);
    } else if (turnOne==="all-decline" || !variant
      && completeReference.state.factions.find(seat=>seat.seatId===completeReference.state.initiative[0])?.race==="Human") {
      apply("c",finalOpening);
      assert.equal(reference.state.phase,"action");
      assert.equal(reference.state.conflicts.length,0);
      assert.ok(reference.state.factions.every(seat=>seat.conflictDeclared));
      assert.ok(reference.state.pending!.options.some(option=>option.id==="build"));
      if (turnOne==="all-decline") {
        assert.ok(reference.state.pending!.options.some(option=>option.label==="Play Fixture Windfall. Influence 0."));
        reference = load(json(reference.snapshot()));
        open();
        const answerAction = (id:string, option:string) => command(id,"submitChoice",{
          decisionId:reference.state.pending!.decisionId,optionIds:[option],
        });
        const actionStart = json(reference.snapshot());
        const first = reference.state.pending!.chooserSeat;
        const wrongSeat = reference.state.initiative.find(seat=>seat!==first)!;
        apply(wrongSeat,answerAction("action-wrong-seat","pass"),"It is not your decision.");
        const stale = answerAction("action-stale-decision","pass");
        stale.args.decisionId = "stale";
        apply(first,stale,"That decision is no longer current.");
        apply(first,answerAction("action-invalid-option","invalid"),"That is not a legal choice.");
        const windfall = reference.state.pending!.options.find(option=>option.label==="Play Fixture Windfall. Influence 0.")!;
        const beforeWindfall = json(reference.snapshot());
        const windfallCommand = answerAction("action-windfall",windfall.id);
        const originalRating = reference.state.factions.find(seat=>seat.seatId===first)!.influenceRating;
        apply(first,windfallCommand);
        const played = reference.state.eventPlays.at(-1)!;
        const operation = reference.state.operations.at(-1)!;
        assert.equal(reference.state.factions.find(seat=>seat.seatId===first)!.influenceRating,originalRating+1);
        assert.ok(played.sourceInstanceId);
        assert.equal(reference.state.instances[played.sourceInstanceId].zone,"discard");
        assert.deepStrictEqual(played.operationIds,[operation.id]);
        assert.equal(operation.sourceInstanceId,played.sourceInstanceId);
        assert.equal(operation.reversible,true);
        const invalidWindfall = json(reference.snapshot());
        invalidWindfall.operations.at(-1)!.amount++;
        ask({op:"load",snapshot:invalidWindfall,...loadArgs},null);
        ask({op:"apply",actor:reference.state.pending!.chooserSeat,command:answerAction("action-corrupt-windfall","pass")},
          {status:"needs-gameplay"});
        ask({op:"snapshot"},invalidWindfall);
        reference = load(json(reference.snapshot()));
        open();
        const windfallVersion = reference.state.version;
        apply(first,windfallCommand);
        assert.equal(reference.state.version,windfallVersion);
        apply(reference.state.pending!.chooserSeat,answerAction("action-after-windfall","pass"));
        reference = load(beforeWindfall);
        open();
        const pass = answerAction("action-first-pass","pass");
        apply(first,pass);
        assert.deepStrictEqual(reference.state.passMarks,[first]);

        const second = reference.state.pending!.chooserSeat;
        const builder = reference.state.factions.find(seat=>seat.seatId===second)!;
        const ambassador = builder.ambassadorInstanceId!;
        const build = answerAction("action-explicit-build",`build:${ambassador}`);
        apply(second,build);
        assert.equal(reference.state.factions.find(seat=>seat.seatId===second)?.influenceRating,5);
        assert.equal(reference.state.instances[ambassador].rotated,true);
        assert.deepStrictEqual(reference.state.passMarks,[]);
        const built = json(reference.snapshot());
        const invalidBuild = json(built);
        invalidBuild.paymentReceipts![0].amount = 2;
        ask({op:"load",snapshot:invalidBuild,...loadArgs},null);
        ask({op:"apply",actor:built.pending!.chooserSeat,command:answerAction("action-invalid-payment","pass")},
          {status:"needs-gameplay"});
        ask({op:"snapshot"},invalidBuild);
        reference = load(built);
        open();
        apply(second,build);
        assert.equal(reference.state.version,built.version);

        apply(reference.state.pending!.chooserSeat,answerAction("action-default-build","build"));
        for (let i=0;i<reference.state.initiative.length-1;i++) {
          const prompt = reference.state.pending!;
          if (prompt.chooserSeat===second) {
            assert.ok(!prompt.options.some(option=>option.id==="build" || option.id.startsWith("sponsor:")));
          }
          apply(prompt.chooserSeat,answerAction(`action-pass-${i}`,"pass"));
        }
        apply(reference.state.pending!.chooserSeat,answerAction("action-final-pass","pass"));
        assert.equal(reference.state.phase,"draw");
        assert.equal(reference.state.pending!.kind,"discard");
        const firstDraw = reference.state.pending!.chooserSeat;
        const discarded = reference.state.pending!.options.find(option=>option.id.startsWith("discard:"))!.id;
        apply(firstDraw,answerAction("draw-discard",discarded));
        assert.equal(reference.state.instances[discarded.slice(8)].zone,"discard");
        assert.equal(reference.state.pending!.kind,"discard");
        const nextFree = reference.state.deckOrder[firstDraw][0];
        apply(firstDraw,answerAction("draw-free","none"));
        assert.equal(reference.state.instances[nextFree].zone,"hand");
        assert.equal(reference.state.pending!.kind,"buy");
        const drawCheckpoint = json(reference.snapshot());
        reference = load(drawCheckpoint);
        open();
        const nextBought = reference.state.deckOrder[firstDraw][0];
        const buy = answerAction("draw-buy","buy");
        apply(firstDraw,buy);
        assert.equal(reference.state.instances[nextBought].zone,"hand");
        assert.equal(reference.state.factions.find(seat=>seat.seatId===firstDraw)!.appliedInfluence,3);
        assert.equal(reference.state.pending!.kind,"discard");
        apply(firstDraw,buy);
        const paidCheckpoint = json(reference.snapshot());
        const tamperedBuy = json(paidCheckpoint);
        tamperedBuy.paymentReceipts!.at(-1)!.amount = 2;
        ask({op:"load",snapshot:tamperedBuy,...loadArgs},null);
        ask({op:"apply",actor:paidCheckpoint.pending!.chooserSeat,command:answerAction("draw-tampered-buy","none")},
          {status:"needs-gameplay"});
        ask({op:"snapshot"},tamperedBuy);
        open();
        apply(reference.state.pending!.chooserSeat,answerAction("draw-second-free","none"));
        apply(reference.state.pending!.chooserSeat,answerAction("draw-end-ready","none"));
        assert.equal(reference.state.turn,2);
        assert.equal(reference.state.phase,"action");

        reference = load(actionStart);
        open();
        const sponsorFleet = (prefix:string, definitionId:string) => {
          const sponsor = reference.state.pending!.chooserSeat;
          const ambassador = reference.state.factions.find(seat=>seat.seatId===sponsor)!.ambassadorInstanceId!;
          const fleet = Object.values(reference.state.instances).find(card=>
            card.ownerSeat===sponsor && card.zone==="hand" && card.definitionId===definitionId)!;
          const sponsorChoice = prefix==="human-fleet"
            ? command(`${prefix}-sponsor`,"sponsor",{instanceId:fleet.id})
            : answerAction(`${prefix}-sponsor`,`sponsor:${fleet.id}`);
          apply(sponsor,sponsorChoice);
          assert.equal(reference.state.instances[fleet.id].entryGeneration,2);
          assert.equal(reference.state.instances[fleet.id].zone,"support");
          assert.equal(reference.state.instances[fleet.id].faceDown,false);
          assert.equal(reference.state.instances[fleet.id].rotated,false);
          assert.equal(reference.state.instances[ambassador].rotated,true);
          assert.equal(reference.state.factions.find(seat=>seat.seatId===sponsor)!.appliedInfluence,3);
          assert.equal(reference.state.pending!.resume.trigger,"characterSponsored");

          const firstResponse = reference.state.pending!;
          apply(sponsor===firstResponse.chooserSeat?wrongSeat:sponsor,
            answerAction(`${prefix}-wrong-responder`,"decline"),"It is not your decision.");
          if (prefix==="human-fleet") {
            const tampered = json(reference.snapshot());
            tampered.ongoingSponsorships![0].generation = 1;
            ask({op:"load",snapshot:tampered,...loadArgs},null);
            ask({op:"apply",actor:firstResponse.chooserSeat,command:answerAction("response-invalid-entry","decline")},
              {status:"needs-gameplay"});
            ask({op:"snapshot"},tampered);
          }
          for (const seat of reference.state.initiative) {
            assert.equal(reference.state.pending!.chooserSeat,seat);
            assert.deepStrictEqual(reference.state.pending!.options,[{id:"decline",label:"Continue"}]);
            const decline = answerAction(`${prefix}-continue-${seat}`,"decline");
            const midResponse = json(reference.snapshot());
            reference = load(midResponse);
            open();
            apply(sponsor,sponsorChoice);
            assert.equal(reference.state.version,midResponse.version);
            apply(seat,decline);
          }
          assert.equal(reference.state.pending!.kind,"action");
          assert.deepStrictEqual(reference.state.passMarks,[]);
          assert.equal(reference.state.ongoingSponsorships?.at(-1)?.paid,3);
        };
        const initialPrompt = reference.state.pending!;
        const actionPreference = command("action-preference","setPreference",{autoDeclineOptional:false});
        const invalidPrompt = json(actionStart);
        invalidPrompt.pending!.min = 2;
        ask({op:"load",snapshot:invalidPrompt,...loadArgs},null);
        ask({op:"apply",actor:initialPrompt.chooserSeat,command:actionPreference},{status:"needs-gameplay"});
        ask({op:"snapshot"},invalidPrompt);
        open();
        apply(initialPrompt.chooserSeat,actionPreference);
        assert.equal(reference.state.pending!.decisionId,initialPrompt.decisionId);
        const fleet = Object.values(reference.state.instances).find(card=>
          card.ownerSeat===initialPrompt.chooserSeat && card.zone==="hand" && card.definitionId==="fixture.human.cruiser")!;
        apply(initialPrompt.chooserSeat,command("manual-response-preference-sponsor","sponsor",{instanceId:fleet.id}));
        const manual = reference.state.pending!;
        const lastSeat = reference.state.initiative.at(-1)!;
        assert.notEqual(lastSeat,manual.chooserSeat);
        apply(lastSeat,command("response-tail-preference","setPreference",{autoDeclineOptional:true}));
        assert.equal(reference.state.pending!.decisionId,manual.decisionId);
        reference = load(json(reference.snapshot()));
        open();
        const respondAutomatically = command("response-current-preference","setPreference",{autoDeclineOptional:true});
        apply(manual.chooserSeat,respondAutomatically);
        assert.notEqual(reference.state.pending!.decisionId,manual.decisionId);
        assert.equal(reference.state.pending!.kind,"response");
        assert.equal(reference.state.events.at(-1)?.data?.commandActorSeatId,manual.chooserSeat);
        assert.equal(reference.state.events.at(-1)?.seatId,manual.chooserSeat);
        reference = load(json(reference.snapshot()));
        open();
        const afterToggle = reference.state.version;
        apply(manual.chooserSeat,respondAutomatically);
        assert.equal(reference.state.version,afterToggle);
        const lastManual = reference.state.pending!;
        apply(lastManual.chooserSeat,answerAction("response-middle-manual","decline"));
        assert.equal(reference.state.pending!.kind,"action");
        assert.equal(reference.state.events.at(-1)?.seatId,lastSeat);
        assert.equal(reference.state.events.at(-1)?.data?.commandActorSeatId,lastManual.chooserSeat);
        reference = load(actionStart);
        open();
        const aide = reference.state.pending!.options.find(option=>option.label.startsWith("Sponsor Fixture Aide"))!;
        for (const mode of ["leading","trailing","all"] as const) {
          const saved = json(actionStart);
          const order = saved.initiative;
          const automated = mode==="leading" ? order.slice(0,1) : mode==="trailing" ? order.slice(1) : order;
          saved.preferences = Object.fromEntries(automated.map(seat=>[seat,{autoDeclineOptional:true}]));
          reference = load(saved);
          open();
          const sponsor = reference.state.pending!.chooserSeat;
          const fleet = Object.values(reference.state.instances).find(card=>
            card.ownerSeat===sponsor && card.zone==="hand" && card.definitionId==="fixture.human.cruiser")!;
          const sponsorship = command(`sponsor-auto-${mode}`,"sponsor",{instanceId:fleet.id});
          const tail = reference.state.events.length;
          apply(sponsor,sponsorship);
          if (mode!=="all") assert.equal(reference.state.pending!.kind,"response");
          while (reference.state.pending!.kind==="response") {
            const resumed = json(reference.snapshot());
            reference = load(resumed);
            open();
            apply(sponsor,sponsorship);
            assert.equal(reference.state.version,resumed.version);
            const {chooserSeat} = reference.state.pending!;
            assert.ok(!automated.includes(chooserSeat));
            apply(chooserSeat,answerAction(`sponsor-continue-${mode}-${chooserSeat}`,"decline"));
          }
          assert.equal(reference.state.pending!.kind,"action");
          assert.equal(reference.state.pending!.chooserSeat,order[(saved.cursor+1)%order.length]);
          assert.deepStrictEqual(reference.state.events.slice(tail)
            .filter(event=>event.summary==="A determined choice was resolved automatically.")
            .map(event=>event.seatId),automated);
          assert.equal(reference.state.responseIndex,order.length);
        }
        reference = load(actionStart);
        open();
        blocked(first,answerAction("action-unported-character-sponsor",aide.id));
        sponsorFleet("human-fleet","fixture.human.cruiser");
        const duplicateOwner = reference.state.pending!.chooserSeat;
        const duplicate = Object.values(reference.state.instances).find(card=>
          card.ownerSeat===duplicateOwner && card.zone==="hand" && card.definitionId==="fixture.human.cruiser")!;
        assert.ok(!reference.state.pending!.options.some(option=>option.id===`sponsor:${duplicate.id}`));
        apply(duplicateOwner,answerAction("action-duplicate-limited-fleet",`sponsor:${duplicate.id}`),"That is not a legal choice.");
        apply(duplicateOwner,answerAction("action-pass-after-sponsor","pass"));
        sponsorFleet("narn-fleet","fixture.narn.cruiser");
        assert.equal(reference.state.sponsoredCardHistory?.length,2);
        assert.deepStrictEqual(reference.state.everEnteredNames,["Battle Fleet"]);
        apply(first,answerAction("action-pass-after-second-sponsor","pass"));
      }
      reference = load(ready);
    } else if (["owner:982","owner:826","owner:1692"].includes(variant?.definitionId??"")) {
      apply("c",finalOpening);
      assert.equal(reference.state.pending?.kind,"action");
      reference = load(ready);
    } else {
      blocked("c",finalOpening);
    }

    const invalidOrder = json(reference.snapshot());
    invalidOrder.deckOrder.b.push(invalidOrder.deckOrder.b[0]);
    ask({op:"load",snapshot:invalidOrder,eventCatalog,deckCatalogOrder},null);
    ask({op:"apply",actor:"c",command:command("opening-inconsistent","selectOpening",{})},{status:"needs-gameplay"});
    ask({op:"snapshot"},invalidOrder);
    if (variant?.gambler) {
      const advancedGambler = json(reference.snapshot());
      advancedGambler.factions[0].roundGambler!.cardsDrawn = 1;
      ask({op:"load",snapshot:advancedGambler,eventCatalog,deckCatalogOrder},null);
      ask({op:"apply",actor:"c",command:command("opening-gambler-advanced","selectOpening",{})},{status:"needs-gameplay"});
      ask({op:"snapshot"},advancedGambler);
    }
  }
  check(name,queue);
}

function compareShortMatch(ending: "concession" | "babylon-5" | "tied" = "concession",
  scenario?: "sponsorship" | "sponsorship-forced" | "character-sponsor" | "free-character-sponsor" | "character-sponsor-same-name" | "character-sponsor-same-name-no-rotation" | "character-sponsor-fleet" | "flagship-attachment" | "flagship-host-choice" | "flagship-same-name-host-choice" | "flagship-paired-military" | "flagship-paired-attack" | "flagship-lead-during-military" | "flagship-lead-mixed-conflicts" | "flagship-active-development" | "flagship-active-isa" | "flagship-foreign-war" | "flagship-location-war" | "flagship-location-defense" | "flagship-location-hold" | "flagship-location-siege-attack" | "flagship-location-counterattack" | "flagship-fleet-repair" | "flagship-fleet-repair-limited" | "flagship-fleet-repair-choice" | "flagship-location-repair" | "flagship-succession-rejected" | "flagship-succession-removal" | "flagship-succession-named" | "flagship-direct-named-replace" | "flagship-active-leader-replacement" | "fleet-military" | "fleet-military-attack" | "fleet-military-defender-loss" | "fleet-military-support-loss" | "draw-mixed" | "draw-all" | "draw-preference" | "windfall" | "isa" | "isa-surge" | "interleaved-setup" | "replacement-opening",
  powerVictory?: "standard" | "major-margin",
  autoPass?: "close-round" | "chain" | "skip",
  baseCatalog = catalog, corporateRepair?: "gift" | "loan", corporateWar=false, creditWar=false) {
  const normalVictory = ending !== "concession";
  const usesIsa = scenario==="isa" || scenario==="isa-surge";
  const interleaved = scenario==="interleaved-setup" || scenario==="replacement-opening";
  const fundedWar = corporateWar || creditWar;
  const sameNamePromotions = scenario==="character-sponsor-same-name" || scenario==="character-sponsor-same-name-no-rotation";
  const supportingRowCasualty = scenario==="fleet-military-support-loss";
  const losesDefendingFleet = scenario==="fleet-military-defender-loss" || supportingRowCasualty;
  const printedFleetCombat = scenario==="fleet-military-attack" || losesDefendingFleet;
  const printedMilitary = scenario==="fleet-military" || printedFleetCombat;
  const sameNameFleets = scenario==="flagship-same-name-host-choice";
  const pairedAttack = scenario==="flagship-paired-attack";
  const activeIsa = scenario==="flagship-active-isa";
  const locationHolds = scenario==="flagship-location-hold";
  const repairLimited = scenario==="flagship-fleet-repair-limited";
  const repairChoice = scenario==="flagship-fleet-repair-choice";
  const fleetRepair = scenario==="flagship-fleet-repair" || repairLimited || repairChoice;
  const locationRepair = scenario==="flagship-location-repair";
  const repairsAfterWar = fleetRepair || locationRepair;
  const successionRemoval = scenario==="flagship-succession-removal";
  const directReplacement = scenario==="flagship-direct-named-replace";
  const activeLeaderReplacement = scenario==="flagship-active-leader-replacement";
  const namedReplacement = scenario==="flagship-succession-named" || directReplacement || activeLeaderReplacement;
  const succession = scenario==="flagship-succession-rejected" || successionRemoval || namedReplacement;
  const siegeAttack = scenario==="flagship-location-siege-attack" || locationRepair;
  const counterattack = scenario==="flagship-location-counterattack" || fleetRepair || succession;
  const locationCombat = siegeAttack || counterattack;
  const locationDefense = scenario==="flagship-location-defense" || locationHolds || siegeAttack;
  const locationWar = scenario==="flagship-location-war" || locationDefense || counterattack;
  const foreignWar = locationWar || scenario==="flagship-foreign-war";
  const activeDevelopment = activeIsa || foreignWar || scenario==="flagship-active-development";
  const mixedConflictLead = activeDevelopment || scenario==="flagship-lead-mixed-conflicts";
  const activeMilitaryLead = mixedConflictLead || scenario==="flagship-lead-during-military";
  const pairedMilitary = pairedAttack || activeMilitaryLead || scenario==="flagship-paired-military";
  const flagshipHostChoice = scenario==="flagship-host-choice" || sameNameFleets || pairedMilitary;
  const flagshipAttachment = scenario==="flagship-attachment" || flagshipHostChoice;
  const fleetDevelopment = scenario==="character-sponsor-fleet" || printedMilitary || flagshipAttachment;
  const characterSponsor = scenario==="character-sponsor" || scenario==="free-character-sponsor" || sameNamePromotions || fleetDevelopment;
  const humanCharacter = scenario==="free-character-sponsor" || sameNamePromotions
    ? "fixture.human.zero-cost" : fleetDevelopment ? "fixture.human.officer" : "fixture.human.diplomat";
  const catalog = sameNamePromotions || printedFleetCombat || flagshipAttachment ? new Map(baseCatalog) : baseCatalog;
  const flagshipDefinition="owner:43";
  if (flagshipAttachment) {
    // Keep the real shared Agamemnon behavior and compress the funding turns.
    const flagship = catalog.get(flagshipDefinition)!;
    catalog.set(flagshipDefinition,{...flagship,printedCost:1});
    if (flagshipHostChoice) {
      const cruiser = catalog.get("fixture.human.cruiser")!;
      const id = "fixture.human.mundane";
      catalog.set(id,{...cruiser,id,name:sameNameFleets?cruiser.name:"Fixture Escort Fleet",identityKey:id,printedCost:1});
    }
    if (pairedMilitary) {
      // A contingency drawn before the Military round is outside this fixture.
      const id = "fixture.event.cancel";
      const reserve = catalog.get(mixedConflictLead?"fixture.conflict.diplomacy":humanCharacter)!;
      catalog.set(id,{...reserve,id,name:mixedConflictLead?reserve.name:"Fixture Human Reserve",identityKey:id});
    }
    if (activeIsa) {
      const founder = catalog.get("fixture.event.isa")!;
      const member = catalog.get("fixture.event.join-isa")!;
      // Keep the same opening and draws while exchanging these events' rules.
      catalog.set(member.id,{...founder,id:member.id,identityKey:member.identityKey});
      const windfall = catalog.get("fixture.event.gain-one")!;
      catalog.set(windfall.id,{...member,id:windfall.id,identityKey:windfall.identityKey});
    }
    if (foreignWar) {
      const war = catalog.get("fixture.event.war")!;
      const id = "fixture.event.gain-one";
      catalog.set(id,{...war,id,identityKey:id});
    }
    if (namedReplacement) {
      const officer=catalog.get("fixture.human.officer")!;
      const incoming=catalog.get("fixture.human.diplomat")!;
      catalog.set(officer.id,{...officer,name:"Ko'Dath"});
      catalog.set(incoming.id,{...incoming,name:"Na'Toth",behaviorRefsByRuleset:{"published-original-v1":"character.natoth"}});
    }
    if (successionRemoval) {
      // Preserve the deck order while ensuring the player has no character in hand at Succession.
      const event=catalog.get("fixture.event.gain-one")!;
      for (const id of ["fixture.human.diplomat","fixture.human.ability-four"]) {
        const character=catalog.get(id)!;
        catalog.set(id,{...event,id,identityKey:character.identityKey,name:character.name});
      }
    }
    if (repairsAfterWar) {
      // Keep the opening and draws while making the turn-eight event an ordinary shared-pack event.
      const succession=catalog.get("fixture.event.replace")!;
      const event=catalog.get("fixture.event.gain-one")!;
      catalog.set(succession.id,{...event,id:succession.id,identityKey:succession.identityKey,name:succession.name});
    }
    if (activeDevelopment) {
      const id = "fixture.human.veteran";
      const asset = catalog.get(locationWar?"fixture.human.outpost":"fixture.human.cruiser")!;
      const military = locationRepair?6:repairChoice?3:2;
      catalog.set(id,locationWar?{...asset,id,identityKey:id,printedAbilities:{...asset.printedAbilities,military}}
        :{...asset,id,name:"Fixture Reinforcement Fleet",identityKey:id,printedCost:1});
    }
    if (pairedAttack || locationHolds) {
      const rival = catalog.get("fixture.narn.cruiser")!;
      catalog.set(rival.id,{...rival,printedAbilities:{...rival.printedAbilities,military:locationHolds?2:7}});
    }
    const reserve=catalog.get("fixture.narn.diplomat")!;
    const id="fixture.narn.flagship-reserve";
    catalog.set(id,{...reserve,id,name:"Fixture Narn Reserve",identityKey:id});
    if (corporateRepair || fundedWar) {
      const id = "fixture.event.reverse-build";
      const funding = catalog.get(creditWar ? "owner:295" : "owner:707")!;
      catalog.set(id,{...funding,id,identityKey:id,printedCost:creditWar ? 4 : funding.printedCost});
    }
  }
  if (printedFleetCombat) {
    const cruiser = catalog.get("fixture.narn.cruiser")!;
    catalog.set(cruiser.id,{...cruiser,printedAbilities:{...cruiser.printedAbilities,military:losesDefendingFleet?6:1}});
    if (losesDefendingFleet && !supportingRowCasualty) {
      const officer = catalog.get(humanCharacter)!;
      catalog.set(officer.id,{...officer,printedAbilities:{...officer.printedAbilities,psi:3}});
    }
    const reserve = catalog.get("fixture.narn.diplomat")!;
    const id = "fixture.narn.military-reserve";
    catalog.set(id,{...reserve,id,name:"Fixture Narn Reserve",identityKey:id});
  }
  if (sameNamePromotions) {
    const copy = catalog.get("fixture.human.mundane")!;
    const volunteer = catalog.get(humanCharacter)!;
    catalog.set(copy.id,{...copy,name:volunteer.name,printedCost:volunteer.printedCost});
  }
  const load = (snapshot: MatchState) => loadWithCatalog(snapshot,catalog);
  const seats = [{seatId:"a",race:"Human",displayName:"A"},{seatId:"b",race:"Narn",displayName:"B"}];
  const decks = new Map(seats.map(seat=>[seat.seatId,starterDeck(seat.race,manifest.deckMinimum)]));
  if (characterSponsor) {
    // Keep the seeded draws in the development fixture on supported effects.
    const deck = decks.get("b")!;
    decks.set("b",{...deck,cards:deck.cards.map(card=>card.definitionId==="fixture.event.vote"
      ? {...card,definitionId:"fixture.event.reverse-build"}
      : printedFleetCombat && card.definitionId==="fixture.event.search"
        ? {...card,definitionId:"fixture.narn.military-reserve"} : card)});
    const human = decks.get("a")!;
    decks.set("a",{...human,cards:human.cards.map(card=>card.definitionId==="fixture.event.reverse-build"
      ? {...card,definitionId:"fixture.human.mundane"}
      : card.definitionId==="fixture.event.reverse-gain"
        ? {...card,definitionId:"fixture.event.join-isa"} : card)});
  }
  if (flagshipAttachment) {
    const deck = decks.get("a")!;
    decks.set("a",{...deck,cards:deck.cards.map(entry=>entry.definitionId==="fixture.event.gain-one"
      ? {...entry,definitionId:flagshipDefinition} : entry)});
    const rival=decks.get("b")!;
    decks.set("b",{...rival,cards:rival.cards.map(entry=>entry.definitionId==="fixture.event.search"
      ? {...entry,definitionId:"fixture.narn.flagship-reserve"} : entry)});
  }
  if (usesIsa) {
    for (const [seat,definitionId] of [["a","fixture.event.isa"],["b","fixture.event.join-isa"]]) {
      const deck = decks.get(seat)!;
      if (!deck.cards.some(card=>card.definitionId===definitionId)) {
        decks.set(seat,{...deck,cards:[...deck.cards,{definitionId,count:1}]});
      }
    }
  }
  const eventCatalog = Object.fromEntries([...new Set([...decks.values()].flatMap(deck=>deck.cards.map(card=>card.definitionId)))]
    .map(id=>[id,catalog.get(id)]));
  const deckCatalogOrder = Object.keys(eventCatalog).sort((a,b)=>a.localeCompare(b));
  const seed = scenario==="isa" ? 30 : normalVictory ? 22 : 5;
  const matchManifest = powerVictory ? {...manifest,victoryPower:7,majorMargin:powerVictory==="standard"?4:3} : manifest;
  let reference = new Engine(`resident-two-seat-${powerVictory ?? ending}${scenario ? `-${scenario}` : ""}${autoPass?`-${autoPass}`:""}`,matchManifest,
    seats.map(seat=>({...seat,factionId:seat.seatId,designations:[]})),seed,{catalog});
  const exchanges: Exchange[] = [];
  const open = () => exchanges.push({request:{op:"load",snapshot:json(reference.snapshot()),eventCatalog,deckCatalogOrder},expected:ok(null)});
  const command = (id:string,kind:string,args:Record<string,unknown>):MatchCommand=>({
    matchId:reference.state.matchId,commandId:id,expectedVersion:reference.state.version,kind,args,
  });
  const apply = (actor:string, cmd:MatchCommand, message?: string) => {
    const result = json(reference.apply(actor,cmd));
    assert.equal(result.error?.message,message);
    assert.equal(result.ok,message===undefined);
    exchanges.push({request:{op:"apply",actor,command:cmd},expected:ok({status:"recorded",result})});
    const snapshot = json(reference.snapshot());
    const recipients = [...seats.map(seat=>seat.seatId),"spectator"];
    const views = recipients.map(recipient=>json(reference.project(recipient)));
    exchanges.push({request:{op:"snapshot"},expected:ok(snapshot),inspect:actual=>{
      const resumed = load(actual as MatchState);
      // Reloading a pending cross-race declaration can change the insertion order of
      // optional conflict fields in TypeScript. The parity check still compares their values.
      if (!foreignWar) assert.equal(JSON.stringify(actual),JSON.stringify(snapshot));
      assert.deepStrictEqual(recipients.map(recipient=>json(resumed.project(recipient))),views);
    }});
  };
  const choose = (id:string, option:string) => {
    const {chooserSeat,decisionId,kind} = reference.state.pending!;
    const original = {actorId:"ignored-payload-seat",decisionId:"ignored-payload-decision"};
    const named = kind==="action" && (option==="pass" || option==="build")
      ? command(id,option,original)
      : kind==="declare" && option==="decline"
        ? command(id,"declineConflict",original)
        : kind==="action" && option.startsWith("play:")
          ? command(id,"playEvent",{...original,instanceId:option.slice(5)})
          : corporateRepair==="loan" && kind==="action" && option.startsWith("repair:")
            ? command(id,"repair",{...original,instanceId:option.slice(7)})
            : command(id,"submitChoice",{decisionId,optionIds:[option]});
    apply(chooserSeat,named);
    if (id !== "corporation-fleet-self" && (!corporateRepair || !id.startsWith("repair-funding-answer-"))) {
      assert.deepStrictEqual(reference.state.currentArgs,named.args);
    }
    return named;
  };

  open();
  if (scenario==="sponsorship" || scenario==="draw-mixed" || scenario==="draw-all") {
    const enabled = scenario==="draw-mixed" ? seats.filter(seat=>seat.seatId==="b") : seats;
    for (const {seatId} of enabled) {
      apply(seatId,command(`match-auto-preference-${seatId}`,"setPreference",{autoDeclineOptional:true}));
    }
  }
  if (ending==="babylon-5" && !scenario) {
    apply("b",command("match-set-preference","setPreference",{autoDeclineOptional:false}));
  }
  if (!interleaved) {
    for (const {seatId} of seats) apply(seatId,command(`match-ack-${seatId}`,"acknowledge",{}));
    for (const {seatId} of seats) apply(seatId,command(`match-deck-${seatId}`,"submitDeck",{deck:decks.get(seatId)}));
  }
  for (const {seatId,race} of seats) {
    if (interleaved) {
      const deck = decks.get(seatId)!;
      if (seatId==="b") {
        assert.equal(reference.state.openingsSelected.a,true);
        assert.equal(reference.state.acknowledged.b,undefined);
        reference = load(json(reference.snapshot()));
        open();
        const peer = json(reference.snapshot());
        apply(seatId,command("interleaved-deck-before-ack","submitDeck",{deck}),"Acknowledge the manifest before submitting a deck.");
        apply(seatId,command("interleaved-preference","setPreference",{autoDeclineOptional:false}));
        apply(seatId,command("interleaved-ack","acknowledge",{}));
        apply(seatId,command("interleaved-submit-first","submitDeck",{deck:{...deck,cards:[...deck.cards].reverse()}}));
        assert.deepStrictEqual(reference.state.deckOrder.a,peer.deckOrder.a);
        assert.deepStrictEqual(json(reference.state.factions[0]),peer.factions[0]);
        assert.deepStrictEqual(reference.state.randomLog,peer.randomLog);
        reference = load(json(reference.snapshot()));
        open();
      } else {
        apply(seatId,command(`match-ack-${seatId}`,"acknowledge",{}));
      }
      const submit = command(`match-deck-${seatId}`,"submitDeck",{deck});
      apply(seatId,submit);
      const after = json(reference.snapshot());
      apply(seatId,submit);
      assert.deepStrictEqual(json(reference.snapshot()),after);
    }
    const owned = Object.values(reference.state.instances).filter(card=>card.ownerSeat===seatId);
    const instance = (id:string) => owned.find(card=>card.definitionId===id)!.id;
    const ambassadorId = owned.find(card=>catalog.get(card.definitionId)!.startingAmbassador)!.id;
    const otherIds = [
      race==="Human"?(characterSponsor?humanCharacter:"fixture.human.aide"):"fixture.narn.diplomat",
      `fixture.${race.toLowerCase()}.cruiser`,
      flagshipAttachment && seatId==="a"?flagshipDefinition:
        usesIsa?(seatId==="a"?"fixture.event.isa":"fixture.event.join-isa"):
        scenario==="sponsorship-forced" && seatId==="b"?"fixture.conflict.diplomacy":
        printedMilitary && seatId==="b"?"fixture.conflict.military":
        normalVictory && seatId==="b"?"fixture.event.babylon":"fixture.event.gain-one",
    ].map(instance);
    apply(seatId,command(`match-opening-${seatId}`,"selectOpening",{ambassadorId,otherIds}));
    if (scenario==="replacement-opening" && seatId==="a") {
      const oldOrder = [...reference.state.deckOrder.a];
      const oldDeck = decks.get("a")!;
      const replace = command("replace-after-opening","submitDeck",{deck:{...oldDeck,cards:[...oldDeck.cards].reverse()}});
      apply("a",replace);
      assert.equal(reference.state.openingsSelected.a,false);
      assert.equal(reference.state.factions[0].ambassadorInstanceId,ambassadorId);
      assert.deepStrictEqual(reference.state.deckOrder.a,oldOrder);
      assert.ok([ambassadorId,...oldOrder,...otherIds].every(id=>!Object.hasOwn(reference.state.instances,id)));
      const saved = json(reference.snapshot());
      const newCards = Object.values(saved.instances).filter(card=>card.ownerSeat==="a");
      const newAmbassador = newCards.find(card=>catalog.get(card.definitionId)!.startingAmbassador)!.id;
      const newOpening = otherIds.map(id=>newCards.find(card=>card.definitionId===owned.find(old=>old.id===id)!.definitionId)!.id);
      const forged = json(saved);
      forged.deckOrder.a[0] = newOpening[0];
      exchanges.push({request:{op:"load",snapshot:forged,eventCatalog,deckCatalogOrder},expected:ok(null)});
      const reopen = command("open-replacement","selectOpening",{ambassadorId:newAmbassador,otherIds:newOpening});
      exchanges.push({request:{op:"apply",actor:"a",command:reopen},expected:ok({status:"needs-gameplay"})});
      exchanges.push({request:{op:"snapshot"},expected:ok(forged)});
      reference = load(saved);
      open();
      apply("a",replace);
      assert.deepStrictEqual(json(reference.snapshot()),saved);
      apply("a",command("reject-stale-opening","selectOpening",{ambassadorId,otherIds}),"Choose a starting ambassador from the deck.");
      apply("a",reopen);
      assert.equal(reference.state.factions[0].ambassadorInstanceId,newAmbassador);
      assert.ok(reference.state.deckOrder.a.every(id=>reference.state.instances[id]?.zone==="deck"));
    }
  }
  if (interleaved) {
    assert.equal(reference.state.configFrozen,true);
    apply("a",command("interleaved-frozen-ack","acknowledge",{}),"The rules manifest is already frozen.");
    apply("b",command("interleaved-frozen-deck","submitDeck",{deck:decks.get("b")}),"Decks are locked.");
  }
  if (scenario==="sponsorship-forced") {
    while (reference.state.pending!.kind==="declare") {
      const chooser = reference.state.pending!.chooserSeat;
      choose(`sponsor-forced-decline-${chooser}`,"decline");
    }
    assert.equal(reference.state.pending!.chooserSeat,"a");
    choose("sponsor-forced-first-pass","pass");
    assert.equal(reference.state.pending!.chooserSeat,"b");
    choose("sponsor-forced-build","build");
    const fleet = reference.state.pending!.options.find(option=>option.id.startsWith("sponsor:")
      && catalog.get(reference.state.instances[option.id.slice(8)]?.definitionId)?.primaryType==="fleet")!;
    apply("a",command("sponsor-forced-start","sponsor",{instanceId:fleet.id.slice(8)}));
    assert.equal(reference.state.pending!.kind,"response");
    choose("sponsor-forced-first-response","decline");
    const beforeResponse = json(reference.snapshot());
    const {chooserSeat,decisionId} = beforeResponse.pending!;
    assert.equal(chooserSeat,"b");
    for (const response of [
      command("sponsor-forced-last-response","submitChoice",{decisionId,optionIds:["decline"]}),
      command("sponsor-forced-pref","setPreference",{autoDeclineOptional:true}),
    ]) {
      reference = load(beforeResponse);
      open();
      const eventStart = reference.state.events.length;
      apply(chooserSeat,response);
      assert.equal(reference.state.pending!.kind,"action");
      assert.equal(reference.state.pending!.chooserSeat,"a");
      const events = reference.state.events.slice(eventStart);
      assert.equal(events.at(-2)?.summary,"A determined choice was resolved automatically.");
      assert.equal(events.at(-2)?.seatId,"b");
      assert.equal(events.at(-1)?.summary,"B passes.");
      assert.equal(events.at(-1)?.data?.commandActorSeatId,"b");
      const afterResponse = json(reference.snapshot());
      reference = load(afterResponse);
      open();
      apply(chooserSeat,response);
      assert.deepStrictEqual(json(reference.snapshot()),afterResponse);
    }
    choose("sponsor-forced-enter-draw","pass");
    assert.equal(reference.state.phase,"draw");
    check("forced Action Round pass after manual and automatic sponsorship responses",exchanges);
    return;
  }
  if (printedMilitary) {
    for (let i=0;reference.snapshot().pending?.kind==="declare";i++) {
      assert.ok(i<2);
      choose("military-opening-decline-"+i,"decline");
    }
  }
  assert.equal(reference.state.pending!.kind,"action");
  if (scenario==="replacement-opening") {
    choose("replacement-first-action","build");
    check("replacement deck reopens through reload and starts a match",exchanges);
    return;
  }
  if (usesIsa) {
    const event = (seat:string, definitionId:string) =>
      Object.values(reference.state.instances).find(card=>card.ownerSeat===seat
        && card.definitionId===definitionId && card.zone==="hand")!.id;
    const join = event("b","fixture.event.join-isa");
    const found = event("a","fixture.event.isa");
    assert.equal(reference.state.pending!.chooserSeat,"a");
    const beforeIsa = json(reference.snapshot());
    choose("isa-first-pass","pass");
    assert.equal(reference.state.pending!.chooserSeat,"b");
    apply("b",command("isa-join-before-founding","playEvent",{instanceId:join}),"The ISA does not exist.");
    assert.equal(reference.state.isa.exists,false);
    assert.equal(reference.state.instances[join].zone,"hand");
    reference = load(beforeIsa);
    open();
    const foundCommand = command("isa-founding","playEvent",{instanceId:found});
    apply("a",foundCommand);
    assert.deepStrictEqual(reference.state.isa,{exists:true,founderSeat:"a",members:["a"]});
    assert.equal(reference.state.instances[found].zone,"discard");
    reference = load(json(reference.snapshot()));
    open();
    const version = reference.state.version;
    apply("a",foundCommand);
    assert.equal(reference.state.version,version);

    const joinCommand = command("isa-joining","playEvent",{instanceId:join});
    const invalidSnapshot = json(reference.snapshot());
    invalidSnapshot.isa.members.push("b");
    exchanges.push({request:{op:"load",snapshot:invalidSnapshot,eventCatalog,deckCatalogOrder},expected:ok(null)});
    exchanges.push({request:{op:"apply",actor:"b",command:joinCommand},expected:ok({status:"needs-gameplay"})});
    exchanges.push({request:{op:"snapshot"},expected:ok(invalidSnapshot)});
    open();
    apply("b",joinCommand);
    assert.deepStrictEqual(reference.state.isa,{exists:true,founderSeat:"a",members:["a","b"]});
    assert.equal(reference.state.instances[join].zone,"discard");
    reference = load(json(reference.snapshot()));
    open();
  }
  if (characterSponsor) {
    for (const [actor,definitionId] of [["a",humanCharacter],["b","fixture.narn.diplomat"]]) {
      const board = reference.state;
      assert.equal(board.pending?.chooserSeat,actor);
      const target = Object.values(board.instances).find(card=>card.ownerSeat===actor && card.zone==="hand" && card.definitionId===definitionId)!;
      const source = board.factions.find(seat=>seat.seatId===actor)!.ambassadorInstanceId!;
      const cost = catalog.get(definitionId)!.printedCost!;
      const paymentCount = board.paymentReceipts?.length??0;
      const input = actor==="a"
        ? command("character-sponsor-human","sponsor",{instanceId:target.id})
        : command("character-sponsor-narn","submitChoice",{decisionId:board.pending!.decisionId,optionIds:[`sponsor:${target.id}`]});
      apply(actor,input);
      assert.equal(board.pending?.kind,"response");
      assert.equal(board.instances[source].rotated,true);
      assert.equal(board.instances[target.id].zone,"support");
      assert.equal(board.instances[target.id].entryGeneration,2);
      assert.equal(board.instances[target.id].rotated,false);
      assert.equal(board.factions.find(seat=>seat.seatId===actor)!.appliedInfluence,cost);
      assert.equal(board.paymentReceipts?.length??0,paymentCount+(cost>0?1:0));
      const saved = json(reference.snapshot());
      const invalid = json(saved);
      invalid.ongoingSponsorships!.at(-1)!.paid = cost+1;
      const response = reference.state.pending!;
      const decline = command(`character-sponsor-corrupt-${actor}`,"submitChoice",{decisionId:response.decisionId,optionIds:["decline"]});
      exchanges.push({request:{op:"load",snapshot:invalid,eventCatalog,deckCatalogOrder},expected:ok(null)});
      exchanges.push({request:{op:"apply",actor:response.chooserSeat,command:decline},expected:ok({status:"needs-gameplay"})});
      exchanges.push({request:{op:"snapshot"},expected:ok(invalid)});
      reference = load(saved);
      open();
      apply(actor,input);
      assert.equal(reference.state.version,saved.version);
      for (let i=0;reference.state.pending?.kind==="response";i++) {
        assert.ok(i<2);
        choose(`character-sponsor-decline-${actor}-${i}`,"decline");
      }
    }
    for (let i=0;reference.state.phase==="action";i++) {
      assert.ok(i<2);
      choose(`character-sponsor-pass-${i}`,"pass");
    }
    assert.equal(reference.state.phase,"draw");
    reference = load(json(reference.snapshot()));
    open();
    choose("character-sponsor-free-draw","none");
    assert.equal(reference.state.drawHistory?.at(-1)?.kind,"free");
    for (let i=0;reference.state.phase==="draw";i++) {
      assert.ok(i<4);
      const draw = reference.state.pending!;
      assert.ok(draw.kind==="buy" || draw.kind==="discard");
      choose(`character-sponsor-finish-draw-${i}`,draw.kind==="buy"?"decline":"none");
    }
    assert.equal(reference.state.turn,2);
    const raised = json(reference.snapshot());
    const target = Object.values(raised.instances).find(card=>card.ownerSeat==="a" && card.definitionId===humanCharacter && card.zone==="support")!;
    assert.equal(target.entryGeneration,2);
    assert.deepStrictEqual(target.beginningTurnPsi,{turn:2,generation:2,value:losesDefendingFleet && !supportingRowCasualty?3:0});
    assert.equal(raised.factions[0].appliedInfluence,0);
    assert.equal(raised.instances[raised.factions[0].ambassadorInstanceId!].rotated,false);
    assert.equal(raised.sponsoredCardHistory?.length,2);
    assert.equal(raised.pending?.kind,"declare");
    const invalidReady = json(raised);
    invalidReady.sponsoredCardHistory![0].turn = 2;
    exchanges.push({request:{op:"load",snapshot:invalidReady,eventCatalog,deckCatalogOrder},expected:ok(null)});
    exchanges.push({request:{op:"apply",actor:raised.pending!.chooserSeat,command:command(
      "sponsor-invalid-history","submitChoice",{decisionId:raised.pending!.decisionId,optionIds:["decline"]},
    )},expected:ok({status:"needs-gameplay"})});
    exchanges.push({request:{op:"snapshot"},expected:ok(invalidReady)});
    reference = load(raised);
    open();
    for (let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
      assert.ok(i<4);
      const pending = reference.state.pending!;
      choose(`character-sponsor-next-turn-${i}`,pending.kind==="declare"?"decline":"pass");
    }
    if (fleetDevelopment) {
      const fleet = Object.values(reference.state.instances).find(card=>card.ownerSeat==="a"
        && card.zone==="hand" && card.definitionId==="fixture.human.cruiser")!;
      assert.ok(fleet);
      const sponsor = command("fleet-sponsor-on-turn-two","sponsor",{instanceId:fleet.id});
      apply("a",sponsor);
      for (let i=0;reference.snapshot().pending?.kind==="response";i++) {
        assert.ok(i<2);
        choose("fleet-sponsor-response-"+i,"decline");
      }
      const rivalFleet = Object.values(reference.state.instances).find(card=>card.ownerSeat==="b"
        && card.zone==="hand" && card.definitionId==="fixture.narn.cruiser")!;
      const rivalLeader = reference.state.factions.find(seat=>seat.seatId==="b")!.ambassadorInstanceId!;
      if (printedFleetCombat) {
        assert.equal(reference.state.pending?.chooserSeat,"b");
        choose("military-sponsor-rival-fleet","sponsor:"+rivalFleet.id);
        for(let i=0;reference.snapshot().pending?.kind==="response";i++) {
          assert.ok(i<2);
          choose("military-rival-sponsor-response-"+i,"decline");
        }
      }
      for (let i=0;reference.state.phase==="action";i++) {
        assert.ok(i<3);
        choose("fleet-finish-turn-two-action-"+i,"pass");
      }
      for (let i=0;reference.state.phase==="draw";i++) {
        assert.ok(i<4);
        choose("fleet-finish-turn-two-draw-"+i,reference.snapshot().pending?.kind==="buy"?"decline":"none");
      }
      assert.equal(reference.state.turn,3);
      assert.equal(reference.state.instances[fleet.id].zone,"support");
      assert.equal(reference.state.instances[fleet.id].sponsoredAtTurn,2);
      reference = load(json(reference.snapshot()));
      open();
      for (let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
        assert.ok(i<4);
        choose("fleet-reach-leadership-"+i,reference.state.pending?.kind==="declare"?"decline":"pass");
      }
      if (flagshipHostChoice) {
        const escort = Object.values(reference.snapshot().instances).find(card=>
          card.definitionId==="fixture.human.mundane" && card.ownerSeat==="a" && card.zone==="hand")!;
        assert.ok(escort);
        choose("flagship-host-second-fleet","sponsor:"+escort.id);
        for (let step=0; reference.state.turn<4 || reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a"; step++) {
          assert.ok(step<16);
          const kind=reference.state.pending?.kind;
          choose("flagship-host-advance-"+step,kind==="action"?"pass":kind==="discard"?"none":"decline");
        }
        const flagship = Object.values(reference.snapshot().instances).find(card=>
          card.definitionId===flagshipDefinition && card.ownerSeat==="a" && card.zone==="hand")!;
        assert.ok(flagship);
        const sponsor=choose("flagship-host-sponsor","sponsor:"+flagship.id);
        const pending=json(reference.snapshot());
        assert.equal(pending.instances[flagship.id].zone,"support");
        assert.equal(pending.instances[flagship.id].attachedTo,null);
        assert.equal(pending.pending?.kind,"attach-enhancement");
        assert.deepEqual(pending.pending?.options.map(option=>option.id).sort(),[fleet.id,escort.id].sort());
        reference=load(pending);
        open();
        apply("a",sponsor);
        assert.deepEqual(reference.snapshot(),pending);
        const wrong=command("flagship-host-wrong-seat","submitChoice",{decisionId:pending.pending!.decisionId,optionIds:[escort.id]});
        apply("b",wrong,"It is not your decision.");
        const branch=json(reference.snapshot());
        const forged=json(branch);
        forged.pending!.options[0].label="Forged fleet";
        const select=command("flagship-host-forged","submitChoice",{decisionId:pending.pending!.decisionId,optionIds:[fleet.id]});
        exchanges.push({request:{op:"load",snapshot:forged,eventCatalog,deckCatalogOrder},expected:ok(null)});
        exchanges.push({request:{op:"apply",actor:"a",command:select},expected:ok({status:"needs-gameplay"})});
        exchanges.push({request:{op:"snapshot"},expected:ok(forged)});
        for (const host of [fleet,escort]) {
          reference=load(branch);
          open();
          const attach=choose("flagship-host-select-"+host.id,host.id);
          const attached=json(reference.snapshot());
          assert.equal(attached.instances[flagship.id].attachedTo,host.id);
          assert.equal(attached.pending?.kind,"response");
          reference=load(attached);
          open();
          apply("a",attach);
          assert.deepEqual(reference.snapshot(),attached);
          for (let step=0; reference.state.pending?.kind==="response"; step++) {
            assert.ok(step<seats.length);
            choose("flagship-host-respond-"+host.id+"-"+step,"decline");
          }
          const resumed=json(reference.snapshot());
          if (host.id===fleet.id) {
            const rivalLeader=resumed.factions.find(seat=>seat.seatId==="b")!.ambassadorInstanceId!;
            const rivalFleet=Object.values(resumed.instances).find(card=>
              card.ownerSeat==="b" && card.zone==="hand" && card.definitionId==="fixture.narn.cruiser");
            if (pairedAttack) {
              assert.ok(rivalFleet);
              assert.equal(reference.state.pending?.chooserSeat,"b");
              choose("paired-sponsor-rival-fleet","sponsor:"+rivalFleet.id);
              for (let step=0;reference.state.pending?.kind==="response";step++) {
                assert.ok(step<seats.length);
                choose("paired-rival-sponsor-response-"+step,"decline");
              }
            }
            for (let step=0; ;step++) {
              assert.ok(step<10);
              const before=json(reference.snapshot());
              const decision=before.pending!;
              const next=command("flagship-ready-boundary-"+step,"submitChoice",{
                decisionId:decision.decisionId,
                optionIds:[decision.kind==="action"?"pass":decision.kind==="discard"?"none":"decline"],
              });
              apply(decision.chooserSeat,next);
              if (reference.state.pending?.resume.flow==="flagship-transfer") break;
            }
            for (const timing of ["readyStart","ready","endReady"]) {
              const beforeTransfer=json(reference.snapshot());
              assert.equal(beforeTransfer.pending?.resume.timing,timing);
              assert.deepEqual(beforeTransfer.pending?.options.map(option=>option.id),["done","move:0"]);
              const from=beforeTransfer.instances[flagship.id].attachedTo;
              if (timing==="readyStart") {
                const forged=json(beforeTransfer);
                (forged.pending!.resume.moves as Array<{hostGeneration:number}>)[0].hostGeneration=1;
                const staged=command("flagship-forged-transfer","submitChoice",{
                  decisionId:beforeTransfer.pending!.decisionId,optionIds:["move:0"],
                });
                exchanges.push({request:{op:"load",snapshot:forged,eventCatalog,deckCatalogOrder},expected:ok(null)});
                exchanges.push({request:{op:"apply",actor:"a",command:staged},expected:ok({status:"needs-gameplay"})});
                exchanges.push({request:{op:"snapshot"},expected:ok(forged)});
              }
              reference=load(beforeTransfer);
              open();
              if (timing==="ready") {
                for (const autoDeclineOptional of [true,false]) {
                  apply("a",command("flagship-transfer-preference-"+autoDeclineOptional,"setPreference",{autoDeclineOptional}));
                  assert.deepEqual(reference.state.pending,beforeTransfer.pending);
                }
              }
              const move=choose("flagship-transfer-"+timing,"move:0");
              const moved=json(reference.snapshot());
              assert.equal(moved.instances[flagship.id].attachedTo,from===fleet.id?escort.id:fleet.id);
              assert.equal(moved.pending?.resume.timing,timing);
              reference=load(moved);
              open();
              apply("a",move);
              assert.deepEqual(reference.snapshot(),moved);
              choose("flagship-finish-transfers-"+timing,"done");
            }
            assert.equal(reference.state.turn,5);
            assert.equal(reference.state.pending?.kind,"declare");
            assert.equal(reference.state.instances[flagship.id].attachedTo,escort.id);
            reference=load(json(reference.snapshot()));
            open();
            choose("flagship-resume-declaration","decline");
            const ambassador=reference.snapshot().factions.find(seat=>seat.seatId==="a")!.ambassadorInstanceId!;
            for (const leader of [target.id,ambassador]) {
              if (reference.state.pending?.chooserSeat==="b") {
                if (pairedAttack && !reference.state.instances[rivalLeader].leaderOf) {
                  choose("paired-rival-leads","lead:"+rivalLeader+":"+rivalFleet!.id);
                } else {
                  choose("flagship-pass-before-"+leader,"pass");
                }
              }
              const lead="lead:"+leader+":"+escort.id;
              assert.ok(reference.state.pending?.options.some(option=>option.id===lead));
              if (activeLeaderReplacement && leader===ambassador) {
                const choice=reference.state.pending?.options.find(option=>option.id.startsWith("replace:")) as ChoiceOption | undefined;
                assert.equal(choice?.replacement?.lostLeadership,1);
                const old=choice!.replacement!.targetRef;
                const replaces=choose("named-replace-active-leader",choice!.id);
                const replaced=json(reference.snapshot());
                assert.equal(replaced.instances[old].zone,"removed");
                assert.equal(replaced.instances[old].leaderOf,escort.id);
                reference=load(replaced);
                open();
                apply("a",replaces);
                assert.deepEqual(reference.snapshot(),replaced);
                for (let step=0;reference.state.phase==="action";step++) {
                  assert.ok(step<4);
                  choose("active-replacement-pass-"+step,"pass");
                }
                for (let step=0;reference.state.turn===5;step++) {
                  assert.ok(step<8);
                  choose("active-replacement-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                }
                for (let step=0;reference.state.phase==="ready";step++) {
                  assert.ok(step<6);
                  const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                  choose("active-replacement-ready-"+step,release?"sustain:none":"done");
                }
                const readied=json(reference.snapshot());
                assert.equal(readied.turn,6);
                assert.equal(readied.instances[old].leaderOf,null);
                assert.equal(readied.instances[old].rotated,false);
                assert.equal(readied.sourceActions?.find(action=>action.sourceId===old && action.key==="lead")?.stopped,true);
                reference=load(readied);
                open();
                choose("active-replacement-next-declaration","decline");
                check("Named replacement loses active fleet leadership and clears its record at Ready",exchanges);
                return;
              }
              choose("flagship-lead-escort-"+leader,lead);
            }
            for (let step=0; reference.state.turn===5; step++) {
              assert.ok(step<12);
              const kind=reference.state.pending?.kind;
              choose("flagship-next-ready-"+step,kind==="action"?"pass":kind==="discard"?"none":"decline");
            }
            assert.equal(reference.state.pending?.resume.timing,"readyStart");
            choose("flagship-move-away-from-two-leaders","move:0");
            choose("flagship-finish-start-window","done");
            choose("flagship-finish-mid-window","done");
            const sustain=json(reference.snapshot());
            assert.equal(sustain.pending?.kind,"sustain");
            assert.equal(sustain.pending?.max,2);
            reference=load(sustain);
            open();
            apply("a",command("flagship-sustain-former-host-leaders","submitChoice",{
              decisionId:sustain.pending!.decisionId,optionIds:(activeMilitaryLead?[target.id]:[ambassador,target.id]).map(leader=>"sustain:"+leader),
            }));
            if (pairedAttack) choose("paired-sustain-rival","sustain:"+rivalLeader);
            assert.equal(reference.state.pending?.resume.timing,"endReady");
            reference=load(json(reference.snapshot()));
            open();
            if (activeMilitaryLead) choose("flagship-return-for-military-lead","move:0");
            choose("flagship-finish-final-window","done");
            for (const leader of [target.id,ambassador]) {
              const kept=leader===target.id || !activeMilitaryLead;
              assert.equal(reference.state.instances[leader].leaderOf,kept?escort.id:null);
              assert.equal(reference.state.instances[leader].rotated,kept);
            }
            if (activeMilitaryLead) {
              if (mixedConflictLead) {
                const diplomacy=Object.values(reference.state.instances).find(card=>card.ownerSeat==="a"
                  && card.zone==="hand" && card.definitionId==="fixture.event.cancel")!;
                assert.equal(reference.state.pending?.chooserSeat,"a");
                choose("mixed-declare-diplomacy","declare:"+diplomacy.id);
              }
              const conflictCard=Object.values(reference.state.instances).find(card=>card.ownerSeat==="b"
                && card.zone==="hand" && card.definitionId==="fixture.conflict.military")!;
              choose("lead-declare-printed-military","declare:"+conflictCard.id);
              const declared=json(reference.snapshot());
              assert.equal(declared.pending?.chooserSeat,"a");
              if (mixedConflictLead) {
                const diplomacy=declared.conflicts.find(conflict=>conflict.type==="diplomacy")!;
                const military=declared.conflicts.find(conflict=>conflict.type==="military")!;
                const rival=Object.values(declared.instances).find(card=>card.definitionId==="fixture.narn.diplomat"&&card.zone==="support")!;
                if (activeDevelopment) {
                  const handCard = (definitionId:string) => Object.values(declared.instances)
                    .find(card=>card.zone==="hand"&&card.definitionId===definitionId)!;
                  if (foreignWar) {
                    reference=load(declared);
                    open();
                    const outpost=locationWar?handCard("fixture.human.veteran"):undefined;
                    if (outpost) {
                      const sponsor=choose("outpost-sponsor","sponsor:"+outpost.id);
                      const sponsored=json(reference.snapshot());
                      assert.equal(sponsored.instances[outpost.id].zone,"support");
                      assert.equal(sponsored.instances[outpost.id].entryGeneration,2);
                      reference=load(sponsored);
                      open();
                      apply("a",sponsor);
                      assert.deepEqual(reference.snapshot(),sponsored);
                      for(let step=0;reference.snapshot().pending?.kind==="response";step++) {
                        assert.ok(step<2);
                        choose("outpost-sponsorship-response-"+step,"decline");
                      }
                    } else choose("foreign-war-before","pass");
                    const play=choose("foreign-war-event","play:"+handCard("fixture.event.gain-one").id);
                    const wartime=json(reference.snapshot());
                    assert.equal(wartime.pending?.kind,"action");
                    assert.deepEqual(wartime.civilWarRaces,[]);
                    assert.deepEqual(wartime.relations.map(relation=>[relation.kind,relation.parties]),[["war",["b","a"]]]);
                    assert.deepEqual(wartime.factions.map(seat=>seat.unrest),[1,1]);
                    assert.deepEqual(wartime.eventPlays.at(-1)?.conflictIds,[diplomacy.id,military.id]);
                    reference=load(wartime);
                    open();
                    apply("b",play);
                    assert.deepEqual(reference.snapshot(),wartime);
                    const corporation = fundedWar ? Object.values(reference.state.instances).find(card => card.ownerSeat==="b"
                      && card.definitionId==="fixture.event.reverse-build" && card.zone==="hand") : undefined;
                    assert.ok(!fundedWar || corporation);
                    let sponsored=false;
                    for (let step=0;reference.state.phase==="action";step++) {
                      assert.ok(step<(fundedWar?12:6));
                      const pending = reference.state.pending!;
                      if (creditWar && pending.kind === "attach-enhancement") {
                        const host = reference.state.factions.find(seat => seat.seatId === "b")!.ambassadorInstanceId!;
                        choose("credit-chip-war-host", host);
                      } else if (corporation && pending.kind==="response") choose("corporation-war-response-"+step,"decline");
                      else if (corporation && !sponsored && pending.chooserSeat==="b") {
                        choose("corporation-before-war","sponsor:"+corporation.id);
                        sponsored=true;
                      } else choose("foreign-war-first-pass-"+step,"pass");
                    }
                    for (let step=0;reference.state.turn===6;step++) {
                      assert.ok(step<8);
                      choose("foreign-war-first-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                    }
                    for (let step=0;reference.state.phase==="ready";step++) {
                      assert.ok(step<6);
                      const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                      choose("foreign-war-ready-"+step,release?"sustain:none":"done");
                    }
                    assert.equal(reference.state.turn,7);
                    if (outpost) {
                      choose("outpost-decline-a","decline");
                      assert.equal(reference.state.pending?.chooserSeat,"b");
                      choose("outpost-open-war-target","declare-war");
                      const targeting=json(reference.snapshot());
                      assert.equal(targeting.pending?.kind,"war-target");
                      const locationOption="war-loc:"+outpost.id;
                      assert.ok(targeting.pending?.options.some(option=>option.id===locationOption));
                      reference=load(targeting);
                      open();
                      choose("outpost-target",locationOption);
                      const siege=reference.snapshot().conflicts.at(-1)!;
                      assert.equal(siege.targetLocationId,outpost.id);
                      const cruiser=handCard("fixture.narn.cruiser");
                      const winsWar = !locationHolds && !siegeAttack;
                      const [attacker,target] = counterattack ? [outpost.id,cruiser.id] : [cruiser.id,outpost.id];
                      const attackOption="attack:"+attacker+":"+target+":"+siege.id;
                      let settlement: {actor:string; command:MatchCommand}|undefined;
                      for (let step=0;reference.snapshot().phase==="action";step++) {
                        assert.ok(step<12);
                        const pending=reference.state.pending!;
                        const fleet=reference.state.instances[cruiser.id];
                        const support="support:"+cruiser.id+":"+siege.id;
                        const oppose="oppose:"+outpost.id+":"+siege.id;
                        if (locationDefense && pending.options.some(option=>option.id===oppose)) {
                          const defense=choose("outpost-defend",oppose);
                          const defended=json(reference.snapshot());
                          assert.equal(defended.instances[outpost.id].rotated,true);
                          assert.ok(defended.conflicts.at(-1)?.commitments.some(
                            entry=>entry.instanceId===outpost.id && entry.seatId==="a" && entry.role==="oppose"
                          ));
                          reference=load(defended);
                          open();
                          apply("a",defense);
                          assert.deepEqual(reference.snapshot(),defended);
                        } else if (locationCombat && pending.options.some(option=>option.id===attackOption)) {
                          const receipts = creditWar ? json(reference.state.paymentReceipts) : undefined;
                          const attack = creditWar
                            ? command("outpost-attack", "attack", {attackerId:attacker,targetId:target,conflictId:siege.id})
                            : choose("outpost-attack",attackOption);
                          if (creditWar) apply(pending.chooserSeat, attack);
                          const attacked=json(reference.snapshot());
                          if (creditWar) {
                            assert.equal(attacked.instances[corporation!.id].zone, "support");
                            assert.deepEqual(attacked.paymentReceipts, receipts);
                          }
                          assert.equal(attacked.attackHistory?.at(-1)?.attackerId,attacker);
                          assert.equal(attacked.attackHistory?.at(-1)?.targetId,target);
                          assert.equal(attacked.instances[cruiser.id].normalDamage,locationRepair?0:repairChoice?3:2);
                          assert.equal(attacked.instances[outpost.id].neutralized,!locationRepair);
                          assert.equal(attacked.instances[outpost.id].severeDamage,locationRepair?0:repairChoice?1:2);
                          if (locationRepair) {
                            assert.equal(attacked.instances[outpost.id].normalDamage,4);
                            assert.equal(attacked.instances[cruiser.id].neutralized,true);
                          }
                          for (const conflict of attacked.conflicts) {
                            assert.deepEqual(conflict.locationsNeutralizedIds,locationRepair?[]:[outpost.id]);
                          }
                          reference=load(attacked);
                          open();
                          apply(pending.chooserSeat,attack);
                          assert.deepEqual(reference.snapshot(),attacked);
                        } else if (pending.kind==="response") choose("outpost-fleet-response-"+step,"decline");
                        else if (fundedWar && pending.resume.flow==="continuity-rule-choice") {
                          choose("corporation-fleet-self",creditWar ? "keep" : "self");
                        } else if (pending.chooserSeat==="b" && fleet.zone==="hand") choose("outpost-fleet-sponsor","sponsor:"+cruiser.id);
                        else if (pending.options.some(option=>option.id===support)) {
                          if (corporateWar) {
                            open();
                            const receipts=json(reference.state.paymentReceipts);
                            assert.equal(reference.state.instances[corporation!.id].zone,"support");
                            apply("b",command("outpost-fleet-support","participate",{role:"support",instanceId:cruiser.id,conflictId:siege.id}));
                            assert.deepEqual(reference.state.paymentReceipts,receipts);
                            assert.ok(reference.state.conflicts.at(-1)?.commitments.some(c=>c.instanceId===cruiser.id && c.role==="support"));
                            open();
                          } else choose("outpost-fleet-support",support);
                        }
                        else {
                          const command=choose("outpost-action-pass-"+step,"pass");
                          settlement={actor:pending.chooserSeat,command};
                        }
                      }
                      const resolved=json(reference.snapshot());
                      const result=resolved.conflicts.at(-1)!;
                      assert.equal(result.status,"resolved");
                      assert.equal(result.won,winsWar);
                      assert.deepEqual(result.resolvedSupportBySeat,siegeAttack?{}:{b:repairChoice?1:locationHolds || counterattack?2:4});
                      if (locationCombat) assert.deepEqual(result.resolvedOppositionBySeat,{a:locationRepair?2:0});
                      else if (locationDefense) assert.deepEqual(result.resolvedOppositionBySeat,{a:2});
                      assert.deepEqual(result.locationsCapturedIds,winsWar?[outpost.id]:[]);
                      assert.equal(resolved.instances[outpost.id].ownerSeat,"a");
                      const finalController = winsWar && !locationCombat ? "b" : "a";
                      assert.equal(resolved.instances[outpost.id].controllerSeat,finalController);
                      if (locationCombat) assert.equal(resolved.instances[outpost.id].zone,locationRepair?"support":"discard");
                      if (winsWar) {
                        assert.equal(resolved.instances[outpost.id].suppressed,true);
                        assert.equal(resolved.instances[outpost.id].locationControlRevision,1);
                      }
                      reference=load(resolved);
                      open();
                      assert.ok(settlement);
                      apply(settlement.actor,settlement.command);
                      assert.deepEqual(reference.snapshot(),resolved);
                      for (let step=0;reference.state.turn===7;step++) {
                        assert.ok(step<8);
                        choose("outpost-after-capture-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                      }
                      for (let step=0;reference.state.phase==="ready";step++) {
                        assert.ok(step<6);
                        const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                        choose("outpost-after-capture-ready-"+step,release?"sustain:none":"done");
                      }
                      assert.equal(reference.state.turn,8);
                      assert.equal(reference.state.instances[outpost.id].controllerSeat,finalController);
                      if (locationCombat) {
                        const next=json(reference.snapshot());
                        assert.equal(next.instances[outpost.id].zone,locationRepair?"support":"discard");
                        reference=load(next);
                        open();
                        choose("outpost-next-turn-declaration","decline");
                        if (succession) {
                          for (let step=0;reference.state.phase==="conflict";step++) {
                            assert.ok(step<2);
                            choose("succession-decline-"+step,"decline");
                          }
                          if (reference.state.pending?.chooserSeat!=="a") choose("succession-wait","pass");
                          const source=Object.values(reference.state.instances).find(
                            card=>card.definitionId==="fixture.event.replace" && card.zone==="hand" && card.ownerSeat==="a"
                          );
                          assert.ok(source);
                          const officer=Object.values(reference.state.instances).find(
                            card=>card.definitionId==="fixture.human.officer" && card.zone==="support"
                          );
                          assert.ok(officer);
                          const incoming=Object.values(reference.state.instances).find(
                            card=>card.definitionId==="fixture.human.diplomat" && card.zone==="hand" && card.ownerSeat==="a"
                          );
                          let remove: MatchCommand;
                          if (namedReplacement) {
                            assert.ok(incoming);
                            const option=reference.state.pending?.options.find(
                              option=>option.id===`replace:${officer.id}:${incoming.id}`
                            ) as ChoiceOption | undefined;
                            assert.equal(option?.replacement?.fullyModeled,true);
                          }
                          if (directReplacement) {
                            remove=choose("direct-named-replacement",`replace:${officer.id}:${incoming!.id}`);
                          } else {
                            const openTargets=choose("succession-open-targets","play:"+source.id);
                            const targeting=json(reference.snapshot());
                            assert.equal(targeting.pending?.kind,"target");
                            assert.equal(targeting.pending?.questionSourceId,source.id);
                            assert.ok(targeting.pending?.options.some(option=>option.id===officer.id));
                            reference=load(targeting);
                            open();
                            apply("a",openTargets);
                            assert.deepEqual(reference.snapshot(),targeting);
                            const opponent=targeting.factions.find(seat=>seat.seatId==="b")!.ambassadorInstanceId;
                            apply("a",command("succession-foreign-target","submitChoice",{
                              decisionId:targeting.pending?.decisionId,optionIds:[opponent],
                            }),"Choose a character to replace.");
                            const afterForeignTarget = json(reference.snapshot());
                            delete afterForeignTarget.receipts["succession-foreign-target"];
                            assert.deepEqual(afterForeignTarget,targeting);
                            if (!successionRemoval && !namedReplacement) {
                              const attempt=command("succession-invalid-replacement","submitChoice",{
                                decisionId:targeting.pending?.decisionId,optionIds:[officer.id],
                              });
                              apply("a",attempt,"That replace is not legal.");
                              const rejected=json(reference.snapshot());
                              assert.deepEqual(rejected.pending,targeting.pending);
                              assert.equal(rejected.instances[source.id].zone,"hand");
                              assert.equal(rejected.instances[officer.id].zone,"support");
                              reference=load(rejected);
                              open();
                              apply("a",attempt,"That replace is not legal.");
                              assert.deepEqual(reference.snapshot(),rejected);
                              check("Succession rejects an incompatible replacement and preserves the target prompt",exchanges);
                              return;
                            }
                            remove=choose("succession-remove-character",officer.id);
                          }
                          const removed=json(reference.snapshot());
                          assert.equal(removed.instances[officer.id].zone,"removed");
                          assert.equal(removed.instances[source.id].zone,directReplacement?"hand":"discard");
                          assert.deepEqual(removed.removedPersonalities,["fixture-officer"]);
                          if (!directReplacement) assert.equal(removed.eventPlays.at(-1)?.sourceInstanceId,source.id);
                          if (namedReplacement) {
                            assert.equal(removed.instances[incoming!.id].zone,"support");
                            assert.equal(removed.instances[incoming!.id].lastEntryMethod,"replace");
                            assert.deepEqual(removed.specialCardPlayHistory?.at(-1),{
                              definitionId:incoming!.definitionId,instanceId:incoming!.id,generation:2,playerSeat:"a",turn:8,
                            });
                          }
                          reference=load(removed);
                          open();
                          apply("a",remove);
                          assert.deepEqual(reference.snapshot(),removed);
                          if (namedReplacement && !directReplacement) {
                            choose("before-promote-replacement","pass");
                            const promotion=choose("promote-named-replacement","promote:"+incoming!.id);
                            const promoted=json(reference.snapshot());
                            assert.equal(promoted.instances[incoming!.id].zone,"innerCircle");
                            assert.equal(promoted.instances[incoming!.id].rowRevision,1);
                            reference=load(promoted);
                            open();
                            apply("a",promotion);
                            assert.deepEqual(reference.snapshot(),promoted);
                          }
                          for (let step=0;reference.state.phase==="action";step++) {
                            assert.ok(step<4);
                            choose("succession-pass-"+step,"pass");
                          }
                          for (let step=0;reference.state.turn===8;step++) {
                            assert.ok(step<8);
                            choose("succession-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                          }
                          for (let step=0;reference.state.phase==="ready";step++) {
                            assert.ok(step<6);
                            const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                            choose("succession-ready-"+step,release?"sustain:none":"done");
                          }
                          const readied=json(reference.snapshot());
                          assert.equal(readied.turn,9);
                          assert.equal(readied.instances[officer.id].zone,"removed");
                          if (namedReplacement && !directReplacement) {
                            assert.equal(readied.instances[incoming!.id].zone,"innerCircle");
                          }
                          reference=load(readied);
                          open();
                          choose("succession-next-turn-declaration","decline");
                          for (const audience of ["public","audit"] as const) {
                            exchanges.push({request:{op:"export-replay",audience},expected:ok(json(reference.exportReplay(audience)))});
                          }
                          check(namedReplacement
                            ? (directReplacement?"Direct named replacement continues after reload":"Succession installs a named replacement through reload")
                            : "Succession removes a character and resumes the next turn after reload",exchanges);
                          return;
                        }
                        if (fundedWar) {
                          check(creditWar
                            ? "Credit Chip stays attached through a fleet attack, settlement and Ready"
                            : "Interstellar Corporation permits fleet commitment and wartime settlement",exchanges);
                          return;
                        }
                        if (repairsAfterWar) {
                          for (let step=0;reference.state.phase==="conflict";step++) {
                            assert.ok(step<2);
                            choose("repair-decline-"+step,"decline");
                          }
                          const repairActor = locationRepair?"a":"b";
                          const damagedId = locationRepair?outpost.id:cruiser.id;
                          if (reference.state.pending?.chooserSeat!==repairActor) choose("repair-pass-before","pass");
                          if (repairLimited || repairChoice) {
                            const diplomat=Object.values(reference.state.instances).find(
                              card=>card.definitionId==="fixture.narn.diplomat" && card.zone==="support"
                            );
                            const preparation=repairLimited?"promote:"+diplomat?.id:"build";
                            choose("repair-spend-influence",preparation);
                            choose("repair-pass-after-spending","pass");
                          }
                          if (corporateRepair) {
                            const corporation = Object.values(reference.state.instances).find(card=>
                              card.ownerSeat===repairActor && card.definitionId==="fixture.event.reverse-build" && card.zone==="hand");
                            assert.ok(corporation,"Draw a Corporation before the repair");
                            open();
                            choose("repair-fund-corporation","sponsor:"+corporation.id);
                            for (let n=0;reference.state.pending?.kind==="response";n++) {
                              assert.ok(n<4);
                              choose("repair-corporation-response-"+n,"decline");
                            }
                            if (reference.state.pending?.chooserSeat!==repairActor) choose("repair-fund-opponent-pass","pass");
                          }
                          const damaged=reference.state.instances[damagedId].normalDamage;
                          const spending=reference.state.factions.find(seat=>seat.seatId===repairActor)!.appliedInfluence;
                          let repair=choose("repair-damaged-card","repair:"+damagedId);
                          if (corporateRepair) {
                            const amount = reference.state.pending?.kind==="amount" ? 1 : damaged;
                            if (reference.state.pending?.kind==="amount") choose("repair-choose-funded-amount",String(amount));
                            assert.equal(reference.state.pending?.resume.flow,"continuity-rule-choice");
                            open();
                            choose("repair-funding-answer-request",JSON.stringify(["a",amount]));
                            open();
                            repair=choose("repair-funding-answer-payment",corporateRepair==="loan"?"require":"gift");
                            if (corporateRepair==="loan") {
                              open();
                              repair=choose("repair-funding-answer-permission","accept");
                              assert.equal(reference.state.corporateDebts?.at(-1)?.amount,amount);
                            }
                            assert.deepEqual(reference.state.paymentReceipts?.slice(-1).map(row=>[row.actor,row.payer,row.amount]),
                              [[repairActor,"a",amount]]);
                          } else if (repairChoice) {
                            const choosing=json(reference.snapshot());
                            assert.equal(choosing.pending?.kind,"amount");
                            assert.deepEqual(choosing.pending?.options.map(option=>option.id),["1","2"]);
                            reference=load(choosing);
                            open();
                            apply(repairActor,repair);
                            assert.deepEqual(reference.snapshot(),choosing);
                            repair=choose("repair-choose-amount","2");
                          }
                          const repaired=json(reference.snapshot());
                          const removed = corporateRepair ? repaired.instances[damagedId].normalDamageRemovedThisTurn! :
                            repairLimited ? 1 : repairChoice ? 2 : damaged;
                          assert.equal(repaired.instances[damagedId].normalDamage,damaged-removed);
                          assert.equal(repaired.instances[damagedId].normalDamageRemovedThisTurn,removed);
                          assert.equal(repaired.instances[damagedId].rotated,true);
                          assert.equal(repaired.factions.find(seat=>seat.seatId===repairActor)?.appliedInfluence,spending+(corporateRepair?0:removed));
                          reference=load(repaired);
                          open();
                          apply(corporateRepair==="gift"?"a":repairActor,repair);
                          assert.deepEqual(reference.snapshot(),repaired);
                          for (let step=0;reference.state.phase==="action";step++) {
                            assert.ok(step<4);
                            choose("repair-pass-"+step,"pass");
                          }
                          for (let step=0;reference.state.turn===8;step++) {
                            assert.ok(step<8);
                            choose("repair-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                          }
                          for (let step=0;reference.state.phase==="ready";step++) {
                            assert.ok(step<6);
                            const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                            choose("repair-ready-"+step,release?"sustain:none":"done");
                          }
                          const readied=json(reference.snapshot());
                          assert.equal(readied.turn,9);
                          assert.equal(readied.instances[damagedId].rotated,false);
                          assert.equal(readied.instances[damagedId].normalDamage,damaged-removed);
                          assert.equal(readied.instances[damagedId].normalDamageRemovedThisTurn,0);
                          reference=load(readied);
                          open();
                          choose("repair-next-turn-declaration","decline");
                          check(corporateRepair ? "Interstellar Corporation repairs a fleet with a "+corporateRepair+" through Ready" :
                            "Ordinary repair through Ready and reload for "+scenario,exchanges);
                          return;
                        }
                        check(siegeAttack
                          ? "Fleet attack neutralizes a defending location through settlement and reload"
                          : "Location counterattack wounds the fleet through settlement and reload",exchanges);
                        return;
                      }
                      if (locationHolds) {
                        check("Location defense holds at tied military strength after reload",exchanges);
                        return;
                      }
                      const next=json(reference.snapshot());
                      reference=load(next);
                      open();
                      for (let step=0;reference.state.pending?.chooserSeat!=="a";step++) {
                        assert.ok(step<2);
                        choose("outpost-await-owner-"+step,"decline");
                      }
                      choose("outpost-open-retaking-war","declare-war");
                      assert.ok(reference.state.pending?.options.some(option=>option.id===locationOption));
                      check(locationDefense
                        ? "Location defense, contested wartime capture and the next declaration after reload"
                        : "Location sponsorship, wartime capture and the next declaration after reload",exchanges);
                      return;
                    }
                    const declaration=choose("foreign-war-declaration","declare-war");
                    const declaredWar=json(reference.snapshot());
                    assert.equal(declaredWar.pending?.kind,"declare");
                    const war=declaredWar.conflicts.at(-1)!;
                    assert.equal(war.origin,"war");
                    assert.equal(war.targetFactionSeat,"b");
                    reference=load(declaredWar);
                    open();
                    apply("a",declaration);
                    assert.deepEqual(reference.snapshot(),declaredWar);
                    choose("foreign-war-decline","decline");
                    for (let step=0;reference.state.phase==="action";step++) {
                      assert.ok(step<6);
                      choose("foreign-war-pass-"+step,"pass");
                    }
                    const settled=json(reference.snapshot());
                    assert.equal(settled.conflicts.at(-1)?.status,"resolved");
                    assert.equal(settled.conflicts.at(-1)?.won,true);
                    assert.equal(settled.changeLog.at(-1)?.tensionKey,"Narn->Human");
                    assert.equal(settled.operations.at(-1)?.conflictId,war.id);
                    reference=load(settled);
                    open();
                    choose("foreign-war-draw","none");
                    check("Human and Narn war with automatic targets and settlement after reload",exchanges);
                    return;
                  }
                  if (activeIsa) {
                    reference=load(declared);
                    open();
                    choose("active-found-isa","play:"+handCard("fixture.event.join-isa").id);
                    const founded=json(reference.snapshot());
                    assert.ok(founded.isa.exists);
                    assert.deepEqual(founded.isa.members,["a"]);
                    reference=load(founded);
                    open();
                    const join=choose("active-join-isa","play:"+handCard("fixture.event.gain-one").id);
                    const joined=json(reference.snapshot());
                    assert.deepEqual(joined.isa.members,["a","b"]);
                    for (const play of joined.eventPlays.slice(-2)) {
                      assert.deepEqual(play.conflictIds,[diplomacy.id,military.id]);
                    }
                    reference=load(joined);
                    open();
                    apply("b",join);
                    assert.deepEqual(reference.snapshot(),joined);
                    for (let step=0;reference.state.phase==="action";step++) {
                      assert.ok(step<6);
                      choose("active-isa-pass-"+step,"pass");
                    }
                    assert.ok(reference.state.conflicts.every(conflict=>conflict.status==="resolved"));
                    for (let step=0;reference.state.turn===6;step++) {
                      assert.ok(step<8);
                      choose("active-isa-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                    }
                    for (let step=0;reference.state.phase==="ready";step++) {
                      assert.ok(step<6);
                      const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                      choose("active-isa-ready-"+step,release?"sustain:none":"done");
                    }
                    reference=load(json(reference.snapshot()));
                    open();
                    choose("active-isa-next-turn",reference.state.pending?.kind==="declare"?"decline":"pass");
                    check("ISA founding and membership after a printed Military declaration",exchanges);
                    return;
                  }
                  const reinforcement = handCard("fixture.human.veteran");
                  const cruiser = handCard("fixture.narn.cruiser");
                  for (const [label,actor,card,cost] of [
                    ["sponsor","b",cruiser,3],["promote","b",rival,3],["reinforce","a",reinforcement,1],
                  ] as const) {
                    reference=load(declared);
                    open();
                    if (actor==="b") choose("development-opening-"+label,"pass");
                    const before=reference.snapshot();
                    const payer=before.factions.find(seat=>seat.seatId===actor)!;
                    const promote=label==="promote";
                    const choice=choose("development-"+label,(promote?"promote:":"sponsor:")+card.id);
                    const entered=json(reference.snapshot());
                    assert.deepEqual(entered.conflicts,before.conflicts);
                    assert.equal(entered.instances[card.id].zone,promote?"innerCircle":"support");
                    assert.equal(entered.instances[card.id].entryGeneration,2);
                    assert.equal(entered.instances[payer.ambassadorInstanceId!].rotated,true);
                    assert.equal(entered.factions.find(seat=>seat.seatId===actor)?.appliedInfluence,payer.appliedInfluence+cost);
                    assert.equal(entered.instances[flagship.id].attachedTo,declared.instances[flagship.id].attachedTo);
                    assert.equal(entered.pending?.kind,promote?"action":"response");
                    reference=load(entered);
                    open();
                    apply(actor,choice);
                    assert.deepEqual(reference.snapshot(),entered);
                    for (let step=0;reference.snapshot().pending?.kind==="response";step++) {
                      assert.ok(step<2);
                      choose("development-response-"+label+"-"+step,"decline");
                    }
                    if (actor==="b") choose("development-owner-fleet-"+label,"support:"+escort.id+":"+military.id);
                    else choose("development-await-reinforcements","pass");
                    choose("development-join-"+label,"support:"+card.id+":"+(promote?diplomacy.id:military.id));
                    for (let step=0;reference.state.phase==="action";step++) {
                      assert.ok(step<6);
                      choose("development-pass-"+label+"-"+step,"pass");
                    }
                    assert.ok(reference.state.conflicts.every(conflict=>conflict.status==="resolved"));
                    for (let step=0;reference.state.turn===6;step++) {
                      assert.ok(step<8);
                      choose("development-draw-"+label+"-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                    }
                    if (actor==="a") {
                      const transfer=json(reference.snapshot());
                      reference=load(transfer);
                      open();
                      const newHost=reference.state.pending?.options.find(option=>
                        option.id.startsWith("move:")&&option.label.includes("Fixture Reinforcement Fleet"));
                      assert.ok(newHost);
                      choose("development-transfer",newHost.id);
                      assert.equal(reference.state.instances[flagship.id].attachedTo,reinforcement.id);
                    }
                    for (let step=0;reference.state.phase==="ready";step++) {
                      assert.ok(step<6);
                      const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                      choose("development-ready-"+label+"-"+step,release?"sustain:none":"done");
                    }
                    reference=load(json(reference.snapshot()));
                    open();
                    choose("development-next-turn-"+label,reference.state.pending?.kind==="declare"?"decline":"pass");
                  }
                  for (const [label,definition] of [
                    ["windfall","fixture.event.gain-one"],["examine","fixture.event.reverse-build"],
                  ] as const) {
                    reference=load(declared);
                    open();
                    choose("active-event-before-"+label,"pass");
                    const card=handCard(definition);
                    if (label==="examine") {
                      apply("b",command("active-examine-without-build","playEvent",{instanceId:card.id}),
                        "There is no build to examine.");
                      choose("active-build-before-examination","build");
                      choose("active-await-examination","pass");
                    }
                    const before=reference.snapshot();
                    const influence=(snapshot:MatchState)=>snapshot.factions.find(seat=>seat.seatId==="b")!.influenceRating;
                    const played=choose("active-event-"+label,"play:"+card.id);
                    const resolved=json(reference.snapshot());
                    assert.deepEqual(resolved.conflicts,before.conflicts);
                    assert.equal(resolved.instances[card.id].zone,"discard");
                    assert.equal(influence(resolved),influence(before)+(label==="windfall"?1:0));
                    const play=resolved.eventPlays.at(-1)!;
                    assert.deepEqual(play.conflictIds,[diplomacy.id,military.id]);
                    assert.equal(play.operationIds.length,label==="windfall"?1:0);
                    reference=load(resolved);
                    open();
                    apply("b",played);
                    assert.deepEqual(reference.snapshot(),resolved);
                    for (let step=0;reference.state.phase==="action";step++) {
                      assert.ok(step<6);
                      choose("active-event-pass-"+label+"-"+step,"pass");
                    }
                    assert.ok(reference.state.conflicts.every(conflict=>conflict.status==="resolved"));
                    for (let step=0;reference.state.turn===6;step++) {
                      assert.ok(step<8);
                      choose("active-event-draw-"+label+"-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                    }
                    for (let step=0;reference.state.phase==="ready";step++) {
                      assert.ok(step<6);
                      const release=reference.state.pending?.options.some(option=>option.id==="sustain:none");
                      choose("active-event-ready-"+label+"-"+step,release?"sustain:none":"done");
                    }
                    const ready=json(reference.snapshot());
                    assert.deepEqual(ready.eventPlays.at(-1),play);
                    reference=load(ready);
                    open();
                    choose("active-event-next-turn-"+label,reference.state.pending?.kind==="declare"?"decline":"pass");
                  }
                  check("Development and shared events through simultaneous conflicts, settlement and Ready",exchanges);
                  return;
                }
                for (const committed of [false,true]) {
                  const branch=committed?"after":"before";
                  reference=load(declared);
                  open();
                  const support="support:"+escort.id+":"+military.id;
                  choose("mixed-opening-"+branch,committed?support:"pass");
                  choose("mixed-rival-diplomat-"+branch,"support:"+rival.id+":"+diplomacy.id);
                  const lead="lead:"+ambassador+":"+escort.id;
                  const quote=reference.state.pending?.options.find(option=>option.id===lead) as ChoiceOption|undefined;
                  const impact=quote?.actionOpportunity?.plans[0].outcome.impact;
                  assert.ok(impact);
                  const [dip,mil]=impact.conflicts;
                  assert.equal(dip.conflictId,diplomacy.id);
                  assert.equal(dip.beforeMargin,2);
                  assert.equal(dip.afterMargin,2);
                  assert.deepEqual(dip.capacities.map(seat=>[seat.seatId,seat.supportBefore,seat.supportAfter]),
                    [["a",1,0],["b",3,3]]);
                  assert.equal(mil.conflictId,military.id);
                  assert.equal(mil.beforeMargin,committed?5:0);
                  assert.equal(mil.afterMargin,committed?6:0);
                  assert.ok(impact.threats.some(threat=>threat.attackerRef===ambassador&&threat.targetRef===rival.id&&threat.damageBefore===1&&threat.damageAfter===0));
                  const assignment=choose("mixed-assign-leader-"+branch,lead);
                  const leading=json(reference.snapshot());
                  reference=load(leading);
                  open();
                  apply("a",assignment);
                  assert.deepEqual(reference.snapshot(),leading);
                  choose("mixed-rival-ambassador-"+branch,"support:"+rivalLeader+":"+diplomacy.id);
                  if (!committed) choose("mixed-commit-escort-"+branch,support);
                  for (let step=0;reference.state.phase==="action";step++) {
                    assert.ok(step<6);
                    choose("mixed-pass-"+branch+"-"+step,"pass");
                  }
                  assert.equal(reference.state.conflicts.find(conflict=>conflict.id===diplomacy.id)?.support,5);
                  assert.equal(reference.state.conflicts.find(conflict=>conflict.id===military.id)?.support,6);
                  for (let step=0;reference.state.turn===6;step++) {
                    assert.ok(step<8);
                    choose("mixed-draw-"+branch+"-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                  }
                  choose("mixed-ready-start-"+branch,"done");
                  choose("mixed-ready-mid-"+branch,"done");
                  choose("mixed-ready-release-"+branch,"sustain:none");
                  choose("mixed-ready-end-"+branch,"done");
                  reference=load(json(reference.snapshot()));
                  open();
                  choose("mixed-next-ordinary-action-"+branch,reference.state.pending?.kind==="declare"?"decline":"pass");
                }
                reference=load(declared);
                open();
                choose("mixed-ambassador-joins-diplomacy","support:"+ambassador+":"+diplomacy.id);
                const attack=choose("mixed-sponsored-character-attacks","attack:"+rival.id+":"+ambassador+":"+diplomacy.id);
                const attacked=json(reference.snapshot());
                assert.equal(attacked.instances[ambassador].neutralized,true);
                assert.equal(attacked.instances[rival.id].normalDamage,1);
                assert.equal(attacked.attackHistory?.at(-1)?.attackerGeneration,2);
                reference=load(attacked);
                open();
                apply("b",attack);
                assert.deepEqual(reference.snapshot(),attacked);
                choose("mixed-fleet-joins-after-diplomacy-attack","support:"+escort.id+":"+military.id);
                choose("mixed-rival-support-after-attack","support:"+rivalLeader+":"+diplomacy.id);
                for (let step=0;reference.state.phase==="action";step++) {
                  assert.ok(step<6);
                  choose("mixed-reciprocal-pass-"+step,"pass");
                }
                assert.equal(reference.state.conflicts.find(conflict=>conflict.id===diplomacy.id)?.support,3);
                assert.equal(reference.state.conflicts.find(conflict=>conflict.id===military.id)?.support,5);
                for (let step=0;reference.state.turn===6;step++) {
                  assert.ok(step<8);
                  choose("mixed-combat-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                }
                choose("mixed-combat-start-ready","done");
                choose("mixed-combat-mid-ready","done");
                choose("mixed-combat-release-fleet","sustain:none");
                choose("mixed-combat-end-ready","done");
                const recovered=json(reference.snapshot());
                assert.equal(recovered.instances[rival.id].normalDamage,1);
                assert.equal(recovered.instances[rival.id].rotated,false);
                reference=load(recovered);
                open();
                choose("mixed-combat-next-declaration","decline");

                reference=load(sustain);
                open();
                choose("mixed-release-officer-before-casualty","sustain:none");
                choose("mixed-return-flagship-before-casualty","move:0");
                choose("mixed-finish-ready-before-casualty","done");
                const diplomacyCard=Object.values(reference.state.instances).find(card=>card.ownerSeat==="a"
                  && card.zone==="hand" && card.definitionId==="fixture.event.cancel")!;
                choose("mixed-declare-diplomacy-casualty","declare:"+diplomacyCard.id);
                choose("mixed-declare-military-casualty","declare:"+conflictCard.id);
                const casualtyConflict=reference.state.conflicts.find(conflict=>conflict.type==="diplomacy")!;
                choose("mixed-officer-supports","support:"+target.id+":"+casualtyConflict.id);
                choose("mixed-diplomat-attacks-officer","attack:"+rival.id+":"+target.id+":"+casualtyConflict.id);
                assert.equal(reference.state.instances[target.id].neutralized,true);
                for (let step=0;reference.state.phase==="action";step++) {
                  assert.ok(step<6);
                  choose("mixed-casualty-pass-"+step,"pass");
                }
                const casualty=json(reference.snapshot());
                assert.equal(casualty.instances[target.id].zone,"discard");
                assert.equal(casualty.instances[target.id].entryGeneration,3);
                assert.ok(casualty.discardOrder?.a?.includes(target.id));
                reference=load(casualty);
                open();
                choose("mixed-draw-after-reloading-casualty","none");
              } else for (const [host,role,alreadyCommitted] of [
                [fleet,"support",false],[escort,"oppose",false],[escort,"support",true],[escort,"oppose",true],
              ] as const) {
                reference=load(declared);
                open();
                const label=host.id+"-"+role+(alreadyCommitted?"-joined":"");
                const conflict=reference.state.conflicts.at(-1)!;
                const participation=role+":"+host.id+":"+conflict.id;
                const leadership="lead:"+ambassador+":"+host.id;
                if (alreadyCommitted) {
                  choose("lead-commit-first-"+label, participation);
                  if (reference.state.pending?.chooserSeat==="b") choose("lead-await-owner-"+label,"pass");
                }
                const quote=reference.state.pending?.options.find(option=>option.id===leadership) as ChoiceOption|undefined;
                const preview=quote?.actionOpportunity?.plans[0].outcome.impact.conflicts[0];
                assert.ok(preview);
                const margin=alreadyCommitted?(role==="support"?5:-5):0;
                assert.equal(preview.beforeMargin,margin);
                assert.equal(preview.afterMargin,alreadyCommitted?(role==="support"?6:-6):0);
                const lead=choose("lead-during-conflict-"+label,leadership);
                const leading=json(reference.snapshot());
                assert.equal(leading.instances[ambassador].leaderOf,host.id);
                assert.equal(leading.instances[ambassador].rotated,true);
                if (alreadyCommitted) {
                  const newLeader=leading.conflicts.at(-1)!.commitments.at(-1)!;
                  assert.equal(newLeader.instanceId,ambassador);
                  assert.equal(newLeader.role,"leader");
                  assert.equal(newLeader.leadingFleetId,escort.id);
                  if (role==="support") {
                    const forged=json(leading);
                    forged.conflicts.at(-1)!.commitments.at(-1)!.cardActionId="card-action-1";
                    const decision=forged.pending!;
                    const pass=command("lead-reject-forged-commitment","submitChoice",{decisionId:decision.decisionId,optionIds:["pass"]});
                    exchanges.push({request:{op:"load",snapshot:forged,eventCatalog,deckCatalogOrder},expected:ok(null)});
                    exchanges.push({request:{op:"apply",actor:decision.chooserSeat,command:pass},expected:ok({status:"needs-gameplay"})});
                    exchanges.push({request:{op:"snapshot"},expected:ok(forged)});
                  }
                }
                reference=load(leading);
                open();
                apply("a",lead);
                assert.deepEqual(reference.snapshot(),leading);
                if (!alreadyCommitted) {
                  if (reference.state.pending?.chooserSeat==="b") choose("lead-before-participation-pass-"+label,"pass");
                  choose("lead-then-join-"+label,participation);
                }
                for (let step=0;reference.state.phase==="action";step++) {
                  assert.ok(step<6);
                  choose("lead-passes-to-settlement-"+label+"-"+step,"pass");
                }
                const result=reference.state.conflicts.at(-1)!;
                assert.equal(result.status,"resolved");
                assert.equal(result[role==="support"?"support":"opposition"],host===fleet?4:6);
                if (alreadyCommitted) {
                  for (let step=0;reference.state.turn===6;step++) {
                    assert.ok(step<8);
                    choose("lead-draw-"+label+"-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                  }
                  choose("lead-start-ready-"+label,"done");
                  choose("lead-mid-ready-"+label,"done");
                  choose("lead-release-joined-leaders-"+label,"sustain:none");
                  choose("lead-end-ready-"+label,"done");
                  reference=load(json(reference.snapshot()));
                  open();
                  choose("lead-next-turn-after-settlement-"+label,reference.state.pending?.kind==="declare"?"decline":"pass");
                }
              }
            } else if (pairedMilitary) {
              const conflictCard=Object.values(reference.state.instances).find(card=>card.ownerSeat==="b"
                && card.zone==="hand" && card.definitionId==="fixture.conflict.military")!;
              choose("paired-military-declaration","declare:"+conflictCard.id);
              const declared=json(reference.snapshot());
              assert.equal(declared.pending?.chooserSeat,"a");
              if (pairedAttack) {
                const conflict=declared.conflicts.at(-1)!;
                choose("paired-fleet-waits-to-attack","pass");
                choose("paired-attack-rival-joins","support:"+rivalFleet!.id+":"+conflict.id);
                const strike=choose("paired-fleet-attacks","attack:"+escort.id+":"+rivalFleet!.id+":"+conflict.id);
                const attacked=json(reference.snapshot());
                assert.deepEqual(attacked.conflicts.at(-1)!.commitments.slice(-3).map(entry=>[entry.instanceId,entry.role]),
                  [[escort.id,"attack"],[ambassador,"leader"],[target.id,"leader"]]);
                for (const id of [escort.id,ambassador,target.id]) assert.equal(attacked.instances[id].neutralized,true);
                assert.equal(attacked.instances[rivalFleet!.id].normalDamage,6);
                reference=load(attacked);
                open();
                apply("a",strike);
                assert.deepEqual(reference.snapshot(),attacked);
              }
              for (const role of ["support","oppose"]) {
                reference=load(declared);
                open();
                const conflict=reference.state.conflicts.at(-1)!;
                const option=role+":"+escort.id+":"+conflict.id;
                const quote=declared.pending?.options.find(choice=>choice.id===option) as (ChoiceOption & {participationStrength:number})|undefined;
                assert.equal(quote?.participationStrength,6);
                const join=choose("paired-military-"+role,option);
                const joined=json(reference.snapshot());
                assert.deepEqual(joined.conflicts.at(-1)!.commitments.map(entry=>[entry.instanceId,entry.role]),
                  [[escort.id,role],[ambassador,"leader"],[target.id,"leader"]]);
                if (role==="support") {
                  const forged=json(joined);
                  forged.conflicts.at(-1)!.commitments[2].entryGeneration=1;
                  const decision=forged.pending!;
                  const pass=command("paired-military-forged-leader","submitChoice",{
                    decisionId:decision.decisionId,optionIds:["pass"],
                  });
                  exchanges.push({request:{op:"load",snapshot:forged,eventCatalog,deckCatalogOrder},expected:ok(null)});
                  exchanges.push({request:{op:"apply",actor:decision.chooserSeat,command:pass},expected:ok({status:"needs-gameplay"})});
                  exchanges.push({request:{op:"snapshot"},expected:ok(forged)});
                }
                reference=load(joined);
                open();
                apply("a",join);
                assert.deepEqual(reference.snapshot(),joined);
                if (pairedAttack) {
                  const attack=choose("paired-military-attack-"+role,"attack:"+rivalFleet!.id+":"+escort.id+":"+conflict.id);
                  const damaged=json(reference.snapshot());
                  for (const id of [escort.id,ambassador,target.id]) assert.equal(damaged.instances[id].neutralized,true);
                  assert.equal(damaged.instances[rivalFleet!.id].normalDamage,6);
                  reference=load(damaged);
                  open();
                  apply("b",attack);
                  assert.deepEqual(reference.snapshot(),damaged);
                }
                for (let step=0;reference.state.phase==="action";step++) {
                  assert.ok(step<6);
                  choose("paired-military-pass-"+role+"-"+step,"pass");
                }
                if (reference.state.pending?.resume.flow==="discard-command-order") {
                  const decision=reference.state.pending!;
                  apply(decision.chooserSeat,command("paired-military-discard-order-"+role,"submitChoice",{
                    decisionId:decision.decisionId,optionIds:[escort.id],
                  }));
                }
                const result=reference.state.conflicts.at(-1)!;
                assert.equal(result[role==="support"?"support":"opposition"],pairedAttack?0:6);
                assert.equal(result.status,"resolved");
                if (!pairedAttack) {
                  for (let step=0;reference.state.turn===6;step++) {
                    assert.ok(step<10);
                    choose("paired-military-draw-"+role+"-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
                  }
                  choose("paired-military-start-ready-"+role,"done");
                  choose("paired-military-mid-ready-"+role,"done");
                  choose("paired-military-release-"+role,"sustain:none");
                  choose("paired-military-end-ready-"+role,"done");
                  reference=load(json(reference.snapshot()));
                  open();
                  choose("paired-military-next-turn-"+role,reference.state.pending?.kind==="declare"?"decline":"pass");
                }
              }
            }
            reference=load(resumed);
            open();
          }
          apply("b",command("flagship-host-concede-"+host.id,"finishGame",{}));
          assert.equal(reference.snapshot().status,"finished");
        }
        check(mixedConflictLead?"Leadership and sponsored Diplomacy participation across simultaneous conflicts":
          activeMilitaryLead?"Leadership before and after Military fleet commitment through reload":
          pairedAttack?"Military fleet attack neutralizes both opposing fleet leaders":
          pairedMilitary?"Two fleet leaders support and oppose printed Military through settlement and reload":
          sameNameFleets?"Agamemnon Ready transfers between same-name fleets through reload":
          "Agamemnon host choice and all three Ready transfer windows through reload",exchanges);
        return;
      }
      if (flagshipAttachment) {
        const flagship=Object.values(reference.snapshot().instances).find(card=>
          card.definitionId===flagshipDefinition && card.ownerSeat==="a" && card.zone==="hand")!;
        assert.ok(flagship);
        const sponsor=choose("flagship-sponsor","sponsor:"+flagship.id);
        const attached=json(reference.snapshot());
        assert.equal(attached.instances[flagship.id].attachedTo,fleet.id);
        assert.equal(attached.instances[flagship.id].zone,"support");
        assert.equal(attached.instances[flagship.id].entryGeneration,2);
        assert.equal(attached.pending?.kind,"response");
        reference=load(attached);
        open();
        apply("a",sponsor);
        assert.deepEqual(reference.snapshot(),attached);
        for(let i=0;reference.snapshot().pending?.kind==="response";i++) {
          assert.ok(i<2);
          choose("flagship-response-"+i,"decline");
        }
        if (reference.snapshot().pending?.chooserSeat==="b") {
          choose("flagship-pass-after-attachment","pass");
        }
      }
      if (losesDefendingFleet && !supportingRowCasualty) {
        choose("military-promote-officer","promote:"+target.id);
        assert.equal(reference.snapshot().instances[target.id].zone,"innerCircle");
        assert.equal(reference.snapshot().instances[target.id].rotated,false);
        if (reference.snapshot().pending?.chooserSeat==="b") {
          choose("military-pass-after-promotion","pass");
        }
      }
      const leadership: ChoiceOption = reference.state.pending!.options.find(option=>option.id==="lead:"+target.id+":"+fleet.id)!;
      assert.equal(leadership.label,"Lead Battle Fleet with Fixture Officer.");
      assert.equal(leadership.development?.targets[0].amount,2);
      assert.equal(leadership.actionOpportunity?.plans[0].fleet?.after?.abilities?.military,5);
      const lead = command("fleet-lead-with-officer","lead",{characterId:target.id,fleetId:fleet.id});
      apply("a",lead);
      const leading = json(reference.snapshot());
      assert.equal(leading.instances[target.id].leaderOf,fleet.id);
      assert.equal(leading.instances[target.id].rotated,true);
      assert.equal(leading.instances[target.id].sustainLeadership,true);
      assert.equal(leading.instances[fleet.id].rotated,false);
      assert.equal(leading.nativeCharacterActions?.at(-1)?.kind,"lead");
      const staleFleet = json(leading);
      staleFleet.sourceActions!.at(-1)!.leadingFleetGeneration = 1;
      const pendingLead = leading.pending!;
      const passStaleFleet = command("fleet-lead-stale-generation","submitChoice",{
        decisionId:pendingLead.decisionId,optionIds:["pass"],
      });
      exchanges.push({request:{op:"load",snapshot:staleFleet,eventCatalog,deckCatalogOrder},expected:ok(null)});
      exchanges.push({request:{op:"apply",actor:pendingLead.chooserSeat,command:passStaleFleet},expected:ok({status:"needs-gameplay"})});
      exchanges.push({request:{op:"snapshot"},expected:ok(staleFleet)});
      reference=load(leading);
      open();
      apply("a",lead);
      assert.deepStrictEqual(json(reference.snapshot()),leading);
      if (printedFleetCombat) {
        assert.equal(reference.state.pending?.chooserSeat,"b");
        choose("military-rival-leads","lead:"+rivalLeader+":"+rivalFleet.id);
      }
      for (let i=0;reference.state.phase==="action";i++) {
        assert.ok(i<3);
        choose("fleet-with-leader-pass-"+i,"pass");
      }
      assert.equal(reference.state.phase,"draw");
      reference=load(json(reference.snapshot()));
      open();
      choose("fleet-with-leader-free-draw","none");
      const beforeSustainDraw = json(reference.snapshot());
      for (let i=0;reference.snapshot().phase==="draw";i++) {
        assert.ok(i<4);
        choose("fleet-finish-turn-three-draw-"+i,reference.snapshot().pending?.kind==="buy"?"decline":"none");
      }
      const ready = json(reference.snapshot());
      assert.equal(ready.turn,4);
      assert.equal(ready.phase,"ready");
      assert.equal(ready.pending?.kind,"sustain");
      assert.deepEqual(ready.pending?.options.find(option=>option.id==="sustain:"+target.id),{
        id:"sustain:"+target.id,label:"Sustain Fixture Officer",
        leadershipSustain:{sourceRef:target.id,fleets:[{targetRef:fleet.id,atRiskWithoutLeadership:false,leadership:2}]},
      });
      if (flagshipAttachment) {
        reference=load(ready);
        open();
        choose("flagship-sustain-leader","sustain:"+target.id);
        const continued=json(reference.snapshot());
        const flagship=Object.values(continued.instances).find(card=>
          card.definitionId===flagshipDefinition && card.ownerSeat==="a" && card.zone==="support");
        assert.equal(flagship?.attachedTo,fleet.id);
        assert.equal(continued.instances[target.id].leaderOf,fleet.id);
        reference=load(continued);
        open();
        const pending=reference.snapshot().pending!;
        choose("flagship-next-turn",pending.kind==="declare"?"decline":"pass");
        for(let i=0;reference.snapshot().pending?.kind!=="action" || reference.snapshot().pending?.chooserSeat!=="a";i++){
          assert.ok(i<3);
          choose("flagship-await-second-leader-"+i,reference.snapshot().pending?.kind==="declare"?"decline":"pass");
        }
        const ambassador=reference.snapshot().factions.find(seat=>seat.seatId==="a")!.ambassadorInstanceId!;
        const secondOption: ChoiceOption=reference.snapshot().pending!.options.find(option=>option.id==="lead:"+ambassador+":"+fleet.id)!;
        assert.equal(secondOption.actionOpportunity?.plans[0].fleet?.before?.abilities?.military,5);
        assert.equal(secondOption.actionOpportunity?.plans[0].fleet?.after?.abilities?.military,6);
        const second=choose("flagship-second-leader",secondOption.id);
        const paired=json(reference.snapshot());
        assert.equal(paired.instances[ambassador].leaderOf,fleet.id);
        assert.equal(paired.instances[target.id].leaderOf,fleet.id);
        reference=load(paired);
        open();
        apply("a",second);
        assert.deepEqual(reference.snapshot(),paired);
        for(let i=0;reference.snapshot().phase==="action";i++){
          assert.ok(i<3);
          choose("flagship-paired-pass-"+i,"pass");
        }
        for(let i=0;reference.snapshot().phase==="draw";i++){
          assert.ok(i<4);
          choose("flagship-paired-draw-"+i,reference.snapshot().pending?.kind==="buy"?"decline":"none");
        }
        const sustain=json(reference.snapshot());
        assert.equal(sustain.turn,5);
        assert.equal(sustain.pending?.kind,"sustain");
        assert.equal(sustain.pending?.max,2);
        assert.deepEqual(sustain.pending?.options.map(option=>option.id),["sustain:none","sustain:"+ambassador,"sustain:"+target.id]);
        for (const keep of [[],[ambassador],[target.id],[ambassador,target.id]]) {
          reference=load(sustain);
          open();
          const choice=command("flagship-sustain-pair-"+(keep.join("-")||"none"),"submitChoice",{
            decisionId:sustain.pending!.decisionId,
            optionIds:keep.length?keep.map(id=>"sustain:"+id):["sustain:none"],
          });
          apply("a",choice);
          const resolved=json(reference.snapshot());
          for (const leader of [ambassador,target.id]) {
            assert.equal(resolved.instances[leader].leaderOf,keep.includes(leader)?fleet.id:null);
            assert.equal(resolved.instances[leader].rotated,keep.includes(leader));
          }
          assert.equal(resolved.instances[flagship!.id].attachedTo,fleet.id);
          reference=load(resolved);
          open();
          apply("a",choice);
          assert.deepEqual(reference.snapshot(),resolved);
        }
        check("Agamemnon sponsorship and two leaders through Ready",exchanges);
        return;
      }
      if (printedMilitary) {
        reference=load(ready);
        open();
        choose("military-sustain-leader","sustain:"+target.id);
        if (printedFleetCombat) {
          choose("military-sustain-rival","sustain:"+rivalLeader);
        }
        const military = Object.values(reference.state.instances).find(card=>card.ownerSeat==="b"
          && card.zone==="hand" && card.definitionId==="fixture.conflict.military")!;
        const declaration = reference.snapshot().pending!;
        assert.equal(declaration.chooserSeat,"b");
        choose("military-declare","declare:"+military.id);
        const beforeMilitary = json(reference.snapshot());
        assert.equal(beforeMilitary.conflicts.at(-1)?.type,"military");
        assert.equal(beforeMilitary.conflicts.at(-1)?.status,"initiated");
        assert.equal(beforeMilitary.pending?.chooserSeat,"a");
        for (const role of ["support","oppose"]) {
          reference=load(beforeMilitary);
          open();
          const conflict = reference.snapshot().conflicts.at(-1)!;
          const option = role+":"+fleet.id+":"+conflict.id;
          assert.ok(reference.snapshot().pending?.options.some(entry=>entry.id===option));
          const join = choose("military-fleet-"+role,option);
          const joined = json(reference.snapshot());
          assert.equal(joined.instances[fleet.id].rotated,true);
          assert.equal(joined.instances[target.id].rotationSequence,ready.instances[target.id].rotationSequence);
          const commits = joined.conflicts.at(-1)!.commitments;
          assert.deepEqual(commits.map(entry=>[entry.instanceId,entry.role]),[[fleet.id,role],[target.id,"leader"]]);
          const staleJoin = json(joined);
          staleJoin.conflicts.at(-1)!.commitments[1].entryGeneration = 1;
          const next = joined.pending!;
          const pass = command("military-invalid-leader-"+role,"submitChoice",{
            decisionId:next.decisionId,optionIds:["pass"],
          });
          exchanges.push({request:{op:"load",snapshot:staleJoin,eventCatalog,deckCatalogOrder},expected:ok(null)});
          exchanges.push({request:{op:"apply",actor:next.chooserSeat,command:pass},expected:ok({status:"needs-gameplay"})});
          exchanges.push({request:{op:"snapshot"},expected:ok(staleJoin)});
          reference=load(joined);
          open();
          apply("a",join);
          assert.deepStrictEqual(json(reference.snapshot()),joined);
          if (printedFleetCombat) {
            assert.equal(reference.snapshot().pending?.chooserSeat,"b");
            assert.deepEqual(reference.snapshot().relations,[]);
            const attack="attack:"+rivalFleet.id+":"+fleet.id+":"+conflict.id;
            const strike=choose("military-fleet-strike-"+role,attack);
            const struck=json(reference.snapshot());
            assert.equal(struck.instances[fleet.id].normalDamage,losesDefendingFleet?0:2);
            assert.equal(struck.instances[fleet.id].severeDamage,losesDefendingFleet?2:0);
            assert.equal(struck.instances[rivalFleet.id].normalDamage,losesDefendingFleet?5:0);
            assert.equal(struck.instances[rivalFleet.id].severeDamage,losesDefendingFleet?0:3);
            assert.equal(struck.instances[rivalLeader].neutralized,!losesDefendingFleet);
            assert.equal(struck.instances[target.id].neutralized,losesDefendingFleet);
            assert.equal(struck.attackHistory?.at(-1)?.targetWasOpposing,role==="oppose");
            assert.deepEqual(struck.neutralizationHistory,losesDefendingFleet?[
              {id:fleet.id,generation:2,seatId:"a",turn:4},
              {id:target.id,generation:2,seatId:"a",turn:4},
            ]:[
              {id:rivalFleet.id,generation:2,seatId:"b",turn:4},
              {id:rivalLeader,generation:1,seatId:"b",turn:4},
            ]);
            reference=load(struck);
            open();
            apply("b",strike);
            assert.deepStrictEqual(json(reference.snapshot()),struck);
          }
          for (let i=0;reference.snapshot().phase==="action";i++) {
            assert.ok(i<3);
            choose("military-pass-"+role+"-"+i,"pass");
          }
          if (supportingRowCasualty) {
            const paused=json(reference.snapshot());
            assert.equal(paused.pending?.resume.flow,"discard-command-order");
            assert.equal(paused.pending?.chooserSeat,"a");
            assert.deepEqual(paused.pending?.options.map(option=>option.id),[fleet.id,target.id]);
            assert.ok(!paused.discardOrder?.a?.includes(fleet.id));
            assert.ok(!paused.discardOrder?.a?.includes(target.id));
            reference=load(paused);
            open();
            apply("a",command("military-order-pref-"+role,"setPreference",{autoDeclineOptional:true}),
              "Finish the pending rule decision before changing preferences.");
            const order=role==="support"?[fleet.id,target.id]:[target.id,fleet.id];
            const selection=command("military-order-casualties-"+role,"submitChoice",{
              decisionId:paused.pending!.decisionId,optionIds:[order[0]],
            });
            apply("b",{...selection,commandId:"military-order-wrong-owner-"+role},"It is not your decision.");
            assert.deepEqual(reference.snapshot().pending,paused.pending);
            const suspended=json(reference.snapshot());
            const divergent=json(suspended);
            divergent.discardCommandContinuation!.checkpoint.passMarks=[];
            exchanges.push({request:{op:"load",snapshot:divergent,eventCatalog,deckCatalogOrder},expected:ok(null)});
            exchanges.push({request:{op:"apply",actor:"a",command:selection},expected:ok({status:"needs-gameplay"})});
            exchanges.push({request:{op:"snapshot"},expected:ok(divergent)});
            reference=load(suspended);
            open();
            apply("a",selection);
            const ordered=json(reference.snapshot());
            assert.deepEqual(ordered.discardOrder?.a?.slice(0,2),order);
            assert.equal(ordered.pending?.kind,"discard");
            assert.equal(ordered.discardCommandContinuation,undefined);
            reference=load(ordered);
            open();
            apply("a",selection);
            assert.deepEqual(reference.snapshot(),ordered);
          }
          const result = reference.snapshot().conflicts.at(-1)!;
          assert.equal(result.status,"resolved");
          const contribution=losesDefendingFleet?0:printedFleetCombat?3:5;
          assert.equal(result.support,role==="support"?contribution:0);
          assert.equal(result.opposition,role==="oppose"?contribution:0);
          assert.equal(result.won,role==="support" && !losesDefendingFleet);
          if (printedFleetCombat) {
            assert.equal(result.rewardThresholdMet,false);
            const lost=losesDefendingFleet?fleet:rivalFleet;
            assert.equal(reference.snapshot().instances[lost.id].zone,"discard");
            assert.equal(reference.snapshot().instances[lost.id].entryGeneration,3);
            if (losesDefendingFleet) {
              assert.equal(reference.snapshot().instances[target.id].zone,supportingRowCasualty?"discard":"innerCircle");
              assert.equal(reference.snapshot().instances[target.id].entryGeneration,supportingRowCasualty?3:2);
              assert.equal(reference.snapshot().instances[target.id].neutralized,true);
            }
            assert.equal(reference.snapshot().instances[military.id].zone,"discard");
            assert.equal(reference.snapshot().instances[military.id].entryGeneration,2);
          }
          reference=load(json(reference.snapshot()));
          open();
          for (let i=0;reference.snapshot().phase==="draw";i++) {
            assert.ok(i<4);
            choose("military-draw-"+role+"-"+i,reference.snapshot().pending?.kind==="buy"?"decline":"none");
          }
          assert.equal(reference.snapshot().turn,5);
          assert.equal(reference.snapshot().pending?.kind,"sustain");
          choose("military-release-"+role,"sustain:none");
          assert.equal(reference.snapshot().instances[fleet.id].rotated,losesDefendingFleet);
          assert.equal(reference.snapshot().instances[target.id].leaderOf,null);
          if (printedFleetCombat) {
            assert.equal(reference.snapshot().instances[fleet.id].normalDamage,losesDefendingFleet?0:2);
            assert.equal(reference.snapshot().instances[rivalLeader].leaderOf,null);
            if (losesDefendingFleet) {
              assert.deepEqual(reference.snapshot().instances[target.id].beginningTurnPsi,{turn:supportingRowCasualty?4:5,generation:2,value:0});
            }
          }
          reference=load(json(reference.snapshot()));
          open();
          const pending = reference.snapshot().pending!;
          choose("military-following-turn-"+role,pending.kind==="declare"?"decline":"pass");
        }
        check(supportingRowCasualty?"simultaneous fleet and leader discards through reload":
          losesDefendingFleet?"promoted leader neutralized in printed Military combat":
          printedFleetCombat?"fleet attacks in a printed Military conflict":"led fleet in a printed Military conflict",exchanges);
        return;
      }
      reference=load(ready);
      open();
      const wrong = command("fleet-ready-wrong-seat","submitChoice",{
        decisionId:ready.pending!.decisionId,optionIds:["sustain:none"],
      });
      apply("b",wrong,"It is not your decision.");
      const stale = command("fleet-ready-unknown-option","submitChoice",{
        decisionId:ready.pending!.decisionId,optionIds:["sustain:unknown-card"],
      });
      apply("a",stale,"That is not a legal choice.");
      const tamperedReady = json(ready);
      Object.assign(tamperedReady.pending!.options[1],{
        leadershipSustain:{sourceRef:target.id,fleets:[{targetRef:target.id,atRiskWithoutLeadership:false,leadership:2}]},
      });
      exchanges.push({request:{op:"load",snapshot:tamperedReady,eventCatalog,deckCatalogOrder},expected:ok(null)});
      exchanges.push({request:{op:"apply",actor:"a",command:command("fleet-ready-changed-preview","submitChoice",{
        decisionId:ready.pending!.decisionId,optionIds:["sustain:"+target.id],
      })},expected:ok({status:"needs-gameplay"})});
      exchanges.push({request:{op:"snapshot"},expected:ok(tamperedReady)});
      for (const keep of [false,true]) {
        reference=load(ready);
        open();
        const option = keep?"sustain:"+target.id:"sustain:none";
        const decision = command("fleet-ready-"+keep,"submitChoice",{
          decisionId:ready.pending!.decisionId,optionIds:[option],
        });
        apply(ready.pending!.chooserSeat,decision);
        const next = json(reference.snapshot());
        assert.equal(next.instances[target.id].leaderOf,keep?fleet.id:null);
        assert.equal(next.instances[target.id].rotated,keep);
        assert.equal(next.instances[target.id].sustainLeadership,keep);
        assert.equal(next.sourceActions?.find(action=>action.leadingFleetId===fleet.id)?.stopped,keep?undefined:true);
        reference=load(next);
        open();
        apply(ready.pending!.chooserSeat,decision);
        assert.deepStrictEqual(json(reference.snapshot()),next);
        for (let i=0;reference.snapshot().turn===4;i++) {
          assert.ok(i<9);
          const pending = reference.snapshot().pending!;
          const nextOption = pending.kind==="discard"?"none":pending.kind==="action"?"pass":"decline";
          choose("fleet-ready-next-"+keep+"-"+i,nextOption);
        }
        assert.equal(reference.snapshot().turn,5);
        if (keep) {
          assert.equal(reference.snapshot().pending?.kind,"sustain");
          reference=load(json(reference.snapshot()));
          open();
          choose("fleet-release-after-sustaining","sustain:none");
          assert.equal(reference.snapshot().instances[target.id].rotated,false);
          assert.equal(reference.snapshot().instances[target.id].leaderOf,null);
        } else {
          assert.notEqual(reference.snapshot().pending?.kind,"sustain");
          for (let i=0;reference.snapshot().pending?.kind!=="action" || reference.snapshot().pending?.chooserSeat!=="a";i++) {
            assert.ok(i<4);
            choose("fleet-reach-reassignment-"+i,reference.snapshot().pending?.kind==="declare"?"decline":"pass");
          }
          apply("a",command("fleet-lead-again-after-release","lead",{characterId:target.id,fleetId:fleet.id}));
          const leads = reference.snapshot().sourceActions?.filter(action=>action.leadingFleetId===fleet.id);
          assert.deepEqual(leads?.map(action=>[action.turn,action.stopped]),[[3,true],[5,undefined]]);
          assert.equal(reference.snapshot().instances[target.id].leaderOf,fleet.id);
        }
      }
      reference=load(ready);
      open();
      apply("a",command("fleet-ready-auto-decline","setPreference",{autoDeclineOptional:true}));
      assert.equal(reference.snapshot().instances[target.id].leaderOf,null);
      reference=load(beforeSustainDraw);
      open();
      apply("b",command("fleet-ready-automatic-draw","setPreference",{autoDeclineOptional:true}));
      for (let i=0;reference.snapshot().phase==="draw";i++) {
        assert.ok(i<4);
        choose("fleet-ready-draw-mixed-"+i,reference.snapshot().pending?.kind==="buy"?"decline":"none");
      }
      assert.equal(reference.snapshot().pending?.kind,"sustain");
      reference=load(json(reference.snapshot()));
      open();
      choose("fleet-sustain-after-automatic-draw","sustain:"+target.id);
      assert.equal(reference.snapshot().instances[target.id].leaderOf,fleet.id);
      check("later fleet sponsorship, Ready and ordinary leadership",exchanges);
      return;
    }
    if (sameNamePromotions) {
      const ambassadorId = raised.factions[0].ambassadorInstanceId!;
      const other = Object.values(reference.state.instances).find(card=>card.ownerSeat==="a"
        && card.zone==="hand" && card.definitionId==="fixture.human.mundane")!;
      assert.ok(other);
      const reachAction = (tag: string) => {
        for(let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
          assert.ok(i<4);
          choose(tag+"-"+i,reference.state.pending?.kind==="declare"?"decline":"pass");
        }
      };
      const finishRound = (tag: string) => {
        const turn = reference.state.turn;
        for(let i=0;reference.state.phase==="action";i++) {
          assert.ok(i<3);
          choose(tag+"-pass-"+i,"pass");
        }
        assert.equal(reference.state.phase,"draw");
        for(let i=0;reference.state.phase==="draw";i++) {
          assert.ok(i<5);
          choose(tag+"-draw-"+i,reference.state.pending?.kind==="buy"?"decline":"none");
        }
        assert.equal(reference.state.turn,turn+1);
        reference = load(json(reference.snapshot()));
        open();
      };
      apply("a",command("same-name-enter-second","sponsor",{instanceId:other.id}));
      for(let i=0;reference.snapshot().pending?.kind==="response";i++) {
        assert.ok(i<2);
        choose("same-name-response-"+i,"decline");
      }
      finishRound("same-name-turn-two");
      reachAction("same-name-first-promotion");
      // Promote the later entry first. The two cards have the same name and
      // printed cost, so sponsorship order cannot identify the target.
      apply("a",command("same-name-promote-later-entry","promote",{instanceId:other.id}));
      assert.equal(reference.state.instances[other.id].zone,"innerCircle");
      assert.equal(reference.state.instances[target.id].zone,"support");
      if (scenario==="character-sponsor-same-name") {
        reachAction("same-name-earliest-rotation");
        choose("same-name-use-later-entry","build:"+other.id);
        assert.equal(reference.state.paymentReceipts?.at(-1)?.characterId,other.id);
      }
      finishRound("same-name-turn-three");
      reachAction("same-name-second-promotion");
      apply("a",command("same-name-promote-earlier-entry","promote",{instanceId:target.id}));
      assert.equal(reference.state.pending?.resume.mode,"promote");
      choose("same-name-select-ambassador",ambassadorId);
      const saved = json(reference.snapshot());
      assert.equal(saved.instances[target.id].zone,"innerCircle");
      assert.equal(saved.instances[other.id].zone,"innerCircle");
      assert.equal(saved.events.filter(event=>event.summary==="A promotes Fixture Volunteer.").length,2);
      reference = load(saved);
      open();
      finishRound("same-name-reload-both");
      check(scenario==="character-sponsor-same-name"
        ? "same-name promotion history with an early builder"
        : "same-name promotion history with interchangeable targets",exchanges);
      return;
    }
    const cost = catalog.get(humanCharacter)!.printedCost!+1;
    assert.deepStrictEqual(reference.state.pending?.options.find(option=>option.id===`promote:${target.id}`),{
      id:`promote:${target.id}`,label:`Promote ${catalog.get(humanCharacter)!.name} for ${cost} influence.`,
    });
    reference = load(json(reference.snapshot()));
    open();
    const promotion = command("character-sponsor-promote","submitChoice",{
      decisionId:reference.state.pending!.decisionId,optionIds:["promote:"+target.id],
    });
    const paidBefore = reference.state.factions[0].appliedInfluence;
    apply("a",promotion);
    const promoted = json(reference.snapshot());
    assert.equal(promoted.instances[target.id].zone,"innerCircle");
    assert.equal(promoted.instances[target.id].entryGeneration,2);
    assert.equal(promoted.instances[target.id].rowRevision,1);
    assert.equal(promoted.factions[0].appliedInfluence,paidBefore+cost);
    assert.equal(promoted.instances[promoted.factions[0].ambassadorInstanceId!].rotated,true);
    const invalidPromotion = json(promoted);
    invalidPromotion.paymentReceipts!.at(-1)!.amount += 1;
    const invalidPending = promoted.pending!;
    const invalidPass = command("invalid-promotion-payment","submitChoice",{
      decisionId:invalidPending.decisionId,optionIds:["pass"],
    });
    exchanges.push({request:{op:"load",snapshot:invalidPromotion,eventCatalog,deckCatalogOrder},expected:ok(null)});
    exchanges.push({request:{op:"apply",actor:invalidPending.chooserSeat,command:invalidPass},expected:ok({status:"needs-gameplay"})});
    exchanges.push({request:{op:"snapshot"},expected:ok(invalidPromotion)});
    reference = load(promoted);
    open();
    apply("a",promotion);
    assert.deepStrictEqual(json(reference.snapshot()),promoted);
    for (let i=0;reference.state.phase==="action";i++) {
      assert.ok(i<3);
      choose("character-sponsor-post-promotion-pass-"+i,"pass");
    }
    assert.equal(reference.state.phase,"draw");
    reference = load(json(reference.snapshot()));
    open();
    choose("character-sponsor-post-promotion-draw","none");
    for (let i=0;reference.state.phase==="draw";i++) {
      assert.ok(i<4);
      const draw = reference.state.pending!;
      choose("character-sponsor-post-promotion-finish-draw-"+i,draw.kind==="buy"?"decline":"none");
    }
    assert.equal(reference.state.turn,3);
    const next = json(reference.snapshot());
    assert.equal(next.instances[target.id].zone,"innerCircle");
    assert.deepStrictEqual(next.instances[target.id].beginningTurnPsi,{turn:3,generation:2,value:0});
    assert.equal(next.instances[next.factions[0].ambassadorInstanceId!].rotated,false);
    assert.equal(next.factions[0].appliedInfluence,0);
    reference = load(next);
    open();
    for (let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
      assert.ok(i<4);
      const pending = reference.state.pending!;
      choose("character-sponsor-promoted-action-"+i,pending.kind==="declare"?"decline":"pass");
    }
    assert.ok(reference.state.pending!.options.some(option=>option.id==="build:"+target.id));
    const ambassadorId = next.factions[0].ambassadorInstanceId!;
    assert.ok(reference.state.pending!.options.some(option=>option.id==="build:"+ambassadorId));
    const returnToAction = (tag: string) => {
      for (let i=0;reference.state.pending?.chooserSeat!=="a" || reference.state.pending.kind!=="action";i++) {
        assert.ok(i<3);
        choose("character-build-"+tag+"-"+i,"pass");
      }
    };
    let build: MatchCommand;
    if (humanCharacter==="fixture.human.diplomat") {
      const windfall = reference.state.pending!.options.find(option=>option.id.startsWith("play:")
        && reference.state.instances[option.id.slice(5)]?.definitionId==="fixture.event.gain-one")!;
      choose("character-build-gain",windfall.id);
      returnToAction("after-gain");
      choose("character-build-open-pick","build");
      const pick = json(reference.snapshot());
      assert.equal(pick.pending?.resume.flow,"build-pick");
      assert.deepStrictEqual(pick.pending?.options.map(option=>option.id),[ambassadorId,target.id]);
      const invalidPick = json(pick);
      invalidPick.pending!.options[0].label = "Wrong builder";
      const invalidChoice = command("character-build-invalid-pick","submitChoice",{
        decisionId:pick.pending!.decisionId,optionIds:[target.id],
      });
      exchanges.push({request:{op:"load",snapshot:invalidPick,eventCatalog,deckCatalogOrder},expected:ok(null)});
      exchanges.push({request:{op:"apply",actor:"a",command:invalidChoice},expected:ok({status:"needs-gameplay"})});
      exchanges.push({request:{op:"snapshot"},expected:ok(invalidPick)});
      reference = load(pick);
      open();
      build = choose("character-build-from-pick",target.id);
    } else {
      build = choose("character-build-direct","build:"+target.id);
    }
    const built = json(reference.snapshot());
    assert.equal(built.instances[target.id].rotated,true);
    assert.equal(built.instances[ambassadorId].rotated,false);
    assert.equal(built.factions[0].appliedInfluence,3);
    assert.equal(built.paymentReceipts?.at(-1)?.characterGeneration,2);
    reference = load(built);
    open();
    apply("a",build);
    assert.deepStrictEqual(json(reference.snapshot()),built);
    if (humanCharacter==="fixture.human.diplomat") {
      returnToAction("after-promoted-build");
      choose("character-build-second-source","build:"+ambassadorId);
      assert.equal(reference.state.factions[0].appliedInfluence,6);
      assert.equal(reference.state.factions[0].influenceRating,7);
      reference = load(json(reference.snapshot()));
      open();
    }
    for (let i=0;reference.state.phase==="action";i++) {
      assert.ok(i<3);
      choose("character-build-finish-action-"+i,"pass");
    }
    assert.equal(reference.state.phase,"draw");
    reference = load(json(reference.snapshot()));
    open();
    choose("character-build-free-draw","none");
    for (let i=0;reference.state.phase==="draw";i++) {
      assert.ok(i<4);
      const draw = reference.state.pending!;
      choose("character-build-finish-draw-"+i,draw.kind==="buy"?"decline":"none");
    }
    assert.equal(reference.state.turn,4);
    const readied = json(reference.snapshot());
    assert.equal(readied.instances[target.id].rotated,false);
    assert.equal(readied.instances[target.id].rotationSequence,built.instances[target.id].rotationSequence);
    assert.equal(readied.factions[0].appliedInfluence,0);
    reference = load(readied);
    open();
    for (let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
      assert.ok(i<4);
      const pending = reference.state.pending!;
      choose("later-sponsor-turn-four-"+i,pending.kind==="declare"?"decline":"pass");
    }
    const option = reference.state.pending!.options.find(option=>option.id.startsWith("sponsor:")
      && reference.state.instances[option.id.slice(8)]?.definitionId==="fixture.human.mundane")!;
    assert.ok(option, "The seeded hand should contain Fixture Mundane.");
    const newCard = option.id.slice(8);
    apply("a",command("later-sponsor-open","sponsor",{instanceId:newCard}));
    const picker = json(reference.snapshot());
    assert.equal(picker.pending?.kind,"sponsor-pick");
    assert.deepStrictEqual(picker.pending?.options.map(option=>option.id),[ambassadorId,target.id]);
    const invalidPicker = json(picker);
    invalidPicker.pending!.resume.sponsorGenerations = {[ambassadorId]:1,[target.id]:1};
    const staleSponsor = command("later-sponsor-changed-generation","submitChoice",{
      decisionId:picker.pending!.decisionId,optionIds:[target.id],
    });
    exchanges.push({request:{op:"load",snapshot:invalidPicker,eventCatalog,deckCatalogOrder},expected:ok(null)});
    exchanges.push({request:{op:"apply",actor:"a",command:staleSponsor},expected:ok({status:"needs-gameplay"})});
    exchanges.push({request:{op:"snapshot"},expected:ok(invalidPicker)});
    reference = load(picker);
    open();
    apply("a",command("later-sponsor-picker-preference","setPreference",{autoDeclineOptional:false}));
    assert.deepStrictEqual(reference.state.pending,picker.pending);
    const finish = choose("later-sponsor-select-promoted",target.id);
    const responding = json(reference.snapshot());
    assert.equal(responding.pending?.kind,"response");
    assert.equal(responding.instances[newCard].sponsoredAtTurn,4);
    assert.equal(responding.instances[newCard].zone,"support");
    assert.equal(responding.instances[target.id].rotated,true);
    assert.equal(responding.instances[ambassadorId].rotated,false);
    assert.equal(responding.paymentReceipts?.at(-1)?.characterGeneration,2);
    reference = load(responding);
    open();
    apply("a",finish);
    assert.deepStrictEqual(json(reference.snapshot()),responding);
    for (let i=0; reference.state.pending?.kind==="response";i++) {
      assert.ok(i<2);
      choose("later-sponsor-response-"+i,"decline");
    }
    reference = load(json(reference.snapshot()));
    open();
    for (let i=0;reference.state.phase==="action";i++) {
      assert.ok(i<3);
      choose("later-sponsor-finish-action-"+i,"pass");
    }
    assert.equal(reference.state.phase,"draw");
    reference = load(json(reference.snapshot()));
    open();
    for (let i=0;reference.state.phase==="draw";i++) {
      assert.ok(i<5);
      const draw = reference.state.pending!;
      choose("later-sponsor-finish-draw-"+i,draw.kind==="buy"?"decline":"none");
    }
    assert.equal(reference.state.turn,5);
    const nextSponsorship = json(reference.snapshot());
    assert.deepStrictEqual(nextSponsorship.instances[newCard].beginningTurnPsi,{turn:5,generation:2,value:0});
    assert.equal(nextSponsorship.instances[target.id].rotated,false);
    assert.equal(nextSponsorship.sponsoredCardHistory?.at(-1)?.turn,4);
    reference = load(nextSponsorship);
    open();
    for (let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++) {
      assert.ok(i<4);
      const pending = reference.state.pending!;
      choose("multi-promote-open-round-"+i,pending.kind==="declare"?"decline":"pass");
    }
    const promote = reference.state.pending!.options.find(option=>option.id==="promote:"+newCard);
    assert.deepStrictEqual(promote,{id:"promote:"+newCard,label:"Promote Fixture Mundane for 3 influence."});
    apply("a",command("multi-promote-open","promote",{instanceId:newCard}));
    const promotePick = json(reference.snapshot());
    assert.equal(promotePick.pending?.kind,"sponsor-pick");
    assert.equal(promotePick.pending?.resume.mode,"promote");
    assert.deepStrictEqual(promotePick.pending?.options.map(option=>option.id),[ambassadorId,target.id]);
    const invalidPromotionPick = json(promotePick);
    invalidPromotionPick.pending!.resume.sponsorGenerations = {[ambassadorId]:1,[target.id]:1};
    const stalePromotion = command("multi-promote-changed-generation","submitChoice",{
      decisionId:promotePick.pending!.decisionId,optionIds:[target.id],
    });
    exchanges.push({request:{op:"load",snapshot:invalidPromotionPick,eventCatalog,deckCatalogOrder},expected:ok(null)});
    exchanges.push({request:{op:"apply",actor:"a",command:stalePromotion},expected:ok({status:"needs-gameplay"})});
    exchanges.push({request:{op:"snapshot"},expected:ok(invalidPromotionPick)});
    reference = load(promotePick);
    open();
    const payer = humanCharacter==="fixture.human.diplomat" ? target.id : ambassadorId;
    const promotedSecond = choose("multi-promote-choose-sponsor",payer);
    const circle = json(reference.snapshot());
    assert.equal(circle.instances[newCard].zone,"innerCircle");
    assert.equal(circle.instances[newCard].entryGeneration,2);
    assert.equal(circle.instances[newCard].rowRevision,1);
    assert.equal(circle.instances[payer].rotated,true);
    assert.equal(circle.instances[payer===target.id?ambassadorId:target.id].rotated,false);
    assert.equal(circle.factions[0].appliedInfluence,3);
    assert.equal(circle.paymentReceipts?.at(-1)?.characterId,payer);
    assert.equal(circle.paymentReceipts?.at(-1)?.characterGeneration,circle.instances[payer].entryGeneration);
    reference = load(circle);
    open();
    apply("a",promotedSecond);
    assert.deepStrictEqual(json(reference.snapshot()),circle);
    if (humanCharacter==="fixture.human.diplomat") {
      returnToAction("after-second-promotion");
      choose("multi-promote-use-new-inner-circle-character","build:"+newCard);
      assert.equal(reference.state.factions[0].appliedInfluence,6);
      assert.equal(reference.state.paymentReceipts?.at(-1)?.characterId,newCard);
      reference = load(json(reference.snapshot()));
      open();
    }
    for (let i=0;reference.state.phase==="action";i++) {
      assert.ok(i<3);
      choose("multi-promote-finish-action-"+i,"pass");
    }
    assert.equal(reference.state.phase,"draw");
    reference = load(json(reference.snapshot()));
    open();
    choose("multi-promote-free-draw","none");
    for (let i=0;reference.state.phase==="draw";i++) {
      assert.ok(i<4);
      const draw = reference.state.pending!;
      choose("multi-promote-finish-draw-"+i,draw.kind==="buy"?"decline":"none");
    }
    assert.equal(reference.state.turn,6);
    const afterPromotion = json(reference.snapshot());
    for (const id of [target.id,newCard,ambassadorId]) {
      assert.equal(afterPromotion.instances[id].zone,"innerCircle");
      assert.equal(afterPromotion.instances[id].rotated,false);
    }
    assert.equal(afterPromotion.factions[0].appliedInfluence,0);
    reference = load(afterPromotion);
    open();
    check(`${humanCharacter} later sponsorship and multiple promotion sponsors`,exchanges);
    return;
  }
  if (scenario==="sponsorship") {
    const {chooserSeat,options} = reference.state.pending!;
    const sponsor = options.find(option=>option.id.startsWith("sponsor:")
      && catalog.get(reference.state.instances[option.id.slice(8)]?.definitionId)?.primaryType==="fleet")!;
    assert.ok(sponsor);
    const eventStart = reference.state.events.length;
    apply(chooserSeat,command("match-auto-sponsorship","sponsor",{instanceId:sponsor.id.slice(8)}));
    assert.equal(reference.state.pending!.kind,"action");
    assert.equal(reference.state.responseIndex,seats.length);
    assert.equal(reference.state.events.slice(eventStart).filter(event=>event.summary==="A determined choice was resolved automatically."
      && event.data?.commandActorSeatId===chooserSeat).length,2);
    apply(chooserSeat,command("match-auto-finish","finishGame",{}));
    check("fresh setup through automatic sponsorship responses and concession",exchanges);
    return;
  }
  if (ending==="concession") {
    const chooser = reference.state.pending!.chooserSeat;
    const other = seats.find(seat=>seat.seatId!==chooser)!.seatId;
    apply(other,command("named-pass-wrong-seat","pass",{actorId:chooser}),"It is not your decision.");
    const hidden = command("named-unknown-sponsor","sponsor",{instanceId:"not-an-option"});
    apply(chooser,hidden,"That is not a legal choice.");
    reference = load(json(reference.snapshot()));
    open();
    apply(chooser,hidden,"That is not a legal choice.");
  }
  if (normalVictory) {
    let played = false;
    let windfallPlayed = false;
    let surgePlayed = false;
    let automaticPasses = 0;
    let chainedPasses = false;
    let skippedToAction = false;
    let bought = false;
    const enabledDuringDraw = new Set<string>();
    let reloadAt = 2;
    for (let step=0;reference.state.status!=="finished";step++) {
      if (ending==="tied" && reference.state.turn===4) break;
      assert.ok(step<30);
      if (reference.state.turn===reloadAt) {
        reference = load(json(reference.snapshot()));
        open();
        reloadAt++;
      }
      const pending = reference.state.pending!;
      if (scenario==="draw-preference" && !enabledDuringDraw.has(pending.chooserSeat) &&
          ((pending.kind==="buy" && pending.chooserSeat==="a") ||
            (pending.kind==="discard" && pending.chooserSeat==="b"))) {
        const {chooserSeat} = pending;
        reference = load(json(reference.snapshot()));
        open();
        const change = command(`draw-preference-${chooserSeat}`,"setPreference",{autoDeclineOptional:true});
        apply(chooserSeat,change);
        assert.notEqual(reference.state.pending?.decisionId,pending.decisionId);
        assert.deepStrictEqual(reference.state.currentArgs,change.args);
        assert.equal(reference.state.preferences[chooserSeat].autoDeclineOptional,true);
        enabledDuringDraw.add(chooserSeat);
        continue;
      }
      let option: string;
      switch(pending.kind) {
        case "declare": option = "decline"; break;
        case "buy": {
          assert.notEqual(scenario,"draw-all");
          option = scenario==="draw-mixed" && !bought ? "buy" : "decline";
          if (option==="buy") {
            bought = true;
            reference = load(json(reference.snapshot()));
            open();
          }
          break;
        }
        case "discard": option = "none"; break;
        case "action": {
          option = "pass";
          if (scenario==="windfall" && !windfallPlayed && pending.chooserSeat==="a") {
            option = pending.options.find(option=>option.label==="Play Fixture Windfall. Influence 0.")!.id;
            windfallPlayed = true;
          } else if (scenario==="isa-surge" && !surgePlayed && pending.chooserSeat==="a"
              && !(autoPass==="skip" && reference.state.turn===2 &&
                reference.state.factions.find(seat=>seat.seatId==="b")!.influenceRating===4)
              && pending.options.some(option=>option.label==="Play Fixture Surge. Influence 0.")) {
            option = pending.options.find(option=>option.label==="Play Fixture Surge. Influence 0.")!.id;
            surgePlayed = true;
          } else if (autoPass==="chain" && surgePlayed && reference.state.turn===2
              && pending.chooserSeat==="a" && pending.options.some(option=>option.id==="build")) {
            option = "build";
          } else if (ending==="babylon-5" && (scenario!=="isa-surge" || autoPass) && pending.chooserSeat==="b"
              && (usesIsa?reference.state.turn>1:reference.state.turn<3)
              && pending.options.some(o=>o.id==="build")) {
            option = "build";
          } else if (pending.chooserSeat==="b" && reference.state.turn===3 && !played) {
            option = pending.options.find(o=>o.label.startsWith("Play Fixture Babylon Rising"))!.id;
            played = true;
          }
          break;
        }
        default: throw new Error(`Unexpected match decision ${pending.kind}`);
      }
      const eventStart = reference.state.events.length;
      const submitted = choose(`normal-victory-${step}`,option);
      if (autoPass && pending.kind==="action") {
        const events = reference.state.events.slice(eventStart);
        let forcedPasses = 0;
        for (const [index,event] of events.entries()) {
          const pass = events[index+1];
          const seat = reference.state.factions.find(seat=>seat.seatId===event.seatId);
          if (event.summary!=="A determined choice was resolved automatically."
              || !seat || pass?.summary!==`${seat.displayName} passes.`) continue;
          assert.equal(event.data?.commandActorSeatId,pending.chooserSeat);
          assert.equal(pass.data?.commandActorSeatId,pending.chooserSeat);
          assert.equal(reference.state.lastChanceSequence[seat.seatId],pass.sequence);
          assert.equal(seat.lastPassSequence,pass.sequence);
          forcedPasses++;
        }
        if (forcedPasses>0) {
          automaticPasses+=forcedPasses;
          chainedPasses ||= forcedPasses>1;
          skippedToAction ||= reference.state.pending?.kind==="action";
          const afterPass = json(reference.snapshot());
          reference = load(afterPass);
          open();
          apply(pending.chooserSeat,submitted);
          assert.deepStrictEqual(json(reference.snapshot()),afterPass);
        }
      }
      if (option.startsWith("play:")) {
        const playedDefinition = reference.state.eventPlays.at(-1)?.definitionId;
        if (playedDefinition==="fixture.event.power" && !powerVictory) {
          const invalid = json(reference.snapshot());
          invalid.factions.find(seat=>seat.seatId==="a")!.powerBonus++;
          exchanges.push({request:{op:"load",snapshot:invalid,eventCatalog,deckCatalogOrder},expected:ok(null)});
          exchanges.push({request:{op:"apply",actor:invalid.pending!.chooserSeat,command:command("surge-tampered","pass",{})},
            expected:ok({status:"needs-gameplay"})});
          exchanges.push({request:{op:"snapshot"},expected:ok(invalid)});
        }
        if (reference.state.eventPlays.at(-1)?.definitionId==="fixture.event.babylon") {
          assert.equal(reference.state.babylon5Influence,20);
        }
        assert.equal(reference.state.instances[option.slice(5)].zone,"discard");
        assert.equal(reference.state.status,"playing");
        reference = load(json(reference.snapshot()));
        open();
      }
    }
    assert.equal(played,!powerVictory);
    if (ending==="tied") {
      assert.equal(reference.state.turn,4);
      assert.equal(reference.state.status,"playing");
      assert.deepStrictEqual(reference.state.winners,[]);
      assert.ok(reference.state.factions.every(seat=>seat.influenceRating===4));
      exchanges.push({request:{op:"finished-view"},expected:ok(null)});
      check("Babylon 5 at twenty with tied power continues to turn four",exchanges);
      return;
    }
    assert.equal(reference.state.turn,powerVictory?2:3);
    assert.deepStrictEqual(reference.state.winners,[{seatId:scenario==="isa-surge"?"a":"b",method:powerVictory??"babylon-5"}]);
    assert.equal(reference.state.factions.find(seat=>seat.seatId==="b")!.influenceRating,scenario==="isa-surge"&&!autoPass?4:6);
    if (autoPass) {
      assert.ok(automaticPasses>0);
      assert.equal(chainedPasses,autoPass==="chain");
      assert.equal(skippedToAction,autoPass==="skip");
    }
    exchanges.push({request:{op:"finished-view"},expected:ok({
      version:reference.state.version,status:"finished",phase:"finished",winners:reference.state.winners,
    })});
    for (const audience of ["public","seat","audit"] as const) {
      exchanges.push({request:{op:"export-replay",audience},expected:ok(json(reference.exportReplay(audience)))});
    }
    if (scenario==="draw-mixed" || scenario==="draw-all" || scenario==="draw-preference") {
      assert.equal(bought,scenario==="draw-mixed");
      assert.ok(reference.state.events.some(event=>event.type==="chooser"
        && event.summary==="A determined choice was resolved automatically." && event.seatId==="b"));
    }
    if (scenario==="draw-preference") assert.deepStrictEqual([...enabledDuringDraw].sort(),["a","b"]);
    if (scenario==="windfall") {
      assert.equal(windfallPlayed,true);
      assert.equal(reference.state.factions.find(seat=>seat.seatId==="a")!.influenceRating,5);
      assert.equal(reference.state.eventPlays[0].definitionId,"fixture.event.gain-one");
    }
    if (usesIsa) {
      assert.deepStrictEqual(reference.state.isa,{exists:true,founderSeat:"a",members:["a","b"]});
      assert.deepStrictEqual(reference.state.eventPlays.slice(0,2).map(event=>event.definitionId),
        ["fixture.event.isa","fixture.event.join-isa"]);
    }
    if (scenario==="isa-surge") {
      assert.ok(surgePlayed);
      const surge = reference.state.eventPlays.find(event=>event.definitionId==="fixture.event.power")!;
      assert.equal(surge.turn,2);
      assert.equal(surge.influencePaid,0);
      assert.equal(reference.state.factions.find(seat=>seat.seatId==="a")!.influenceRating,autoPass==="chain"?5:4);
      assert.equal(reference.state.factions.find(seat=>seat.seatId==="a")!.powerBonus,3);
      assert.deepStrictEqual(reference.state.operations.filter(operation=>surge.operationIds.includes(operation.id))
        .map(({kind,seatId,amount})=>({kind,seatId,amount})),[{kind:"powerBonus",seatId:"a",amount:3}]);
    }
    check(powerVictory?`two-seat ${powerVictory} victory with Fixture Surge`:
      `two-seat match through three turns and Babylon 5 victory${scenario ? ` with ${scenario}` : ""}${autoPass?` and determined passes (${autoPass})`:""}`,exchanges);
    return;
  }
  const builder = reference.state.pending!.chooserSeat;
  const ambassador = reference.state.factions.find(seat=>seat.seatId===builder)!.ambassadorInstanceId!;
  choose("match-build","build");
  assert.equal(reference.state.instances[ambassador].rotated,true);
  choose("match-pass-one","pass");
  choose("match-pass-two","pass");
  assert.equal(reference.state.pending!.kind,"discard");
  const firstDraw = reference.state.pending!.chooserSeat;
  const top = reference.state.deckOrder[firstDraw][0];
  choose("match-draw","none");
  assert.equal(reference.state.instances[top].zone,"hand");
  for (let i=0; reference.state.phase==="draw"; i++) {
    assert.ok(i<seats.length*2);
    choose(`match-finish-draw-${i}`,reference.state.pending!.kind==="buy"?"decline":"none");
  }
  assert.equal(reference.state.turn,2);
  assert.equal(reference.state.readyRounds,1);
  assert.equal(reference.state.instances[ambassador].rotated,false);
  assert.equal(reference.state.factions.find(seat=>seat.seatId===builder)!.appliedInfluence,0);
  assert.equal(reference.state.factions.find(seat=>seat.seatId===builder)!.influenceRating,5);
  assert.equal(reference.state.pending!.kind,"declare");

  reference = load(json(reference.snapshot()));
  open();
  const finish = command("match-concede","finishGame",{});
  apply("b",finish);
  apply("b",finish);
  assert.deepStrictEqual(reference.state.winners,[{seatId:"a",method:"concession"}]);
  exchanges.push({request:{op:"finished-view"},expected:ok({
    version:reference.state.version,status:"finished",phase:"finished",winners:reference.state.winners,
  })});
  check("two-seat match from fresh setup through turn two and concession",exchanges);
}

compareOpenings("Human",23);
compareOpenings("Narn",123456789);
compareOpenings("Non-Aligned",7);
compareOpenings("Human",31,{ambassador:{definitionId:"owner:198",count:4,result:"unsupported"}});
compareOpenings("Human",67,{ambassador:{definitionId:"owner:198",count:4,completeCatalog:true,sinclair:"after"}});
compareOpenings("Human",71,{ambassador:{definitionId:"owner:198",count:4,completeCatalog:true,sinclair:"before"}});
compareOpenings("Human",73,{ambassador:{definitionId:"owner:199",completeCatalog:true}});
compareOpenings("Centauri",41,{ambassador:{definitionId:"owner:819",count:0,influence:7,gambler:true}});
compareOpenings("Narn",43,{ambassador:{definitionId:"owner:565",count:4}});
compareOpenings("Human",47,{ambassador:{definitionId:"owner:1692",homeFaction:true,unrest:2}});
compareOpenings("Human",53,{ambassador:{definitionId:"owner:1692",result:"requires-home-faction"}});
compareOpenings("Centauri",101,{ambassador:{definitionId:"owner:819",count:0,gambler:true,replace:true},turnOne:"all-decline"});
compareOpenings("Human",103,{ambassador:{definitionId:"owner:1692",homeFaction:true,replace:true},turnOne:"all-decline"});
compareOpenings("Human",107,{ambassador:{definitionId:"owner:198",count:4,completeCatalog:true,sinclair:"after",replace:true},turnOne:"all-decline"});
compareOpenings("Minbari",59,{ambassador:{definitionId:"owner:982",homeFaction:true}});
compareOpenings("Centauri",61,{ambassador:{definitionId:"owner:826",homeFaction:true}});
compareOpenings("Narn",113,{ambassador:{definitionId:"owner:565",count:4,play:true}});
compareOpenings("Minbari",152,{ambassador:{definitionId:"owner:982",homeFaction:true,play:true}});
compareOpenings("Centauri",153,{ambassador:{definitionId:"owner:826",homeFaction:true,play:true}});
compareOpenings("Human",152,{ambassador:{definitionId:"owner:1692",homeFaction:true,unrest:2,play:true,coupGate:true}});
const privateFixture = {
  algorithm:"hmac-sha256-counter-v1",
  key:"0123456789abcdef".repeat(4),
  counter:0,
} as const;
compareOpenings("Human",13,{privateRandom:privateFixture});
compareOpenings("Non-Aligned",19,{privateRandom:{...privateFixture,counter:0x1_0000_0013}});
compareOpenings("Human",29,{privateRandom:{...privateFixture,counter:Number.MAX_SAFE_INTEGER-1},invalidRandom:true});
compareOpenings("Human",37,{privateRandom:{...privateFixture,key:privateFixture.key.toUpperCase()},invalidRandom:true});
compareOpenings("Human",79,{turnOne:"after-declines"});
compareOpenings("Human",83,{turnOne:"tie",privateRandom:privateFixture});
compareOpenings("Human",83,{turnOne:"tie",reconstructionVisibility:true});
compareOpenings("Human",83,{turnOne:"tie",priorityConflict:true});
compareOpenings("Human",83,{turnOne:"tie",conflictDamage:"normal"});
compareOpenings("Human",83,{turnOne:"tie",conflictDamage:"normal",keepDamageTargetResident:true});
compareOpenings("Human",83,{turnOne:"tie",conflictDamage:"neutralized"});
compareOpenings("Human",83,{turnOne:"tie",conflictDamage:"attack"});
compareOpenings("Human",83,{turnOne:"tie",conflictDamage:"attack-wounds"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"participation"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"attack"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"damage"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"damage",forcePassOnEntry:"ready"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"damage",forcePassOnEntry:"automatic-ready"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"damage",forcePassOnEntry:"declaration"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",warDuringConflict:true});
for (const wartimeQueue of ["mixed","priority","reciprocal","shared-defender","reunification","printed-military"] as const) {
  compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",warDuringConflict:true,wartimeQueue});
}
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",generatedWarFleet:"single"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",generatedWarFleet:"opposing"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",generatedWarFleet:"mutual"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",generatedWarFleet:"fragile"});
compareOpenings("Human",83,{turnOne:"tie",forcePassAfter:"civil-war",generatedWarFleet:"same-controller"});
compareOpenings("Human",83,{turnOne:"tie",participation:"win"});
compareOpenings("Human",8,{turnOne:"tie",participation:"tie"});
compareOpenings("Human",8,{turnOne:"tie",participation:"tie",normalDamage:true});
compareOpenings("Human",83,{turnOne:"tie",participation:"opposed"});
compareOpenings("Human",89,{turnOne:"declaration-skip"});
compareOpenings("Human",97,{turnOne:"all-decline"});
compareShortMatch();
compareShortMatch("concession","sponsorship");
compareShortMatch("concession","sponsorship-forced");
compareShortMatch("concession","character-sponsor");
compareShortMatch("concession","free-character-sponsor");
compareShortMatch("concession","character-sponsor-fleet");
compareShortMatch("concession","flagship-attachment");
compareShortMatch("concession","flagship-host-choice");
compareShortMatch("concession","flagship-same-name-host-choice");
compareShortMatch("concession","flagship-paired-military");
compareShortMatch("concession","flagship-paired-attack");
compareShortMatch("concession","flagship-lead-during-military");
compareShortMatch("concession","flagship-lead-mixed-conflicts");
compareShortMatch("concession","flagship-active-development");
compareShortMatch("concession","flagship-active-isa");
compareShortMatch("concession","flagship-foreign-war");
compareShortMatch("concession","flagship-location-war");
compareShortMatch("concession","flagship-location-defense");
compareShortMatch("concession","flagship-location-hold");
compareShortMatch("concession","flagship-location-siege-attack");
compareShortMatch("concession","flagship-location-counterattack");
compareShortMatch("concession","flagship-fleet-repair");
compareShortMatch("concession","flagship-fleet-repair",undefined,undefined,undefined,"gift");
compareShortMatch("concession","flagship-fleet-repair",undefined,undefined,undefined,"loan");
compareShortMatch("concession","flagship-fleet-repair",undefined,undefined,undefined,undefined,true);
compareShortMatch("concession","flagship-location-siege-attack",undefined,undefined,undefined,undefined,false,true);
compareShortMatch("concession","flagship-fleet-repair-limited");
compareShortMatch("concession","flagship-fleet-repair-choice");
compareShortMatch("concession","flagship-location-repair");
compareShortMatch("concession","flagship-succession-rejected");
compareShortMatch("concession","flagship-succession-removal");
compareShortMatch("concession","flagship-succession-named");
compareShortMatch("concession","flagship-direct-named-replace");
compareShortMatch("concession","flagship-active-leader-replacement");
compareShortMatch("concession","fleet-military");
compareShortMatch("concession","fleet-military-attack");
compareShortMatch("concession","fleet-military-defender-loss");
compareShortMatch("concession","fleet-military-support-loss");
compareShortMatch("concession","character-sponsor-same-name");
compareShortMatch("concession","character-sponsor-same-name-no-rotation");
compareShortMatch("babylon-5","interleaved-setup");
compareShortMatch("babylon-5","replacement-opening");
compareShortMatch("babylon-5");
compareShortMatch("babylon-5","draw-mixed");
compareShortMatch("babylon-5","draw-all");
compareShortMatch("babylon-5","draw-preference");
compareShortMatch("babylon-5","windfall");
compareShortMatch("babylon-5","isa");
compareShortMatch("babylon-5","isa-surge");
compareShortMatch("babylon-5","isa-surge","standard");
compareShortMatch("babylon-5","isa-surge","major-margin");
compareShortMatch("babylon-5","isa-surge",undefined,"close-round");
compareShortMatch("babylon-5","isa-surge",undefined,"chain");
compareShortMatch("babylon-5","isa-surge",undefined,"skip");
compareShortMatch("tied");


function comparePaidSheridanReplacement(marked=false, armored=false, attackDamage=3, extraConflict?: "choice" | "automatic" | "military-choice" | "military-automatic" | "ordinary-military", target?: "faction" | "location" | "third-faction" | "multiplayer-location" | "third-location", wartime=false, isa?: "established" | "join-before-extra" | "join-after-declaration", babylonFleet?: "fighters" | "alliance" | "victory", destinyTiming?: "after-commitment" | "later-turn", superfleetEntry?: "discard" | "retain" | "override" | "babylon-override" | "action-override" | "override-after-spend" | "override-led" | "override-attached" | "override-attached-last" | "override-attached-final" | "override-wounded" | "override-repaired", corporateFunding?: "gift" | "loan" | "repay" | "refuse" | "extra-gift" | "extra-split" | "extra-loan" | "extra-chip" | "extra-chips" | "extra-reserve", isaRepairChip = false) {
  const captain = "owner:198";
  const corporateExtra = corporateFunding?.startsWith("extra-") ?? false;
  const extraChips = corporateFunding === "extra-chips";
  const reserveCheck = corporateFunding === "extra-reserve";
  const chipCount = extraChips ? 2 : corporateFunding === "extra-chip" || reserveCheck ? 1 : 0;
  const chip = "fixture.paid-sheridan.fixture.human.zero-cost";
  const replacementLoan = corporateFunding === "loan" || corporateFunding === "repay";
  const reimburse = corporateFunding === "repay";
  const borrowed = reimburse ? 3 : 4;
  const sheridan = "owner:735";
  const fleet = babylonFleet==="alliance"?"owner:61":babylonFleet==="victory"?"owner:1624":"owner:114";
  const alliance = babylonFleet==="alliance";
  const superfleet = "owner:62";
  const babylonTwenty = "fixture.event.babylon";
  const commonGood = "owner:533";
  const babylonOverride = superfleetEntry==="babylon-override";
  const actionOverride = superfleetEntry==="action-override";
  const afterSpend = superfleetEntry==="override-after-spend";
  const discardLast = superfleetEntry==="override-attached-last";
  const discardFinal = superfleetEntry==="override-attached-final";
  const repairBeforeDiscard = superfleetEntry==="override-repaired";
  const discardWounded = superfleetEntry==="override-wounded" || repairBeforeDiscard;
  const damageAtDiscard = repairBeforeDiscard?0:3;
  const lateMilitary = "fixture.paid-sheridan.late-military";
  const discardLed = superfleetEntry==="override-led" || discardLast;
  const discardAttached = superfleetEntry==="override-attached" || discardLast || discardFinal;
  const flagship = "owner:43";
  const conflictOverride = babylonOverride || superfleetEntry==="override" || afterSpend || discardLed || discardAttached || discardWounded;
  const definitions = new Map(catalog);
  const outpost = "fixture.narn.sheridan-target";
  const minbariOutpost = "fixture.minbari.sheridan-target";
  const defender=target==="third-faction"||target==="third-location"?"c":"b";
  const multiplayer=defender==="c"||target==="multiplayer-location";
  const locationTarget=target==="third-location"?minbariOutpost
    :target==="location"||target==="multiplayer-location"?outpost:undefined;
  const joinIsa = "fixture.event.join-isa";
  if (target) {
    const definition = definitions.get("fixture.human.outpost")!;
    definitions.set(outpost,{...definition,id:outpost,identityKey:outpost,printedRace:"Narn",
      ...(alliance?{printedAbilities:{military:5}}:{})});
    if (isa) definitions.set(minbariOutpost,{...definition,id:minbariOutpost,identityKey:minbariOutpost,printedRace:"Minbari"});
  }
  const armor = "owner:156";
  if (armored && attackDamage!==3) {
    const rival=definitions.get("fixture.narn.ambassador")!;
    definitions.set(rival.id,{...rival,printedAbilities:{...rival.printedAbilities,diplomacy:attackDamage}});
  }
  const doomEvent = "fixture.paid-sheridan.doom";
  const destinyEvent = "fixture.paid-sheridan.destiny";
  if (destinyTiming) {
    const windfall=definitions.get("fixture.event.gain-one")!;
    definitions.set(destinyEvent,{...windfall,id:destinyEvent,printingIds:[destinyEvent+"#synthetic-1"],
      identityKey:destinyEvent,name:"Fixture Destiny Grant",printedText:"Give a character one Destiny mark.",
      effectiveTextByRuleset:{"published-original-v1":"Give a character one Destiny mark."},
      behaviorRefsByRuleset:{"published-original-v1":"fixture.agenda-round.destiny"}});
  }
  const chooseSource=extraConflict==="choice"||extraConflict==="military-choice";
  const ordinary=extraConflict==="ordinary-military";
  const military=ordinary||extraConflict==="military-choice"||extraConflict==="military-automatic";
  const conflictDefinition=babylonOverride?"owner:105":military?"fixture.conflict.military":"fixture.conflict.diplomacy";
  if (discardWounded) {
    const print = definitions.get(conflictDefinition)!;
    definitions.set(lateMilitary,{...print,id:lateMilitary,identityKey:lateMilitary});
  }
  const activeEvent=corporateFunding?"owner:707":isa?"fixture.event.isa":wartime?"fixture.event.war":chooseSource?"fixture.event.reverse-build":"fixture.event.gain-one";
  if (marked) {
    const windfall=definitions.get("fixture.event.gain-one")!;
    definitions.set(doomEvent,{...windfall,id:doomEvent,printingIds:[doomEvent+"#synthetic-1"],
      identityKey:doomEvent,name:"Fixture Doom Grant",printedText:"Give a character one Doom mark.",
      effectiveTextByRuleset:{"published-original-v1":"Give a character one Doom mark."},
      behaviorRefsByRuleset:{"published-original-v1":"fixture.agenda-round.doom"}});
  }
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if (multiplayer) roster.push({seatId:"c",factionId:"minbari",race:"Minbari",displayName:"C",designations:[]});
  let engine = new Engine(corporateFunding ? "resident-corporation-replacement-"+corporateFunding : extraConflict?`resident-sheridan-extra-${extraConflict}${target?"-"+target:""}${isa?"-isa-"+isa:wartime?"-wartime":""}`:armored?"resident-armored-sheridan":marked?"resident-marked-sheridan":"resident-paid-sheridan",manifest,roster,83,{catalog:definitions});
  const queue: Exchange[] = [];
  const record = () => queue.push({request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
  const open = () => {
    const snapshot = json(engine.snapshot());
    engine = loadWithCatalog(snapshot, definitions);
    recordFixtureCheckpoint(queue, engine, {
      eventCatalog:Object.fromEntries(definitions),
      deckCatalogOrder:[...definitions.keys()].sort((a,b)=>a.localeCompare(b)),completeCatalog:true,
    });
  };
  function apply(actor: string, kind: MatchCommand["kind"], args: MatchCommand["args"]) {
    const command: MatchCommand = {commandId:`sheridan-${queue.length}`,kind,
      matchId:engine.state.matchId,expectedVersion:engine.state.version,args};
    const result = recordFixtureCommand(queue, engine, actor, command);
    assert.equal(result.ok,true,result.error?.message);
    return command;
  }
  function answer(option: string) {
    const pending = engine.state.pending!;
    assert.ok(pending.options.some(entry=>entry.id===option), `turn ${engine.state.turn}, ${pending.kind} for ${pending.chooserSeat}: ${option}`);
    return apply(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[option]});
  }
  const card = (actor:string,id:string) => {
    const entry = Object.values(engine.state.instances).find(x=>x.ownerSeat===actor && x.definitionId===id);
    assert.ok(entry,id);
    return entry.id;
  };
  const seat = () => engine.state.factions.find(x=>x.seatId==="a")!;
  const decks = roster.map(({seatId,race})=>{
    const deck = starterDeck(race,manifest.deckMinimum);
    if (seatId==="a") {
      deck.cards = deck.cards.flatMap(entry=>entry.definitionId==="fixture.human.ambassador"
        ? [{definitionId:captain,count:entry.count}]
        : discardAttached && entry.definitionId==="fixture.human.officer"
          ? [{definitionId:flagship,count:1},{...entry,count:entry.count-1}]
        : !destinyTiming && (!superfleetEntry || actionOverride) && entry.definitionId==="fixture.human.officer"
          ? [{definitionId:sheridan,count:1},{...entry,count:entry.count-1}]
          : [entry]);
    }
    const windfall = definitions.get("fixture.event.gain-one")!;
    let raisingVariants=0;
    deck.cards = deck.cards.map(entry=>{
      if (discardWounded && seatId==="a" && entry.definitionId==="fixture.conflict.military")
        return {...entry,definitionId:lateMilitary};
      if (discardAttached && entry.definitionId===flagship) return entry;
      if (superfleetEntry==="retain" && entry.definitionId===babylonTwenty) return entry;
      if (superfleetEntry && seatId==="b" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:"owner:61"};
      if ((conflictOverride || actionOverride) && seatId==="c" && entry.definitionId==="fixture.minbari.cruiser")
        return {...entry,definitionId:commonGood};
      if (superfleetEntry && seatId==="c" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:"owner:114"};
      if ((destinyTiming || superfleetEntry && !actionOverride) && seatId==="a" && entry.definitionId==="fixture.human.officer")
        return entry;
      if (babylonFleet && seatId==="a" && entry.definitionId==="fixture.human.cruiser")
        return {...entry,definitionId:fleet};
      if (babylonFleet && seatId==="a" && entry.definitionId==="fixture.event.cancel")
        return {...entry,definitionId:superfleet};
      if (destinyTiming && seatId==="a" && entry.definitionId==="fixture.event.spend-three")
        return {...entry,definitionId:destinyEvent};
      if (isa && seatId==="b" && entry.definitionId==="fixture.narn.cruiser")
        return {...entry,definitionId:joinIsa};
      if (isa && seatId==="c" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:minbariOutpost};
      if (target && seatId==="b" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:outpost};
      if ((chooseSource || wartime || isa || corporateFunding) && seatId==="a" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:activeEvent};
      if (military && seatId==="a" && entry.definitionId==="fixture.conflict.diplomacy")
        return {...entry,definitionId:conflictDefinition};
      if (armored && seatId==="a" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:armor};
      if (marked && seatId==="a" && entry.definitionId==="fixture.event.gain-one")
        return {...entry,definitionId:doomEvent};
      if (discardLast && seatId==="b" && entry.definitionId==="fixture.conflict.diplomacy") {
        const id="fixture.paid-sheridan.babylon-windfall";
        definitions.set(id,{...windfall,id,identityKey:id});
        return {...entry,definitionId:id};
      }
      if ([captain,sheridan,"fixture.human.cruiser","fixture.narn.ambassador","fixture.narn.diplomat",
        "fixture.narn.cruiser","fixture.minbari.ambassador","fixture.minbari.diplomat","fixture.minbari.cruiser",
        "fixture.event.gain-one","fixture.conflict.diplomacy"].includes(entry.definitionId))
        return entry;
      // Keep ordinary draws on already ported effects during the six Build rounds.
      const id = `fixture.paid-sheridan.${entry.definitionId}`;
      if ((chipCount > 0 || isaRepairChip) && seatId === "a" && id === chip) {
        definitions.set(id,{...definitions.get("owner:295")!,id,identityKey:id});
        return {...entry,definitionId:id};
      }
      const filler=superfleetEntry==="retain" && seatId==="a" && raisingVariants++<4 ? definitions.get(babylonTwenty)!
        :chooseSource&&seatId==="a"?definitions.get("fixture.conflict.diplomacy")!:windfall;
      definitions.set(id,{...filler,id,identityKey:id});
      return {...entry,definitionId:id};
    });
    return deck;
  });
  open();
  for (const [index,{seatId}] of roster.entries()) {
    apply(seatId,"acknowledge",{});
    apply(seatId,"submitDeck",{deck:decks[index]});
  }
  const outgoing = card("a",captain);
  const incoming = card("a",discardAttached?flagship:destinyTiming||superfleetEntry&&!actionOverride?"fixture.human.officer":sheridan);
  apply("a","selectOpening",{ambassadorId:outgoing,otherIds:[
    incoming,card("a",babylonFleet?fleet:"fixture.human.cruiser"),card("a",armored?armor:marked?doomEvent:activeEvent),
    card("a",conflictDefinition),
  ]});
  apply("b","selectOpening",{ambassadorId:card("b","fixture.narn.ambassador"),otherIds:[
    card("b","fixture.narn.diplomat"),card("b",isa?joinIsa:"fixture.narn.cruiser"),card("b",superfleetEntry?"owner:61":target?outpost:"fixture.event.gain-one"),
  ]});
  if (multiplayer) {
    const minbariOpening=superfleetEntry
      ? [card("c","fixture.minbari.diplomat"),card("c","owner:114"),(conflictOverride || actionOverride)?card("c",commonGood):Object.values(engine.state.instances).find(instance=>
          instance.ownerSeat==="c" && definitions.get(instance.definitionId)?.primaryType==="event")!.id]
      : [card("c","fixture.minbari.diplomat"),card("c","fixture.minbari.cruiser"),card("c",isa?minbariOutpost:"fixture.event.gain-one")];
    apply("c","selectOpening",{ambassadorId:card("c","fixture.minbari.ambassador"),otherIds:minbariOpening});
  }
  if (superfleetEntry) {
    const ship=card("a",superfleet);
    const ordinaryFleets=[card("a",fleet),card("b","owner:61"),card("c","owner:114")];
    let sponsored=false;
    let funded=false;
    let militaryConflict:string|undefined;
    let combatTurn:number|undefined;
    let struck=false;
    let repaired=false;
    let led=false;
    let flagshipAttached=false;
    let overrideTurn:number|undefined;
    let refusedRotatedAmbassador=false;
    let sponsoredTurn:number|undefined;
    for(let i=0;engine.state.status==="playing";i++) {
      assert.ok(i<250,"reach Superfleet sponsorship and settle the turn");
      if (superfleetEntry==="discard" && sponsoredTurn!==undefined && engine.state.turn>sponsoredTurn) break;
      if (overrideTurn!==undefined && engine.state.turn>overrideTurn) break;
      const pending=engine.state.pending!;
      const actor=pending.chooserSeat;
      const has=(id:string)=>pending.options.some(option=>option.id===id);
      const prerequisites=ordinaryFleets.every(id=>engine.state.instances[id].zone==="support");
      const declaration="declare:"+card("a",conflictDefinition);
      if (discardWounded && sponsored && !militaryConflict && pending.kind==="declare" && actor==="a" && has(declaration)) {
        answer(declaration);
        assert.equal(engine.state.pending?.resume.flow,"war-target");
        answer("war-seat:c");
        const conflict=engine.state.conflicts.at(-1)!;
        assert.equal(conflict.type,"military");
        assert.equal(conflict.isaOverridePayment,undefined);
        militaryConflict=conflict.id;
        combatTurn=engine.state.turn;
        open();
        continue;
      }
      const laterConflict=discardWounded?Object.values(engine.state.instances).find(instance=>
        instance.ownerSeat==="a" && instance.definitionId===lateMilitary && instance.zone==="hand"):undefined;
      const overrideDeclaration=discardWounded?"declare:"+(laterConflict?.id??""):declaration;
      const combatArchived=!discardWounded || struck && combatTurn!==undefined && engine.state.turn>combatTurn;
      const readyToDiscard=combatArchived && (!repairBeforeDiscard || repaired);
      if (conflictOverride && readyToDiscard && sponsored && (!discardLed || led) && (!discardAttached || flagshipAttached) && (!discardFinal || seat().influenceRating>=14) && pending.kind==="declare" && actor==="a" && has(overrideDeclaration)) {
        if (discardWounded) {
          assert.equal(engine.state.instances[ship].normalDamage,damageAtDiscard);
          assert.equal(engine.state.conflicts.find(conflict=>conflict.id===militaryConflict)?.status,"resolved");
        }
        open();
        let choose = answer(overrideDeclaration);
        if (!babylonOverride) {
          assert.equal(engine.state.pending?.resume.flow,"war-target");
          open();
          choose = answer("war-seat:b");
        }
        if (discardAttached) {
          assert.equal(engine.state.pending?.resume.flow,"discard-command-order");
          open();
          answer(incoming);
          if (discardLast || discardFinal) assert.equal(engine.state.phase,"action");
          assert.equal(engine.state.instances[incoming].zone,"discard");
          assert.deepEqual(engine.state.discardOrder.a.slice(0,2),[incoming,ship]);
        }
        const conflict=engine.state.conflicts.at(-1)!;
        assert.equal(conflict.targetFactionSeat,babylonOverride ? null : "b");
        assert.deepEqual(conflict.isaOverridePayment,{sourceId:ship,generation:2,amount:1});
        assert.equal(engine.state.babylon5Influence,5);
        assert.equal(engine.state.instances[ship].zone,"discard");
        if (discardWounded) {
          assert.equal(engine.state.instances[ship].normalDamage,damageAtDiscard);
          assert.equal(engine.state.instances[ship].entryGeneration,3);
          assert.equal(engine.state.attackHistory?.find(entry=>entry.targetId===ship)?.targetGeneration,2);
        }
        if (discardLed) {
          const leader=engine.state.instances[outgoing];
          assert.equal(leader.leaderOf,ship);
          assert.equal(leader.rotated,true);
          assert.equal(leader.sustainLeadership,true);
        }
        overrideTurn=engine.state.turn;
        open();
        const retry=json(engine.apply(actor,choose));
        assert.equal(retry.ok,true);
        queue.push({request:{op:"apply",actor,command:choose},expected:ok({status:"recorded",result:retry})});
        record();
        continue;
      }
      if (superfleetEntry==="retain" && pending.kind==="declare" && actor==="a"
        && prerequisites && seat().influenceRating>=12 && has(declaration)) {
        answer(declaration);
        if (engine.state.pending?.resume.flow==="war-target") {
          const destination=engine.state.pending.options.find(option=>option.id==="war-seat:c");
          assert.ok(destination);
          answer(destination.id);
        }
        const conflict=engine.state.conflicts.at(-1)!;
        assert.equal(conflict.type,"military");
        militaryConflict=conflict.id;
        open();
        continue;
      }
      if (pending.kind!=="action") {
        if (discardWounded && actor==="a" && pending.kind==="buy" && sponsored && !laterConflict && has("buy")) answer("buy");
        else if (has("decline")) answer("decline");
        else if(discardLed && overrideTurn===undefined && has("sustain:"+outgoing)) {
          answer("sustain:"+outgoing);
          assert.equal(engine.state.instances[outgoing].leaderOf,ship);
          open();
        } else if(has("sustain:none")) answer("sustain:none");
        else if(pending.resume.flow==="build-pick") answer(pending.options[0].id);
        else if(discardAttached && pending.resume.flow==="flagship-transfer") answer("done");
        else answer("none");
        continue;
      }
      if (actor==="a" && !engine.state.isa.exists) {
        answer("play:"+card("a",activeEvent));
        continue;
      }
      if (actor==="b" && !engine.state.isa.members.includes("b") && has("play:"+card("b",joinIsa))) {
        answer("play:"+card("b",joinIsa));
        continue;
      }
      if (actor==="c" && afterSpend) {
        const diplomat=card("c","fixture.minbari.diplomat");
        const fighters=ordinaryFleets[2];
        const ambassador=engine.state.factions.find(seat=>seat.seatId==="c")!.ambassadorInstanceId!;
        if (!refusedRotatedAmbassador && engine.state.instances[ambassador].rotated && has("play:"+card("c",commonGood))) {
          const command:MatchCommand={commandId:"common-good-rotated",kind:"submitChoice",matchId:engine.state.matchId,
            expectedVersion:engine.state.version,args:{decisionId:pending.decisionId,optionIds:["play:"+card("c",commonGood)]}};
          const result=json(engine.apply(actor,command));
          assert.equal(result.ok,false);
          assert.equal(result.error?.message,"Your ambassador must be ready to rotate.");
          queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})});
          record();
          refusedRotatedAmbassador=true;
          continue;
        }
        if (has("sponsor:"+diplomat)) {
          answer("sponsor:"+diplomat);
          while(engine.state.pending?.kind==="response") answer("decline");
          continue;
        }
        if (has("promote:"+diplomat)) {
          answer("promote:"+diplomat);
          if (engine.state.pending?.kind==="sponsor-pick")
            answer(engine.state.factions.find(seat=>seat.seatId==="c")!.ambassadorInstanceId!);
          continue;
        }
        if (engine.state.instances[diplomat].zone==="innerCircle" && has("sponsor:"+fighters)) {
          answer("sponsor:"+fighters);
          assert.equal(engine.state.pending?.kind,"sponsor-pick");
          answer(diplomat);
          while(engine.state.pending?.kind==="response") answer("decline");
          continue;
        }
      }
      if ((conflictOverride || actionOverride) && actor==="c" && !funded
        && (!afterSpend || engine.state.instances[ordinaryFleets[2]].zone==="support")
        && has("play:"+card("c",commonGood))) {
        const payer=engine.state.factions.find(seat=>seat.seatId==="c")!;
        const applied=payer.appliedInfluence, logged=payer.continuityApplication?.applied;
        answer("play:"+card("c",commonGood));
        assert.equal(engine.state.babylon5Influence,6);
        if (afterSpend) {
          assert.equal(applied,6);
          const updated=engine.state.factions.find(seat=>seat.seatId==="c")!;
          assert.equal(updated.appliedInfluence,5);
          assert.equal(updated.continuityApplication?.applied,logged);
        }
        funded=true;
        open();
        continue;
      }
      if (actor==="a" && actionOverride && has("replace:"+outgoing+":"+incoming)) {
        answer("replace:"+outgoing+":"+incoming);
        assert.equal(seat().ambassadorInstanceId,incoming);
        open();
        continue;
      }
      if (actor==="a" && actionOverride && sponsored && overrideTurn===undefined && has("activate:"+incoming)) {
        open();
        answer("activate:"+incoming);
        if (engine.state.pending?.resume.flow==="immediate-declaration-source") {
          open();
          answer(declaration);
        }
        assert.equal(engine.state.pending?.resume.flow,"war-target");
        assert.equal(engine.state.pending?.options.find(option=>option.id==="war-seat:b")?.label,"Attack B (Babylon 5 loses 1 influence)");
        open();
        const choose=answer("war-seat:b");
        const conflict=engine.state.conflicts.at(-1)!;
        assert.equal(conflict.initiatedPhase,"action");
        assert.equal(conflict.status,"initiated");
        assert.equal(conflict.targetFactionSeat,"b");
        assert.equal(conflict.isaOverridePayment,undefined);
        assert.equal(engine.state.babylon5Influence,6);
        assert.equal(engine.state.instances[ship].zone,"support");
        overrideTurn=engine.state.turn;
        open();
        const retry=json(engine.apply(actor,choose));
        assert.equal(retry.ok,true);
        queue.push({request:{op:"apply",actor,command:choose},expected:ok({status:"recorded",result:retry})});
        record();
        continue;
      }
      const own=ordinaryFleets.find(id=>engine.state.instances[id].controllerSeat===actor);
      if (own && (!afterSpend || actor!=="c") && has("sponsor:"+own)) {
        answer("sponsor:"+own);
        while(engine.state.pending?.kind==="response") answer("decline");
        open();
        continue;
      }
      if (actor==="a" && !ordinaryFleets.every(id=>engine.state.instances[id].zone==="support")) {
        assert.equal(has("sponsor:"+ship),false);
      }
      if (actor==="a" && superfleetEntry==="retain" && militaryConflict && !funded && has("sponsor:"+ship)) {
        const raising=pending.options.find(option=>option.id.startsWith("play:") &&
          definitions.get(engine.state.instances[option.id.slice(5)].definitionId)?.behaviorRefsByRuleset[manifest.rulesetId]==="event.babylon-twenty");
        assert.ok(raising);
        answer(raising.id);
        assert.equal(engine.state.babylon5Influence,20);
        funded=true;
        open();
        continue;
      }
      if (actor==="a" && has("sponsor:"+ship) && (superfleetEntry==="discard" || funded) && (!actionOverride || seat().ambassadorInstanceId===incoming)) {
        const before=seat().appliedInfluence;
        const sponsor=answer("sponsor:"+ship);
        open();
        while(engine.state.pending?.kind==="response") answer("decline");
        assert.equal(engine.state.instances[ship].zone,superfleetEntry==="discard"?"discard":"support");
        assert.equal(seat().appliedInfluence,before+12);
        sponsored=true;
        sponsoredTurn=engine.state.turn;
        open();
        const retry=json(engine.apply(actor,sponsor));
        assert.equal(retry.ok,true);
        queue.push({request:{op:"apply",actor,command:sponsor},expected:ok({status:"recorded",result:retry})});
        record();
        continue;
      }
      if (discardAttached && sponsored && !flagshipAttached && actor==="a" && has("sponsor:"+incoming)) {
        answer("sponsor:"+incoming);
        assert.equal(engine.state.pending?.kind,"attach-enhancement");
        open();
        answer(ship);
        while(engine.state.pending?.kind==="response") answer("decline");
        assert.equal(engine.state.instances[incoming].attachedTo,ship);
        flagshipAttached=true;
        open();
        continue;
      }
      if (discardLed && sponsored && !led && actor==="a" && has("lead:"+outgoing+":"+ship)) {
        answer("lead:"+outgoing+":"+ship);
        assert.equal(engine.state.instances[outgoing].leaderOf,ship);
        led=true;
        open();
        continue;
      }
      const repair="repair:"+ship;
      if (repairBeforeDiscard && combatArchived && !repaired && actor==="a" && has(repair)) {
        open();
        assert.equal(engine.state.instances[ship].normalDamage,3);
        const before=seat().appliedInfluence;
        answer(repair);
        assert.equal(engine.state.instances[ship].normalDamage,0);
        assert.equal(seat().appliedInfluence,before+3);
        repaired=true;
        open();
        continue;
      }
      const fighters=ordinaryFleets[2];
      const attack="attack:"+fighters+":"+ship+":"+militaryConflict;
      if (sponsored && actor==="c" && !struck && has(attack)) {
        answer(attack);
        assert.equal(engine.state.instances[ship].normalDamage,3);
        assert.equal(engine.state.instances[fighters].neutralized,true);
        struck=true;
        open();
        continue;
      }
      if (sponsored && actor==="a" && has("support:"+ship+":"+militaryConflict)) {
        answer("support:"+ship+":"+militaryConflict);
        open();
        continue;
      }
      const faction=engine.state.factions.find(seat=>seat.seatId===actor)!;
      const need=actor==="a"?(discardFinal?14:12):actor==="b"?13:6;
      if ((!sponsored || discardFinal) && faction.influenceRating>=10 && faction.influenceRating<need) {
        const gain=pending.options.find(option=>option.id.startsWith("play:") &&
          definitions.get(engine.state.instances[option.id.slice(5)].definitionId)?.behaviorRefsByRuleset[manifest.rulesetId]==="event.gain-one");
        if(gain) {
          answer(gain.id);
          continue;
        }
      }
      answer(!sponsored && faction.influenceRating<need && has("build")?"build":"pass");
    }
    assert.equal(sponsored,true);
    if (afterSpend) assert.equal(refusedRotatedAmbassador,true);
    if (conflictOverride || actionOverride) {
      assert.ok(overrideTurn);
      assert.equal(engine.state.babylon5Influence,actionOverride?6:5);
      if (discardLed) {
        const leader=engine.state.instances[outgoing];
        assert.equal(leader.leaderOf,null);
        assert.equal(leader.rotated,false);
        assert.equal(leader.sustainLeadership,false);
        assert.equal(engine.state.sourceActions?.find(action=>action.key==="lead" && action.leadingFleetId===ship)?.stopped,true);
      }
      open();
    }
    if (superfleetEntry==="discard") {
      assert.ok(engine.state.turn>sponsoredTurn!);
      assert.equal(engine.state.instances[ship].zone,"discard");
      open();
    }
    if (superfleetEntry==="retain") {
      assert.equal(engine.state.status,"finished");
      const conflict=engine.state.conflicts.find(entry=>entry.id===militaryConflict);
      assert.equal(conflict?.status,"resolved");
      assert.equal(struck,true);
      assert.equal(conflict?.support,10);
    }
    for (const audience of ["public","audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check("Alliance Superfleet sponsorship and "+superfleetEntry+" through reload",queue);
    return;
  }
  const replacement = `replace:${outgoing}:${incoming}`;
  let unaffordable = false;
  for (let i=0;;i++) {
    assert.ok(i<140, "reach an affordable paid replacement through ordinary turns");
    const pending = engine.state.pending!;
    if (pending.kind==="action" && pending.chooserSeat==="a") {
      if (babylonFleet) {
        assert.ok(!pending.options.some(option=>option.id==="sponsor:"+card("a",superfleet)));
        const ship=card("a",fleet);
        if (destinyTiming && engine.state.instances[ship].zone==="support") break;
        if (pending.options.some(option=>option.id==="sponsor:"+ship)) {
          answer("sponsor:"+ship);
          while(engine.state.pending?.kind==="response") answer("decline");
          assert.equal(engine.state.instances[ship].zone,"support");
          open();
          continue;
        }
        if (alliance && seat().influenceRating>=10 && seat().influenceRating<13) {
          const gain=pending.options.find(option=>option.id.startsWith("play:")
            && definitions.get(engine.state.instances[option.id.slice(5)].definitionId)?.behaviorRefsByRuleset["published-original-v1"]==="event.gain-one");
          assert.ok(gain);
          answer(gain.id);
          continue;
        }
        if (alliance && seat().influenceRating>=13 && engine.state.instances[ship].zone==="hand") {
          answer("pass");
          continue;
        }
      }
      const chipCard = Object.values(engine.state.instances).find(instance =>
        instance.ownerSeat === "a" && instance.definitionId === chip && instance.zone === "hand" &&
        pending.options.some(option => option.id === "sponsor:" + instance.id),
      );
      if (isaRepairChip && chipCard && !Object.values(engine.state.instances).some(instance =>
        instance.definitionId === chip && instance.zone === "support" && instance.attachedTo === outgoing,
      )) {
        answer("sponsor:" + chipCard.id);
        while (engine.state.pending?.kind === "response") answer("decline");
        assert.equal(engine.state.instances[chipCard.id].attachedTo, outgoing);
        continue;
      }
      if (isa && !engine.state.isa.exists) {
        answer("play:"+card("a",activeEvent));
        assert.deepEqual(engine.state.isa.members,["a"]);
        continue;
      }
      if (wartime && engine.state.relations.length===0) {
        answer("play:"+card("a",activeEvent));
        assert.deepEqual(engine.state.relations.map(relation=>relation.parties),[["a","b"]]);
        continue;
      }
      if (marked && !engine.state.instances[outgoing].marks.doom) {
        answer("play:"+card("a",doomEvent));
        assert.equal(engine.state.pending?.kind,"target");
        open();
        answer(outgoing);
        assert.equal(engine.state.instances[outgoing].marks.doom,1);
        continue;
      }
      if (corporateFunding && engine.state.turn > 1 &&
          pending.options.some(option => option.id === "sponsor:"+card("a",activeEvent))) {
        answer("sponsor:"+card("a",activeEvent));
        while (engine.state.pending?.kind === "response") answer("decline");
        continue;
      }
      if (armored && pending.options.some(x=>x.id==="sponsor:"+card("a",armor))) {
        answer("sponsor:"+card("a",armor));
        if (engine.state.pending?.kind==="attach-enhancement") answer(outgoing);
        while(engine.state.pending?.kind==="response") answer("decline");
        assert.equal(engine.state.instances[card("a",armor)].attachedTo,outgoing);
        continue;
      }
      const choice = pending.options.find(option=>option.id===replacement) as ChoiceOption | undefined;
      if (choice && reimburse && seat().influenceRating-seat().appliedInfluence < 10-borrowed) {
        answer("build");
        continue;
      }
      if (choice) {
        assert.equal(choice.label,"Replace Captain Sheridan with John Sheridan (apply 10 influence).");
        assert.equal(choice.replacement?.influenceCost,10);
        if (marked) assert.ok(choice.replacement?.plans?.[0]?.marks.some(
          row=>row.seatId==="a" && row.before.doom===1 && row.after.doom===1 && row.after.destiny===1));
        break;
      }
      assert.ok(seat().influenceRating-seat().appliedInfluence<10);
      unaffordable = true;
      answer(pending.options.some(x=>x.id==="build")?"build":"pass");
    } else if (isaRepairChip && engine.state.continuityRuleChoice?.kind === "credit-chip") {
      open();
      answer("keep");
    } else if (corporateFunding && pending.resume.flow === "continuity-rule-choice") {
      assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
      open();
      answer("self");
    } else if (pending.kind==="action") {
      if (isa==="established" && pending.chooserSeat==="b" && engine.state.isa.exists && !engine.state.isa.members.includes("b")) {
        answer("play:"+card("b",joinIsa));
        continue;
      }
      const asset = isa && pending.chooserSeat==="c" ? card("c",minbariOutpost) : target && card("b",outpost);
      if (asset && pending.options.some(option=>option.id==="sponsor:"+asset)) {
        answer("sponsor:"+asset);
        while(engine.state.pending?.kind==="response") answer("decline");
      } else answer("pass");
    }
    else if (pending.options.some(x=>x.id==="decline")) answer("decline");
    else answer("none");
  }
  assert.ok(unaffordable);
  open();
  if (corporateFunding) {
    const ledger = engine.state.paymentReceipts?.length ?? 0;
    assert.equal(seat().influenceRating-seat().appliedInfluence, 10-borrowed);
    answer(replacement);
    assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
    assert.equal(seat().ambassadorInstanceId, outgoing);
    open();
    answer(JSON.stringify(["b",borrowed]));
    assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-willing");
    open();
    if (corporateFunding === "refuse") {
      answer("decline");
      assert.equal(engine.state.pending?.resume.flow, "corporation-refusal");
      assert.equal(seat().ambassadorInstanceId, outgoing);
      assert.equal(engine.state.paymentReceipts?.length, ledger);
      open();
      answer("retry");
      assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
      open();
      answer(JSON.stringify(["b",borrowed]));
      open();
      answer("decline");
      assert.equal(engine.state.pending?.resume.flow, "corporation-refusal");
      open();
      answer("abandon");
      assert.equal(engine.state.pending?.resume.flow, "action");
      assert.equal(seat().ambassadorInstanceId, outgoing);
      assert.equal(engine.state.instances[incoming].zone, "hand");
      assert.equal(engine.state.paymentReceipts?.length, ledger);
      open();
      answer("pass");
      open();
      for (const audience of ["public","audit"] as const) queue.push({
        request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience))),
      });
      check("Declined Corporation funding preserves Sheridan's replacement and influence", queue);
      return;
    }
    answer(replacementLoan ? "require" : "gift");
    if (replacementLoan) {
      assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-permission");
      open();
      answer("accept");
    }
    assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
    assert.equal(seat().ambassadorInstanceId, outgoing);
    assert.equal(engine.state.paymentReceipts?.length, ledger);
    open();
    const accepted = answer("self");
    assert.equal(seat().ambassadorInstanceId, incoming);
    assert.equal(engine.state.instances[outgoing].zone, "removed");
    assert.equal(engine.state.instances[incoming].zone, "innerCircle");
    assert.deepEqual(engine.state.paymentReceipts?.slice(ledger).map(row => [row.payer,row.amount]),
      [["b",borrowed],["a",10-borrowed]]);
    if (replacementLoan) {
      const debt = engine.state.corporateDebts?.at(-1);
      assert.ok(debt);
      assert.deepEqual([debt.borrower,debt.lender,debt.amount,debt.settled], ["a","b",borrowed,false]);
    }
    open();
    const saved = json(engine.snapshot());
    const retry = json(engine.apply("a", accepted));
    assert.equal(retry.ok,true);
    assert.deepEqual(engine.snapshot(),saved);
    queue.push({request:{op:"apply",actor:"a",command:accepted},expected:ok({status:"recorded",result:retry})});
    record();
    if (corporateExtra) {
      const replacedOn = engine.state.turn;
      const skip = () => {
        const pending = engine.state.pending!;
        const option = pending.options.find(option =>
          ["pass","decline","none","sustain:none","done"].includes(option.id),
        );
        assert.ok(option,pending.prompt);
        answer(option.id);
      };
      for(let step=0; engine.state.turn === replacedOn || engine.state.phase !== "action"
          || engine.state.pending?.chooserSeat !== "a"; step++) {
        assert.ok(step < 20,"Reach Sheridan's first action after Ready");
        skip();
      }
      const chipIds: string[] = [];
      for (let step = 0; chipIds.length < chipCount; step++) {
        assert.ok(step < 60, "Draw and sponsor Credit Chips");
        const pending = engine.state.pending!;
        const available = Object.values(engine.state.instances).find(instance =>
          instance.ownerSeat === "a" && instance.definitionId === chip &&
          instance.zone === "hand" && pending.options.some(option => option.id === "sponsor:" + instance.id),
        );
        if (pending.chooserSeat !== "a" || !available) {
          skip();
          continue;
        }
        answer("sponsor:" + available.id);
        if (engine.state.continuityRuleChoice?.kind === "credit-chip") {
          open();
          answer("keep");
        }
        assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
        open();
        answer("self");
        while (engine.state.pending?.kind === "response") answer("decline");
        assert.equal(engine.state.instances[available.id].attachedTo, incoming);
        chipIds.push(available.id);
      }
      if (chipCount > 0) {
        const attachedOn = engine.state.turn;
        for (let step = 0; engine.state.turn === attachedOn || engine.state.phase !== "action"
            || engine.state.pending?.chooserSeat !== "a"; step++) {
          assert.ok(step < 20, "Reach the next action with Credit Chips attached");
          skip();
        }
      }
      const activation = "activate:" + incoming;
      if (reserveCheck) {
        const windfalls = () => engine.state.pending?.options.filter(option =>
          option.id.startsWith("play:") && option.label.includes("Windfall")) ?? [];
        for (let step = 0; windfalls().length < 5 || engine.state.pending?.chooserSeat !== "a"; step++) {
          assert.ok(step < 45, "Draw five Windfalls before taking an Action Round action");
          skip();
        }
        for (let step = 0; step < 5; step++) {
          const event = windfalls()[0];
          assert.ok(event);
          answer(event.id);
          while (engine.state.pending?.chooserSeat !== "a") skip();
        }
        assert.equal(engine.state.actionChances?.a.count, 5);
        assert.equal(seat().influenceRating, 11);
        assert.equal(engine.state.factions.find(faction => faction.seatId === "b")?.influenceRating, 4);
        assert.equal(engine.state.pending?.options.some(option => option.id === activation), false);
        assert.equal(engine.state.instances[chipIds[0]].zone, "support");
        open();
        answer("pass");
        open();
        for (const audience of ["public", "audit"] as const) queue.push({
          request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience))),
        });
        check("Sheridan must be able to reserve the full additional conflict cost", queue);
        return;
      }
      const event = engine.state.pending!.options.find(option =>
        option.id.startsWith("play:") && option.label.includes("Windfall"),
      );
      assert.ok(event);
      answer(event.id);
      while (engine.state.pending?.chooserSeat !== "a") skip();
      assert.ok(engine.state.pending?.options.some(option =>
        option.id === activation && option.label.includes("apply 3 extra influence"),
      ));
      open();
      const paidBefore = engine.state.paymentReceipts?.length ?? 0;
      answer(activation);
      for (const chipId of chipIds) {
        assert.equal(engine.state.continuityRuleChoice?.kind, "credit-chip");
        assert.equal(engine.state.continuityRuleChoice?.sourceId, chipId);
        open();
        answer("discard");
      }
      const contribution = corporateFunding === "extra-split" || chipCount === 1 ? 1 : 3;
      if (!extraChips) {
        assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
        open();
        answer(JSON.stringify(["b",contribution]));
        assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-willing");
        open();
        answer(corporateFunding === "extra-loan" ? "require" : "gift");
        if (corporateFunding === "extra-loan") {
          assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-permission");
          open();
          answer("accept");
          assert.deepEqual(engine.state.corporateDebts?.slice(-1).map(row =>
            [row.borrower,row.lender,row.amount,row.settled],
          ), [["a","b",3,false]]);
        } else if (corporateFunding === "extra-split") {
          assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
          open();
          answer("self");
        }
      }
      if (engine.state.pending?.resume.flow === "immediate-declaration-source") {
        open();
        answer("declare:" + card("a",conflictDefinition));
      }
      assert.equal(engine.state.conflicts.at(-1)?.additionalDeclaration, true);
      const expected = extraChips ? [] : [["a", "b", contribution, incoming, chipCount * 2]];
      if (corporateFunding === "extra-split") expected.push(["a", "a", 2, incoming, 0]);
      assert.deepEqual(engine.state.paymentReceipts?.slice(paidBefore).map(row =>
        [row.actor, row.payer, row.amount, row.characterId, row.discount ?? 0],
      ), expected);
      for (const chipId of chipIds) assert.equal(engine.state.instances[chipId].zone, "discard");
      if (extraChips) assert.equal(engine.state.characterPayments?.at(-1)?.remaining, 1);
      assert.equal(engine.state.instances[incoming].rotated, true);
      const conflictTurn = engine.state.turn;
      open();
      for(let step=0; engine.state.turn === conflictTurn; step++){
        assert.ok(step < 20,"Resolve the additional conflict and reach Ready");
        skip();
      }
      assert.equal(engine.state.conflicts.at(-1)?.status, "resolved");
      open();
      for (const audience of ["public","audit"] as const) queue.push({
        request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience))),
      });
      const funding = chipCount === 1 ? "gift and Credit Chip" : corporateFunding!.slice(6);
      check(extraChips ? "Two Credit Chips cover Sheridan's additional conflict through Ready"
        : "Corporation " + funding + " funds Sheridan's additional conflict through Ready", queue);
      return;
    }
    if (reimburse) {
      const turn = engine.state.turn;
      for (let step=0; engine.state.turn === turn || engine.state.pending?.kind !== "action"
          || engine.state.pending?.chooserSeat !== "b"; step++) {
        assert.ok(step < 20, "Reach the lender's next action");
        const pending = engine.state.pending!;
        answer(pending.options.find(option =>
          ["pass","decline","none","sustain:none","done"].includes(option.id),
        )!.id);
      }
      open();
      answer("build");
      assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-require");
      assert.equal(engine.state.pending?.chooserSeat, "b");
      open();
      answer("require");
      const debt = engine.state.corporateDebts?.at(-1);
      assert.equal(debt?.settled, true);
      assert.ok(engine.state.paymentReceipts?.some(row => row.id === debt?.paymentId
        && row.actor === "b" && row.payer === "a" && row.amount === borrowed));
      open();
    }
    answer("pass");
    open();
    for (const audience of ["public","audit"] as const) queue.push({
      request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience))),
    });
    check(reimburse ? "Sheridan's replacement loan is repaid after Ready"
      : "Interstellar Corporation funds Sheridan's replacement with a " + corporateFunding, queue);
    return;
  }
  if (!destinyTiming) {
    const before = seat().appliedInfluence;
    const ledger = engine.state.paymentReceipts?.length??0;
    const replace = answer(replacement);
    assert.equal(seat().appliedInfluence,before+10);
    assert.equal(seat().ambassadorInstanceId,incoming);
    assert.equal(engine.state.instances[outgoing].zone,"removed");
    assert.equal(engine.state.instances[incoming].zone,"innerCircle");
    if (marked) assert.equal(engine.state.instances[incoming].marks.doom,1);
    if (armored) {
      const transferred = engine.state.instances[card("a",armor)];
      assert.equal(transferred.attachedTo,incoming);
      assert.equal(transferred.zone,"support");
      assert.equal(transferred.entryGeneration,2);
    }
    assert.equal(engine.state.paymentReceipts?.length,ledger+1);
    assert.equal(engine.state.paymentReceipts?.at(-1)?.amount,10);
    open();
    const saved = json(engine.snapshot());
    const retry = json(engine.apply("a",replace));
    assert.equal(retry.ok,true);
    assert.deepStrictEqual(json(engine.snapshot()),saved);
    queue.push({request:{op:"apply",actor:"a",command:replace},expected:ok({status:"recorded",result:retry})});
    record();
    const corrupted = json(engine.snapshot());
    corrupted.paymentReceipts!.at(-1)!.amount--;
    queue.push({request:{...queue.find(({request})=>request.op==="load")!.request,snapshot:corrupted},expected:ok(null)});
    queue.push({request:{op:"apply",actor:corrupted.pending!.chooserSeat,command:{
      commandId:"sheridan-invalid-receipt",kind:"submitChoice",matchId:corrupted.matchId,
      expectedVersion:corrupted.version,args:{decisionId:corrupted.pending!.decisionId,optionIds:["pass"]},
    }},expected:ok({status:"needs-gameplay"})});
    queue.push({request:{op:"snapshot"},expected:ok(corrupted)});
    if (marked) {
      const badMarks = json(engine.snapshot());
      badMarks.instances[incoming].marks.doom = 2;
      queue.push({request:{...queue.find(({request})=>request.op==="load")!.request,snapshot:badMarks},expected:ok(null)});
      queue.push({request:{op:"apply",actor:badMarks.pending!.chooserSeat,command:{
        commandId:"sheridan-invalid-transferred-mark",kind:"submitChoice",matchId:badMarks.matchId,
        expectedVersion:badMarks.version,args:{decisionId:badMarks.pending!.decisionId,optionIds:["pass"]},
      }},expected:ok({status:"needs-gameplay"})});
      queue.push({request:{op:"snapshot"},expected:ok(badMarks)});
    }
    if (armored) {
      const badAttachment = json(engine.snapshot());
      badAttachment.instances[card("a",armor)].attachedTo = outgoing;
      queue.push({request:{...queue.find(({request})=>request.op==="load")!.request,snapshot:badAttachment},expected:ok(null)});
      queue.push({request:{op:"apply",actor:badAttachment.pending!.chooserSeat,command:{
        commandId:"sheridan-invalid-attachment",kind:"submitChoice",matchId:badAttachment.matchId,
        expectedVersion:badAttachment.version,args:{decisionId:badAttachment.pending!.decisionId,optionIds:["pass"]},
      }},expected:ok({status:"needs-gameplay"})});
      queue.push({request:{op:"snapshot"},expected:ok(badAttachment)});
    }
  }
  open();
  const replacedOn = engine.state.turn;
  for(let i=0;engine.state.turn===replacedOn;i++){
    assert.ok(i<10);
    const pending = engine.state.pending!;
    if(pending.kind==="action") answer("pass");
    else if(pending.options.some(option=>option.id==="decline")) answer("decline");
    else answer("none");
  }
  assert.equal(engine.state.turn,replacedOn+1);
  assert.equal(seat().appliedInfluence,0);
  open();
  if (extraConflict) {
    const declaredCard = card("a",conflictDefinition);
    let chooseConflict: MatchCommand;
    if (ordinary) {
      while (engine.state.pending?.kind==="declare" && engine.state.pending.chooserSeat!=="a") answer("decline");
      open();
      chooseConflict=answer("declare:"+declaredCard);
    } else {
      while (engine.state.pending?.kind==="declare") answer("decline");
      while (engine.state.pending?.chooserSeat!=="a") {
        if (isa==="join-before-extra" && engine.state.pending?.chooserSeat==="b" && !engine.state.isa.members.includes("b")) {
          answer("play:"+card("b",joinIsa));
          assert.deepEqual(engine.state.isa.members,["a","b"]);
        } else answer("pass");
      }
      const activation = `activate:${incoming}`;
      assert.equal(engine.state.pending?.options.find(option=>option.id===activation)?.label,
        "Rotate John Sheridan: apply 0 extra influence and initiate a conflict card.");
      if (chooseSource) {
        answer("play:"+card("a",activeEvent));
        while (engine.state.pending?.chooserSeat!=="a") answer("pass");
      }
      assert.equal(engine.state.pending?.chooserSeat,"a");
      const before = seat().appliedInfluence;
      const offered = engine.state.pending?.options.find(option=>option.id===activation);
      const cost = chooseSource?3:0;
      assert.equal(offered?.label,`Rotate John Sheridan: apply ${cost} extra influence and initiate a conflict card.`);
      open();
      chooseConflict = answer(activation);
      assert.equal(seat().appliedInfluence,before+cost);
      assert.equal(engine.state.instances[incoming].rotated,true);
      if (chooseSource) {
        assert.equal(engine.state.pending?.resume.flow,"immediate-declaration-source");
        assert.equal(engine.project("b").pending?.decision,null);
        open();
        chooseConflict = answer("declare:"+declaredCard);
      } else if (!target) {
        assert.equal(engine.state.pending?.chooserSeat,"b");
      }
    }
    if (target) {
      const pending=engine.state.pending!;
      assert.equal(pending.kind,"war-target");
      assert.equal(pending.visibility,"public");
      const targetsB=isa && engine.state.isa.members.includes("b")?[]:["war-seat:b","war-loc:"+card("b",outpost)];
      const targetsC=multiplayer?["war-seat:c",...(isa?["war-loc:"+card("c",minbariOutpost)]:[])]:[];
      assert.deepStrictEqual(pending.options.map(option=>option.id),[...targetsB,...targetsC]);
      assert.equal(engine.state.instances[declaredCard].faceDown,true);
      open();
      apply("a","setPreference",{autoDeclineOptional:true});
      assert.deepStrictEqual(json(engine.state.pending),json(pending));
      for (const [actor,option,message] of [
        ["b","war-seat:b","It is not your decision."],
        ["a",targetsB.length?"war-seat:a":"war-seat:b","That is not a legal choice."],
      ]) {
        const command: MatchCommand = {commandId:`sheridan-${queue.length}`,kind:"submitChoice",
          matchId:engine.state.matchId,expectedVersion:engine.state.version,
          args:{decisionId:pending.decisionId,optionIds:[option]}};
        const result = json(engine.apply(actor, command));
        assert.equal(result.error?.message,message);
        queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})});
        record();
      }
      chooseConflict=answer(locationTarget?"war-loc:"+card(defender,locationTarget):"war-seat:"+defender);
    }
    while (ordinary && engine.state.pending?.kind==="declare") answer("decline");
    const conflict = engine.state.conflicts.at(-1)!;
    assert.equal(conflict.additionalDeclaration,ordinary?undefined:true);
    assert.equal(conflict.status,"initiated");
    assert.equal(conflict.cardInstanceId,declaredCard);
    assert.equal(conflict.faceDown,false);
    if (military) {
      assert.equal(conflict.type,"military");
      assert.equal(conflict.targetFactionSeat,defender);
      assert.equal(conflict.targetLocationId,locationTarget?card(defender,locationTarget):null);
      assert.equal(conflict.war,false);
      const targetName=locationTarget?definitions.get(locationTarget)!.name:defender.toUpperCase();
      assert.ok(engine.state.events.some(event=>event.summary===`A declares war conflict against ${targetName}.`));
    }
    open();
    const snapshot = json(engine.snapshot());
    const retry = json(engine.apply("a",chooseConflict));
    assert.equal(retry.ok,true);
    queue.push({request:{op:"apply",actor:"a",command:chooseConflict},expected:ok({status:"recorded",result:retry})});
    record();
    assert.deepStrictEqual(json(engine.snapshot()),snapshot);
    const activationTurn = engine.state.turn;
    let fighterParticipated = false;
    let outpostAttacked = false;
    let allianceLed = false;
    let destinyGranted = false;
    function grantDestiny() {
      assert.equal(engine.state.instances[outgoing].marks.destiny??0,0);
      answer("play:"+card("a",destinyEvent));
      open();
      answer(outgoing);
      assert.equal(engine.state.instances[outgoing].marks.destiny,1);
      destinyGranted=true;
      open();
    }
    for(let i=0;engine.state.turn===activationTurn;i++){
      assert.ok(i<16);
      const pending=engine.state.pending!;
      if (alliance && pending.kind==="action" && pending.chooserSeat==="a" && !allianceLed) {
        answer("lead:"+(destinyTiming?outgoing:incoming)+":"+card("a",fleet));
        allianceLed=true;
      } else if (babylonFleet && pending.kind==="action" && pending.chooserSeat==="a" && !fighterParticipated) {
        answer("support:"+card("a",fleet)+":"+conflict.id);
        assert.ok(engine.state.conflicts.at(-1)?.commitments.some(entry=>entry.instanceId===card("a",fleet)));
        fighterParticipated=true;
        open();
      } else if (babylonFleet && isa && fighterParticipated && !outpostAttacked
        && pending.kind==="action" && pending.chooserSeat==="b") {
        answer("attack:"+card("b",outpost)+":"+card("a",fleet)+":"+conflict.id);
        assert.equal(engine.state.instances[card("a",fleet)].normalDamage,2);
        assert.equal(engine.state.instances[card("b",outpost)].neutralized,true);
        outpostAttacked=true;
        open();
        if (babylonFleet==="victory") {
          while(engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat!=="b") answer("pass");
          answer("isa-repair:"+card("a",fleet));
          assert.deepEqual(engine.state.pending?.options.map(option=>option.id),["1","2"]);
          open();
          answer("1");
          assert.equal(engine.state.instances[card("a",fleet)].normalDamage,1);
          assert.equal(engine.state.instances[engine.state.factions.find(seat=>seat.seatId==="b")!.ambassadorInstanceId!].rotated,true);
          open();
        }
      } else if (destinyTiming==="after-commitment" && outpostAttacked && !destinyGranted
        && pending.kind==="action" && pending.chooserSeat==="a") {
        grantDestiny();
      } else if(isa==="join-after-declaration" && pending.kind==="action" && pending.chooserSeat==="b" && !engine.state.isa.members.includes("b")) {
        answer("play:"+card("b",joinIsa));
        assert.deepEqual(engine.state.isa.members,["a","b"]);
        open();
      } else if(pending.kind==="action") answer("pass");
      else if(pending.kind==="sustain") answer("sustain:none");
      else if(pending.options.some(option=>option.id==="decline")) answer("decline");
      else answer("none");
    }
    assert.equal(engine.state.conflicts.find(record=>record.id===conflict.id)?.status,"resolved");
    if (destinyTiming==="later-turn") {
      const archived = json(engine.state.conflicts.find(record=>record.id===conflict.id));
      open();
      while (engine.state.pending?.kind==="declare") answer("decline");
      while (engine.state.pending?.chooserSeat!=="a") answer("pass");
      grantDestiny();
      assert.deepEqual(json(engine.state.conflicts.find(record=>record.id===conflict.id)),archived);
      answer("pass");
    }
    if (babylonFleet) {
      assert.ok(fighterParticipated);
      assert.equal(outpostAttacked,Boolean(isa));
      assert.equal(engine.state.instances[card("a",superfleet)].zone,"hand");
      assert.equal(engine.state.conflicts.find(record=>record.id===conflict.id)?.support,
        destinyTiming==="after-commitment"?17:destinyTiming==="later-turn"?14:alliance?18:babylonFleet==="victory"?4:isa?1:3);
    }
    if (babylonFleet==="victory") {
      const ship=card("a",fleet);
      const settled=json(engine.state.conflicts.find(record=>record.id===conflict.id));
      for (let i=0;(isaRepairChip && engine.state.pending?.chooserSeat !== "a") ||
          !engine.state.pending?.options.some(option=>option.id==="isa-repair:"+ship);i++) {
        assert.ok(i<12,"reach the following Action Round with an ISA ambassador ready");
        answer(engine.state.pending?.kind==="action"?"pass":"decline");
      }
      const actor=engine.state.pending!.chooserSeat;
      const applied=engine.state.factions.find(seat=>seat.seatId===actor)!.appliedInfluence;
      const attachedChip = Object.values(engine.state.instances).find(instance =>
        instance.ownerSeat === actor && instance.definitionId === chip && instance.zone === "support" &&
        instance.attachedTo === incoming,
      );
      const beforeRepair = attachedChip && json(attachedChip);
      if (isaRepairChip) {
        assert.ok(beforeRepair);
        open();
      }
      answer("isa-repair:"+ship);
      if (beforeRepair) assert.deepEqual(json(engine.state.instances[beforeRepair.id]), beforeRepair);
      assert.equal(engine.state.instances[ship].normalDamage,0);
      assert.equal(engine.state.instances[ship].normalDamageRemovedThisTurn,1);
      assert.equal(engine.state.factions.find(seat=>seat.seatId===actor)!.appliedInfluence,applied);
      assert.deepEqual(json(engine.state.conflicts.find(record=>record.id===conflict.id)),settled);
    }
    if (isa) assert.deepEqual(engine.state.isa.members,["a","b"]);
    assert.equal(seat().appliedInfluence,0);
    open();
    for (const audience of ["public","audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(destinyTiming?`Alliance Fleet Destiny granted ${destinyTiming} through reload`
      :isaRepairChip?"ISA fleet repair keeps the ambassador's Credit Chip attached through reload"
      :babylonFleet==="victory"?"Victory sponsorship, Military support and ISA repair by an ally through reload"
      :alliance?"Alliance Fleet sponsorship, Destiny leadership, and attack resistance through reload"
      :babylonFleet?(isa?"Babylon 5 Fighters support a Military conflict under the ISA with Superfleet gated"
      :"Babylon 5 Fighters sponsor and support a Military conflict through reload")
      :isa?`ISA Military targeting with ${isa} membership through reload`
      :wartime?`${ordinary?"Printed":"Sheridan"} Military location target during a foreign war through reload`
      :multiplayer?`Three-player ${ordinary?"ordinary":"Sheridan"} Military declaration chooses the ${target} target after reloading`
      :ordinary?`Ordinary Military declaration chooses the ${target} target after reloading`
      :target?`John Sheridan chooses the Military ${target} target after reloading`
      :military?(chooseSource?"John Sheridan chooses a Military conflict after paying for an extra declaration"
      :"John Sheridan automatically initiates the sole Military conflict against the only target")
      :chooseSource?"John Sheridan pays to initiate an additional conflict after another action"
      :"John Sheridan automatically initiates the sole additional conflict at no cost",queue);
    return;
  }
  let declared = false;
  while (engine.state.pending?.kind==="declare") {
    const pending = engine.state.pending;
    const declaration = pending.chooserSeat==="a" && pending.options.find(option=>option.id.startsWith("declare:"));
    if (declaration) {
      answer(declaration.id);
      declared = true;
    } else {
      answer("decline");
    }
  }
  assert.ok(declared);
  assert.equal(engine.state.pending?.kind,"action");
  answer("pass");
  if (armored) {
    const conflict = engine.state.conflicts.at(-1)!;
    answer(`support:${incoming}:${conflict.id}`);
    const attack = engine.state.pending?.options.find(option=>option.id.includes(`:${incoming}:${conflict.id}`)
      && option.id.startsWith("attack:"));
    assert.ok(attack);
    open();
    answer(attack.id);
    assert.equal(engine.state.attackHistory?.at(-1)?.targetId,incoming);
    assert.equal(engine.state.attackHistory?.at(-1)?.damage,attackDamage-1);
    assert.equal(engine.state.instances[incoming].normalDamage,attackDamage-1);
    open();
    answer("pass");
  }
  for (const audience of ["public","audit"] as const) {
    queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
  }
  check(armored?`Captain Sheridan transfers Body Armor to John Sheridan before a ${attackDamage}-damage attack`
    :marked?"Captain Sheridan transfers Doom to John Sheridan through reload and retry"
    :"Captain Sheridan pays for John Sheridan through reload and retry",queue);
}

function compareTemporaryAbilityBoost(mode: "ready" | "committed" | "rival" | "paid" | "reversed" | "popular" | "printed-destiny" | "gained-destiny" | "intrigue" | "intrigue-doom" | "printed-psi" | "reversed-psi" | "blocked-psi" | "resolution-double" | "resolution-double-reversed" | "permanent" | "permanent-reversed", reload = true, template?: string) {
  const definitions = new Map(catalog);
  const resolutionDouble = mode === "resolution-double" || mode === "resolution-double-reversed";
  const permanent = mode === "permanent" || mode === "permanent-reversed";
  const windfall = definitions.get("fixture.event.gain-one")!;
  if (!resolutionDouble && !permanent) {
    const cancel = definitions.get("fixture.event.cancel")!;
    definitions.set(cancel.id, {...windfall,id:cancel.id,identityKey:cancel.identityKey});
  }
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const popular = mode==="popular" || mode==="printed-destiny" || mode==="gained-destiny";
  const printedDestiny = mode==="printed-destiny";
  const gainedDestiny = mode==="gained-destiny";
  const gainedDoom = mode === "intrigue-doom";
  const gainedMark = gainedDestiny || gainedDoom;
  const intrigue = mode === "intrigue" || gainedDoom;
  const reverse = mode === "reversed" || mode === "reversed-psi" || mode === "resolution-double-reversed"
    || mode === "permanent-reversed";
  const printedPsi = mode === "printed-psi" || mode === "reversed-psi";
  const psi = printedPsi || mode === "blocked-psi";
  const blockedPsi = mode === "blocked-psi";
  const conflictAbility = intrigue ? "intrigue" : psi ? "psi" : "diplomacy";
  const conflictDefinitionId = "fixture.conflict.diplomacy";
  if (intrigue || psi) {
    const existing = definitions.get(conflictDefinitionId);
    assert.ok(existing);
    definitions.set(conflictDefinitionId,{...existing,behaviorRefsByRuleset:{
      ...existing.behaviorRefsByRuleset,[manifest.rulesetId]:intrigue?"conflict.printed-arthur":"conflict.psi",
    }});
  }
  const definitionId = resolutionDouble ? "fixture.event.double"
    : permanent ? "fixture.event.printed"
    : popular ? "owner:1111" : intrigue && !template ? "owner:1588" : "fixture.event.boost";
  const markDefinitionId = gainedDoom ? "fixture.event.underworld-doom" : "fixture.event.popular-destiny";
  const event = template ? getBehavior(template)?.event : undefined;
  const op = event?.ops[0];
  if (template) assert.ok(op?.op === (permanent ? "printedAbility" : "continuousAbility"));
  const ability = op?.op === "printedAbility" ? op.ability
    : intrigue ? "intrigue" : psi ? "psi" : "diplomacy";
  const amount = op?.op === "continuousAbility" || op?.op === "printedAbility" ? op.amount : 2;
  const price = permanent && event ? event.influenceCost ?? 0
    : !template && (popular || intrigue || psi || mode==="paid") ? 1 : 0;
  const ambassadorDefinition=printedDestiny ? "owner:348" : "fixture.human.ambassador";
  const diplomat=printedDestiny ? "fixture.minbari.diplomat" : "fixture.human.diplomat";
  if (!permanent && (mode==="paid" || psi || template)) {
    const boost = definitions.get(definitionId)!;
    const priced = psi ? "event.temp-psi-2@cost=1" : "event.temp-dip-2@cost=1";
    const behaviorRef = template ?? (mode==="printed-psi"
      ? "copied-text:"+JSON.stringify({donor:priced,namedRotation:false})
      : priced);
    definitions.set(boost.id,{...boost,printedCost:price,
      behaviorRefsByRuleset:{...boost.behaviorRefsByRuleset,[manifest.rulesetId]:behaviorRef}});
  }
  if (printedPsi) {
    const ambassador = definitions.get(ambassadorDefinition);
    assert.ok(ambassador);
    definitions.set(ambassadorDefinition,{...ambassador,printedAbilities:{...ambassador.printedAbilities,psi:2}});
  }
  if (gainedMark) {
    const transfer=definitions.get("fixture.event.transfer-one");
    assert.ok(transfer);
    definitions.set(transfer.id,{...windfall,id:transfer.id,identityKey:transfer.identityKey});
    definitions.set(markDefinitionId,{...windfall,id:markDefinitionId,identityKey:markDefinitionId,name:gainedDoom?"Fixture Doom Grant":"Fixture Destiny Grant",
      behaviorRefsByRuleset:{...windfall.behaviorRefsByRuleset,[manifest.rulesetId]:gainedDoom?"fixture.agenda-round.doom":"fixture.agenda-round.destiny"}});
  }
  const roster=[
    {seatId:"a",factionId:printedDestiny?"minbari":"human",race:printedDestiny?"Minbari":"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const decks=roster.map(r=>starterDeck(r.race,manifest.deckMinimum));
  if (printedDestiny) {
    const original=decks[0].cards.find(entry=>entry.definitionId==="fixture.minbari.ambassador");
    assert.ok(original);
    original.definitionId=ambassadorDefinition;
  }
  if (popular || intrigue && !template) {
    const retained = new Set([ambassadorDefinition,diplomat,"fixture.conflict.diplomacy",definitionId,markDefinitionId]);
    const added = gainedMark ? [definitionId,markDefinitionId] : [definitionId];
    for (const id of added) {
      const filler=decks[0].cards.find(entry=>!retained.has(entry.definitionId));
      assert.ok(filler);
      filler.count--;
      if (filler.count===0) decks[0].cards=decks[0].cards.filter(entry=>entry!==filler);
      decks[0].cards.push({definitionId:id,count:1});
    }
  }
  if (reverse) {
    const filler=decks[1].cards.find(entry=>entry.count>1);
    assert.ok(filler);
    filler.count--;
    decks[1].cards.push({definitionId:"published.not-meant-to-be",count:1});
  }
  if (permanent && !decks[0].cards.some(entry => entry.definitionId === definitionId)) {
    const filler = decks[0].cards.find(entry => entry.count > 1);
    assert.ok(filler);
    filler.count--;
    decks[0].cards.push({definitionId, count:1});
  }
  if (permanent && template) {
    const printed = definitions.get(definitionId);
    assert.ok(printed);
    definitions.set(definitionId, {...printed, printedCost:price,
      behaviorRefsByRuleset:{...printed.behaviorRefsByRuleset, [manifest.rulesetId]:template}});
  }
  let engine=new Engine("resident-diplomacy-boost",manifest,roster,gainedMark?20:83,{catalog:definitions});
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(card=>card.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  const queue: Exchange[] = [];
  const save=()=>json(engine.snapshot());
  function open(){
   if (!reload && queue.length !== 0) return;
   const snap=save();
   engine=new Engine(snap.matchId,snap.manifest,[],1,{catalog:definitions},json(snap));
   queue.push({request:{op:"load",snapshot:snap,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={}){
   const cmd:MatchCommand={matchId:engine.state.matchId,commandId:"boost-"+queue.length,
     expectedVersion:engine.state.version,kind,args};
   const result=json(engine.apply(actor,cmd));
   assert.equal(result.ok,true,JSON.stringify(result.error));
   queue.push({request:{op:"apply",actor,command:cmd},expected:ok({status:"recorded",result})});
   queue.push({request:{op:"snapshot"},expected:ok(save())});
   return [actor,cmd] as const;
  }
  function choose(id:string){
   const p=engine.state.pending!;
   assert.ok(p.options.some(o=>o.id===id),p.prompt+" "+id+" "+p.options.map(o=>o.id));
   return execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[id]});
  }
  function inspectTarget(invalid: string){
    for (const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
    const before=save();
    const p=before.pending;
    assert.ok(p && !p.options.some(option=>option.id===invalid));
    const command:MatchCommand={matchId:before.matchId,commandId:"boost-invalid-"+queue.length,expectedVersion:before.version,
      kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[invalid]}};
    const result=json(engine.apply(p.chooserSeat,command));
    assert.equal(result.ok,false);
    const after=save();
    assert.deepEqual(after,{...before,receipts:{...before.receipts,[command.commandId]:result}});
    queue.push({request:{op:"apply",actor:p.chooserSeat,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  function skip(){
   const p=engine.state.pending!;
   const o=p.options.find(o=>["pass","decline","none","sustain:none","done"].includes(o.id));
   assert.ok(o,p.prompt);
   choose(o.id);
  }
  function seek(predicate:()=>boolean,label:string){
   for(let i=0;!predicate();i++){assert.ok(i<28,label);skip();}
  }
  function card(owner:string,id:string){
   const c=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===id);
   assert.ok(c,id);return c.id;
  }
  open();
  for(const r of roster)execute(r.seatId,"acknowledge");
  for(const [index,r] of roster.entries())execute(r.seatId,"submitDeck",{deck:decks[index]});
  const human=card("a",ambassadorDefinition);
  const rival=card("b","fixture.narn.ambassador");
  const boost=card("a",definitionId);
  const conflictCard=card("a",conflictDefinitionId);
  execute("a","selectOpening",{ambassadorId:human,otherIds:[gainedMark?card("a",markDefinitionId):boost,conflictCard,card("a",diplomat)]});
  execute("b","selectOpening",{ambassadorId:rival,otherIds:[card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat"),card("b",reverse?"published.not-meant-to-be":"fixture.event.gain-one")]});
  seek(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a","Reach the first Conflict Round");
  if (gainedMark) {
    choose("decline");
    seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Reach the mark grant");
    choose("play:"+card("a",markDefinitionId));
    open();
    choose(human);
    assert.equal(engine.state.instances[human].marks[gainedDoom?"doom":"destiny"],1);
    seek(()=>engine.state.turn===2,"Draw the temporary boost");
    assert.equal(engine.state.instances[boost].zone,"hand");
    seek(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a","Reach a new declaration");
  }
  choose("declare:"+conflictCard);
  seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Reach the first Action Round");
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === conflictCard);
  assert.ok(conflict);
  const join = (seat:string, role:"support"|"oppose", target:string, strength:number) => {
    seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat===seat,"Reach participation");
    const option = engine.state.pending?.options.find(entry=>entry.id===role+":"+target+":"+conflict.id);
    assert.equal(option?.participationStrength,strength);
    choose(option!.id);
  };
  if (mode==="committed") {
    join("a","support",human,1);
    seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Reach the next action after committing");
  }
  open();
  assert.equal(engine.state.pending?.options.find(option=>option.id==="play:"+boost)?.influenceCost,price);
  if (popular || intrigue && !template) {
    const quote=engine.state.pending?.options.find(option=>option.id==="play:"+boost);
    const preview=quote?.developmentChoices?.find(choice=>choice.targets[0]?.targetRef===human);
    const marks=definitions.get(ambassadorDefinition)?.printedMarks[intrigue?"doom":"destiny"] ?? 0;
    assert.equal(preview?.targets[0].amount,2+marks+Number(gainedMark));
  }
  choose("play:"+boost);
  assert.equal(engine.state.pending?.resume.flow,"target");
  if(mode!=="ready")open();
  inspectTarget(boost);
  const target=mode==="rival"?rival:human;
  const applied=choose(target);
  const effect=engine.state.instances[target].continuous.at(-1);
  if (permanent) {
    assert.equal(effect, undefined);
    assert.equal(engine.state.instances[target].printedDelta[ability], amount);
    assert.ok(engine.state.operations.some(op => op.kind === "printedAbility" &&
      op.targetInstanceId === target && op.amount === amount && op.reversible === false));
  } else if (resolutionDouble) {
    assert.equal(effect, undefined);
    assert.equal(engine.state.instances[target].resolutionDouble, true);
  } else if (blockedPsi) {
    assert.equal(effect,undefined);
    assert.ok(engine.projectEvents("a").some(entry=>entry.summary==="A generic bonus does not create Psi."));
  } else {
    assert.deepEqual(json(effect),{ability,amount,until:"endOfTurn",sourceId:boost,createsPsi:false,
      ...(popular||intrigue&&!template?{perMark:intrigue?"doom":"destiny",perMarkAmount:1}:{})});
  }
  assert.equal(engine.state.operations.length,gainedMark || permanent ? 1 : 0);
  const play=engine.state.eventPlays.find(entry=>entry.sourceInstanceId===boost);
  assert.ok(play);
  assert.equal(play.influencePaid,price);
  if (resolutionDouble) assert.deepEqual(play.operationIds, []);
  open();
  const beforeRetry=save();
  const result=engine.apply(applied[0],applied[1]);
  assert.equal(result.ok,true);
  queue.push({request:{op:"apply",actor:applied[0],command:applied[1]},expected:ok({status:"recorded",result:json(result)})});
  assert.deepEqual(save(),beforeRetry);
  if (reverse) {
    seek(()=>engine.state.pending?.chooserSeat==="b" && engine.state.pending.kind==="action","Reach the reversal");
    choose("play:"+card("b","published.not-meant-to-be"));
    if(engine.state.pending?.kind==="target"){
      open();
      inspectTarget(boost);
      choose(play.id);
    }
    assert.equal(engine.state.eventPlays.find(entry=>entry.id===play.id)?.reversed,true);
    if (permanent) {
      assert.equal(engine.state.instances[target].printedDelta[ability], amount);
      assert.equal(engine.state.operations[0].reversed, false);
    } else if (resolutionDouble) assert.equal(engine.state.instances[target].resolutionDouble,true);
    else assert.deepEqual(json(engine.state.instances[target].continuous.at(-1)),json(effect));
    open();
  }
  const supported = (definitions.get(ambassadorDefinition)?.printedAbilities[conflictAbility] ?? 0)
    + (blockedPsi || resolutionDouble || (permanent && ability !== conflictAbility) ? 0 : amount + Number(gainedMark));
  if (mode==="rival") join("b","oppose",rival,5);
  else if (mode!=="committed" && !blockedPsi) join("a","support",human,supported);
  open();
  const turn=engine.state.turn;
  seek(()=>engine.state.turn>turn,"Settle the boosted conflict and reach Ready");
  const settled=engine.state.conflicts.find(entry=>entry.id===conflict.id);
  assert.equal(settled?.support,mode==="rival" ? 0 : supported * (resolutionDouble ? 2 : 1));
  assert.equal(settled?.opposition,mode==="rival"?5:0);
  assert.equal(engine.state.instances[target].continuous.length,0);
  if (permanent) assert.equal(engine.state.instances[target].printedDelta[ability], amount);
  if (resolutionDouble) {
    assert.equal(engine.state.instances[target].resolutionDouble,false);
  }
  open();
  skip();
  open();
  for(const audience of ["public","audit"] as const)queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
  const title = permanent ? template ?? (reverse ? "Reversed Fixture Revision with a non-reversible receipt" : "Fixture Revision")
    : resolutionDouble ? (reverse ? "Reversed Fixture Double" : "Fixture Double") : template ??
    (intrigue ? (gainedDoom?"Underworld Connections with a Doom Mark":"Underworld Connections") : psi ? "Temporary Psi "+mode : popular ? "Popular Support "+mode : "Diplomacy boost for a "+mode+" character");
  check(title+(reload?" with reload":" without reload")+" persists through conflict settlement and Ready",queue);
}

compareTemporaryAbilityBoost("ready");
compareTemporaryAbilityBoost("committed");
compareTemporaryAbilityBoost("rival");
compareTemporaryAbilityBoost("paid");
compareTemporaryAbilityBoost("reversed");
compareTemporaryAbilityBoost("popular");
compareTemporaryAbilityBoost("printed-destiny");
compareTemporaryAbilityBoost("gained-destiny");
compareTemporaryAbilityBoost("resolution-double",false);
compareTemporaryAbilityBoost("resolution-double");
compareTemporaryAbilityBoost("resolution-double-reversed");
for (const mode of ["permanent", "permanent-reversed"] as const) {
  compareTemporaryAbilityBoost(mode, false);
  compareTemporaryAbilityBoost(mode);
}
for (const ability of ["dip", "int", "lead"] as const) {
  for (const amount of [1, 2]) {
    const priced = `event.perm-${ability}-${amount}@cost=1`;
    const copied = "copied-text:" + JSON.stringify({donor:priced, namedRotation:false});
    compareTemporaryAbilityBoost("permanent", false, priced);
    compareTemporaryAbilityBoost("permanent", true, copied);
  }
}
for (const mode of ["intrigue","intrigue-doom","printed-psi","reversed-psi","blocked-psi"] as const) {
  compareTemporaryAbilityBoost(mode,false);
  compareTemporaryAbilityBoost(mode);
}



for (const [mode, template] of [
  ["intrigue","event.temp-int-1"],
  ["intrigue","event.temp-int-2"],
  ["printed-psi","event.boost-psi"],
  ["printed-psi","event.temp-psi-1"],
  ["printed-psi","event.temp-psi-2"],
] as const) {
  compareTemporaryAbilityBoost(mode,false,template);
  compareTemporaryAbilityBoost(mode,true,template);
}

function compareConflictCancellationAndVote(mode: "single" | "multiple" | "committed" | "vote-passes" | "vote-ties" | "vote-abstains" | "vote-isa" | "league-passes" | "league-fails" | "league-abstains" | "before-cleanup" | "after-measure", resume = true) {
  const voting = mode.startsWith("vote-");
  const isa = mode === "vote-isa";
  const league = mode.startsWith("league-");
  const interleaved = mode === "before-cleanup" || mode === "after-measure";
  const multiple = mode === "multiple" || (voting && !isa);
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    { seatId: "a", factionId: "human", race: "Human", displayName: "A", designations: [] },
    { seatId: "b", factionId: "narn", race: "Narn", displayName: "B", designations: [] },
  ];
  if (league) roster.push({ seatId: "c", factionId: "non-aligned", race: "Non-Aligned", displayName: "C", designations: [] });
  const decks = roster.map(seat => starterDeck(seat.race, manifest.deckMinimum));
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(card => card.definitionId)))].sort((a, b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id, catalog.get(id)]));
  const queue: Exchange[] = [];
  const seed = isa ? 38 : mode === "multiple" ? 94 : 83;
  let engine = new Engine("resident-conflict-cancellation", manifest, roster, seed, { catalog });

  function reload() {
    if (!resume && queue.length > 0) return;
    const snapshot = json(engine.snapshot());
    engine = new Engine(snapshot.matchId, snapshot.manifest, [], 1, { catalog }, json(snapshot));
    queue.push({ request: { op: "load", snapshot, eventCatalog, deckCatalogOrder: ids }, expected: ok(null) });
  }

  function apply(actor: string, kind: string, args: Record<string, unknown> = {}) {
    const command: MatchCommand = {
      matchId: engine.state.matchId, commandId: "cancel-" + queue.length,
      expectedVersion: engine.state.version, kind, args,
    };
    const result = json(engine.apply(actor, command));
    assert.equal(result.ok, true, JSON.stringify(result.error));
    queue.push({ request: { op: "apply", actor, command }, expected: ok({ status: "recorded", result }) });
    queue.push({ request: { op: "snapshot" }, expected: ok(json(engine.snapshot())) });
    return { actor, command, result };
  }

  function choose(optionId: string) {
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option => option.id === optionId), optionId);
    return apply(pending.chooserSeat, "submitChoice", { decisionId: pending.decisionId, optionIds: [optionId] });
  }

  function pass() {
    const pending = engine.state.pending;
    assert.ok(pending);
    const skip = pending.options.find(option => ["pass", "decline", "none", "sustain:none", "done"].includes(option.id));
    assert.ok(skip, pending.prompt);
    choose(skip.id);
  }

  function card(owner: string, definition: string) {
    const instance = Object.values(engine.state.instances).find(item => item.ownerSeat === owner && item.definitionId === definition);
    assert.ok(instance, definition);
    return instance.id;
  }

  reload();
  for (const seat of roster) apply(seat.seatId, "acknowledge");
  for (const [index, seat] of roster.entries()) apply(seat.seatId, "submitDeck", { deck: decks[index] });
  const event = card("a", isa ? "fixture.event.isa" : league || mode === "after-measure" ? "fixture.event.vote" : "fixture.event.cancel");
  const humanConflict = card("a", "fixture.conflict.diplomacy");
  const rivalConflict = card("b", "fixture.conflict.diplomacy");
  apply("a", "selectOpening", {
    ambassadorId: card("a", "fixture.human.ambassador"),
    otherIds: [event, isa || league ? card("a", "fixture.human.cruiser") : humanConflict, card("a", "fixture.human.diplomat")],
  });
  apply("b", "selectOpening", {
    ambassadorId: card("b", "fixture.narn.ambassador"),
    otherIds: [card("b", "fixture.narn.cruiser"), card("b", "fixture.narn.diplomat"),
      multiple ? rivalConflict : card("b", isa ? "fixture.event.join-isa"
        : mode === "before-cleanup" ? "fixture.event.vote"
        : mode === "after-measure" ? "fixture.event.cancel" : "fixture.event.gain-one")],
  });
  let canceledId: string | undefined;
  if (league) {
    apply("c", "selectOpening", {
      ambassadorId: card("c", "fixture.na.drazi"), secondaryAmbassadorId: card("c", "fixture.na.vree"),
      otherIds: [card("c", "fixture.conflict.first"), card("c", "fixture.na.cruiser"), card("c", "fixture.event.gain-one")],
    });
    while (engine.state.pending?.kind === "declare") pass();
  } else if (isa) {
    reload();
    choose("play:" + event);
    choose("play:" + card("b", "fixture.event.join-isa"));
    assert.deepEqual(engine.state.isa.members, ["a", "b"]);
  } else if (interleaved) {
    choose("declare:" + humanConflict);
    const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === humanConflict);
    assert.ok(conflict);
    reload();
    choose("play:" + event);
    if (mode === "before-cleanup") {
      assert.equal(engine.state.conflicts.find(entry => entry.id === conflict.id)?.status, "canceled");
      reload();
      choose("play:" + card("b", "fixture.event.vote"));
    }
    assert.equal(engine.state.pending?.kind, "vote");
    reload();
    choose("yes");
    reload();
    choose("yes");
    assert.equal(engine.state.events.at(-1)?.summary, "The measure passes.");
    if (mode === "after-measure") {
      reload();
      choose("play:" + card("b", "fixture.event.cancel"));
      assert.deepEqual(engine.state.eventPlays[0].conflictIds, [conflict.id]);
    }
    assert.equal(engine.state.conflicts.find(entry => entry.id === conflict.id)?.status, "canceled");
    reload();
    canceledId = conflict.id;
  } else {
    choose("declare:" + humanConflict);
    if (multiple) choose("declare:" + rivalConflict);
    const target = engine.state.conflicts.find(conflict => conflict.cardInstanceId === humanConflict);
    assert.ok(target);
    if (mode === "committed") {
      choose("support:" + card("a", "fixture.human.ambassador") + ":" + target.id);
      if (engine.state.pending?.chooserSeat !== "a") pass();
      assert.equal(engine.state.pending?.chooserSeat, "a");
    }
    reload();
    const offer = engine.state.pending?.options.find(option => option.id === "play:" + event);
    assert.equal(offer?.influenceCost,0);
    choose("play:" + event);
    if (multiple) {
      assert.equal(engine.state.pending?.kind, "target");
      assert.equal(engine.state.pending?.options.length, 2);
      reload();
      for (const {seatId} of roster) {
        queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
          {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
      }
      const before = json(engine.snapshot());
      const pending = before.pending;
      assert.ok(pending);
      assert.ok(!pending.options.some(option=>option.id===humanConflict));
      const command: MatchCommand = {matchId:before.matchId,commandId:"cancel-invalid-"+queue.length,
        expectedVersion:before.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[humanConflict]}};
      const result = json(engine.apply(pending.chooserSeat,command));
      assert.equal(result.ok,false);
      const after = json(engine.snapshot());
      assert.deepEqual(after,{...before,receipts:{...before.receipts,[command.commandId]:result}});
      queue.push({request:{op:"apply",actor:pending.chooserSeat,command},expected:ok({status:"recorded",result})},
        {request:{op:"snapshot"},expected:ok(after)});
      choose(target.id);
    }
    assert.equal(engine.state.conflicts.find(conflict => conflict.id === target.id)?.status, "canceled");
    const play = engine.state.eventPlays.find(play=>play.sourceInstanceId===event);
    assert.equal(play?.influencePaid,0);
    assert.deepEqual(play?.operationIds,[]);
    for (const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))});
    }
    reload();
    canceledId = target.id;
  }
  if (!league) {
    const turn = engine.state.turn;
    for (let step = 0; engine.state.turn === turn; step++) {
      assert.ok(step < 20, "Reach Ready after cancellation");
      pass();
    }
    assert.equal(engine.state.turn, turn + 1);
    if (!isa) {
      assert.ok(!engine.state.conflicts.some(conflict => conflict.id === canceledId));
      assert.equal(engine.state.instances[humanConflict].zone, "discard");
      if (multiple) {
        assert.equal(engine.state.conflicts.find(conflict => conflict.cardInstanceId === rivalConflict)?.status, "resolved");
      }
      reload();
      if (!interleaved) pass();
    }
  }
  reload();
  if (voting || league) {
    const vote = engine.state.pending?.options.find(option =>
      option.id.startsWith("play:") && engine.state.instances[option.id.slice(5)]?.definitionId === "fixture.event.vote");
    assert.ok(vote);
    choose(vote.id);
    assert.equal(engine.state.pending?.kind, "vote");
    assert.equal(engine.state.pending?.chooserSeat, "a");
    assert.equal(engine.state.pending?.prompt, `${isa ? "ISA" : "Council"} vote: yes, no, or abstain.`);
    assert.deepEqual(engine.state.pending?.options.map(option => option.id), ["yes", "no", "abstain"]);
    for (const {seatId: recipient} of roster) {
      queue.push({request:{op:"seat-visibility",recipient},expected:ok(seatVisibility(engine,recipient))});
    }
    reload();
    if (mode === "vote-abstains") {
      const before = json(engine.snapshot());
      const command: MatchCommand = {
        matchId: engine.state.matchId, commandId: "wrong-voter", expectedVersion: engine.state.version,
        kind: "submitChoice", args: { decisionId: before.pending?.decisionId, optionIds: ["yes"] },
      };
      const result = json(engine.apply("b", command));
      assert.equal(result.error?.code, "illegal");
      const after = json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after, before);
      queue.push({ request: { op: "apply", actor: "b", command }, expected: ok({ status: "recorded", result }) });
      queue.push({ request: { op: "snapshot" }, expected: ok(json(engine.snapshot())) });
    }
    choose(mode === "vote-abstains" ? "abstain" : "yes");
    assert.equal(engine.state.pending?.chooserSeat, "b");
    reload();
    let ballot = choose(mode === "vote-passes" ? "yes" : "no");
    if (league) {
      assert.equal(engine.state.pending?.chooserSeat, "c");
      assert.match(engine.state.pending?.prompt ?? "", /^League tie-break: Fixture Drazi Ambassador:/);
      reload();
      ballot = choose(mode === "league-passes" ? "yes" : mode === "league-fails" ? "no" : "abstain");
    }
    assert.equal(engine.state.pending?.kind, "action");
    assert.equal(engine.state.instances[vote.id.slice(5)]?.zone, "discard");
    const result = mode === "league-abstains" ? "The League tie vote abstains."
      : mode === "vote-passes" || mode === "league-passes" ? "The measure passes." : "The measure fails.";
    assert.equal(engine.state.events.at(-1)?.summary, result);
    reload();
    const before = json(engine.snapshot());
    const retry = json(engine.apply(ballot.actor, ballot.command));
    assert.deepEqual(retry, ballot.result);
    assert.deepEqual(json(engine.snapshot()), before);
    queue.push({ request: { op: "apply", actor: ballot.actor, command: ballot.command }, expected: ok({ status: "recorded", result: retry }) });
    queue.push({ request: { op: "snapshot" }, expected: ok(before) });
  }
  for (const audience of ["public", "audit"] as const) {
    queue.push({ request: { op: "export-replay", audience }, expected: ok(json(engine.exportReplay(audience))) });
  }
  check(voting || league
    ? `Fixture Measure (${mode}) opens and settles the ${isa ? "ISA" : league ? "League" : "Council"} ballot (reload=${resume})`
    : interleaved ? `Fixture Measure and Fixture Cancel (${mode}) through Ready`
    : `Conflict cancellation (${mode}) through Draw, Ready and the next Action Round`, queue);
}

compareConflictCancellationAndVote("single");
compareConflictCancellationAndVote("multiple");
compareConflictCancellationAndVote("multiple",false);
compareConflictCancellationAndVote("committed");
compareConflictCancellationAndVote("vote-passes");
compareConflictCancellationAndVote("vote-ties");
compareConflictCancellationAndVote("vote-abstains");
compareConflictCancellationAndVote("vote-abstains",false);
compareConflictCancellationAndVote("vote-isa");
compareConflictCancellationAndVote("vote-isa",false);
compareConflictCancellationAndVote("league-passes");
compareConflictCancellationAndVote("league-fails");
compareConflictCancellationAndVote("league-abstains");
compareConflictCancellationAndVote("before-cleanup");
compareConflictCancellationAndVote("after-measure");


function compareDiplomaticPayoff(mode: "placement" | "reveal" | "decline" | "passed" | "auto-one" | "auto-first" | "auto-both" | "auto-reveal" | "toggle-declaration" | "toggle-response" | "league-yes" | "league-no" | "league-reveal") {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    { seatId: "a", factionId: "human", race: "Human", displayName: "A", designations: [] },
    { seatId: "b", factionId: "narn", race: "Narn", displayName: "B", designations: [] },
  ];
  const league = mode.startsWith("league-");
  if (league) roster.push({ seatId: "c", factionId: "non-aligned", race: "Non-Aligned", displayName: "C", designations: [] });
  const decks = roster.map(seat => starterDeck(seat.race, manifest.deckMinimum));
  const filler = decks[0].cards.find(card => card.definitionId === "fixture.event.cancel");
  assert.ok(filler);
  if (filler.count > 1) filler.count--;
  else decks[0].cards = decks[0].cards.filter(card => card !== filler);
  decks[0].cards.push({ definitionId: "owner:368", count: 1 });
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(card => card.definitionId)))].sort((a, b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id, catalog.get(id)]));
  const queue: Exchange[] = [];
  let engine = new Engine("resident-diplomatic-payoff-" + mode, manifest, roster, 83, { catalog });

  const reload = () => {
    const snapshot = json(engine.snapshot());
    engine = load(snapshot);
    queue.push({ request: { op: "load", snapshot, eventCatalog, deckCatalogOrder: ids }, expected: ok(null) });
  };
  const apply = (actor: string, kind: string, args: Record<string, unknown> = {}) => {
    const command: MatchCommand = {
      matchId: engine.state.matchId, commandId: "payoff-" + queue.length,
      expectedVersion: engine.state.version, kind, args,
    };
    const result = json(engine.apply(actor, command));
    assert.equal(result.ok, true, JSON.stringify(result.error));
    queue.push({ request: { op: "apply", actor, command }, expected: ok({ status: "recorded", result }) });
    queue.push({ request: { op: "snapshot" }, expected: ok(json(engine.snapshot())) });
    return { actor, command, result };
  };
  const choose = (optionId: string) => {
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option => option.id === optionId), optionId);
    return apply(pending.chooserSeat, "submitChoice", { decisionId: pending.decisionId, optionIds: [optionId] });
  };
  const card = (owner: string, definition: string) => {
    const instance = Object.values(engine.state.instances).find(item => item.ownerSeat === owner && item.definitionId === definition);
    assert.ok(instance, definition);
    return instance.id;
  };

  reload();
  for (const seat of roster) apply(seat.seatId, "acknowledge");
  for (const [index, seat] of roster.entries()) apply(seat.seatId, "submitDeck", { deck: decks[index] });
  const payoff = card("a", "owner:368");
  const host = card("a", "fixture.human.ambassador");
  apply("a", "selectOpening", { ambassadorId: host, otherIds: [payoff, card("a", "fixture.human.cruiser"), card("a", "fixture.human.diplomat")] });
  apply("b", "selectOpening", { ambassadorId: card("b", "fixture.narn.ambassador"),
    otherIds: [card("b", "fixture.event.vote"), card("b", "fixture.narn.cruiser"), card("b", "fixture.narn.diplomat")] });
  if (league) {
    apply("c", "selectOpening", {
      ambassadorId: card("c", "fixture.na.drazi"), secondaryAmbassadorId: card("c", "fixture.na.vree"),
      otherIds: [card("c", "fixture.conflict.first"), card("c", "fixture.na.cruiser"), card("c", "fixture.event.gain-one")],
    });
    while (engine.state.pending?.kind === "declare") choose("decline");
  }
  if (mode === "league-no") apply("c", "setPreference", { autoDeclineOptional: true });
  if (mode === "auto-first" || mode === "auto-both") apply("a", "setPreference", { autoDeclineOptional: true });
  if (mode === "auto-one" || mode === "auto-both" || mode === "auto-reveal") {
    apply("b", "setPreference", { autoDeclineOptional: true });
  }
  const reveals = mode === "reveal" || mode === "auto-reveal" || mode === "league-reveal";
  reload();
  choose("place:" + payoff);
  reload();
  if (mode !== "placement") {
    if (league) {
      for (let step = 0; engine.state.pending?.chooserSeat !== "b"; step++) {
        assert.ok(step < roster.length);
        choose("pass");
      }
      reload();
    }
    choose("play:" + card("b", "fixture.event.vote"));
    for (let step = 0; engine.state.pending?.kind !== "action"; step++) {
      assert.ok(step < 20, "Finish the declared event and Council response windows");
      reload();
      const pending = engine.state.pending;
      assert.ok(pending);
      if (pending.kind === "vote") {
        const no = mode === "league-no" && pending.resume.league
          || (mode === "decline" || league) && pending.chooserSeat === "b";
        choose(no ? "no" : "yes");
        continue;
      }
      const reveal = reveals && pending.resume.trigger === "duringCouncilVote"
        && (mode !== "auto-reveal" || engine.state.voteRound?.ballot?.index === 1)
        && (mode !== "league-reveal" || engine.state.voteRound?.ballot?.league === true)
        && pending.options.some(option => option.id === "reveal:" + payoff);
      assert.ok(pending.resume.flow === "card-play-negation" || pending.resume.flow === "response");
      const toggle = mode === "toggle-declaration" && pending.resume.flow === "card-play-negation"
        || mode === "toggle-response" && pending.kind === "response" && pending.options.length === 1
          && !engine.state.preferences[pending.chooserSeat]?.autoDeclineOptional;
      if (toggle) {
        apply(pending.chooserSeat, "setPreference", { autoDeclineOptional: true });
        continue;
      }
      const applied = choose(reveal ? "reveal:" + payoff : "decline");
      if (reveal) {
        reload();
        const before = json(engine.snapshot());
        const retry = json(engine.apply(applied.actor, applied.command));
        assert.deepEqual(retry, applied.result);
        assert.deepEqual(engine.snapshot(), before);
        queue.push({ request: { op: "apply", actor: applied.actor, command: applied.command }, expected: ok({ status: "recorded", result: retry }) });
        queue.push({ request: { op: "snapshot" }, expected: ok(before) });
      }
    }
    const summary = reveals ? "A cancels the Babylon 5 vote; its results are not applied."
      : mode === "decline" || mode === "league-no" ? "The measure fails." : "The measure passes.";
    assert.ok(engine.state.events.some(event => event.summary === summary));
    assert.equal(engine.state.voteRound, undefined);
    assert.equal(engine.state.factions.find(seat => seat.seatId === "a")?.powerBonus, reveals ? -1 : 0);
    assert.equal(engine.state.instances[host].rotated, reveals);
  }
  const turn = engine.state.turn;
  for (let step = 0; engine.state.turn === turn; step++) {
    assert.ok(step < 20, "Reach Ready after the contingency action");
    const option = engine.state.pending?.options.find(entry => ["pass", "decline", "none"].includes(entry.id));
    assert.ok(option);
    choose(option.id);
  }
  const placed = engine.state.instances[payoff];
  assert.equal(placed.zone, reveals ? "discard" : "support");
  assert.equal(placed.attachedTo, reveals ? null : host);
  assert.equal(placed.faceDown, !reveals);
  assert.equal(placed.contingencyHostGeneration, engine.state.instances[host].entryGeneration);
  assert.equal(engine.state.instances[host].rotated, false);
  reload();
  for (const audience of ["public", "audit"] as const) {
    queue.push({ request: { op: "export-replay", audience }, expected: ok(json(engine.exportReplay(audience))) });
  }
  check(`Diplomatic Payoff (${mode}) preserves response timing and state across reload`, queue);
}
compareDiplomaticPayoff("placement");
compareDiplomaticPayoff("reveal");
compareDiplomaticPayoff("decline");
compareDiplomaticPayoff("passed");
compareDiplomaticPayoff("auto-one");
compareDiplomaticPayoff("auto-first");
compareDiplomaticPayoff("auto-both");
compareDiplomaticPayoff("auto-reveal");
compareDiplomaticPayoff("toggle-declaration");
compareDiplomaticPayoff("toggle-response");
compareDiplomaticPayoff("league-yes");
compareDiplomaticPayoff("league-no");
compareDiplomaticPayoff("league-reveal");

function compareCentauriFestival(mode: "reveal" | "decline" | "failed-vote" | "three-races" | "multiple-hosts" | "then-war" | "two-votes", resumed = true) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    { seatId: "a", factionId: "centauri", race: "Centauri", displayName: "A", designations: [] },
    { seatId: "b", factionId: "narn", race: "Narn", displayName: "B", designations: [] },
  ];
  if (mode === "three-races") {
    roster.push({ seatId: "c", factionId: "human", race: "Human", displayName: "C", designations: [] });
  }
  const decks = roster.map(seat => starterDeck(seat.race, manifest.deckMinimum));
  const filler = decks[0].cards.find(card => card.definitionId === "fixture.event.gain-one");
  const copies = mode === "two-votes" ? 2 : 1;
  assert.ok(filler && filler.count > copies);
  filler.count -= copies;
  decks[0].cards.push({ definitionId: "owner:218", count: copies });
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(card => card.definitionId)))].sort((a, b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id, catalog.get(id)]));
  let engine = new Engine("resident-centauri-festival-" + mode, manifest, roster, mode === "two-votes" ? 2444 : 83, { catalog });
  const queue: Exchange[] = [];
  const reload = () => {
    if (queue.length && !resumed) return;
    const snapshot = json(engine.snapshot());
    engine = load(snapshot);
    queue.push({ request: { op: "load", snapshot, eventCatalog, deckCatalogOrder: ids }, expected: ok(null) });
  };
  const apply = (actor: string, kind: string, args: Record<string, unknown> = {}) => {
    const command: MatchCommand = {
      matchId: engine.state.matchId, commandId: "festival-" + queue.length,
      expectedVersion: engine.state.version, kind, args,
    };
    const result = json(engine.apply(actor, command));
    assert.equal(result.ok, true, JSON.stringify(result.error));
    queue.push({ request: { op: "apply", actor, command }, expected: ok({ status: "recorded", result }) });
    queue.push({ request: { op: "snapshot" }, expected: ok(json(engine.snapshot())) });
    return { actor, command, result };
  };
  const choose = (optionId: string) => {
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option => option.id === optionId), optionId);
    return apply(pending.chooserSeat, "submitChoice", { decisionId: pending.decisionId, optionIds: [optionId] });
  };
  const card = (owner: string, definition: string) => {
    const instance = Object.values(engine.state.instances).find(item => item.ownerSeat === owner && item.definitionId === definition);
    assert.ok(instance, definition);
    return instance.id;
  };
  reload();
  for (const seat of roster) apply(seat.seatId, "acknowledge");
  for (const [index, seat] of roster.entries()) apply(seat.seatId, "submitDeck", { deck: decks[index] });
  const festival = card("a", "owner:218");
  const host = card("a", "fixture.centauri.ambassador");
  const measure = card("b", "fixture.event.vote");
  apply("a", "selectOpening", { ambassadorId: host,
    otherIds: [festival, card("a", "fixture.centauri.cruiser"),
      card("a", mode === "then-war" ? "fixture.event.war" : "fixture.centauri.diplomat")] });
  apply("b", "selectOpening", { ambassadorId: card("b", "fixture.narn.ambassador"),
    otherIds: [measure, card("b", "fixture.narn.cruiser"), card("b", "fixture.narn.diplomat")] });
  if (mode === "three-races") {
    apply("c", "selectOpening", { ambassadorId: card("c", "fixture.human.ambassador"),
      otherIds: [card("c", "fixture.human.cruiser"), card("c", "fixture.human.diplomat"), card("c", "fixture.event.gain-one")] });
  }
  for (let step = 0; engine.state.pending?.kind !== "action" || engine.state.pending.chooserSeat !== "a"; step++) {
    assert.ok(step < 12, "Reach the Centauri placement action");
    const option = engine.state.pending?.options.find(entry => ["pass", "decline", "none"].includes(entry.id));
    assert.ok(option);
    choose(option.id);
  }
  const diplomat = card("a", "fixture.centauri.diplomat");
  if (mode === "multiple-hosts") {
    reload();
    choose("sponsor:" + diplomat);
    for (let step = 0; engine.state.pending?.kind !== "action" || engine.state.pending.chooserSeat !== "a"; step++) {
      assert.ok(step < 8, "Return to the Centauri action after sponsorship");
      choose(engine.state.pending?.kind === "action" ? "pass" : "decline");
    }
  }
  reload();
  choose("place:" + festival);
  if (mode === "multiple-hosts") {
    assert.equal(engine.state.pending?.kind, "attach-contingency");
    assert.deepEqual(engine.state.pending.options.map(option => option.id), [host, diplomat]);
    reload();
    choose(diplomat);
  }
  assert.equal(engine.state.instances[festival].attachedTo, mode === "multiple-hosts" ? diplomat : host);
  assert.equal(engine.state.instances[festival].faceDown, true);
  const waitForVoter = () => {
    for (let step = 0; engine.state.pending?.chooserSeat !== "b"; step++) {
      assert.ok(step < roster.length);
      choose("pass");
    }
  };
  const settleVote = (measureId: string, festivalId: string, reveal: boolean, anotherFestival?: string) => {
    reload();
    choose("play:" + measureId);
    let offers = 0;
    for (let step = 0; engine.state.pending?.kind !== "action"; step++) {
      assert.ok(step < 24);
      reload();
      const pending = engine.state.pending;
      assert.ok(pending);
      if (pending.kind === "vote") {
        choose(mode === "failed-vote" ? "no" : "yes");
      } else if (pending.options.some(option => option.id === "reveal:" + festivalId)) {
        assert.equal(pending.resume.trigger, "councilVotePassed");
        if (anotherFestival) {
          assert.equal(pending.questionSourceId, undefined);
          assert.ok(pending.options.some(option => option.id === "reveal:" + anotherFestival));
        }
        offers++;
        if (mode === "reveal") {
          const before = json(engine.snapshot());
          const wrongSeat = roster.find(seat => seat.seatId !== pending.chooserSeat);
          assert.ok(wrongSeat);
          const command: MatchCommand = {
            matchId: engine.state.matchId, commandId: "festival-wrong-seat-" + queue.length,
            expectedVersion: engine.state.version, kind: "submitChoice",
            args: { decisionId: pending.decisionId, optionIds: ["reveal:" + festivalId] },
          };
          const result = recordFixtureCommand(queue, engine, wrongSeat.seatId, command);
          assert.equal(result.error?.code, "illegal");
          assert.equal(engine.state.randomState, before.randomState);
          assert.equal(engine.state.version, before.version);
          assert.deepEqual(json(engine.state.pending), before.pending);
          assert.deepEqual(json(engine.state.instances), before.instances);
          assert.deepEqual(engine.state.tensions, before.tensions);
        }
        const operationCount = engine.state.operations.length;
        for (const {seatId: recipient} of roster) {
          queue.push({request:{op:"seat-visibility",recipient},expected:ok(seatVisibility(engine,recipient))});
        }
        const applied = choose(reveal ? "reveal:" + festivalId : "decline");
        if (reveal) {
          assert.equal(engine.state.operations.length, operationCount);
          assert.ok(engine.state.pending?.options.every(option => !option.id.startsWith("reveal:")));
          reload();
          const snapshot = json(engine.snapshot());
          assert.deepEqual(json(engine.apply(applied.actor, applied.command)), applied.result);
          queue.push({ request: { op: "apply", actor: applied.actor, command: applied.command }, expected: ok({ status: "recorded", result: applied.result }) });
          queue.push({ request: { op: "snapshot" }, expected: ok(snapshot) });
        }
      } else {
        choose("decline");
      }
    }
    assert.equal(offers, mode === "failed-vote" ? 0 : 1);
    assert.equal(engine.state.instances[festivalId].zone, reveal ? "discard" : "support");
  };
  const before = {...engine.state.tensions};
  const reveal = mode !== "decline" && mode !== "failed-vote";
  if (mode === "two-votes") {
    const second = engine.state.deckOrder.a[0];
    const secondMeasure = engine.state.deckOrder.b[0];
    assert.equal(engine.state.instances[second].definitionId, "owner:218");
    assert.equal(engine.state.instances[secondMeasure].definitionId, "fixture.event.vote");
    for (let step = 0; engine.state.turn < 2 || engine.state.pending?.kind !== "action" || engine.state.pending.chooserSeat !== "a"; step++) {
      assert.ok(step < 24, "Draw the second Festival and reach the placement action");
      const option = engine.state.pending?.options.find(entry => ["pass", "decline", "none"].includes(entry.id));
      assert.ok(option);
      choose(option.id);
    }
    reload();
    choose("place:" + second);
    waitForVoter();
    settleVote(measure, second, true, festival);
    assert.equal(engine.state.instances[festival].faceDown, true);
    assert.equal(engine.state.tensions["Narn->Centauri"], before["Narn->Centauri"] - 1);
    waitForVoter();
    settleVote(secondMeasure, festival, true);
  } else {
    waitForVoter();
    settleVote(measure, festival, reveal);
  }
  assert.equal(engine.state.instances[host].rotated, mode === "multiple-hosts");
  for (const [key, value] of Object.entries(before)) {
    assert.equal(engine.state.tensions[key], reveal && key.endsWith("->Centauri") ? Math.max(1, value - copies) : value, key);
  }
  if (mode === "then-war") {
    assert.equal(engine.state.pending?.chooserSeat, "a");
    reload();
    choose("play:" + card("a", "fixture.event.war"));
    assert.ok(engine.state.relations.some(relation => relation.kind === "war"));
    const skip = () => {
      const option = engine.state.pending?.options.find(entry => ["pass", "decline", "none", "done"].includes(entry.id));
      assert.ok(option);
      reload();
      choose(option.id);
    };
    for (let step = 0; !engine.state.pending?.options.some(option => option.id === "declare-war"); step++) {
      assert.ok(step < 24, "Reach the next wartime Conflict Round");
      skip();
    }
    assert.equal(engine.state.pending?.chooserSeat, "a");
    reload();
    choose("declare-war");
    if (engine.state.pending?.options.some(option => option.id === "war-seat:b")) choose("war-seat:b");
    for (let step = 0; engine.state.turn < 3; step++) {
      assert.ok(step < 24, "Resolve the war and reach the following Ready");
      skip();
    }
    assert.ok(engine.state.conflicts.some(conflict => conflict.origin === "war" && conflict.status === "resolved"));
    assert.deepEqual(engine.state.changeLog.filter(change => change.kind === "tension").map(change => [change.tensionKey, change.before, change.amount]),
      [["Narn->Centauri", 4, -1], ["Narn->Centauri", 3, 1]]);
  } else if (mode !== "two-votes") {
    const turn = engine.state.turn;
    for (let step = 0; engine.state.turn === turn; step++) {
      assert.ok(step < 24, "Reach Ready after the Council response");
      const option = engine.state.pending?.options.find(entry => ["pass", "decline", "none"].includes(entry.id));
      assert.ok(option);
      choose(option.id);
    }
  }
  reload();
  for (const audience of ["public", "audit"] as const) {
    queue.push({ request: { op: "export-replay", audience }, expected: ok(json(engine.exportReplay(audience))) });
  }
  check(`Centauri Festival (${mode}, ${resumed ? "resumed" : "continuous"}) preserves vote responses and tension history`, queue);
}
for (const mode of ["reveal", "decline", "failed-vote", "three-races", "multiple-hosts", "then-war", "two-votes"] as const) compareCentauriFestival(mode);
compareCentauriFestival("reveal", false);


const ELDER_STATESMAN_CASES = [
  "elder-yes", "elder-failed", "elder-abstain", "elder-own-host", "elder-league",
  "elder-festival", "elder-diplomacy", "elder-committed", "elder-repeat",
] as const;

function compareElderStatesman(mode: typeof ELDER_STATESMAN_CASES[number]) {
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const threeRaces = mode === "elder-league";
  const diplomacy = mode === "elder-diplomacy" || mode === "elder-committed";
  const hidden = mode === "elder-festival";
  const repeated = mode === "elder-repeat";
  const roster=[
   {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
   {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if (threeRaces) roster.push({seatId:"c",factionId:"non-aligned",race:"Non-Aligned",displayName:"C",designations:[]});
  const decks=roster.map(r=>starterDeck(r.race,manifest.deckMinimum));
  const filler=decks[0].cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
  assert.ok(filler);
  if(filler.count>1) filler.count--; else decks[0].cards=decks[0].cards.filter(entry=>entry!==filler);
  decks[0].cards.push({definitionId:"owner:433",count:1});
  if (hidden) {
   assert.ok(filler.count>1);
   filler.count--;
   decks[0].cards.push({definitionId:"owner:218",count:1});
  }

  let engine=new Engine("resident-elder-statesman-"+mode,manifest,roster,83,{catalog});
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(card=>card.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  const queue: Exchange[] = [];
  const save=()=>json(engine.snapshot());
  function open(){
   const snap=save();
   engine=new Engine(snap.matchId,snap.manifest,[],1,{catalog},json(snap));
   queue.push({request:{op:"load",snapshot:snap,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={}){
   const cmd:MatchCommand={matchId:engine.state.matchId,commandId:"elder-"+queue.length,
     expectedVersion:engine.state.version,kind,args};
   const result=engine.apply(actor,cmd);
   assert.equal(result.ok,true,JSON.stringify(result.error));
   queue.push({request:{op:"apply",actor,command:cmd},expected:ok({status:"recorded",result:json(result)})});
   queue.push({request:{op:"snapshot"},expected:ok(save())});
   return [actor,cmd] as const;
  }
  function choose(id:string){
   const p=engine.state.pending;
   assert.ok(p);
   assert.ok(p.options.some(o=>o.id===id),p.prompt+" "+id+" "+p.options.map(o=>o.id));
   return execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[id]});
  }
  function skip(){
   const p=engine.state.pending;
   assert.ok(p);
   const o=p.options.find(o=>["pass","decline","none","sustain:none","done"].includes(o.id));
   assert.ok(o,p.prompt);
   choose(o.id);
  }
  function seek(predicate:()=>boolean,label:string){
   for(let i=0;!predicate();i++){assert.ok(i<28,label);skip();}
  }
  function card(owner:string,id:string){
   const c=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===id);
   assert.ok(c,id);return c.id;
  }
  open();
  for(const r of roster)execute(r.seatId,"acknowledge");
  for(const [index,r] of roster.entries())execute(r.seatId,"submitDeck",{deck:decks[index]});
  const centauri = card("a","fixture.centauri.ambassador");
  const rival = card("b","fixture.narn.ambassador");
  const vote = card("b","fixture.event.vote");
  const elder=card("a","owner:433");
  const festival=hidden?card("a","owner:218"):undefined;
  const conflictCard=card("b","fixture.conflict.diplomacy");
  execute("a","selectOpening",{ambassadorId:centauri,otherIds:[elder,card("a","fixture.centauri.cruiser"),festival??card("a",(mode === "elder-committed" || repeated) ? "fixture.event.vote" : "fixture.centauri.diplomat")]});
  execute("b","selectOpening",{ambassadorId:rival,otherIds:[vote,diplomacy?conflictCard:card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat")]});
  if (threeRaces) execute("c","selectOpening",{
    ambassadorId:card("c","fixture.na.drazi"),
    secondaryAmbassadorId:card("c","fixture.na.vree"),
    otherIds:[card("c","fixture.na.cruiser"),card("c","fixture.conflict.first"),card("c","fixture.event.gain-one")],
  });
  if (diplomacy) {
   seek(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="b","Reach the Diplomacy declaration");
   open();
   choose("declare:"+conflictCard);
  }
  const conflict=engine.state.conflicts.find(c=>c.cardInstanceId===conflictCard);
  seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Begin Council vote");
  open();
  const target=mode==="elder-own-host"?centauri:rival;
  choose("sponsor:"+elder);
  assert.equal(engine.state.pending?.kind,"attach-enhancement");
  open();
  const [hostActor, hostCommand] = choose(target);
  assert.equal(engine.state.instances[elder].attachedTo,target);
  open();
  const attached = save();
  const retry = engine.apply(hostActor, hostCommand);
  assert.equal(retry.ok, true);
  assert.deepEqual(save(), attached);
  queue.push({request:{op:"apply",actor:hostActor,command:hostCommand}, expected:ok({status:"recorded",result:json(retry)})});
  queue.push({request:{op:"snapshot"},expected:ok(attached)});
  if (festival) {
   seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Return to the Festival placement");
   open();
   choose("place:"+festival);
  }
  seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="b","Reach B's vote");
  const join = (ability:number) => {
   assert.ok(conflict);
   seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="b","Reach Diplomacy participation");
   const option=engine.state.pending?.options.find(o=>o.id==="support:"+target+":"+conflict.id);
   assert.ok(option);
   assert.equal(option.participationStrength,ability);
   open();
   choose(option.id);
  };
  if(mode==="elder-committed"){
   join(4);
   seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Reach A's vote after the rival committed");
  }
  const settleVote = (measure: string) => {
    open();
    choose("play:" + measure);
    for(let i=0;engine.state.pending?.kind!=="action";i++){
     assert.ok(i<25);
     open();
     const p=engine.state.pending;
     assert.ok(p);
     if(p.kind==="vote"){
       const ballot=mode==="elder-failed" || (threeRaces && p.chooserSeat==="b") ? "no"
         : mode==="elder-abstain"&&p.chooserSeat==="a" ? "abstain" : "yes";
       choose(ballot);
     }else if (festival && p.options.some(o=>o.id==="reveal:"+festival)) {
       assert.equal(p.resume.trigger,"councilVotePassed");
       assert.equal(engine.state.instances[elder].effectCounters?.councilYes,1);
       choose("reveal:"+festival);
     }else choose("decline");
    }
  };
  settleVote(mode === "elder-committed" ? card("a", "fixture.event.vote") : vote);
  if (repeated) {
    assert.equal(engine.state.instances[elder].effectCounters?.councilYes, 1);
    seek(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a", "Reach the second Council vote");
    settleVote(card("a", "fixture.event.vote"));
  }
  if (threeRaces) assert.ok(engine.state.events.some(event=>event.summary==="The measure passes."));
  if (festival) assert.equal(engine.state.instances[festival].zone,"discard");
  const counters=engine.state.instances[elder].effectCounters;
  assert.equal(counters?.councilYes??0,mode === "elder-failed" || mode === "elder-abstain" ? 0 : repeated ? 2 : 1);
  const host=engine.state.instances[target];
  const printed=catalog.get(host.definitionId);
  assert.ok(printed);
  assert.equal(currentAbility(engine.state,host,printed,"diplomacy",catalog),(printed.printedAbilities.diplomacy??0)+1+(counters?.councilYes??0));
  if (mode==="elder-diplomacy") join(5);
  for (let step=0;engine.state.turn===1;step++) {
   assert.ok(step<25);
   skip();
  }
  if (diplomacy) {
   assert.equal(engine.state.conflicts.find(c=>c.id===conflict?.id)?.support,5);
   open();
   skip();
  }
  open();
  for(const audience of ["public","audit"] as const)queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
  check(`Elder Statesman (${mode}) preserves Council tallies and Diplomacy across reload`, queue);
}

for (const mode of ELDER_STATESMAN_CASES) compareElderStatesman(mode);

const POLITICAL_PULL_CASES = [
  "political-pull-cancel", "political-pull-decline", "political-pull-pass-aftermath",
  "political-pull-lost-conflict", "political-pull-before-tail", "political-pull-after-prefix",
] as const;

function compareUnrestAftermath(resumed: boolean, won: boolean, feastSupporters?: 1 | 2) {
  const feast = feastSupporters !== undefined;
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const decks = roster.map(seat => starterDeck(seat.race, manifest.deckMinimum));
  const filler = decks[0].cards.find(entry => entry.definitionId === "fixture.event.gain-one");
  assert.ok(filler && filler.count > 1);
  filler.count--;
  const printing = feast ? "owner:502" : "owner:1165";
  decks[0].cards.push({definitionId:printing,count:1});
  if (feast) {
    const spare = decks[1].cards.find(entry => entry.definitionId === "fixture.event.gain-one");
    assert.ok(spare && spare.count > 1);
    spare.count--;
    decks[1].cards.push({definitionId:"owner:704",count:1});
  }
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(card => card.definitionId)))].sort((a,b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id,catalog.get(id)]));
  let engine = new Engine("resident-immediate-unrest-aftermath",manifest,roster,83,{catalog});
  const queue: Exchange[] = [];
  function open() {
    const snapshot = json(engine.snapshot());
    engine = new Engine(snapshot.matchId,manifest,[],1,{catalog},json(snapshot));
    queue.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor: string, kind: string, args: Record<string,unknown> = {}, legal = true) {
    const before = json(engine.snapshot());
    const command: MatchCommand = {matchId:before.matchId,commandId:"immediate-unrest-"+queue.length,
      expectedVersion:before.version,kind,args};
    const result = json(engine.apply(actor,command));
    assert.equal(result.ok,legal,JSON.stringify(result));
    const after = json(engine.snapshot());
    if (!legal) assert.deepEqual(after,{...before,receipts:{...before.receipts,[command.commandId]:result}});
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  function choose(id: string, legal = true) {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option => option.id === id),legal,pending.prompt + " " + id);
    execute(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},legal);
  }
  function advance(stop: () => boolean) {
    for (let step = 0; !stop(); step++) {
      const pending = engine.state.pending;
      const option = pending?.options.find(option => ["pass","decline","none","sustain:none","done"].includes(option.id));
      assert.ok(step < 55 && option,pending?.prompt);
      choose(option.id);
    }
  }
  function card(owner: string, definitionId: string) {
    const instance = Object.values(engine.state.instances).find(card => card.ownerSeat === owner && card.definitionId === definitionId);
    assert.ok(instance,definitionId);
    return instance.id;
  }
  function views() {
    for (const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  open();
  for (const seat of roster) execute(seat.seatId,"acknowledge");
  for (const [index,seat] of roster.entries()) execute(seat.seatId,"submitDeck",{deck:decks[index]});
  const source = card("a",printing);
  const ambassador = card("a","fixture.centauri.ambassador");
  const diplomat = card("a","fixture.centauri.diplomat");
  const rival = card("b","fixture.narn.ambassador");
  const conflictCard = card("a","fixture.conflict.diplomacy");
  execute("a","selectOpening",{ambassadorId:ambassador,
    otherIds:[source,conflictCard,diplomat]});
  execute("b","selectOpening",{ambassadorId:rival,
    otherIds:[card("b","fixture.narn.cruiser"),card("b",feast?"owner:704":"fixture.event.vote"),card("b","fixture.narn.diplomat")]});
  const offered = (id: string) => engine.state.pending?.options.some(option => option.id === id) === true;
  if (feast) {
    if (feastSupporters === 2) {
      advance(() => offered("sponsor:"+diplomat));
      choose("sponsor:"+diplomat);
    }
    const opponentEvent = "play:"+card("b","owner:704");
    advance(() => offered(opponentEvent));
    choose(opponentEvent);
    choose(ambassador);
    assert.equal(engine.state.factions[0].unrest,2);
  }
  const conflictTurn = feast ? 2 : 1;
  advance(() => engine.state.turn === conflictTurn && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
  if (resumed) open();
  choose("declare:"+conflictCard);
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === conflictCard);
  assert.ok(conflict);
  if (won) {
    const support = "support:"+ambassador+":"+conflict.id;
    advance(() => engine.state.pending?.options.some(option => option.id === support) === true);
    choose(support);
    if (feastSupporters === 2) {
      const supportWithDiplomat = "support:"+diplomat+":"+conflict.id;
      advance(() => offered(supportWithDiplomat));
      choose(supportWithDiplomat);
    }
  }
  if (won) {
    advance(() => engine.state.pending?.resume.flow === "aftermath" && engine.state.pending.chooserSeat === "a");
    if (resumed) open();
    views();
    choose("aftermath:"+conflictCard,false);
    const top = engine.state.deckOrder.a[0];
    assert.ok(top);
    choose("aftermath:"+source);
    assert.equal(engine.state.instances[source].zone,"discard");
    assert.equal(engine.state.factions[0].unrest,feast ? 1 : 2);
    assert.equal(engine.state.factions[1].unrest,1);
    assert.deepEqual(engine.state.aftermathPlays.at(-1)?.targets,feast ? [] : [ambassador]);
    assert.deepEqual(engine.state.aftermathPlays.at(-1)?.operationIds,[]);
    if (feastSupporters === 2) {
      assert.equal(engine.state.instances[top].zone,"hand");
      assert.equal(engine.state.drawHistory?.at(-1)?.kind,"card-effect");
    } else if (feastSupporters === 1) {
      assert.equal(engine.state.instances[top].zone,"deck");
    }
    if (resumed) open();
    views();
  }
  advance(() => engine.state.turn === conflictTurn + 1);
  assert.equal(engine.state.conflicts.find(entry => entry.id === conflict.id)?.won,won);
  if (!won) assert.equal(engine.state.instances[source].zone,"hand");
  assert.equal(engine.state.factions[0].unrest,won && !feast ? 2 : 1);
  views();
  check(`${feast ? `Feast of Lights with ${feastSupporters} supporters` : "Public Outcry"} after a ${won ? "win" : "loss"} (${resumed ? "resumed" : "continuous"})`,queue);
}

for (const resumed of [false,true]) {
  for (const won of [false,true]) compareUnrestAftermath(resumed,won);
  for (const supporters of [1,2] as const) compareUnrestAftermath(resumed,true,supporters);
}

function comparePoliticalPull(mode: typeof POLITICAL_PULL_CASES[number]) {
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const beforeTail = mode === "political-pull-before-tail";
  const multiple = beforeTail || mode === "political-pull-after-prefix";
  const otherRace = "Human";
  const otherKey = otherRace.toLowerCase();
  const roster=[
   {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
   {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if (multiple) roster.push({seatId:"c",factionId:otherKey,race:otherRace,displayName:"C",designations:[]});
  const decks=roster.map(r=>starterDeck(r.race,manifest.deckMinimum));
  const filler=decks[0].cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
  assert.ok(filler);
  if(filler.count>1) filler.count--; else decks[0].cards=decks[0].cards.filter(entry=>entry!==filler);
  decks[0].cards.push({definitionId:"owner:1109",count:1});

  let engine=new Engine("resident-political-pull",manifest,roster,83,{catalog});
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(card=>card.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  const queue: Exchange[] = [];
  const save=()=>json(engine.snapshot());
  function open(){
   const snap=save();
   engine=new Engine(snap.matchId,snap.manifest,[],1,{catalog},json(snap));
   queue.push({request:{op:"load",snapshot:snap,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={}){
   const cmd:MatchCommand={matchId:engine.state.matchId,commandId:"pull-"+queue.length,
     expectedVersion:engine.state.version,kind,args};
   const result=engine.apply(actor,cmd);
   assert.equal(result.ok,true,JSON.stringify(result.error));
   queue.push({request:{op:"apply",actor,command:cmd},expected:ok({status:"recorded",result:json(result)})});
   queue.push({request:{op:"snapshot"},expected:ok(save())});
   return [actor,cmd] as const;
  }
  function choose(id:string){
   const p=engine.state.pending;
   assert.ok(p);
   assert.ok(p.options.some(o=>o.id===id),p.prompt+" "+id+" "+p.options.map(o=>o.id));
   return execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[id]});
  }
  function skip(){
   const p=engine.state.pending;
   assert.ok(p);
   const o=p.options.find(o=>["pass","decline","none","sustain:none","done"].includes(o.id));
   assert.ok(o,p.prompt);
   choose(o.id);
  }
  function seek(predicate:()=>boolean,label:string){
   for(let i=0;!predicate();i++){assert.ok(i<28,label);skip();}
  }
  function card(owner:string,id:string){
   const c=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===id);
   assert.ok(c,id);return c.id;
  }
  open();
  for(const r of roster)execute(r.seatId,"acknowledge");
  for(const [index,r] of roster.entries())execute(r.seatId,"submitDeck",{deck:decks[index]});
  const centauri = card("a","fixture.centauri.ambassador");
  const rival = card("b","fixture.narn.ambassador");
  const vote = card("b","fixture.event.vote");
  const pull=card("a","owner:1109");
  const conflictCard=card("b","fixture.conflict.diplomacy");
  execute("a","selectOpening",{ambassadorId:centauri,otherIds:[pull,card("a","fixture.centauri.cruiser"),card("a","fixture.centauri.diplomat")]});
  execute("b","selectOpening",{ambassadorId:rival,otherIds:[vote,conflictCard,card("b","fixture.narn.diplomat")]});
  const otherCard = multiple ? card("c", "fixture.conflict.diplomacy") : undefined;
  if (otherCard) {
    execute("c", "selectOpening", {
      ambassadorId:card("c","fixture."+otherKey+".ambassador"),
      otherIds:[otherCard,card("c","fixture."+otherKey+".cruiser"),card("c","fixture.event.gain-one")],
    });
    for (let step = 0; engine.state.phase === "conflict"; step++) {
      assert.ok(step < 10);
      const pending = engine.state.pending;
      assert.ok(pending);
      open();
      choose(pending.chooserSeat === "b" ? "declare:"+conflictCard : pending.chooserSeat === "c" ? "declare:"+otherCard : "decline");
    }
  } else {
    seek(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="b","Reach Narn Diplomacy declaration");
    open();
    choose("declare:"+conflictCard);
  }
  const winningSeat = beforeTail ? "c" : "b";
  const winningAmbassador = beforeTail ? card("c", "fixture.human.ambassador") : rival;
  const winningCard = beforeTail ? otherCard : conflictCard;
  const remainingCard = beforeTail ? conflictCard : otherCard;
  seek(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === winningSeat, "Reach Diplomacy participation");
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === winningCard);
  assert.ok(conflict);
  const retry = ([actor, command]: readonly [string, MatchCommand]) => {
    open();
    const snapshot = save();
    const result = engine.apply(actor, command);
    assert.equal(result.ok, true);
    assert.deepEqual(save(), snapshot);
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result:json(result)})});
    queue.push({request:{op:"snapshot"},expected:ok(snapshot)});
  };
  const cancelVote = mode === "political-pull-cancel" || multiple;
  const won = mode!=="political-pull-lost-conflict";
  const play = won && mode!=="political-pull-pass-aftermath";
  if (won) {
   open();
   choose("support:" + winningAmbassador + ":" + conflict.id);
   seek(()=>Boolean(engine.state.pending?.options.some(o=>o.id==="aftermath:"+pull)),"Reach Political Pull after the rival wins Diplomacy");
   assert.equal(engine.state.pending?.chooserSeat,"a");
   if (otherCard) {
     assert.equal(engine.state.conflicts.find(entry => entry.cardInstanceId === remainingCard)?.status, beforeTail ? "initiated" : "resolved");
   }
   if (mode === "political-pull-pass-aftermath") {
     const pending = save().pending;
     execute("a", "setPreference", { autoDeclineOptional: true });
     assert.deepEqual(save().pending, pending);
   }
   open();
   const applied = choose(play ? "aftermath:" + pull : "pass");
   if (play) retry(applied);
  }
  assert.equal(engine.state.instances[pull].zone,play?"support":"hand");
  seek(()=>engine.state.turn===2 && engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat==="b","Reach the following Council vote");
  open();
  choose("play:"+vote);
  let offered=false;
  for(let i=0;engine.state.pending?.kind!=="action";i++){
   assert.ok(i<25);
   open();
   const p=engine.state.pending;
   assert.ok(p);
   if (p.kind!=="vote") { choose("decline"); continue; }
   const cancel=p.options.some(o=>o.id==="cancel-vote:"+pull);
   assert.equal(cancel,play && p.chooserSeat==="a");
   if (cancel) offered=true;
   const applied = choose(cancel && cancelVote ? "cancel-vote:" + pull : "yes");
   if (cancel && cancelVote) retry(applied);
  }
  assert.equal(offered,play);
  assert.equal(engine.state.conflicts.find(entry=>entry.id===conflict.id)?.won,won);
  assert.equal(engine.state.instances[pull].zone,cancelVote ? "discard" : play ? "support" : "hand");
  assert.ok(engine.state.events.some(e=>e.summary===(cancelVote ? "A cancels the Babylon 5 vote; its results are not applied.":"The measure passes.")));
  const finalTurn = engine.state.turn;
  seek(() => engine.state.turn > finalTurn, "Reach Ready after the Council vote");
  open();
  for(const audience of ["public","audit"] as const)queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
  check(`Political Pull (${mode}) preserves aftermath, ballot, and cleanup through reload`, queue);
}

for (const mode of POLITICAL_PULL_CASES) comparePoliticalPull(mode);

function compareAffirmationOfPeace(shouldPass: boolean, threeRaces = false, resumed = true) {
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster=[
   {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
   {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if (threeRaces) roster.push({seatId:"c",factionId:"human",race:"Human",displayName:"C",designations:[]});
  const decks=roster.map(r=>starterDeck(r.race,manifest.deckMinimum));
  const filler=decks[0].cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
  assert.ok(filler);
  if(filler.count>1) filler.count--; else decks[0].cards=decks[0].cards.filter(entry=>entry!==filler);
  decks[0].cards.push({definitionId:"owner:38",count:1});

  let engine=new Engine("resident-affirmation-of-peace",manifest,roster,83,{catalog});
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(card=>card.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  const queue: Exchange[] = [];
  const save=()=>json(engine.snapshot());
  function open(){
   if(queue.length && !resumed) return;
   const snap=save();
   engine=new Engine(snap.matchId,snap.manifest,[],1,{catalog},json(snap));
   queue.push({request:{op:"load",snapshot:snap,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={}){
   const cmd:MatchCommand={matchId:engine.state.matchId,commandId:"boost-"+queue.length,
     expectedVersion:engine.state.version,kind,args};
   const result=engine.apply(actor,cmd);
   assert.equal(result.ok,true,JSON.stringify(result.error));
   queue.push({request:{op:"apply",actor,command:cmd},expected:ok({status:"recorded",result:json(result)})});
   queue.push({request:{op:"snapshot"},expected:ok(save())});
   return [actor,cmd] as const;
  }
  function choose(id:string){
   const p=engine.state.pending;
   assert.ok(p);
   assert.ok(p.options.some(o=>o.id===id),p.prompt+" "+id+" "+p.options.map(o=>o.id));
   return execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[id]});
  }
  function skip(){
   const p=engine.state.pending;
   assert.ok(p);
   const o=p.options.find(o=>["pass","decline","none","sustain:none","done"].includes(o.id));
   assert.ok(o,p.prompt);
   choose(o.id);
  }
  function seek(predicate:()=>boolean,label:string){
   for(let i=0;!predicate();i++){assert.ok(i<28,label);skip();}
  }
  function card(owner:string,id:string){
   const c=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===id);
   assert.ok(c,id);return c.id;
  }
  open();
  for(const r of roster)execute(r.seatId,"acknowledge");
  for(const [index,r] of roster.entries())execute(r.seatId,"submitDeck",{deck:decks[index]});
  const centauri = card("a","fixture.centauri.ambassador");
  const rival = card("b","fixture.narn.ambassador");
  const vote = card("b","fixture.event.vote");
  const affirmation=card("a","owner:38");
  execute("a","selectOpening",{ambassadorId:centauri,otherIds:[affirmation,card("a","fixture.centauri.cruiser"),card("a","fixture.centauri.diplomat")]});
  execute("b","selectOpening",{ambassadorId:rival,otherIds:[vote,card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat")]});
  if(threeRaces) execute("c","selectOpening",{ambassadorId:card("c","fixture.human.ambassador"),
   otherIds:[card("c","fixture.human.cruiser"),card("c","fixture.human.diplomat"),card("c","fixture.event.gain-one")]});
  seek(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a","Reach the Affirmation declaration");
  const originalTensions={...engine.state.tensions};
  const originalRating=engine.state.factions.find(f=>f.seatId==="a")?.influenceRating;
  assert.ok(originalRating);
  const originalBabylon=engine.state.babylon5Influence;
  open();
  choose("declare:"+affirmation);
  seek(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a","Reach Affirmation support");
  const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===affirmation);
  assert.ok(conflict);
  open();
  choose("support:"+centauri+":"+conflict.id);
  seek(()=>["council-vote-order","vote"].includes(String(engine.state.pending?.resume.flow)),"Reach the Council vote after winning");
  for (const [key,value] of Object.entries(originalTensions)) assert.equal(engine.state.tensions[key],Math.max(1,value-1),key);
  const changes = engine.state.changeLog.filter(change => change.kind === "tension");
  const receipts = engine.state.operations.filter(entry => entry.kind === "directedChange" && entry.conflictId === conflict.id);
  assert.ok(changes.length > 0);
  assert.deepEqual(receipts.map(entry => [entry.ruleEffectId, entry.amount, entry.reversible]),
    changes.map(change => [change.id, change.amount, true]));
  for (const {seatId: recipient} of roster) {
    queue.push({request:{op:"seat-visibility",recipient},expected:ok(seatVisibility(engine,recipient))});
  }
  for(let step=0;engine.state.voteRound;step++){
   assert.ok(step<12);
   open();
   const p=engine.state.pending;
   assert.ok(p);
   if(p.resume.flow==="council-vote-order") choose(p.options.find(o=>o.id==="b")?.id??p.options[0].id);
   else if(p.kind==="vote") {
     const [actor, command]=choose(shouldPass?"yes":"no");
     if(!engine.state.voteRound){
       open();
       const snapshot=save();
       const result=engine.apply(actor,command);
       assert.deepEqual(save(),snapshot);
       queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result:json(result)})});
       queue.push({request:{op:"snapshot"},expected:ok(snapshot)});
     }
   }
   else choose("decline");
  }
  assert.equal(engine.state.factions.find(f=>f.seatId==="a")?.influenceRating,originalRating+(shouldPass?2:0));
  assert.equal(engine.state.babylon5Influence,originalBabylon+(shouldPass?2:0));
  open();
  for(let step=0;engine.state.turn<3;step++){
   assert.ok(step<40,"Advance through Draw and Ready");
   if(engine.state.phase==="ready"){
     for(const seat of roster){execute(seat.seatId,"ready");open();}
   } else {skip();open();}
  }
  assert.equal(engine.state.turn,3);
  for(const audience of ["public","audit"] as const)queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
  check(`Affirmation of Peace ${shouldPass ? "passes" : "fails"} with ${roster.length} seats through turn three (${resumed ? "resumed" : "continuous"})`,queue);
}

compareAffirmationOfPeace(true);
compareAffirmationOfPeace(false);
compareAffirmationOfPeace(true, true);
compareAffirmationOfPeace(true, false, false);

function comparePrintedConflictFamily(mode: "rebuild-accepted" | "rebuild-declined" | "unique-loss" | "asset-win" | "asset-loss" | "asset-declined", copiedText = false) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a", factionId:"centauri", race:"Centauri", displayName:"A", designations:[]},
    {seatId:"b", factionId:"narn", race:"Narn", displayName:"B", designations:[]},
  ];
  const tested = mode.startsWith("asset") ? "owner:543" : "owner:113";
  const definitions = new Map(catalog);
  if (copiedText) {
    const original = definitions.get(tested);
    assert.ok(original);
    const donor = original.behaviorRefsByRuleset[manifest.rulesetId];
    assert.ok(donor);
    const reference = "copied-text:" + JSON.stringify({donor,namedRotation:false});
    definitions.set(tested,{...original,
      behaviorRefsByRuleset:{...original.behaviorRefsByRuleset,[manifest.rulesetId]:reference}});
  }
  const deckLists = roster.map(seat => starterDeck(seat.race, manifest.deckMinimum));
  const filler = deckLists[0].cards.find(entry => entry.definitionId === "fixture.event.gain-one");
  assert.ok(filler && filler.count > 1);
  filler.count--;
  deckLists[0].cards.push({definitionId:tested, count:1});
  const ids = [...new Set(deckLists.flatMap(list => list.cards.map(entry => entry.definitionId)))].sort((a,b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id, definitions.get(id)]));
  const exchanges: Exchange[] = [];
  let engine = new Engine("resident-printed-conflict-family", manifest, roster, 83, {catalog:definitions});
  function reload() {
    const snapshot = json(engine.snapshot());
    engine = loadWithCatalog(snapshot, definitions);
    exchanges.push({request:{op:"load", snapshot, eventCatalog, deckCatalogOrder:ids}, expected:ok(null)});
  }
  function run(actor: string, kind: string, args: Record<string, unknown> = {}, accepted = true) {
    const command: MatchCommand = {
      matchId:engine.state.matchId, commandId:"printed-conflict-" + exchanges.length,
      expectedVersion:engine.state.version, kind, args,
    };
    const before = accepted ? undefined : json(engine.snapshot());
    const result = json(engine.apply(actor, command));
    assert.equal(result.ok, accepted, JSON.stringify(result.error));
    if (before) {
      const after = json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after, before);
    }
    exchanges.push({request:{op:"apply", actor, command}, expected:ok({status:"recorded", result})});
    exchanges.push({request:{op:"snapshot"}, expected:ok(json(engine.snapshot()))});
    return [actor, command, result] as const;
  }
  function card(owner: string, definition: string) {
    const instance = Object.values(engine.state.instances).find(entry => entry.ownerSeat === owner && entry.definitionId === definition);
    assert.ok(instance, definition);
    return instance.id;
  }
  function choose(optionId: string) {
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option => option.id === optionId), optionId);
    return run(pending.chooserSeat, "submitChoice", {decisionId:pending.decisionId, optionIds:[optionId]});
  }
  function skip() {
    const pending = engine.state.pending;
    const option = pending?.options.find(entry => ["pass","decline","none","sustain:none","done"].includes(entry.id));
    assert.ok(option, pending?.prompt);
    choose(option.id);
  }
  reload();
  for (const seat of roster) run(seat.seatId, "acknowledge");
  for (const [index, seat] of roster.entries()) run(seat.seatId, "submitDeck", {deck:deckLists[index]});
  const source = card("a", tested);
  const centauri = card("a", "fixture.centauri.ambassador");
  const narn = card("b", "fixture.narn.ambassador");
  run("a", "selectOpening", {
    ambassadorId:centauri,
    otherIds:[source, card("a","fixture.centauri.cruiser"), card("a","fixture.centauri.diplomat")],
  });
  run("b", "selectOpening", {
    ambassadorId:narn,
    otherIds:[card("b","fixture.event.vote"), card("b","fixture.narn.cruiser"), card("b","fixture.narn.diplomat")],
  });
  reload();
  if (mode === "asset-declined") {
    choose("decline");
    assert.equal(engine.state.instances[source].zone, "hand");
  } else {
    choose("declare:" + source);
    if (mode === "asset-win" || mode === "asset-loss") {
      reload();
      assert.equal(engine.state.pending?.kind, "any-in-play-conflict-target");
      if (copiedText) {
        const pending = engine.state.pending;
        assert.ok(pending);
        for (const {seatId} of roster) {
          exchanges.push({request:{op:"seat-visibility",recipient:seatId}, expected:ok(seatVisibility(engine,seatId))});
        }
        const missingTarget = "any-play-target:" + narn + "-missing";
        assert.ok(!pending.options.some(option => option.id === missingTarget));
        run(pending.chooserSeat, "submitChoice", {decisionId:pending.decisionId, optionIds:[missingTarget]}, false);
      }
      const [actor, command, result] = choose("any-play-target:" + narn);
      assert.equal(engine.state.conflicts[0]?.targetCardId, narn);
      reload();
      const before = json(engine.snapshot());
      assert.deepEqual(json(engine.apply(actor, command)), result);
      assert.deepEqual(json(engine.snapshot()), before);
      exchanges.push({request:{op:"apply", actor, command}, expected:ok({status:"recorded", result})});
      exchanges.push({request:{op:"snapshot"}, expected:ok(before)});
    } else {
      assert.deepEqual(engine.state.usedUnique, [tested]);
      assert.equal(engine.state.operations.filter(operation => operation.kind === "uniqueUse").length, 1);
    }
    if (mode === "asset-win") {
      reload();
      const conflict = engine.state.conflicts[0];
      assert.ok(conflict);
      choose("support:" + centauri + ":" + conflict.id);
    }
    if (mode.startsWith("rebuild-")) {
      reload();
      const conflict = engine.state.conflicts[0];
      assert.ok(conflict);
      choose("support:" + centauri + ":" + conflict.id);
      for (let step = 0; engine.state.pending?.kind !== "babylon4-offer"; step++) {
        assert.ok(step < 12);
        skip();
      }
      for (const seat of roster) {
        reload();
        assert.equal(engine.state.pending?.chooserSeat, seat.seatId);
        assert.equal(engine.state.pending?.kind, "babylon4-offer");
        if (mode === "rebuild-accepted" && seat.seatId === "a") {
          choose("accept");
          reload();
          const remove = engine.state.pending;
          assert.equal(remove?.kind, "babylon4-remove");
          const removed = remove?.options[1]?.id;
          assert.ok(removed);
          choose(removed);
          assert.equal(engine.state.instances[removed].zone, "removed");
          reload();
          assert.equal(engine.state.pending?.kind, "babylon4-add");
          choose("none");
          reload();
          const hand = engine.state.pending;
          assert.equal(hand?.kind, "babylon4-hand");
          assert.ok(hand);
          const newHand = hand.options.slice(0, 5).map(option => option.id);
          run(seat.seatId, "submitChoice", {decisionId:hand.decisionId, optionIds:newHand});
          assert.ok(newHand.every(id => engine.state.instances[id].zone === "hand"));
          assert.ok(engine.state.events.some(event => event.summary === "A finishes the Babylon 4 rebuild and shuffles."));
        } else {
          choose("decline");
        }
      }
      assert.equal(engine.state.phase, "draw");
      assert.equal(engine.state.conflicts[0]?.won, true);
    }
  }
  const nextTurn = mode === "asset-win" ? 3 : 2;
  for (let step = 0; engine.state.turn < nextTurn; step++) {
    assert.ok(step < 32);
    reload();
    skip();
  }
  if (mode === "asset-win") {
    assert.equal(engine.state.conflicts[0]?.won, true);
    assert.equal(engine.state.instances[source].attachedTo, narn);
    assert.equal(engine.state.instances[source].convertedCardType, "enhancement");
  }
  if (mode === "asset-loss" || mode === "unique-loss") assert.equal(engine.state.conflicts[0]?.won, false);
  reload();
  for (const audience of ["public","audit"] as const) {
    exchanges.push({request:{op:"export-replay", audience}, expected:ok(json(engine.exportReplay(audience)))});
  }
  check("Printed conflict family " + mode + (copiedText ? " with copied text" : "") + " through reload and Ready", exchanges);
}

for (const mode of ["rebuild-accepted","rebuild-declined","unique-loss","asset-win","asset-loss","asset-declined"] as const) {
  comparePrintedConflictFamily(mode);
}

comparePrintedConflictFamily("asset-win", true);
comparePrintedConflictFamily("asset-loss", true);

function compareConflictInfluence(mode: "loss" | "below-margin" | "reward" | "sustain-loss" | "sustain-win" | "agenda-intrigue" | "agenda-military" | "generic-diplomacy" | "generic-military" | "war-reward" | "war-floor" | "plain-psi" | "psi-attack" | "babylon-diplomacy" | "babylon-military" | "babylon-intrigue" | "babylon-leadership" | "babylon-loss" | "babylon-reversal" | "undermine-win" | "undermine-loss" | "undermine-discard" | "crusade-win" | "crusade-loss" | "attack-babylon-win" | "attack-babylon-loss" | "attack-babylon-combat" | "attack-babylon-isa" | "medical-database" | "arrogant", resumed = true, markGrant?: "event.add-strife-mark" | "event.mark-strife" | "event.mark-conspiracy") {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const withFleet = mode.startsWith("sustain-");
  const attackBabylon = mode.startsWith("attack-babylon-");
  const attackCombat = mode === "attack-babylon-combat";
  const attackIsa = mode === "attack-babylon-isa";
  const crusade = mode.startsWith("crusade-");
  const undermine = mode.startsWith("undermine-");
  const reversal = mode === "babylon-reversal";
  const leadership = mode === "babylon-leadership";
  const babylon = mode.startsWith("babylon-");
  const psi = mode === "plain-psi" || mode === "psi-attack" || reversal;
  const win = mode !== "loss" && mode !== "sustain-loss" && mode !== "babylon-loss" && mode !== "undermine-loss" && mode !== "crusade-loss" && (!attackBabylon || mode === "attack-babylon-win");
  const gainFixtures = {
    "agenda-intrigue":["fixture.agenda-round.conflict",2],
    "agenda-military":["fixture.agenda-round.military",2],
    "generic-diplomacy":["conflict.dip-win-inf-1",1],
    "generic-military":["conflict.mil-win-inf-1",1],
    "babylon-diplomacy":["conflict.dip-b5-1",1],
    "babylon-military":["conflict.mil-b5-1",1],
    "babylon-intrigue":["conflict.int-b5-1",1],
    "babylon-leadership":["conflict.lead-b5-1",1],
    "babylon-loss":["conflict.dip-b5-1",1],
    "babylon-reversal":["conflict.psi-b5-1",1],
  } as const;
  const fixture = mode in gainFixtures ? gainFixtures[mode as keyof typeof gainFixtures] : undefined;
  const military = attackBabylon || crusade || mode === "agenda-military" || mode === "generic-military" || mode === "babylon-military";
  const withWar = mode === "war-reward" || mode === "war-floor";
  const database = mode === "medical-database";
  const arrogant = mode === "arrogant";
  const earnsReward = win && (mode === "reward" || fixture !== undefined || withWar || psi || undermine || crusade || attackBabylon || database);
  const definitions = new Map(catalog);
  if (markGrant) {
    const definition = definitions.get("fixture.event.strife");
    assert.ok(definition);
    definitions.set(definition.id,{...definition,behaviorRefsByRuleset:{
      ...definition.behaviorRefsByRuleset,[manifest.rulesetId]:markGrant,
    }});
  }
  if (attackBabylon) {
    const cruiser = definitions.get("fixture.centauri.cruiser");
    assert.ok(cruiser);
    definitions.set(cruiser.id,{...cruiser,printedAbilities:{...cruiser.printedAbilities,military:7}});
  }
  if (mode === "undermine-win") {
    // Keep five turns of draws within the resident rules supported by this trace.
    for (const id of ["fixture.event.spend-three","fixture.aftermath.immediate"]) {
      const filler = definitions.get(id);
      assert.ok(filler);
      definitions.set(id,{...filler,primaryType:"event",printedCost:0,
        behaviorRefsByRuleset:{...filler.behaviorRefsByRuleset,[manifest.rulesetId]:"event.gain-one"}});
    }
  }
  if (fixture) {
    const base = definitions.get(reversal ? "fixture.conflict.psi" : "fixture.conflict.diplomacy");
    assert.ok(base);
    const id = "fixture.conflict.influence-probe";
    definitions.set(id,{...base,id,identityKey:id,name:"Influence Probe",
      behaviorRefsByRuleset:{...base.behaviorRefsByRuleset,[manifest.rulesetId]:fixture[0]}});
  }
  const printed = definitions.get(fixture ? "fixture.conflict.influence-probe" : psi ? "fixture.conflict.psi" : attackBabylon ? "owner:105" : database ? "owner:893" : arrogant ? "owner:1297" : crusade ? "owner:297" : undermine ? "owner:1586" : "owner:384");
  const ambassador = definitions.get("fixture.centauri.ambassador");
  assert.ok(printed && ambassador);
  if (arrogant) {
    for (const [id,diplomacy] of [["fixture.centauri.diplomat",34],["fixture.narn.diplomat",2]] as const) {
      const definition = definitions.get(id);
      assert.ok(definition);
      definitions.set(id,{...definition,printedAbilities:{...definition.printedAbilities,diplomacy}});
    }
  }
  if (database) {
    for (const id of [ambassador.id, "fixture.narn.ambassador"]) {
      const definition = definitions.get(id);
      assert.ok(definition);
      definitions.set(id, {...definition, printedAbilities:{...definition.printedAbilities, psi:4}});
    }
  }
  const targetlessMilitary = military
    && getBehavior(printed.behaviorRefsByRuleset[manifest.rulesetId])?.conflict?.targetlessMilitary === true;
  if (mode === "reward" || withWar || mode === "babylon-intrigue" || undermine) definitions.set(ambassador.id, {...ambassador, printedAbilities:{...ambassador.printedAbilities, intrigue:6}});
  if (leadership) definitions.set(ambassador.id,{...ambassador,printedAbilities:{...ambassador.printedAbilities,leadership:7}});
  if (psi) {
    const opponent = definitions.get("fixture.narn.ambassador");
    assert.ok(opponent);
    definitions.set(ambassador.id,{...ambassador,
      identityClass:reversal ? "limited" : ambassador.identityClass,
      printedAbilities:{...ambassador.printedAbilities,psi:5}});
    definitions.set(opponent.id,{...opponent,printedAbilities:{...opponent.printedAbilities,psi:2}});
  }
  if (mode === "war-floor") {
    const drawn = definitions.get("fixture.conflict.first");
    assert.ok(drawn);
    definitions.set(drawn.id,{...drawn,primaryType:"event",printedCost:0,
      behaviorRefsByRuleset:{...drawn.behaviorRefsByRuleset,[manifest.rulesetId]:"event.lose-one"}});
  }
  const decks = roster.map(seat => starterDeck(seat.race,manifest.deckMinimum));
  const filler = decks[0].cards.find(entry => entry.definitionId === "fixture.event.gain-one");
  assert.ok(filler && filler.count > 1);
  filler.count--;
  decks[0].cards.push({definitionId:printed.id,count:1});
  if (database) {
    for (const [index, id] of [[0,"fixture.conflict.psi"], [1,printed.id], [1,"fixture.conflict.first"]] as const) {
      const deck = decks[index];
      if (!deck.cards.some(entry => entry.definitionId === id)) {
        const filler = deck.cards.find(entry => entry.definitionId === "fixture.event.gain-one");
        assert.ok(filler && filler.count > 0);
        filler.count--;
        deck.cards.push({definitionId:id,count:1});
      }
    }
  }
  if ((attackIsa || database || arrogant) && !decks[0].cards.some(entry => entry.definitionId === "fixture.event.isa")) {
    filler.count--;
    decks[0].cards.push({definitionId:"fixture.event.isa",count:1});
  }
  if ((database || arrogant) && !decks[1].cards.some(entry => entry.definitionId === "fixture.event.join-isa")) {
    const filler = decks[1].cards.find(entry => entry.definitionId === "fixture.event.gain-one");
    assert.ok(filler && filler.count > 0);
    filler.count--;
    decks[1].cards.push({definitionId:"fixture.event.join-isa",count:1});
  }
  if (reversal) {
    filler.count--;
    decks[0].cards.push({definitionId:"owner:2",count:1});
  }
  if (withWar) {
    filler.count--;
    decks[0].cards.push({definitionId:"fixture.event.force-war",count:1});
  }
  if (database) for (const deck of decks) deck.cards = deck.cards.filter(entry => entry.count > 0);
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(entry => entry.definitionId)))].sort((a,b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id,definitions.get(id)]));
  let engine = new Engine("resident-conflict-influence-"+mode,manifest,roster,database ? 20 : markGrant ? 86 : 83,{catalog:definitions});
  const exchanges: Exchange[] = [];
  function reload() {
    if (!resumed && exchanges.length > 0) return;
    const snapshot = json(engine.snapshot());
    engine = loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor: string, kind: string, args: Record<string,unknown> = {}, accepted = true) {
    const command: MatchCommand = {matchId:engine.state.matchId,commandId:"conflict-influence-"+exchanges.length,
      expectedVersion:engine.state.version,kind,args};
    const before = accepted ? undefined : json(engine.snapshot());
    const result = json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if (before) {
      const after = json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
  }
  function card(actor: string, definitionId: string) {
    const entry = Object.values(engine.state.instances).find(card => card.ownerSeat === actor && card.definitionId === definitionId);
    assert.ok(entry,definitionId);
    return entry.id;
  }
  function choose(optionId: string, accepted = true) {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option => option.id === optionId), accepted);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[optionId]},accepted);
  }
  function advance(test: () => boolean) {
    for (let step = 0; !test(); step++) {
      const pending = engine.state.pending;
      const war = withWar && engine.state.turn === 2 && pending?.kind === "declare" && pending.chooserSeat === "b"
        ? pending.options.find(option => option.id === "declare-war") : undefined;
      const option = war ?? pending?.options.find(option => ["pass","decline","none","sustain:none","done"].includes(option.id))
        ?? (withWar && pending?.kind === "war-target" ? pending.options[0] : undefined);
      assert.ok(option && step < 32,pending?.prompt);
      choose(option.id);
    }
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))});
      exchanges.push({request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  reload();
  for (const seat of roster) run(seat.seatId,"acknowledge");
  for (const [i,seat] of roster.entries()) run(seat.seatId,"submitDeck",{deck:decks[i]});
  const source = card("a",printed.id);
  const initiator = card("a",ambassador.id);
  const opposingLeader = card("b","fixture.narn.ambassador");
  const fleet = card("b","fixture.narn.cruiser");
  const supportingFleet = card("a","fixture.centauri.cruiser");
  const forceWar = withWar ? card("a","fixture.event.force-war") : undefined;
  run("a","selectOpening",{ambassadorId:initiator,
    otherIds:[source,arrogant ? card("a","fixture.centauri.diplomat") : supportingFleet,forceWar ?? card("a",attackIsa || database || arrogant ? "fixture.event.isa" : reversal ? "owner:2" : "fixture.centauri.diplomat")]});
  run("b","selectOpening",{ambassadorId:opposingLeader,
    otherIds:database
      ? [card("b","fixture.event.join-isa"),card("b",printed.id),fleet]
      : [card("b",arrogant ? "fixture.event.join-isa" : "fixture.event.vote"),fleet,card("b","fixture.narn.diplomat")]});
  if (arrogant) {
    const support = card("a","fixture.centauri.diplomat");
    const oppose = card("b","fixture.narn.diplomat");
    const action = (actor: string) => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === actor;
    advance(() => action("a"));
    choose("play:"+card("a","fixture.event.isa"));
    advance(() => action("b"));
    choose("play:"+card("b","fixture.event.join-isa"));
    advance(() => action("a"));
    choose("sponsor:"+support);
    advance(() => action("b"));
    choose("sponsor:"+oppose);
    advance(() => engine.state.turn === 2 && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
    reload();
    views();
    choose("declare:missing",false);
    choose("declare:"+source);
    advance(() => engine.state.pending?.kind === "action");
    const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === source);
    assert.ok(conflict);
    const ambassadors = [initiator,opposingLeader];
    assert.deepEqual(conflict.cosmicAmbassadors,ambassadors.map(id => ({id,generation:engine.state.instances[id].entryGeneration})));
    for (const id of ambassadors) assert.equal(engine.state.instances[id].rotated,true);
    reload();
    views();
    choose("support:"+(action("a") ? initiator : opposingLeader)+":"+conflict.id,false);
    advance(() => action("a"));
    const supportId = "support:"+support+":"+conflict.id;
    assert.equal(engine.state.pending?.options.find(option => option.id === supportId)?.participationStrength,34);
    choose(supportId);
    advance(() => action("b"));
    const opposeId = "oppose:"+oppose+":"+conflict.id;
    assert.equal(engine.state.pending?.options.find(option => option.id === opposeId)?.participationStrength,2);
    choose(opposeId);
    reload();
    views();
    advance(() => engine.state.phase === "draw");
    const resolved = engine.state.conflicts.find(entry => entry.id === conflict.id);
    assert.deepEqual([resolved?.won,resolved?.support,resolved?.opposition],[true,32,0]);
    reload();
    views();
    for (const readyTurn of [3,4,5]) {
      advance(() => engine.state.turn === readyTurn);
      for (const id of ambassadors) {
        assert.equal(engine.state.instances[id].rotated,readyTurn < 5);
        assert.deepEqual(engine.state.instances[id].readySkips?.map(skip => skip.turn),readyTurn === 3 ? [4] : []);
      }
      reload();
      views();
      if (readyTurn === 4 && markGrant) {
        advance(() => action("a"));
        const event = card("a","fixture.event.strife");
        const option = engine.state.pending?.options.find(option => option.id === "play:"+event);
        assert.ok(option?.targetRefs?.includes(oppose));
        assert.equal(option.influenceCost,0);
        choose("play:"+event);
        reload();
        views();
        choose("missing-character",false);
        const host = engine.state.instances[oppose];
        const mark = markGrant === "event.mark-conspiracy" ? "conspiracy" : "strife";
        const before = host.marks[mark] ?? 0;
        choose(oppose);
        assert.equal(engine.state.instances[oppose].marks[mark],before+1);
        assert.deepEqual(engine.state.eventPlays.find(play => play.sourceInstanceId === event)?.operationIds,[]);
        reload();
        views();
      }
    }
    check(`${markGrant ?? "Secret and Arrogant through Ready skip expiry"} (${resumed ? "resumed" : "continuous"})`,exchanges);
    return;
  }
  if (attackIsa) {
    choose("decline");
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    choose("play:"+card("a","fixture.event.isa"));
    assert.ok(engine.state.isa.members.includes("a"));
    advance(() => engine.state.turn === 2 && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
    reload();
    views();
    choose("declare:"+source,false);
    views();
    check(`Attack Babylon 5 blocked by ISA (${resumed ? "resumed" : "continuous"})`,exchanges);
    return;
  }
  if (withFleet || military) {
    choose("decline");
    const sponsor = military ? "a" : "b";
    const sponsored = military ? supportingFleet : fleet;
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === sponsor);
    choose("sponsor:"+sponsored);
    assert.equal(engine.state.instances[sponsored].zone,"support");
    if (attackCombat) {
      advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
      choose("sponsor:"+fleet);
    }
  }
  if (forceWar) {
    choose("decline");
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    choose("play:"+forceWar);
    const target = engine.state.pending;
    if (target?.kind === "target") {
      assert.equal(target.options.length,1);
      choose(target.options[0].id);
    }
    assert.ok(engine.state.relations.some(relation => relation.kind === "war"));
  }
  const turn = withFleet || military || withWar ? 2 : 1;
  advance(() => engine.state.turn === turn && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
  reload();
  choose("declare:"+source);
  if (targetlessMilitary) {
    assert.notEqual(engine.state.pending?.kind,"war-target");
    reload();
    views();
    choose("war-seat:b",false);
  }
  advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
  reload();
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === source);
  assert.ok(conflict);
  if (database) {
    choose("play:"+card("a","fixture.event.isa"));
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    choose("play:"+card("b","fixture.event.join-isa"));
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    assert.equal(engine.state.isa.members.length, 2);
    reload();
    views();
    choose("support:missing:"+conflict.id, false);
  }
  if (mode === "war-floor") {
    const drawn = Object.values(engine.state.instances).find(card => card.ownerSeat === "a"
      && card.zone === "hand" && card.definitionId === "fixture.conflict.first");
    assert.ok(drawn);
    choose("play:"+drawn.id);
    assert.equal(engine.state.factions[0].influenceRating,3);
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
  }
  if ((babylon && !reversal) || undermine || crusade || attackBabylon) {
    views();
    choose("support:"+(military ? initiator : supportingFleet)+":"+conflict.id,false);
  }
  if (win || withFleet) choose(win ? "support:"+(military ? supportingFleet : initiator)+":"+conflict.id : "pass");
  if (attackCombat) {
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    choose("oppose:"+fleet+":"+conflict.id);
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    reload();
    choose("attack:"+supportingFleet+":"+fleet+":"+conflict.id);
    assert.equal(engine.state.instances[fleet].neutralized,true);
    assert.equal(engine.state.babylon5Influence,3);
    reload();
    views();
  }
  if (psi) {
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    reload();
    views();
    choose("oppose:"+fleet+":"+conflict.id,false);
    if (mode === "psi-attack") {
      choose("attack:"+opposingLeader+":"+initiator+":"+conflict.id);
      advance(() => engine.state.attackContext === null);
      assert.ok(engine.state.instances[initiator].normalDamage > 0);
    } else {
      choose("oppose:"+opposingLeader+":"+conflict.id);
    }
  }
  if (leadership) {
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    reload();
    views();
    choose("attack:"+opposingLeader+":"+initiator+":"+conflict.id);
    advance(() => engine.state.attackContext === null);
    assert.ok(engine.state.instances[initiator].normalDamage > 0);
  }
  if (withFleet) {
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    views();
    choose("lead:"+opposingLeader+":"+fleet);
    assert.equal(engine.state.instances[opposingLeader].leaderOf,fleet);
  }
  if (reversal) {
    const aftermath = "aftermath:"+card("a","owner:2");
    advance(() => engine.state.pending?.options.some(option => option.id === aftermath) === true);
    assert.equal(engine.state.babylon5Influence,5);
    const quote = engine.state.pending?.options.find(option => option.id === aftermath)?.aftermathResolution;
    assert.deepEqual(quote?.effects,[]);
    assert.equal(quote?.fullyModeled,false);
    reload();
    views();
    choose("aftermath:"+source,false);
    choose(aftermath);
    assert.equal(engine.state.instances[initiator].zone,"removed");
    assert.equal(engine.state.babylon5Influence,4);
    reload();
    views();
  }
  advance(() => engine.state.phase === "draw");
  const resolved = engine.state.conflicts.find(entry => entry.id === conflict.id);
  assert.equal(resolved?.won,win);
  assert.equal(resolved?.rewardThresholdMet,earnsReward);
  assert.equal(engine.state.forbidSustainUntilTurn,win && !fixture && !psi && !undermine && !crusade && !attackBabylon && !database ? turn+1 : null);
  const operations = engine.state.operations.filter(op => op.conflictId === conflict.id && op.kind === "gainInfluence");
  const earnsFactionInfluence = earnsReward && !psi && !babylon && !undermine && !crusade && !database;
  assert.equal(operations.length,earnsFactionInfluence ? 1 : 0);
  if (database) {
    const converted = engine.state.instances[source];
    assert.equal(converted.zone, "support");
    assert.equal(converted.convertedCardType, "enhancement");
    assert.deepEqual(converted.convertedSubtypes, ["Global"]);
    assert.equal(converted.uncontrolledGlobal, true);
    assert.equal(converted.enhancedFactionSeat, undefined);
    const changes = engine.state.changeLog.filter(row => row.kind === "tension");
    assert.deepEqual(changes.map(row => [row.tensionKey, row.amount]),
      [["Centauri->Narn", -1], ["Narn->Centauri", -1]]);
    reload();
    views();
  }
  if (babylon) {
    assert.equal(engine.state.babylon5Influence,win && !reversal ? 5 : 4);
    const receipts = engine.state.operations.filter(op => op.conflictId === conflict.id && op.kind === "babylonInfluence");
    assert.equal(receipts.length,win ? 1 : 0);
    if (win) {
      assert.equal(receipts[0].amount,1);
      assert.equal(receipts[0].seatId,"a");
      assert.equal(receipts[0].reversible,true);
      assert.equal(receipts[0].reversed,reversal);
      assert.equal(receipts[0].sourceInstanceId,undefined);
    }
    views();
  }
  if (earnsFactionInfluence) {
    assert.equal(operations[0].amount,fixture?.[1] ?? 1);
    assert.equal(operations[0].sourceInstanceId,source);
    assert.equal(operations[0].effectPhase,"resolution");
  }
  if (withWar) {
    const war = engine.state.conflicts.find(entry => entry.origin === "war" && entry.status === "resolved");
    assert.ok(war);
    const transfer = engine.state.operations.find(op => op.conflictId === war.id && op.kind === "gainInfluence");
    assert.ok(transfer && transfer.seatId === "b" && transfer.amount === 1);
    assert.ok(engine.state.operations.indexOf(operations[0]) < engine.state.operations.indexOf(transfer));
    if (mode === "war-floor") assert.equal(engine.state.factions[0].influenceRating,3);
  }
  if (attackBabylon) {
    assert.equal(resolved?.targetFactionSeat,null);
    assert.equal(resolved?.opposition,attackCombat ? 3 : 4);
    assert.equal(engine.state.instances[source].zone,"discard");
    assert.equal(engine.state.babylon5Influence,win || attackCombat ? 3 : 4);
    const receipts = engine.state.operations.filter(op => op.conflictId === conflict.id);
    assert.deepEqual(receipts.map(op => [op.kind,op.amount]),win
      ? [["babylonInfluence",-1],["gainInfluence",1]]
      : attackCombat ? [["babylonInfluence",-1]] : []);
    views();
  }
  if (crusade) {
    assert.equal(resolved?.targetFactionSeat,targetlessMilitary ? null : "b");
    assert.equal(resolved?.warDefenderSeat,targetlessMilitary ? undefined : "b");
    assert.equal(engine.state.instances[source].zone,win ? "hand" : "discard");
    assert.equal(engine.state.babylon5Influence,win ? 5 : 4);
    const receipts = engine.state.operations.filter(op => op.conflictId === conflict.id && op.kind === "babylonInfluence");
    assert.deepEqual(receipts.map(op => op.amount),win ? [1] : []);
    views();
    if (win) {
      advance(() => engine.state.turn === turn+1 && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
      reload();
      choose("declare:"+source);
      advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
      const repeated = engine.state.conflicts.find(entry => entry.cardInstanceId === source && entry.declaredTurn === turn+1);
      assert.ok(repeated && repeated.id !== conflict.id);
      choose("support:"+supportingFleet+":"+repeated.id);
      advance(() => engine.state.phase === "draw");
      assert.equal(engine.state.instances[source].zone,"hand");
      assert.equal(engine.state.babylon5Influence,6);
      assert.deepEqual(engine.state.operations.filter(op => op.kind === "babylonInfluence")
        .map(op => [op.conflictId,op.amount]),[[conflict.id,1],[repeated.id,1]]);
      reload();
      views();
    }
  }
  if (undermine) {
    assert.equal(engine.state.instances[source].zone,win ? "hand" : "discard");
    assert.equal(engine.state.instances[source].entryGeneration,win ? 1 : 2);
    assert.equal(engine.state.babylon5Influence,win ? 3 : 4);
    const receipts = engine.state.operations.filter(op => op.conflictId === conflict.id && op.kind === "babylonInfluence");
    assert.deepEqual(receipts.map(op => op.amount),win ? [-1] : []);
    views();
    if (mode === "undermine-discard") {
      advance(() => engine.state.pending?.kind === "discard" && engine.state.pending.chooserSeat === "a");
      reload();
      choose("discard:"+source);
      assert.equal(engine.state.instances[source].zone,"discard");
      assert.equal(engine.state.instances[source].discardedFromPlay,false);
      assert.ok(engine.state.discardOrder.a.includes(source));
      reload();
    }
    if (mode === "undermine-win") {
      for (let playedTurn = 2; playedTurn <= 5; playedTurn++) {
        advance(() => engine.state.turn === playedTurn && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
        reload();
        choose("declare:"+source);
        advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
        const repeated = engine.state.conflicts.find(entry => entry.cardInstanceId === source && entry.declaredTurn === playedTurn);
        assert.ok(repeated);
        choose("support:"+initiator+":"+repeated.id);
        advance(() => engine.state.phase === "draw");
        assert.equal(engine.state.instances[source].zone,"hand");
        assert.equal(engine.state.babylon5Influence,Math.max(0,4-playedTurn));
        const reward = engine.state.operations.find(op => op.conflictId === repeated.id && op.kind === "babylonInfluence");
        assert.equal(reward?.amount,playedTurn <= 4 ? -1 : 0);
        reload();
        views();
      }
    }
  }
  reload();
  advance(() => engine.state.turn === (mode === "undermine-win" ? 6 : turn+(mode === "crusade-win" ? 2 : 1)));
  if (withFleet && !win) {
    advance(() => engine.state.pending?.kind === "sustain");
    assert.equal(engine.state.pending?.chooserSeat,"b");
    reload();
    views();
    choose("sustain:"+opposingLeader);
    assert.equal(engine.state.instances[opposingLeader].leaderOf,fleet);
  }
  if (withFleet && win) {
    assert.equal(engine.state.instances[opposingLeader].leaderOf,null);
    reload();
    views();
    choose("sustain:"+opposingLeader,false);
    advance(() => engine.state.turn === turn+2);
    assert.equal(engine.state.forbidSustainUntilTurn,null);
  }
  reload();
  if (crusade || attackBabylon) {
    for (const audience of ["public","audit"] as const)
      exchanges.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
  }
  if (database) {
    const followup = card("a", "fixture.conflict.psi");
    advance(() => engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
    reload();
    choose("declare:"+followup);
    advance(() => engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "b");
    reload();
    views();
    choose("declare:"+card("b",printed.id), false);
    choose("decline");
    const psychic = engine.state.conflicts.find(entry => entry.cardInstanceId === followup);
    assert.ok(psychic);
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
    choose("support:"+initiator+":"+psychic.id);
    advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "b");
    reload();
    views();
    choose("attack:"+opposingLeader+":"+initiator+":"+psychic.id);
    advance(() => engine.state.attackContext === null);
    assert.equal(engine.state.instances[initiator].normalDamage, 3);
    assert.equal(engine.state.instances[opposingLeader].normalDamage, 3);
    reload();
    views();
  }
  check(`Printed conflict influence and sustain ${mode} (${resumed ? "resumed" : "continuous"})`,exchanges);
}
for (const mode of ["loss","below-margin","reward","sustain-loss","sustain-win","agenda-intrigue","agenda-military","generic-diplomacy","generic-military","war-reward","war-floor","plain-psi","psi-attack","babylon-diplomacy","babylon-military","babylon-intrigue","babylon-leadership","babylon-loss","babylon-reversal","undermine-win","undermine-loss","undermine-discard","crusade-win","crusade-loss","attack-babylon-win","attack-babylon-loss","attack-babylon-combat","attack-babylon-isa"] as const) compareConflictInfluence(mode);
for (const mode of ["babylon-diplomacy","babylon-military","babylon-intrigue","babylon-leadership","babylon-loss","babylon-reversal","undermine-win","undermine-loss","undermine-discard","crusade-win","crusade-loss","attack-babylon-win","attack-babylon-loss","attack-babylon-combat","attack-babylon-isa"] as const) compareConflictInfluence(mode,false);
compareConflictInfluence("medical-database", false);
compareConflictInfluence("medical-database", true);
compareConflictInfluence("arrogant", false);
compareConflictInfluence("arrogant", true);
for (const behavior of ["event.add-strife-mark","event.mark-strife","event.mark-conspiracy"] as const) {
  compareConflictInfluence("arrogant",false,behavior);
  compareConflictInfluence("arrogant",true,behavior);
}

function compareReadyAbilitySet(printing:string, ability:"diplomacy"|"intrigue"|"psi", reverse:boolean, singleton = false) {
  const manifest = resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const definitions = new Map(catalog);
  const reversal = "published.not-meant-to-be";
  const decks = roster.map(({seatId,race})=>{
    const deck=starterDeck(race,manifest.deckMinimum);
    const filler=deck.cards.find(card=>card.definitionId==="fixture.event.gain-one");
    assert.ok(filler && filler.count>1);
    filler.count--;
    deck.cards.push({definitionId:seatId==="a"?printing:reversal,count:1});
    const id=`fixture.${race.toLowerCase()}.ambassador`;
    const ambassador=definitions.get(id)!;
    definitions.set(id,{...ambassador,printedAbilities:{...ambassador.printedAbilities,[ability]:singleton ? (seatId==="a"?0:1) : (seatId==="a"?3:4)}});
    return deck;
  });
  const ids = [...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  let engine = new Engine("resident-ready-ability-"+printing+"-"+reverse+"-"+singleton,manifest,roster,83,{catalog:definitions});
  const exchanges: Exchange[] = [];
  function reload() {
    const snapshot=json(engine.snapshot());
    engine=loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true){
    const command:MatchCommand={matchId:engine.state.matchId,commandId:`ready-ability-${exchanges.length}`,
      expectedVersion:engine.state.version,kind,args};
    const before=accepted?undefined:json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const snapshot=json(engine.snapshot());
    if(before){
      const rejected=json(snapshot);
      delete rejected.receipts[command.commandId];
      assert.deepEqual(rejected,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(snapshot)});
  }
  function choose(id:string,accepted=true){
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,JSON.stringify(pending));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  }
  function card(actor:string,definitionId:string){
    const found=Object.values(engine.state.instances).find(c=>c.ownerSeat===actor&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  }
  function views(){
    for(const {seatId} of roster){
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))});
      exchanges.push({request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  reload();
  for(const seat of roster)run(seat.seatId,"acknowledge");
  for(const [i,seat] of roster.entries())run(seat.seatId,"submitDeck",{deck:decks[i]});
  const source=card("a",printing), victim=card("b","fixture.narn.ambassador"), counter=card("b",reversal);
  run("a","selectOpening",{ambassadorId:card("a","fixture.centauri.ambassador"),
    otherIds:[source,card("a","fixture.centauri.cruiser"),card("a","fixture.centauri.diplomat")]});
  run("b","selectOpening",{ambassadorId:victim,
    otherIds:[counter,card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat")]});
  for(let count=0;!engine.state.pending?.options.some(o=>o.id==="play:"+source);count++){
    const id=engine.state.pending?.options.find(o=>["decline","pass"].includes(o.id))?.id;
    assert.ok(id && count<8);
    choose(id);
  }
  reload();
  choose("play:"+source);
  if(!singleton){
    assert.equal(engine.state.pending?.kind,"target");
    reload();
    views();
    choose(card("b","fixture.narn.cruiser"),false);
    choose(victim);
  }
  const receipt=engine.state.operations.find(op=>op.sourceInstanceId===source && op.kind==="continuousAbility");
  assert.ok(receipt);
  assert.equal(receipt.ability,ability);
  assert.equal(receipt.amount,singleton?0:-3);
  assert.equal(engine.state.factions[0].appliedInfluence,1);
  assert.equal(engine.state.instances[victim].continuous.find(mod=>mod.sourceId===source)?.amount,singleton?0:-3);
  reload();
  views();
  if(reverse){
    choose("play:"+counter);
    if(engine.state.pending?.kind==="target"){
      const play=engine.state.eventPlays.find(play=>play.sourceInstanceId===source);
      assert.ok(play);
      choose(play.id);
    }
    assert.equal(engine.state.operations.find(op=>op.id===receipt.id)?.reversed,true);
    assert.equal(engine.state.instances[victim].continuous.length,0);
    assert.equal(engine.state.factions[1].appliedInfluence,1);
  }else{
    for(let i=0;engine.state.turn===1;i++){
      const id=engine.state.pending?.options.find(o=>["pass","decline","none","done","sustain:none"].includes(o.id))?.id;
      assert.ok(id && i<24);
      choose(id);
    }
    assert.equal(engine.state.instances[victim].continuous.length,0);
    assert.equal(engine.state.operations.find(op=>op.id===receipt.id)?.reversed,false);
  }
  reload();
  views();
  check("Ready ability "+printing+(singleton?" with a single legal target":reverse?" with reversal":" through expiry"),exchanges);
}
for(const [printing,ability] of [["owner:363","diplomacy"],["owner:768","intrigue"],["owner:1160","psi"]] as const) {
  compareReadyAbilitySet(printing,ability,true);
  compareReadyAbilitySet(printing,ability,false);
}
compareReadyAbilitySet("owner:1160","psi",false,true);

function compareAlternateParticipation(
  printing: string,
  type: "diplomacy" | "intrigue" | "military",
  ability: "diplomacy" | "intrigue" | "leadership" | "military" | "psi",
  resumed: boolean,
  secondConflict = false,
  reverseGrant: false | "single" | "overlap" = false,
  attackGrant = false,
) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if(reverseGrant==="overlap"){
    roster.push({seatId:"c",factionId:"minbari",race:"Minbari",displayName:"C",designations:[]});
  }
  const definitions = new Map(catalog);
  const conflictDefinition = "fixture.conflict.alternate-participation";
  const base = definitions.get("fixture.conflict.diplomacy")!;
  const behavior = {diplomacy:"conflict.diplomacy",intrigue:"conflict.int-b5-1",military:"conflict.military"}[type];
  assert.ok(behavior);
  definitions.set(conflictDefinition,{...base,id:conflictDefinition,identityKey:conflictDefinition,
    behaviorRefsByRuleset:{...base.behaviorRefsByRuleset,[manifest.rulesetId]:behavior}});
  const ambassador = definitions.get("fixture.centauri.ambassador")!;
  const reversal = "published.not-meant-to-be";
  if(ability!=="military"){
    definitions.set(ambassador.id,{...ambassador,
      printedAbilities:{...ambassador.printedAbilities,[type]:0,[ability]:3}});
  }
  if(attackGrant){
    const defender = definitions.get("fixture.narn.ambassador")!;
    definitions.set(defender.id,{...defender,printedAbilities:{...defender.printedAbilities,psi:1}});
  }
  const decks = roster.map(({seatId,race})=>{
    const deck=starterDeck(race,manifest.deckMinimum);
    const filler=deck.cards.find(card=>card.definitionId==="fixture.event.gain-one");
    assert.ok(filler && filler.count>1);
    filler.count--;
    deck.cards.push({definitionId:seatId==="a"?conflictDefinition:seatId==="b"?printing:reversal,count:1});
    if(seatId==="a" && reverseGrant){
      filler.count--;
      deck.cards.push({definitionId:reverseGrant==="overlap"?printing:reversal,count:1});
    }
    if(seatId==="b" && secondConflict){
      filler.count--;
      deck.cards.push({definitionId:conflictDefinition,count:1});
    }
    return deck;
  });
  const ids = [...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  let engine = new Engine("resident-alternate-participation-"+printing+"-"+resumed+"-"+reverseGrant,manifest,roster,83,{catalog:definitions});
  const exchanges: Exchange[] = [];
  function reload() {
    const snapshot=json(engine.snapshot());
    engine=loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command:MatchCommand={matchId:engine.state.matchId,commandId:"alternate-"+exchanges.length,
      expectedVersion:engine.state.version,kind,args};
    const before=accepted?undefined:json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const snapshot=json(engine.snapshot());
    if(before){
      const rejected=json(snapshot);
      delete rejected.receipts[command.commandId];
      assert.deepEqual(rejected,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(snapshot)});
  }
  function choose(id:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,pending.prompt);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  }
  function card(owner:string,definitionId:string) {
    const found=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  }
  function advanceTo(id:string){
    for(let count=0;!engine.state.pending?.options.some(option=>option.id===id);count++){
      assert.ok(count<6,id);
      const options=engine.state.pending?.options ?? [];
      choose(options.some(option=>option.id==="decline")?"decline":"pass");
    }
  }
  reload();
  for(const {seatId} of roster)run(seatId,"acknowledge");
  for(const [index,{seatId}] of roster.entries())run(seatId,"submitDeck",{deck:decks[index]});
  const event=card("b",printing), declaration=card("a",conflictDefinition);
  const fleet=card("a","fixture.centauri.cruiser");
  run("a","selectOpening",{ambassadorId:card("a","fixture.centauri.ambassador"),
    otherIds:[declaration,fleet,card("a",reverseGrant==="overlap"?printing:reverseGrant?reversal:"fixture.centauri.diplomat")]});
  run("b","selectOpening",{ambassadorId:card("b","fixture.narn.ambassador"),
    otherIds:[event,card("b","fixture.narn.cruiser"),
      card("b",secondConflict?conflictDefinition:"fixture.narn.diplomat")]});
  if(reverseGrant==="overlap"){
    run("c","selectOpening",{ambassadorId:card("c","fixture.minbari.ambassador"),
      otherIds:[card("c",reversal),card("c","fixture.minbari.cruiser"),card("c","fixture.minbari.diplomat")]});
    advanceTo("declare:"+declaration);
  }
  choose("declare:"+declaration);
  if(secondConflict)choose("declare:"+card("b",conflictDefinition));
  const target=engine.state.conflicts.find(c=>c.cardInstanceId===declaration);
  assert.ok(target);
  for(let count=0;!engine.state.pending?.options.some(o=>o.id==="play:"+event);count++){
    assert.ok(count<5);
    const options=engine.state.pending?.options ?? [];
    choose(ability==="military" && options.some(o=>o.id==="sponsor:"+fleet)
      ? "sponsor:"+fleet : options.some(o=>o.id==="decline") ? "decline" : "pass");
  }
  if(resumed)reload();
  assert.equal(engine.state.pending?.options.find(o=>o.id==="play:"+event)?.influenceCost,1);
  choose("play:"+declaration,false);
  choose("play:"+event);
  if(secondConflict){
    const pending = engine.state.pending;
    assert.equal(pending?.kind,"target");
    assert.equal(pending.options.length,2);
    reload();
    choose(declaration,false);
    choose(target.id);
    assert.deepEqual(engine.state.conflicts.find(c=>c.id!==target.id)?.alternateParticipationAbilities,[]);
  }
  const applied=engine.state.conflicts.find(c=>c.id===target.id);
  if(ability==="psi"){
    assert.deepEqual(applied?.alternateOppositionAbilities,["psi"]);
    assert.deepEqual(applied?.halfAlternateOppositionAbilities,["psi"]);
  } else {
    assert.deepEqual(applied?.alternateParticipationAbilities,[ability]);
  }
  const play=engine.state.eventPlays.find(row=>row.sourceInstanceId===event);
  assert.equal(play?.influencePaid,1);
  if(ability==="psi"){
    const [receipt] = engine.state.operations.filter(entry=>play.operationIds.includes(entry.id));
    assert.deepEqual(json(receipt),{id:receipt.id,kind:"oppositionPermission",seatId:"b",amount:1,
      reversible:true,reversed:false,targetConflictId:target.id,ability:"psi",halfOppositionGrant:true,
      oppositionBaseline:false,halfOppositionBaseline:false});
  } else {
    assert.deepEqual(play.operationIds,[]);
  }
  if(resumed)reload();
  if(reverseGrant){
    if(reverseGrant==="overlap"){
      advanceTo("play:"+card("a",printing));
      choose("play:"+card("a",printing));
      assert.equal(engine.state.operations.at(-1)?.oppositionBaseline,false);
      assert.equal(engine.state.operations.at(-1)?.halfOppositionBaseline,false);
      reload();
      advanceTo("play:"+card("c",reversal));
    }
    const reversed = engine.state.eventPlays.at(-1);
    assert.ok(reversed);
    choose("play:"+card(reverseGrant==="overlap"?"c":"a",reversal));
    if(engine.state.pending?.kind==="target"){
      if(resumed)reload();
      choose(reversed.id);
    }
    const restored=engine.state.conflicts.find(row=>row.id===target.id);
    const expected = reverseGrant==="overlap"?["psi"]:[];
    assert.deepEqual(restored?.alternateOppositionAbilities,expected);
    assert.deepEqual(restored?.halfAlternateOppositionAbilities,expected);
    assert.equal(engine.state.operations.find(op=>op.id===play.operationIds[0])?.reversed,reverseGrant==="single");
    assert.equal(engine.state.operations.at(-1)?.reversed,true);
    if(resumed)reload();
    choose("pass");
  } else {
    const participant=ability==="military"?fleet:card("a",ambassador.id);
    const option=(ability==="psi"?"oppose:":"support:")+participant+":"+target.id;
    assert.equal(engine.state.pending?.options.find(entry=>entry.id===option)?.participationStrength,
      ability==="military"?definitions.get("fixture.centauri.cruiser")!.printedAbilities.military:ability==="psi"?1.5:3);
    choose(option);
    const commitment=engine.state.conflicts.find(c=>c.id===target.id)?.commitments.find(entry=>entry.instanceId===participant);
    assert.equal(commitment?.sourceAbility,ability);
    assert.equal(commitment?.asAbility,ability);
    if(ability==="psi")assert.equal(commitment?.halfContribution,true);
    if(resumed)reload();
    if(ability==="psi"){
      if(attackGrant){
        const attacker=card("b","fixture.narn.ambassador");
        choose("attack:"+attacker+":"+participant+":"+target.id);
        assert.equal(engine.state.attackHistory?.at(-1)?.asAbility,"psi");
        assert.equal(engine.state.instances[attacker].normalDamage,2);
        reload();
      }
      for(let count=0;engine.state.phase==="action";count++){
        assert.ok(count<5);
        choose("pass");
      }
      const settled=engine.state.conflicts.find(row=>row.id===target.id);
      assert.equal(settled?.status,"resolved");
      assert.equal(settled.opposition,attackGrant?1:2);
    } else if(printing==="owner:301"){
      const attacker=card("b","fixture.narn.ambassador");
      choose("attack:"+attacker+":"+participant+":"+target.id);
      assert.equal(engine.state.attackHistory?.at(-1)?.asAbility,ability);
    } else {
      choose("pass");
    }
  }
  for(const {seatId} of roster){
    exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
      {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
  }
  check((ability==="psi"?"Alternate opposition ":"Alternate participation ")+printing
    +(resumed?" resumed":" resident")+(reverseGrant?" "+reverseGrant+" reversal":"")
    +(attackGrant?" with attack":""),exchanges);
}
compareAlternateParticipation("owner:1407","diplomacy","leadership",true,true);

for(const [printing,type,ability] of [
  ["owner:11","intrigue","diplomacy"],
  ["owner:301","military","intrigue"],
  ["owner:526","diplomacy","military"],
  ["owner:711","diplomacy","intrigue"],
  ["owner:1272","military","diplomacy"],
  ["owner:1383","intrigue","military"],
  ["owner:1407","diplomacy","leadership"],
] as const){
  compareAlternateParticipation(printing,type,ability,false);
  compareAlternateParticipation(printing,type,ability,true);
}

for(const [printing,type] of [
  ["owner:635","intrigue"],["owner:1158","military"],["owner:1278","diplomacy"],
] as const){
  compareAlternateParticipation(printing,type,"psi",false);
  compareAlternateParticipation(printing,type,"psi",true,false,"single");
}
compareAlternateParticipation("owner:635","intrigue","psi",true,false,"overlap");
compareAlternateParticipation("owner:635","intrigue","psi",true,false,false,true);

function compareForcedFactionApplication(printing: string, mode: "limited" | "self" | "reversal") {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const counter = "published.not-meant-to-be";
  const rivalEvent = mode==="reversal" ? counter : mode==="limited" ? "fixture.event.spend-three" : "fixture.event.gain-one";
  const definitions = new Map(catalog);
  if(mode==="limited"){
    const fixture=definitions.get(rivalEvent)!;
    definitions.set(rivalEvent,{...fixture,printedCost:3,
      behaviorRefsByRuleset:{...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:"event.power-plus-1@cost=3"}});
  }
  const decks = roster.map(({seatId,race})=>{
    const deck = starterDeck(race,manifest.deckMinimum);
    const id = seatId==="a" ? printing : rivalEvent;
    if(!deck.cards.some(entry=>entry.definitionId===id)){
      const filler=deck.cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
      assert.ok(filler && filler.count>1);
      filler.count--;
      deck.cards.push({definitionId:id,count:1});
    }
    return deck;
  });
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  let engine = new Engine("resident-forced-faction-"+printing+"-"+mode,manifest,roster,83,{catalog:definitions});
  const exchanges: Exchange[] = [];
  function reload() {
    const snapshot=json(engine.snapshot());
    engine=loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command:MatchCommand={matchId:engine.state.matchId,commandId:"forced-faction-"+exchanges.length,
      expectedVersion:engine.state.version,kind,args};
    const before=accepted?undefined:json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const snapshot=json(engine.snapshot());
    if(before){
      const rejected=json(snapshot);
      delete rejected.receipts[command.commandId];
      assert.deepEqual(rejected,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(snapshot)});
  }
  function choose(id:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,pending.prompt);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  }
  function card(owner:string,definitionId:string) {
    const found=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  }
  function views() {
    for(const {seatId} of roster){
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function advanceTo(id:string) {
    for(let count=0;!engine.state.pending?.options.some(option=>option.id===id);count++){
      assert.ok(count<6,id);
      const options=engine.state.pending?.options ?? [];
      choose(options.some(option=>option.id==="decline")?"decline":"pass");
    }
  }
  reload();
  for(const {seatId} of roster)run(seatId,"acknowledge");
  for(const [i,{seatId}] of roster.entries())run(seatId,"submitDeck",{deck:decks[i]});
  const a=card("a","fixture.centauri.ambassador"), b=card("b","fixture.narn.ambassador");
  const source=card("a",printing), rival=card("b",rivalEvent), illegal=card("b","fixture.narn.cruiser");
  run("a","selectOpening",{ambassadorId:a,otherIds:[source,card("a","fixture.centauri.cruiser"),card("a","fixture.centauri.diplomat")]});
  run("b","selectOpening",{ambassadorId:b,otherIds:[rival,illegal,card("b","fixture.narn.diplomat")]});
  if(mode==="limited"){
    advanceTo("play:"+rival);
    choose("play:"+rival);
  }
  advanceTo("play:"+source);
  if(mode==="reversal")reload();
  choose("play:"+source);
  const pending=engine.state.pending;
  assert.equal(pending?.kind,"target");
  assert.deepEqual(pending.options.map(option=>option.id),[a,b]);
  views();
  if(mode==="reversal")reload();
  choose(illegal,false);
  const receiver=mode==="self"?"a":"b";
  const seat=()=>engine.state.factions.find(entry=>entry.seatId===receiver)!;
  const before=seat().appliedInfluence;
  const paymentIndex=engine.state.paymentReceipts?.length ?? 0;
  const amount=printing==="owner:766"?(mode==="limited"?1:2):(mode==="reversal"?1:0);
  choose(mode==="self"?a:b);
  const play=engine.state.eventPlays.find(entry=>entry.sourceInstanceId===source);
  assert.equal(play?.influencePaid,1);
  const receipt=engine.state.operations.find(entry=>entry.id===play.operationIds[0]);
  assert.ok(receipt);
  assert.deepEqual(json(receipt),{id:receipt.id,kind:"forcedApplication",seatId:receiver,amount,
    ordinaryApplied:amount,temporaryApplied:0,effectTurn:1,reversible:true,reversed:false});
  assert.equal(seat().appliedInfluence,before+amount+Number(receiver==="a"));
  const payments=engine.state.paymentReceipts?.slice(paymentIndex) ?? [];
  assert.equal(payments.length,amount===0?1:2);
  assert.equal(payments[0].eventSourceId,source);
  if(amount>0){
    assert.equal(payments[1].actor,receiver);
    assert.equal(payments[1].ordinary,amount);
    assert.equal(payments[1].eventSourceId,undefined);
  }
  if(mode==="reversal"){
    reload();
    choose("play:"+rival);
    assert.equal(engine.state.operations.find(entry=>entry.id===receipt.id)?.reversed,true);
    assert.equal(seat().appliedInfluence,before+1);
    assert.equal(seat().continuityApplication?.applied,before+amount+1);
    reload();
    for(let i=0;engine.state.turn===1;i++){
      const next=engine.state.pending?.options.find(option=>["pass","decline","none","done","sustain:none"].includes(option.id));
      assert.ok(next && i<20);
      choose(next.id);
    }
    assert.equal(seat().appliedInfluence,0);
    reload();
  } else {
    choose("pass");
  }
  views();
  check("Forced faction application "+printing+" "+mode,exchanges);
}

for(const printing of ["owner:766","owner:1389"]){
  for(const mode of ["limited","self","reversal"] as const){
    compareForcedFactionApplication(printing,mode);
  }
}

function compareTargetedConflictPolicy(printing: string, mode: "score" | "combat" | "reversal" | "no-attack" | "no-being-attacked") {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const danger=printing==="owner:310";
  const written=printing==="owner:1706";
  const restriction=written || printing==="owner:366";
  const counterplay=mode==="reversal" || restriction;
  const defendingRace=written?"minbari":"narn";
  const defendingAmbassador=written?"owner:348":"fixture.narn.ambassador";
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:danger?["home-faction"]:[]},
    {seatId:"b",factionId:defendingRace,race:written?"Minbari":"Narn",displayName:"B",designations:[]},
  ];
  const sourceAmbassador=danger?"owner:1692":"fixture.human.ambassador";
  const counter="published.not-meant-to-be";
  const declaration="fixture.conflict.policy-test";
  const definitions=new Map(catalog);
  const fixture=definitions.get("fixture.conflict.diplomacy")!;
  definitions.set(declaration,{...fixture,id:declaration,identityKey:declaration,
    behaviorRefsByRuleset:{...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:"conflict.dip-win-inf-1"}});
  if (written) {
    const filler=definitions.get("fixture.aftermath.won");
    const windfall=definitions.get("fixture.event.gain-one");
    assert.ok(filler && windfall);
    definitions.set(filler.id,{...windfall,id:filler.id,identityKey:filler.identityKey,name:filler.name});
  }
  if(mode==="combat"){
    const defending=definitions.get("fixture.narn.ambassador")!;
    definitions.set(defending.id,{...defending,printedAbilities:{...defending.printedAbilities,intrigue:6}});
  }
  const decks=roster.map(({seatId,race})=>{
    const deck=starterDeck(race,manifest.deckMinimum);
    function add(definitionId:string){
      const filler=deck.cards.find(entry=>entry.count>1
        && !["fixture.human.cruiser","fixture.human.diplomat",`fixture.${defendingRace}.cruiser`,`fixture.${defendingRace}.diplomat`].includes(entry.definitionId));
      assert.ok(filler);
      filler.count--;
      deck.cards.push({definitionId,count:1});
    }
    if(seatId==="a"){
      const ambassador=deck.cards.find(entry=>entry.definitionId==="fixture.human.ambassador");
      assert.ok(ambassador);
      ambassador.definitionId=sourceAmbassador;
      add(declaration);
      if(counterplay)add(counter);
    } else {
      if (written) {
        const ambassador = deck.cards.find(entry=>entry.definitionId==="fixture.minbari.ambassador");
        assert.ok(ambassador);
        ambassador.definitionId=defendingAmbassador;
      }
      add(printing);
    }
    return deck;
  });
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  let engine = new Engine("resident-targeted-conflict-policy-"+printing+"-"+mode,manifest,roster,83,{catalog:definitions});
  const exchanges: Exchange[] = [];
  function reload() {
    const snapshot=json(engine.snapshot());
    engine=loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command:MatchCommand={matchId:engine.state.matchId,commandId:"conflict-policy-"+exchanges.length,
      expectedVersion:engine.state.version,kind,args};
    const before=accepted?undefined:json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const snapshot=json(engine.snapshot());
    if(before){
      const rejected=json(snapshot);
      delete rejected.receipts[command.commandId];
      assert.deepEqual(rejected,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(snapshot)});
  }
  function choose(id:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,pending.prompt);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  }
  function card(owner:string,definitionId:string) {
    const found=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  }
  function views() {
    for(const {seatId} of roster){
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function advanceTo(id:string) {
    for(let count=0;!engine.state.pending?.options.some(option=>option.id===id);count++){
      assert.ok(count<36,id);
      const options=engine.state.pending?.options ?? [];
      const next = options.find(option=>["decline","pass","none","done","sustain:none"].includes(option.id));
      assert.ok(next,id);
      choose(next.id);
    }
  }
  reload();
  for(const {seatId} of roster)run(seatId,"acknowledge");
  for(const [i,{seatId}] of roster.entries())run(seatId,"submitDeck",{deck:decks[i]});
  const a=card("a",sourceAmbassador), b=card("b",defendingAmbassador);
  const source=card("b",printing), conflictCard=card("a",declaration);
  run("a","selectOpening",{ambassadorId:a,otherIds:[conflictCard,card("a","fixture.human.cruiser"),
    card("a",counterplay?counter:"fixture.human.diplomat")]});
  run("b","selectOpening",{ambassadorId:b,otherIds:[source,card("b",`fixture.${defendingRace}.cruiser`),card("b",`fixture.${defendingRace}.diplomat`)]});
  if (written) {
    for (let build=0;build<2;build++) {
      advanceTo("build:"+b);
      choose("build:"+b);
      advanceTo("build:"+a);
      choose("build:"+a);
    }
  }
  advanceTo("declare:"+conflictCard);
  choose("declare:"+conflictCard);
  advanceTo("play:"+source);
  assert.equal(engine.state.factions.find(seat=>seat.seatId==="a")?.unrest,danger?2:1);
  const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===conflictCard);
  assert.ok(conflict);
  if(mode!=="score" && (!restriction || mode==="reversal"))reload();
  const offer=engine.state.pending?.options.find(option=>option.id==="play:"+source);
  if (restriction) {
    const cost = written ? 6 : 1;
    assert.equal(offer?.influenceCost,cost);
    choose("play:"+source);
    const play = engine.state.eventPlays.find(entry=>entry.sourceInstanceId===source);
    assert.equal(play?.influencePaid,cost);
    const protectedId = written ? b : a;
    const kinds = written ? ["no-attack","no-being-attacked"] : ["no-being-attacked"];
    const entries = engine.state.instances[protectedId].combatRestrictions;
    assert.deepEqual(entries?.map(row=>row.kind),kinds);
    assert.deepEqual(engine.state.operations.filter(op=>play.operationIds.includes(op.id)).map(op=>[
      op.kind,op.targetInstanceId,op.combatRestrictionId,op.reversed,
    ]),entries?.map(row=>["combatRestriction",protectedId,row.id,false]));
    views();
    reload();
    const committed = written && mode!=="no-attack" ? b : a;
    const attacker = committed===a ? b : a;
    const join = (committed===a?"support:":"oppose:")+committed+":"+conflict.id;
    const attack = "attack:"+attacker+":"+committed+":"+conflict.id;
    if (mode==="reversal") {
      const reverse = "play:"+card("a",counter);
      advanceTo(reverse);
      choose(reverse);
      assert.deepEqual(engine.state.instances[protectedId].combatRestrictions,[]);
      assert.ok(engine.state.operations.filter(op=>play.operationIds.includes(op.id)).every(op=>op.reversed));
      reload();
    }
    advanceTo(join);
    choose(join);
    if (mode==="reversal") {
      advanceTo(attack);
      choose(attack);
      assert.equal(engine.state.attackHistory?.at(-1)?.targetId,committed);
    } else {
      assert.equal(engine.state.pending?.chooserSeat,attacker===a?"a":"b");
      choose(attack,false);
      for (let step=0;engine.state.turn===play.turn;step++) {
        const next = engine.state.pending?.options.find(option=>["decline","pass","none","done","sustain:none"].includes(option.id));
        assert.ok(next && step<20);
        choose(next.id);
      }
      assert.deepEqual(engine.state.instances[protectedId].combatRestrictions,[]);
      reload();
    }
    views();
    check("Targeted conflict policy "+printing+" "+mode,exchanges);
    return;
  }
  assert.equal(offer?.influenceCost,4);
  choose(conflictCard,false);
  choose("play:"+source);
  const play=engine.state.eventPlays.find(entry=>entry.sourceInstanceId===source);
  assert.equal(play?.influencePaid,4);
  const receipt=engine.state.operations.find(entry=>entry.id===play.operationIds[0]);
  assert.ok(receipt?.ruleEffectId);
  assert.deepEqual(json(receipt),{id:receipt.id,ruleEffectId:receipt.ruleEffectId,kind:"conflictPolicy",seatId:"b",amount:1,
    reversible:true,reversed:false});
  assert.deepEqual(engine.state.conflictPolicies,[{id:receipt.ruleEffectId,sourceId:source,kind:danger?"dangerous-game":"insufficient-support",
    startTurn:1,endTurn:1,seatId:"b",conflictId:conflict.id}]);
  views();
  if(mode==="reversal"){
    reload();
    choose("play:"+card("a",counter));
    assert.deepEqual(engine.state.conflictPolicies,[]);
    assert.equal(engine.state.operations.find(op=>op.id===receipt.id)?.reversed,true);
    reload();
  }
  if(danger){
    const oppose="oppose:"+b+":"+conflict.id;
    advanceTo(oppose);
    choose(oppose);
    if(mode==="combat"){
      const attack="attack:"+a+":"+b+":"+conflict.id;
      advanceTo(attack);
      choose(attack);
      assert.equal(engine.state.attackHistory?.at(-1)?.damage,4);
    }
  } else {
    const support="support:"+a+":"+conflict.id;
    advanceTo(support);
    choose(support);
  }
  for(let i=0;engine.state.turn===1;i++){
    const next=engine.state.pending?.options.find(option=>["pass","decline","none","done","sustain:none"].includes(option.id));
    assert.ok(next && i<20);
    choose(next.id);
  }
  const settled=engine.state.conflicts.find(row=>row.id===conflict.id);
  assert.equal(settled?.status,"resolved");
  if(danger){
    assert.equal(settled.opposition,mode==="combat"?1:mode==="reversal"?3:4);
  } else {
    assert.equal(settled.won,true);
    assert.equal(settled.supportingParticipantCount,1);
    assert.equal(engine.state.operations.some(op=>op.kind==="gainInfluence" && op.conflictId===settled.id),mode==="reversal");
  }
  assert.deepEqual(engine.state.conflictPolicies,[]);
  reload();
  views();
  const next=engine.state.pending?.options.find(option=>["pass","decline","none","done","sustain:none"].includes(option.id));
  assert.ok(next);
  choose(next.id);
  check("Targeted conflict policy "+printing+" "+mode,exchanges);
}

compareTargetedConflictPolicy("owner:310","score");
compareTargetedConflictPolicy("owner:310","combat");
compareTargetedConflictPolicy("owner:310","reversal");
compareTargetedConflictPolicy("owner:698","score");
compareTargetedConflictPolicy("owner:698","reversal");
compareTargetedConflictPolicy("owner:366","no-being-attacked");
compareTargetedConflictPolicy("owner:366","reversal");
compareTargetedConflictPolicy("owner:1706","no-attack");
compareTargetedConflictPolicy("owner:1706","no-being-attacked");
compareTargetedConflictPolicy("owner:1706","reversal");

function compareEventTurnRule(printing: string, reverse: boolean, reloadRecovery = false) {
  const recovery = printing === "owner:1716";
  const baseManifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const manifest = recovery ? {...baseManifest,victoryPower:15} : baseManifest;
  const news = printing === "owner:993";
  const traceTransfer = printing === "owner:147" && !reverse;
  const elder = printing === "owner:256" ? "vorlon" : printing === "owner:261" ? "shadow" : undefined;
  const taggedEvent = "fixture.event.gain-one";
  const tribute = "fixture.event.transfer-one";
  const definitions = new Map(catalog);
  const powerSetupCards = ["fixture.event.vote","fixture.event.boost"];
  if (recovery) {
    for (const id of powerSetupCards) {
      const fixture = definitions.get(id);
      assert.ok(fixture);
      definitions.set(id,{...fixture,printedCost:0,behaviorRefsByRuleset:{
        ...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:"event.gain-6",
      }});
    }
  }
  if (elder) {
    for (const [race,amount] of [["human",3],["narn",2]] as const) {
      const id = `fixture.${race}.ambassador`;
      const definition = definitions.get(id);
      assert.ok(definition);
      definitions.set(id,{...definition,printedMarks:{...definition.printedMarks,[elder]:amount}});
    }
    if (!reverse) {
      const definition = definitions.get(taggedEvent);
      assert.ok(definition);
      for (const id of ["fixture.event.strife","fixture.event.spend-three"]) {
        const filler = definitions.get(id);
        assert.ok(filler);
        definitions.set(id,{...definition,id,identityKey:filler.identityKey,name:filler.name});
      }
      definitions.set(taggedEvent,{...definition,behaviorRefsByRuleset:{
        ...definition.behaviorRefsByRuleset,[manifest.rulesetId]:`fixture.event.${elder}-play-tag`,
      }});
    }
  }
  if (traceTransfer) {
    const fixture = definitions.get(tribute);
    assert.ok(fixture);
    // Exercise the TypeScript operation's untargeted, next-faction branch.
    definitions.set(tribute,{...fixture,behaviorRefsByRuleset:{
      ...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:"fixture.event.transfer-to-next-faction",
    }});
  }
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const reversal = "published.not-meant-to-be";
  const decks = roster.map(({seatId,race}) => {
    const deck = starterDeck(race,manifest.deckMinimum);
    const added = seatId === "a" ? printing : reverse ? reversal : traceTransfer ? tribute : undefined;
    if (added) {
      const copies = added === tribute ? 3 : 1;
      const filler = deck.cards.find(entry => entry.count >= copies && entry.count > 1
        && !entry.definitionId.endsWith(".cruiser"));
      assert.ok(filler);
      filler.count -= copies;
      deck.cards = deck.cards.filter(entry=>entry.count>0);
      deck.cards.push({definitionId:added,count:copies});
    }
    if (elder && !reverse && seatId === "a") {
      const tagged = deck.cards.find(entry=>entry.definitionId===taggedEvent);
      assert.ok(tagged);
      const extra = 3-tagged.count;
      const filler = deck.cards.find(entry=>entry.count>=extra
        && ![taggedEvent,printing,"fixture.human.ambassador","fixture.human.cruiser","fixture.conflict.diplomacy"].includes(entry.definitionId));
      assert.ok(filler && filler.count>=extra);
      filler.count -= extra;
      tagged.count += extra;
      deck.cards = deck.cards.filter(entry=>entry.count>0);
    }
    return deck;
  });
  const ids = [...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  const seed = traceTransfer ? 17 : elder && !reverse ? 95 : 83;
  let engine = new Engine(`resident-event-turn-rule-${printing}-${reverse}`,manifest,roster,seed,{catalog:definitions});
  const exchanges: Exchange[] = [];
  let buildingPower = recovery;
  function gameplayCheckpoint() {
    const snapshot = json(engine.snapshot());
    // The TypeScript planning preview is outside the resident gameplay port.
    for (const option of snapshot.pending?.options ?? []) delete option.eventOpportunity;
    return snapshot;
  }
  function reload() {
    engine = loadWithCatalog(json(engine.snapshot()),definitions);
    const snapshot = gameplayCheckpoint();
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command:MatchCommand = {matchId:engine.state.matchId,commandId:"turn-rule-"+exchanges.length,
      expectedVersion:engine.state.version,kind,args};
    const before = accepted ? undefined : json(engine.snapshot());
    const result = json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if (before) {
      const rejected = json(engine.snapshot());
      delete rejected.receipts[command.commandId];
      assert.deepEqual(rejected,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})});
    if (!buildingPower) exchanges.push({request:{op:"snapshot"},expected:ok(gameplayCheckpoint())});
  }
  function choose(id:string,accepted=true) {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,pending.prompt);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  }
  function card(owner:string,definitionId:string) {
    const found = Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function progress() {
    const next = engine.state.pending?.options.find(option=>["pass","decline","none","done","sustain:none"].includes(option.id));
    assert.ok(next,engine.state.pending?.prompt);
    choose(next.id);
  }
  function seek(ready:()=>boolean) {
    for (let steps=0;!ready();steps++) {
      assert.ok(steps<36,JSON.stringify(engine.state.pending));
      progress();
    }
  }
  const offered = (id:string) => engine.state.pending?.options.find(option=>option.id===id);
  reload();
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [i,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[i]});
  const source = card("a",printing);
  const conflict = card("a","fixture.conflict.diplomacy");
  run("a","selectOpening",{ambassadorId:card("a","fixture.human.ambassador"),
    otherIds:[source,conflict,card("a","fixture.human.cruiser")]});
  run("b","selectOpening",{ambassadorId:card("b","fixture.narn.ambassador"),
    otherIds:[card("b",reverse?reversal:traceTransfer?tribute:"fixture.narn.diplomat"),card("b","fixture.narn.cruiser"),card("b","fixture.conflict.diplomacy")]});
  const ambassador = card("a","fixture.human.ambassador");
  if (recovery) {
    const rival=card("b","fixture.narn.ambassador");
    for (let rating=engine.state.factions[0].influenceRating;rating<10;rating++) {
      for (const builder of [ambassador,rival]) {
        const action="build:"+builder;
        seek(()=>Boolean(offered(action)));
        choose(action);
      }
    }
    const setupCard = (seat:string) => Object.values(engine.state.instances).find(c=>
      c.ownerSeat===seat && powerSetupCards.includes(c.definitionId) && c.zone==="hand");
    const ownWindfall=()=>Object.values(engine.state.instances).find(c=>
      c.ownerSeat==="a" && c.definitionId==="fixture.event.gain-one" && c.zone==="hand");
    seek(()=>Boolean(setupCard("a") && setupCard("b") && ownWindfall()));
    let setupTurn=0;
    for (const seat of ["a","b"]) {
      const card=setupCard(seat);
      assert.ok(card);
      const action="play:"+card.id;
      seek(()=>Boolean(offered(action)));
      if (seat==="a") setupTurn=engine.state.turn;
      choose(action);
    }
    assert.equal(engine.state.turn,setupTurn);
    seek(()=>Boolean(offered("play:"+source)));
    buildingPower=false;
    if (reloadRecovery) reload();
    assert.equal(offered("play:"+source)?.influenceCost,15);
    choose("play:"+source);
    assert.equal(engine.state.pending?.kind,"target");
    if (reloadRecovery) reload();
    views();
    choose(source,false);
    choose(ambassador);
    const played=engine.state.eventPlays.find(play=>play.sourceInstanceId===source);
    assert.ok(played);
    assert.equal(played.influencePaid,15);
    assert.equal(played.irrevocableWhileTargetDrakhSeat,"a");
    assert.equal(engine.state.instances[source].zone,"support");
    assert.ok(engine.state.turnRules?.some(rule=>rule.kind==="ignore-player-power"
      && rule.actorSeat==="a" && rule.targetSeat==="a"));
    if (reloadRecovery) reload();
    views();
    const gain=ownWindfall();
    assert.ok(gain);
    seek(()=>Boolean(offered("play:"+gain.id)));
    choose("play:"+gain.id);
    assert.equal(engine.state.turn,played.turn);
    assert.ok(engine.state.factions[0].influenceRating > engine.state.factions[1].influenceRating);
    seek(()=>engine.state.turn > played.turn);
    assert.deepEqual(engine.state.winners,[]);
    assert.equal(engine.state.instances[source].zone,"discard");
    if (reloadRecovery) reload();
    views();
    const recover="recovery:"+source+":recover";
    seek(()=>Boolean(offered(recover)));
    choose("recovery:"+rival+":recover",false);
    const before=json(engine.snapshot());
    choose(recover);
    assert.equal(engine.state.factions[0].influenceRating,before.factions[0].influenceRating-2);
    assert.equal(engine.state.instances[source].zone,"discard");
    assert.equal(engine.state.pending?.resume.trigger,"discardRetrieve");
    if (reloadRecovery) reload();
    views();
    choose(source,false);
    seek(()=>engine.state.instances[source].zone==="hand");
    assert.equal(engine.state.instances[source].entryGeneration,2);
    assert.equal(engine.state.instances[source].faceDown,true);
    assert.notEqual(engine.state.instances[source].secretKey,before.instances[source].secretKey);
    if (reloadRecovery) reload();
    views();
    seek(()=>Boolean(offered("play:"+source)));
    choose("play:"+source);
    if (reloadRecovery) reload();
    choose(rival);
    const plays=engine.state.eventPlays.filter(row=>row.sourceInstanceId===source);
    assert.deepEqual(plays.map(row=>row.sourceEntryGeneration),[1,2]);
    assert.equal(engine.state.instances[source].zone,"support");
    if (reloadRecovery) reload();
    seek(()=>engine.state.status==="finished");
    assert.deepEqual(engine.state.winners,[{seatId:"a",method:"major-margin"},{seatId:"b",method:"standard"}]);
    assert.equal(engine.state.instances[source].entryGeneration,3);
    views();
    check(`Top discard recovery / reload=${reloadRecovery}`,exchanges);
    return;
  }
  if (elder) {
    seek(()=>Boolean(offered("build:"+ambassador)));
    choose("build:"+ambassador);
    if (reverse) {
      const counterAmbassador = card("b","fixture.narn.ambassador");
      seek(()=>Boolean(offered("build:"+counterAmbassador)));
      choose("build:"+counterAmbassador);
    }
  }
  seek(()=>Boolean(offered("play:"+source)));
  if (reverse) reload();
  const cost = elder ? 5 : 1;
  assert.equal(offered("play:"+source)?.influenceCost,cost);
  choose(source,false);
  choose("play:"+source);
  const play = engine.state.eventPlays.find(row=>row.sourceInstanceId===source);
  assert.equal(play?.influencePaid,cost);
  const benefits = engine.state.operations.filter(op=>play.operationIds.includes(op.id));
  let tagged: string | undefined;
  const receipt = benefits.find(op=>op.kind==="turnRule");
  assert.ok(receipt?.ruleEffectId);
  assert.deepEqual(json(receipt),{id:receipt.id,kind:"turnRule",ruleEffectId:receipt.ruleEffectId,seatId:"a",
    amount:1,reversible:true,reversed:false});
  const activeTurn = news ? play.turn+1 : play.turn;
  const row = {id:receipt.ruleEffectId,kind:elder?`ban-own-${elder}-plays`:news?"no-conflicts":"block-transfers",
    sourceId:source,startTurn:activeTurn,endTurn:activeTurn,passedSeats:[],...(elder?{actorSeat:"a"}:{})};
  assert.deepEqual(json(engine.state.turnRules),[row]);
  if (elder) {
    assert.deepEqual(benefits.map(op=>[op.kind,op.seatId,op.amount]),[
      ["forcedRotation","a",1],["turnRule","a",1],["markGrant","a",-2],["markGrant","b",-2],
    ]);
    assert.equal(engine.state.instances[ambassador].rotated,true);
    assert.equal(engine.state.instances[card("b","fixture.narn.ambassador")].rotated,false);
    assert.equal(engine.state.instances[ambassador].purgedPrintedMarks?.[elder],2);
    assert.equal(engine.state.instances[card("b","fixture.narn.ambassador")].purgedPrintedMarks?.[elder],2);
    if (!reverse) {
      tagged = Object.values(engine.state.instances).find(instance=>
        instance.ownerSeat==="a" && instance.definitionId===taggedEvent && instance.zone==="hand")?.id;
      assert.ok(tagged,"The seeded Draw Phase must supply the mark-tagged event.");
    }
  }
  views();
  reload();
  function transfer(instanceId:string, blocked:boolean) {
    const option = "play:"+instanceId;
    seek(()=>Boolean(offered(option)));
    assert.equal(offered(option)?.influenceCost,0);
    const before = engine.state.factions.map(faction=>faction.influenceRating);
    const operationStart = engine.state.operations.length;
    choose(option);
    const played = engine.state.eventPlays.find(row=>row.sourceInstanceId===instanceId);
    assert.equal(played?.influencePaid,0);
    assert.equal(engine.state.instances[instanceId].zone,"discard");
    assert.deepEqual(engine.state.factions.map(faction=>faction.influenceRating),
      blocked ? before : [before[0]+1,before[1]-1]);
    const operations = engine.state.operations.slice(operationStart);
    assert.deepEqual(operations.map(op=>[op.kind,op.seatId,op.amount]),
      blocked ? [] : [["gainInfluence","a",1],["loseInfluence","b",1]]);
    assert.deepEqual(played.operationIds,operations.map(op=>op.id));
  }
  if (traceTransfer) transfer(card("b",tribute),true);
  if (reverse) {
    const counter = "play:"+card("b",reversal);
    seek(()=>Boolean(offered(counter)));
    choose(counter);
    assert.deepEqual(engine.state.turnRules,[]);
    assert.equal(engine.state.operations.find(op=>op.id===receipt.id)?.reversed,true);
    if (elder) {
      assert.equal(engine.state.instances[ambassador].rotated,false);
      for (const [seat,race] of [["a","human"],["b","narn"]]) {
        assert.equal(engine.state.instances[card(seat,`fixture.${race}.ambassador`)].purgedPrintedMarks?.[elder]??0,0);
      }
      assert.ok(engine.state.operations.filter(op=>play.operationIds.includes(op.id)).every(op=>op.reversed));
    }
    reload();
  }
  if (tagged) {
    seek(()=>engine.state.pending?.chooserSeat==="a" || engine.state.turn>play.turn || engine.state.phase!=="action");
    assert.equal(offered("play:"+tagged),undefined);
    if (engine.state.pending?.chooserSeat==="a" && engine.state.phase==="action") {
      choose("play:"+tagged,false);
    }
  }
  seek(()=>engine.state.turn===play.turn+1 && (engine.state.pending?.chooserSeat==="a" && engine.state.phase==="conflict" || engine.state.phase==="action"));
  assert.deepEqual(engine.state.turnRules,news && !reverse?[row]:[]);
  if (news && !reverse) {
    assert.notEqual(engine.state.phase,"conflict");
    assert.equal(engine.state.conflicts.some(c=>c.declaredTurn===2),false);
    choose("declare:"+conflict,false);
    seek(()=>engine.state.turn===3 && Boolean(offered("declare:"+conflict)));
    assert.deepEqual(engine.state.turnRules,[]);
  } else {
    assert.ok(offered("declare:"+conflict));
  }
  reload();
  views();
  choose(traceTransfer || tagged ? "decline" : "declare:"+conflict);
  if (tagged) {
    const option = "play:"+tagged;
    seek(()=>Boolean(offered(option)));
    assert.equal(engine.state.turn,play.turn+1);
    choose(option);
    assert.equal(engine.state.instances[tagged].zone,"discard");
  }
  if (traceTransfer) {
    const nextTribute = Object.values(engine.state.instances).find(instance=>
      instance.ownerSeat==="b" && instance.definitionId===tribute && instance.zone==="hand");
    assert.ok(nextTribute,"The seeded Draw Phase must supply the second Tribute.");
    transfer(nextTribute.id,false);
    reload();
    views();
    progress();
  }
  check(`Event turn rule ${printing} ${reverse?"reversed":"live"}`,exchanges);
}

for (const printing of ["owner:147","owner:993","owner:256","owner:261"]) {
  compareEventTurnRule(printing,false);
  compareEventTurnRule(printing,true);
}
for (const reload of [false,true]) compareEventTurnRule("owner:1716",false,reload);

function compareFactionAllowances(testPrinting:string, resumed:boolean) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const isa = testPrinting === "owner:279";
  const brakir = testPrinting === "owner:163";
  const direct = brakir || testPrinting === "fixture.services.finite-event";
  const printing = direct ? "fixture.event.gain-one" : testPrinting;
  const reversal = "published.not-meant-to-be";
  const definitions = new Map(catalog);
  if (direct) {
    const fixture = definitions.get("fixture.event.gain-one");
    assert.ok(fixture);
    definitions.set(printing,{...fixture,name:"Fixture Finite Allowance",
      behaviorRefsByRuleset:{...fixture.behaviorRefsByRuleset,[manifest.rulesetId]:"fixture.services.finite-event"}});
  }
  if (brakir) {
    const fleet = definitions.get("fixture.human.cruiser");
    assert.ok(fleet);
    definitions.set(fleet.id,{...fleet,printedCost:4});
  }
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if (isa) roster.push({seatId:"c",factionId:"minbari",race:"Minbari",displayName:"C",designations:[]});
  for (const race of isa || direct ? [] : ["human","narn"]) {
    const id = "fixture."+race+".ambassador";
    const definition = definitions.get(id);
    assert.ok(definition);
    definitions.set(id,{...definition,printedMarks:{...definition.printedMarks,vorlon:1}});
  }
  let engine = new Engine("allowance-once-per-turn",manifest,roster,brakir ? 86 : isa ? 20 : 15,{catalog:definitions});
  let next = 1;
  const exchanges: Exchange[] = [];
  const decks = new Map<string,ReturnType<typeof starterDeck>>();
  function checkpoint() {
    const snapshot = json(engine.snapshot());
    for (const option of snapshot.pending?.options ?? []) delete option.eventOpportunity;
    return snapshot;
  }
  function reload() {
    const ids = [...new Set([...decks.values()].flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
    const eventCatalog = Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
    exchanges.push({request:{op:"load",snapshot:checkpoint(),eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
    engine = loadWithCatalog(json(engine.snapshot()),definitions);
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command: MatchCommand = {matchId:engine.state.matchId,commandId:"allowance-"+next++,
      expectedVersion:engine.state.version,kind,args};
    const before = JSON.parse(JSON.stringify(engine.snapshot()));
    const result=json(engine.apply(actor,command));
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(checkpoint())});
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if (!accepted) {
      const after = JSON.parse(JSON.stringify(engine.snapshot()));
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  }
  function choose(answer:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===answer),accepted,
      JSON.stringify({answer,placement:pending.prompt,options:pending.options.map(option=>option.id)}));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[answer]},accepted);
  }
  function seek(predicate:()=>boolean) {
    for (let i=0;!predicate();i++) {
      const p=engine.state.pending;
      const option=p?.options.find(option=>["pass","decline","none","done","sustain:none","free"].includes(option.id));
      assert.ok(i<60 && option,JSON.stringify(p));
      choose(option.id);
    }
  }
  const offered = (id:string) => engine.state.pending?.options.find(option=>option.id===id);
  const card = (owner:string,definitionId:string) => {
    const found = Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  };

  const founder = "fixture.event.isa";
  const joiner = "fixture.event.join-isa";
  const openingEvent = (seat:string) => isa ? seat === "a" ? founder : seat === "b" ? joiner
    : "fixture.event.gain-one" : direct && seat === "b" ? "fixture.event.gain-one" : printing;
  for (const {seatId,race} of roster) {
    const deck = starterDeck(race,manifest.deckMinimum);
    const extra = brakir && seatId === "a" ? [testPrinting] : direct ? [] : isa ? seatId === "a" ? [printing] : [] : seatId === "a" ? [printing] : [printing,reversal];
    if (extra.length) {
      const filler = deck.cards.find(entry => entry.count >= Math.max(2,extra.length) && !entry.definitionId.endsWith(".cruiser"));
      assert.ok(filler);
      filler.count -= extra.length;
      deck.cards = deck.cards.filter(entry=>entry.count>0);
      deck.cards.push(...extra.map(definitionId=>({definitionId,count:1})));
    }
    decks.set(seatId,deck);
  }
  reload();
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [seatId,deck] of decks) run(seatId,"submitDeck",{deck});
  for (const {seatId,race} of roster) {
    const prefix="fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),
      otherIds:[card(seatId,openingEvent(seatId)),card(seatId,prefix+".cruiser"),card(seatId,"fixture.conflict.diplomacy")]});
  }
  if (isa) {
    for (const [seat,definition] of [["a",founder],["b",joiner]]) {
      const option = "play:"+card(seat,definition);
      seek(()=>Boolean(offered(option)));
      choose(option);
    }
    assert.deepEqual(engine.state.isa.members,["a","b"]);
    const action = "play:"+card("a",printing);
    seek(()=>Boolean(offered(action)));
    const turn = engine.state.turn;
    if (resumed) reload();
    assert.equal(offered(action)?.influenceCost,2);
    choose(action);
    const play = engine.state.eventPlays.at(-1);
    assert.equal(play?.influencePaid,2);
    assert.deepEqual(engine.state.operations.filter(op=>play?.operationIds.includes(op.id))
      .map(op=>[op.kind,op.seatId,op.amount]),[["scheduledInfluence","a",4],["scheduledInfluence","b",4]]);
    if (resumed) reload();
    views();
    seek(()=>engine.state.turn===turn+1 && engine.state.pending?.kind==="action");
    assert.deepEqual(engine.state.factions.map(seat=>seat.temporaryInfluence),[4,4,0]);
    if (resumed) reload();
    views();
    seek(()=>engine.state.turn===turn+2);
    assert.deepEqual(engine.state.factions.map(seat=>seat.temporaryInfluence),[0,0,0]);
    check(`Cooperative Measure / reload=${resumed}`,exchanges);
    return;
  }
  if (brakir) {
    const builder = "build:"+card("a","fixture.human.ambassador");
    const location = card("a",testPrinting);
    while (engine.state.factions[0].influenceRating < 6) {
      seek(()=>Boolean(offered(builder)));
      choose(builder);
    }
    function sponsor(id:string) {
      const option = "sponsor:"+id;
      seek(()=>Boolean(offered(option)));
      choose(option);
      if (engine.state.pending?.kind==="sponsor") choose("faction");
    }
    sponsor(location);
    assert.equal(engine.state.instances[location].zone,"support");
    const event = "play:"+card("a",printing);
    seek(()=>Boolean(offered(event)));
    const turn = engine.state.turn;
    choose(event);
    if (resumed) reload();
    seek(()=>engine.state.turn===turn+1 && engine.state.pending?.kind==="action");
    const row = () => engine.state.factions[0].scheduledInfluence?.[0];
    assert.equal(row()?.amount,5);
    assert.equal(row()?.endTurn,turn+2);
    assert.equal(row()?.remaining,5);
    if (resumed) reload();
    views();
    sponsor(card("a","fixture.human.cruiser"));
    assert.equal(engine.state.turn,turn+1);
    seek(()=>engine.state.pending?.kind==="buy" && engine.state.pending.chooserSeat==="a");
    choose("buy");
    const payment=engine.state.paymentReceipts?.at(-1);
    assert.equal(payment?.temporary,1);
    if (resumed) reload();
    seek(()=>engine.state.turn===turn+2 && engine.state.pending?.kind==="action");
    assert.equal(row()?.remaining,5);
    assert.equal(engine.state.factions[0].temporaryInfluence,5);
    const initiative=engine.state.events.findLast(event=>event.data?.initiative?.turn===turn+2)?.data?.initiative;
    assert.equal(initiative?.ranked.find(entry=>entry.seatId==="a")?.rating,11);
    if (resumed) reload();
    views();
    seek(()=>engine.state.turn===turn+2 && engine.state.pending?.kind==="action"
      && engine.state.pending.chooserSeat==="a");
    choose(event,false);
    seek(()=>engine.state.turn===turn+3);
    assert.equal(row(),undefined);
    assert.equal(engine.state.factions[0].temporaryInfluence,0);
    views();
    check(`Brakir allowance extension / reload=${resumed}`,exchanges);
    return;
  }
  if (direct) {
    const play = "play:"+card("a",printing);
    seek(()=>Boolean(offered(play)));
    const turn = engine.state.turn;
    choose(play);
    const builder = "build:"+card("b","fixture.narn.ambassador");
    seek(()=>Boolean(offered(builder)));
    choose(builder);
    assert.equal(engine.state.turn,turn);
    const ratings = engine.state.factions.map(seat=>seat.influenceRating);
    assert.ok(ratings[0]<ratings[1] && ratings[0]+5>ratings[1]);
    assert.deepEqual(engine.state.factions[0].scheduledInfluence,[{
      id:engine.state.operations.find(op=>op.kind==="scheduledInfluence")?.ruleEffectId,
      turn:turn+1,amount:5,
    }]);
    views();
    if (resumed) reload();
    seek(()=>engine.state.turn===turn+1 && engine.state.pending?.kind==="action");
    assert.deepEqual(engine.state.initiative,["b","a"]);
    assert.deepEqual(engine.state.factions.map(seat=>seat.influenceRating),ratings);
    assert.equal(engine.state.factions[0].temporaryInfluence,5);
    if (resumed) reload();
    views();
    seek(()=>engine.state.turn===turn+1 && engine.state.pending?.kind==="action"
      && engine.state.pending.chooserSeat==="a");
    choose(play,false);
    seek(()=>engine.state.turn===turn+2);
    assert.deepEqual(engine.state.initiative,["a","b"]);
    assert.equal(engine.state.factions[0].temporaryInfluence,0);
    views();
    check(`Initiative-counting allowance / reload=${resumed}`,exchanges);
    return;
  }
  const first = "play:"+card("a",printing);
  const second = "play:"+card("b",printing);
  const counter = "play:"+card("b",reversal);
  seek(()=>Boolean(offered(first)) && engine.state.instances[counter.slice(5)].zone==="hand");
  assert.ok(!engine.state.eventPlays.length);
  choose(first);
  views();
  if (resumed) reload();
  const played=engine.state.eventPlays[0];
  assert.equal(played.influencePaid,1);
  const scheduled = engine.state.factions.map(seat=>seat.scheduledInfluence);
  assert.deepEqual(scheduled.map(rows=>rows?.map(row=>[row.turn,row.amount,row.countsForInitiative])),[[[played.turn+1,3,false]],[[played.turn+1,3,false]]]);
  seek(()=>Boolean(offered(counter)));
  choose(second,false);
  choose(counter);
  assert.equal(engine.state.eventPlays[0].reversed,true);
  assert.deepEqual(engine.state.factions.map(seat=>seat.scheduledInfluence),[[],[]]);
  if (resumed) reload();
  views();
  const ambassador = card("a","fixture.human.ambassador");
  assert.equal(engine.state.turn,played.turn);
  assert.equal(engine.state.pending?.chooserSeat,"a");
  choose("build:"+ambassador);
  assert.equal(engine.state.turn,played.turn);
  assert.equal(engine.state.pending?.chooserSeat,"b");
  choose(second,false);
  seek(()=>engine.state.turn===played.turn+1 && Boolean(offered(second)));
  choose(second);
  if (resumed) reload();
  assert.equal(engine.state.eventPlays.at(-1)?.playerSeat,"b");
  assert.deepEqual(engine.state.factions.map(seat=>seat.scheduledInfluence?.map(row=>[row.turn,row.amount])),[[[played.turn+2,3]],[[played.turn+2,3]]]);
  seek(()=>engine.state.turn===played.turn+2 && engine.state.pending?.kind==="action");
  assert.deepEqual(engine.state.factions.map(seat=>seat.temporaryInfluence),[3,3]);
  views();
  if (resumed) reload();
  const sponsor = "sponsor:"+card("a","fixture.human.cruiser");
  seek(()=>Boolean(offered(sponsor)));
  assert.equal(engine.state.turn,played.turn+2);
  choose(sponsor);
  if (engine.state.pending?.kind==="sponsor") {
    const sponsorOption=engine.state.pending.options.find(option=>option.id==="faction");
    assert.ok(sponsorOption);
    choose(sponsorOption.id);
  }
  seek(()=>engine.state.pending?.kind==="buy" && engine.state.pending.chooserSeat==="a");
  const ordinary = engine.state.factions[0].influenceRating-engine.state.factions[0].appliedInfluence;
  assert.ok(ordinary<3);
  choose("buy");
  const payment = engine.state.paymentReceipts?.at(-1);
  assert.equal(payment?.actor,"a");
  assert.equal(payment?.ordinary,ordinary);
  assert.equal(payment?.temporary,3-ordinary);
  if (resumed) reload();
  seek(()=>engine.state.turn===played.turn+3);
  assert.deepEqual(engine.state.factions.map(seat=>seat.temporaryInfluence),[0,0]);
  views();
  check(`A Moment of Beauty / reload=${resumed}`,exchanges);
}
for (const printing of ["owner:14","owner:279","fixture.services.finite-event","owner:163"]) {
  for (const resumed of [false,true]) compareFactionAllowances(printing,resumed);
}

function compareEmptyEvent(behavior:string, resumed:boolean) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const cost = behavior === "event.spend-three" ? 3 : 0;
  const printing = cost ? "fixture.event.spend-three" : "fixture.event.gain-one";
  const reversal = "published.not-meant-to-be";
  const definitions = new Map(catalog);
  if (cost === 0) {
    const definition = definitions.get(printing);
    assert.ok(definition);
    definitions.set(printing,{...definition,behaviorRefsByRuleset:{
      ...definition.behaviorRefsByRuleset,[manifest.rulesetId]:behavior,
    }});
  }
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  let engine = new Engine(`empty-event-${behavior}`,manifest,roster,15,{catalog:definitions});
  let next = 1;
  const exchanges: Exchange[] = [];
  const decks = new Map<string,ReturnType<typeof starterDeck>>();
  function checkpoint() {
    const snapshot = json(engine.snapshot());
    for (const option of snapshot.pending?.options ?? []) delete option.eventOpportunity;
    return snapshot;
  }
  function reload() {
    const ids = [...new Set([...decks.values()].flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
    const eventCatalog = Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
    exchanges.push({request:{op:"load",snapshot:checkpoint(),eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
    engine = loadWithCatalog(json(engine.snapshot()),definitions);
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command: MatchCommand = {matchId:engine.state.matchId,commandId:"allowance-"+next++,
      expectedVersion:engine.state.version,kind,args};
    const before = JSON.parse(JSON.stringify(engine.snapshot()));
    const result=json(engine.apply(actor,command));
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(checkpoint())});
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if (!accepted) {
      const after = JSON.parse(JSON.stringify(engine.snapshot()));
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  }
  function choose(answer:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===answer),accepted,
      JSON.stringify({answer,placement:pending.prompt,options:pending.options.map(option=>option.id)}));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[answer]},accepted);
  }
  function seek(predicate:()=>boolean) {
    for (let i=0;!predicate();i++) {
      const p=engine.state.pending;
      const option=p?.options.find(option=>["pass","decline","none","done","sustain:none","free"].includes(option.id));
      assert.ok(i<60 && option,JSON.stringify(p));
      choose(option.id);
    }
  }
  const offered = (id:string) => engine.state.pending?.options.find(option=>option.id===id);
  const card = (owner:string,definitionId:string) => {
    const found = Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  };

  for (const {seatId,race} of roster) {
    const deck = starterDeck(race,manifest.deckMinimum);
    if (seatId === "b") {
      const filler = deck.cards.find(entry=>entry.count>=2 && !entry.definitionId.endsWith(".cruiser"));
      assert.ok(filler);
      filler.count -= 1;
      deck.cards.push({definitionId:reversal,count:1});
    }
    decks.set(seatId,deck);
  }
  reload();
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [seatId,deck] of decks) run(seatId,"submitDeck",{deck});
  for (const {seatId,race} of roster) {
    const prefix="fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),
      otherIds:[card(seatId,seatId==="a"?printing:reversal),card(seatId,prefix+".cruiser"),card(seatId,prefix+".diplomat")]});
  }
  assert.equal(engine.state.phase,"action");
  assert.ok(engine.state.factions.every(seat=>seat.printedConflictDeclinedTurn===1));
  const action = "play:"+card("a",printing);
  const counter = "play:"+card("b",reversal);
  seek(()=>Boolean(offered(action)));
  if (resumed) reload();
  choose(counter,false);
  assert.equal(offered(action)?.influenceCost,cost);
  choose(action);
  const play = engine.state.eventPlays[0];
  assert.equal(play.influencePaid,cost);
  assert.deepEqual(play.operationIds,[]);
  assert.equal(engine.state.factions[0].appliedInfluence,cost);
  if (resumed) reload();
  views();
  assert.equal(engine.state.pending?.chooserSeat,"b");
  assert.equal(offered(counter)?.influenceCost,cost);
  choose(counter);
  assert.equal(engine.state.eventPlays[0].reversed,true);
  if (resumed) reload();
  views();
  seek(()=>engine.state.phase==="draw");
  check(`Empty event operations ${behavior} / reload=${resumed}`,exchanges);
}
for (const behavior of ["event.spend-three","event.noop-identity","fixture.agenda-round.event"]) {
  for (const resumed of [false,true]) compareEmptyEvent(behavior,resumed);
}

function comparePrintedConflictOperations(
  printing: "owner:386" | "owner:1380" | "owner:98" | "owner:241" | "owner:39" | "owner:1068" | "owner:854" | "owner:1353" | "owner:679",
  resumed: boolean, {shadow = 0, won = true, diplomacy, psi}: {shadow?: number; won?: boolean; diplomacy?: number; psi?: number} = {},
) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const divert = printing === "owner:386";
  const authority = printing === "owner:98";
  const collaboration = printing === "owner:241";
  const affirmation = printing === "owner:39";
  const parliament = printing === "owner:1068";
  const maintain = printing === "owner:854";
  const shine = printing === "owner:1353";
  const impasse = printing === "owner:679";
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
    {seatId:"c",factionId:"third",race:parliament?"Minbari":"Human",displayName:"C",designations:[]},
  ];
  const definitions = new Map(catalog);
  if (shadow || diplomacy !== undefined || psi !== undefined) {
    const ambassador = definitions.get("fixture.human.ambassador");
    assert.ok(ambassador);
    definitions.set(ambassador.id,{
      ...ambassador,
      printedMarks:shadow ? {...ambassador.printedMarks,shadow} : ambassador.printedMarks,
      printedAbilities:{
        ...ambassador.printedAbilities,
        ...(diplomacy === undefined ? {} : {diplomacy}),
        ...(psi === undefined ? {} : {psi}),
      },
    });
  }
  const decks = roster.map(seat => starterDeck(seat.race,manifest.deckMinimum));
  const replaced = divert ? ["fixture.event.reverse-build","fixture.event.direct-damage-five"] : ["fixture.event.reverse-build"];
  for (const definitionId of replaced) {
    const spare = decks[0].cards.find(entry => entry.definitionId === definitionId);
    assert.ok(spare);
    spare.count--;
  }
  decks[0].cards = decks[0].cards.filter(entry => entry.count > 0);
  decks[0].cards.push({definitionId:printing,count:1});
  if (divert) decks[0].cards.push({definitionId:"owner:704",count:1});
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(entry => entry.definitionId)))].sort((a,b) => a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id,definitions.get(id)]));
  const seed = shine ? 46 : 15;
  let engine = new Engine("resident-printed-conflict-"+printing,manifest,roster,seed,{catalog:definitions});
  const trace: Exchange[] = [];
  const open = () => {
    engine = loadWithCatalog(json(engine.snapshot()),definitions);
    recordFixtureCheckpoint(trace,engine,{eventCatalog,deckCatalogOrder:ids});
  };
  function run(actor: string, kind: string, args: Record<string,unknown> = {}, legal = true) {
    const before = json(engine.snapshot());
    const command: MatchCommand = {matchId:before.matchId,commandId:"printed-conflict-"+trace.length,
      expectedVersion:before.version,kind,args};
    const result = recordFixtureCommand(trace,engine,actor,command);
    assert.equal(result.ok,legal,JSON.stringify(result));
    if (!legal) assert.deepEqual(json(engine.snapshot()),{...before,receipts:{...before.receipts,[command.commandId]:result}});
  }
  function choose(id: string, legal = true) {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option => option.id === id),legal,JSON.stringify(pending));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},legal);
  }
  function advance(until: () => boolean) {
    for (let step = 0; !until(); step++) {
      const pending = engine.state.pending;
      const skip = pending?.options.find(option => ["pass","decline","none","sustain:none","done"].includes(option.id));
      assert.ok(step < 40 && skip,JSON.stringify(pending));
      choose(skip.id);
    }
  }
  function card(owner: string, definitionId: string) {
    const instance = Object.values(engine.state.instances).find(entry => entry.ownerSeat === owner && entry.definitionId === definitionId);
    assert.ok(instance,definitionId);
    return instance.id;
  }
  function views() {
    for (const {seatId} of roster) {
      trace.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  open();
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [index,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[index]});
  const source = card("a",printing);
  const ambassador = card("a","fixture.human.ambassador");
  for (const {seatId,race} of roster) {
    const prefix = "fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),otherIds:[
      seatId === "a" ? source : card(seatId,"fixture.conflict.diplomacy"),
      seatId === "a" && divert ? card("a","owner:704") : card(seatId,"fixture.event.gain-one"),
      card(seatId,prefix+(maintain && seatId === "a" ? ".diplomat" : ".cruiser")),
    ]});
  }
  const offered = (id: string) => engine.state.pending?.options.some(option => option.id === id) === true;
  advance(() => offered("declare:"+source));
  if (divert || authority || affirmation || parliament || maintain || impasse) choose("declare:"+card("a","fixture.human.cruiser"),false);
  choose("declare:"+source);
  const target = divert || collaboration || shine ? "c" : "b";
  if (engine.state.pending?.resume.flow === "faction-conflict-target") {
    if (resumed) open();
    views();
    choose("faction-target:"+(divert?"b":"a"),false);
    choose("faction-target:"+target);
  } else if (authority || affirmation || parliament || maintain || impasse) {
    assert.equal(engine.state.conflicts.at(-1)?.targetFactionSeat,null);
  } else {
    assert.ok(divert);
    assert.equal(engine.state.conflicts.at(-1)?.targetFactionSeat,target);
  }
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === source);
  assert.ok(conflict);
  if (divert) {
    const play = "play:"+card("a","owner:704");
    advance(() => offered(play));
    choose(play);
    choose(ambassador);
    assert.equal(engine.state.factions[0].unrest,2);
  }
  if (won) {
    const support = "support:"+ambassador+":"+conflict.id;
    advance(() => offered(support));
    choose(support);
  } else {
    assert.ok(authority || affirmation || shine || impasse);
    advance(() => engine.state.pending?.chooserSeat === "a" && offered("build"));
    choose("build");
  }
  const initialRating = engine.state.factions[0].influenceRating;
  const initialApplied = engine.state.factions[0].appliedInfluence;
  const initialBabylon = engine.state.babylon5Influence;
  const targetRating = engine.state.factions.find(seat => seat.seatId === target)?.influenceRating;
  assert.notEqual(targetRating,undefined);
  if (resumed) open();
  advance(() => engine.state.phase === "draw");
  assert.equal(engine.state.conflicts.find(entry => entry.id === conflict.id)?.won,won);
  const receipts = engine.state.operations.filter(op => op.conflictId === conflict.id);
  if (authority && won) {
    assert.deepEqual(engine.state.factions.map(seat=>seat.powerBonus),[1,0,0]);
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount]),[["powerBonus","a",1]]);
  } else if (authority) {
    assert.equal(engine.state.factions[0].influenceRating,Math.max(3,initialRating-2));
    assert.equal(engine.state.factions[0].appliedInfluence,Math.max(0,initialApplied-2));
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount,op.ordinaryApplied]),[["loseInfluence","a",2,2]]);
  } else if (collaboration) {
    assert.deepEqual(engine.state.factions.map(seat=>seat.powerBonus),[0,-1,1]);
    assert.equal(engine.state.factions[0].influenceRating,initialRating+1);
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount]),[
      ["powerBonus","c",1],["gainInfluence","a",1],["powerBonus","b",-1],
    ]);
  } else if (affirmation) {
    const reward = won ? (diplomacy === undefined ? 1 : 2) : -1;
    assert.equal(engine.state.factions[0].influenceRating,initialRating+reward);
    assert.equal(engine.state.babylon5Influence,initialBabylon+reward);
    const gain = [["gainInfluence","a",1],["babylonInfluence","a",1]];
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount]),won
      ? reward === 2 ? [...gain,...gain] : gain
      : [["loseInfluence","a",1],["babylonInfluence","a",-1]]);
  } else if (parliament) {
    assert.equal(engine.state.babylon5Influence,initialBabylon+1);
    assert.equal(engine.state.cannotAttackUntilTurn,diplomacy === undefined ? null : 2);
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount]),[["babylonInfluence","a",1]]);
  } else if (maintain) {
    assert.equal(engine.state.forbidEventsUntilTurn,2);
    assert.equal(engine.state.forbidCharacterSponsorUntilTurn,psi === 10 ? 2 : null);
    assert.equal(receipts.length,0);
  } else if (shine) {
    assert.equal(engine.state.onlyInitiatorMayDeclareSeat,won ? "a" : null);
    assert.equal(engine.state.onlyInitiatorMayDeclareUntilTurn,won ? 2 : null);
    assert.equal(engine.state.factions[0].influenceRating,initialRating+(won && diplomacy === 10 ? 1 : 0));
    assert.equal(engine.state.factions.find(seat => seat.seatId === target)?.influenceRating,Number(targetRating)-(won ? 1 : 0));
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount]),won
      ? (diplomacy === 10 ? [["gainInfluence","a",1],["loseInfluence",target,1]] : [["loseInfluence",target,1]])
      : []);
  } else if (impasse) {
    const award = won && diplomacy === 5 ? 1 : 0;
    assert.equal(engine.state.skipActionRoundUntilTurn,won ? 2 : null);
    assert.equal(engine.state.factions[0].influenceRating,initialRating+award);
    assert.deepEqual(receipts.map(op=>[op.kind,op.seatId,op.amount]),award ? [["gainInfluence","a",1]] : []);
  } else {
    assert.equal(engine.state.factions[0].unrest,1);
    assert.equal(engine.state.factions.find(seat => seat.seatId === target)?.unrest,2+Math.floor(shadow/4));
    assert.equal(receipts.length,0);
  }
  if (resumed) open();
  views();
  advance(() => engine.state.turn === 2);
  views();
  if (parliament && diplomacy !== undefined) {
    for (const [turn,seat,race] of [[2,"b","narn"],[3,"c","minbari"]] as const) {
      const opposingConflict = card(seat,"fixture.conflict.diplomacy");
      const defender = card(seat,`fixture.${race}.ambassador`);
      advance(() => offered("declare:"+opposingConflict));
      choose("declare:"+opposingConflict);
      const current = engine.state.conflicts.find(entry => entry.cardInstanceId === opposingConflict);
      assert.ok(current);
      const support = "support:"+defender+":"+current.id;
      advance(() => offered(support));
      choose(support);
      advance(() => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a");
      if (resumed) open();
      views();
      assert.equal(engine.state.cannotAttackUntilTurn,turn === 2 ? 2 : null);
      choose(`attack:${ambassador}:${defender}:${current.id}`,turn === 3);
      views();
      if (turn === 2) advance(() => engine.state.turn === 3);
    }
  }
  if (maintain) {
    const event = "play:"+card("a","fixture.event.gain-one");
    const sponsor = "sponsor:"+card("a","fixture.human.diplomat");
    const actorAction = () => engine.state.pending?.kind === "action" && engine.state.pending.chooserSeat === "a";
    advance(actorAction);
    if (resumed) open();
    views();
    choose(event,false);
    if (psi === 10) choose(sponsor,false);
    else assert.ok(offered(sponsor));
    advance(() => engine.state.turn === 3);
    advance(actorAction);
    if (resumed) open();
    views();
    assert.equal(engine.state.forbidEventsUntilTurn,null);
    assert.equal(engine.state.forbidCharacterSponsorUntilTurn,null);
    assert.ok(offered(sponsor));
    choose(event);
    advance(() => offered(sponsor));
    choose(sponsor);
    assert.equal(engine.state.instances[card("a","fixture.human.diplomat")].zone,"support");
    views();
  }
  if (shine && won) {
    const own = "declare:"+card("a","fixture.conflict.diplomacy");
    const rival = "declare:"+card("b","fixture.conflict.diplomacy");
    while (engine.state.pending?.kind === "declare") {
      const pending = engine.state.pending;
      if (pending.chooserSeat === "a") {
        choose(own);
      } else {
        const attempt = "declare:"+card(pending.chooserSeat,"fixture.conflict.diplomacy");
        assert.ok(offered(attempt));
        if (resumed) open();
        views();
        run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[attempt]},false);
        choose("decline");
      }
    }
    advance(() => engine.state.phase === "action");
    assert.equal(engine.state.conflicts.filter(entry=>entry.declaredTurn===2).length,1);
    assert.equal(engine.state.conflicts.at(-1)?.initiatorSeat,"a");
    advance(() => engine.state.turn === 3);
    advance(() => offered(rival));
    if (resumed) open();
    views();
    assert.equal(engine.state.onlyInitiatorMayDeclareSeat,null);
    assert.equal(engine.state.onlyInitiatorMayDeclareUntilTurn,null);
    choose(rival);
  }
  if (impasse) {
    const rival = card("b","fixture.conflict.diplomacy");
    const declaration = "declare:"+rival;
    advance(() => offered(declaration));
    if (resumed) open();
    views();
    choose(declaration);
    if (won) {
      while (engine.state.pending?.kind === "declare") choose("decline");
      assert.equal(engine.state.phase,"draw");
      assert.equal(engine.state.skipActionRoundUntilTurn,null);
      assert.deepEqual(engine.state.passMarks,[]);
      const settled = engine.state.conflicts.find(entry=>entry.cardInstanceId===rival);
      assert.equal(settled?.status,"resolved");
      assert.equal(settled?.won,false);
      if (resumed) open();
      views();
      choose("build",false);
      advance(() => engine.state.turn === 3);
    }
    advance(() => engine.state.pending?.kind === "action");
    assert.equal(engine.state.turn,won ? 3 : 2);
    views();
  }
  const variation = diplomacy !== undefined ? ` with Diplomacy ${diplomacy}`
    : psi !== undefined ? ` with Psi ${psi}` : shadow ? ` with ${shadow} Shadow marks` : "";
  check(`${catalog.get(printing)?.name}${variation} (${won?"win":"loss"}, ${resumed?"resumed":"continuous"})`,trace);
}

for (const resumed of [false,true]) {
  comparePrintedConflictOperations("owner:386",resumed);
  comparePrintedConflictOperations("owner:1380",resumed);
  comparePrintedConflictOperations("owner:1380",resumed,{shadow:8});
  comparePrintedConflictOperations("owner:98",resumed);
  comparePrintedConflictOperations("owner:98",resumed,{won:false});
  comparePrintedConflictOperations("owner:241",resumed);
  comparePrintedConflictOperations("owner:39",resumed);
  comparePrintedConflictOperations("owner:39",resumed,{diplomacy:10});
  comparePrintedConflictOperations("owner:39",resumed,{won:false});
  comparePrintedConflictOperations("owner:1068",resumed);
  comparePrintedConflictOperations("owner:1068",resumed,{diplomacy:10});
  comparePrintedConflictOperations("owner:854",resumed,{psi:5});
  comparePrintedConflictOperations("owner:854",resumed,{psi:10});
  comparePrintedConflictOperations("owner:1353",resumed);
  comparePrintedConflictOperations("owner:1353",resumed,{diplomacy:10});
  comparePrintedConflictOperations("owner:1353",resumed,{won:false});
  comparePrintedConflictOperations("owner:679",resumed);
  comparePrintedConflictOperations("owner:679",resumed,{diplomacy:5});
  comparePrintedConflictOperations("owner:679",resumed,{won:false});
}

function compareFactionTransfer(amount:number, resumed:boolean, blocked = false, reverseRestoration = false) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const printing = "fixture.event.transfer-one";
  const reversal = blocked ? "owner:147" : "published.not-meant-to-be";
  const definitions = new Map(catalog);
  if (amount !== 1) {
    const definition = definitions.get(printing);
    assert.ok(definition);
    definitions.set(printing,{...definition,behaviorRefsByRuleset:{
      ...definition.behaviorRefsByRuleset,[manifest.rulesetId]:`event.transfer-${amount}`,
    }});
  }
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  if (amount === 1) roster.push({seatId:"c",factionId:"minbari",race:"Minbari",displayName:"C",designations:[]});
  let engine = new Engine(`faction-transfer-${amount}-${blocked}-${reverseRestoration}`,manifest,roster,15,{catalog:definitions});
  let next = 1;
  const exchanges: Exchange[] = [];
  const decks = new Map<string,ReturnType<typeof starterDeck>>();
  function checkpoint() {
    const snapshot = json(engine.snapshot());
    for (const option of snapshot.pending?.options ?? []) delete option.eventOpportunity;
    return snapshot;
  }
  function reload() {
    const ids = [...new Set([...decks.values()].flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
    const eventCatalog = Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
    exchanges.push({request:{op:"load",snapshot:checkpoint(),eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
    engine = loadWithCatalog(json(engine.snapshot()),definitions);
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command: MatchCommand = {matchId:engine.state.matchId,commandId:"allowance-"+next++,
      expectedVersion:engine.state.version,kind,args};
    const before = JSON.parse(JSON.stringify(engine.snapshot()));
    const result=json(engine.apply(actor,command));
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(checkpoint())});
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if (!accepted) {
      const after = JSON.parse(JSON.stringify(engine.snapshot()));
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  }
  function choose(answer:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===answer),accepted,
      JSON.stringify({answer,placement:pending.prompt,options:pending.options.map(option=>option.id)}));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[answer]},accepted);
  }
  function seek(predicate:()=>boolean) {
    for (let i=0;!predicate();i++) {
      const p=engine.state.pending;
      const option=p?.options.find(option=>["pass","decline","none","done","sustain:none","free"].includes(option.id));
      assert.ok(i<60 && option,JSON.stringify(p));
      choose(option.id);
    }
  }
  const offered = (id:string) => engine.state.pending?.options.find(option=>option.id===id);
  const card = (owner:string,definitionId:string) => {
    const found = Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===definitionId);
    assert.ok(found,definitionId);
    return found.id;
  };

  for (const {seatId,race} of roster) {
    const deck = starterDeck(race,manifest.deckMinimum);
    if (seatId !== "c") {
      const added = seatId === "a" ? printing : reversal;
      if (!deck.cards.some(entry=>entry.definitionId===added)) {
        const filler = deck.cards.find(entry=>entry.count>=2 && !entry.definitionId.endsWith(".cruiser"));
        assert.ok(filler);
        filler.count -= 1;
        deck.cards.push({definitionId:added,count:1});
      }
    }
    decks.set(seatId,deck);
  }
  reload();
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [seatId,deck] of decks) run(seatId,"submitDeck",{deck});
  for (const {seatId,race} of roster) {
    const prefix="fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),
      otherIds:[card(seatId,seatId==="a"?printing:seatId==="b"?reversal:"fixture.event.gain-one"),
        card(seatId,prefix+".cruiser"),card(seatId,"fixture.conflict.diplomacy")]});
  }
  const action = "play:"+card("a",printing);
  const reverseGain = card("a","fixture.event.reverse-gain");
  if (reverseRestoration) seek(()=>engine.state.instances[reverseGain].zone==="hand");
  if (blocked) {
    const rule = "play:"+card("b",reversal);
    seek(()=>Boolean(offered(rule)));
    choose(rule);
  }
  seek(()=>Boolean(offered(action)));
  if (resumed) reload();
  if (amount === 1) {
    const initial = engine.state.factions.map(seat=>seat.influenceRating);
    choose(action);
    assert.equal(engine.state.pending?.kind,"target");
    const targets = engine.state.initiative.filter(seat=>seat!=="a").map(seat=>{
      const faction=engine.state.factions.find(faction=>faction.seatId===seat);
      assert.ok(faction?.ambassadorInstanceId);
      return {seat,id:faction.ambassadorInstanceId};
    });
    assert.deepEqual(engine.state.pending?.options.map(option=>option.id),targets.map(target=>target.id));
    if (resumed) reload();
    views();
    choose(card("a","fixture.human.ambassador"),false);
    choose(targets[1].id);
    const play = engine.state.eventPlays[0];
    assert.deepEqual(engine.state.factions.map(seat=>seat.influenceRating),
      engine.state.factions.map((seat,index)=>initial[index]+(seat.seatId==="a"?-1:seat.seatId===targets[1].seat?1:0)));
    assert.deepEqual(engine.state.operations.filter(op=>play.operationIds.includes(op.id))
      .map(op=>[op.kind,op.seatId,op.amount]),[["gainInfluence",targets[1].seat,1],["loseInfluence","a",1]]);
    if (resumed) reload();
    const counter="play:"+card("b",reversal);
    seek(()=>Boolean(offered(counter)));
    const reversalPrompt = engine.state.pending;
    assert.equal(reversalPrompt?.chooserSeat, "b");
    views();
    run("a","submitChoice",{decisionId:reversalPrompt?.decisionId,optionIds:[counter]},false);
    choose(counter);
    assert.equal(engine.state.eventPlays[0].reversed,true);
    assert.ok(engine.state.operations.filter(op=>play.operationIds.includes(op.id)).every(op=>op.reversed));
    assert.deepEqual(engine.state.factions.map(seat=>seat.influenceRating),initial);
    if (reverseRestoration) {
      if (resumed) reload();
      seek(()=>Boolean(offered("play:"+reverseGain)));
      choose("play:"+reverseGain);
      assert.equal(engine.state.factions[0].influenceRating,initial[0]-1);
      const restoration = engine.state.operations.find(op=>op.kind==="gainInfluence"
        && op.sourceInstanceId===card("b",reversal));
      assert.equal(restoration?.reversed,true);
    }
  } else if (blocked) {
    const ratings = engine.state.factions.map(seat=>seat.influenceRating);
    choose(action);
    const play = engine.state.eventPlays.at(-1);
    assert.ok(play);
    assert.deepEqual(play.operationIds,[]);
    assert.deepEqual(engine.state.factions.map(seat=>seat.influenceRating),ratings);
  } else {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.ok(offered(action));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[action]},false);
    assert.equal(engine.state.eventPlays.length,0);
  }
  if (resumed) reload();
  views();
  seek(()=>engine.state.phase==="draw");
  check(`Faction transfer ${amount}${blocked ? " under Block Progress" : reverseRestoration ? " with a reversed restoration" : ""} / reload=${resumed}`,exchanges);
}
for (const amount of [1,2,12]) {
  for (const resumed of [false,true]) compareFactionTransfer(amount,resumed);
}
for (const resumed of [false,true]) compareFactionTransfer(12,resumed,true);
for (const resumed of [false,true]) compareFactionTransfer(1,resumed,false,true);

function compareFactionMilitaryAura(oddPool:boolean, resumed = true) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"minbari",race:"Minbari",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const definitions = new Map(catalog);
  const printed = "owner:1637";
  const ambassador = "owner:348";
  const outpost = "fixture.vorlon-protection.outpost";
  const marker = "fixture.vorlon-protection.mark";
  const event = definitions.get("fixture.event.gain-one")!;
  const location = definitions.get("fixture.human.outpost")!;
  definitions.set(outpost,{...location,id:outpost,identityKey:outpost,printedRace:"Minbari"});
  definitions.set(marker,{...event,id:marker,identityKey:marker,
    behaviorRefsByRuleset:{[manifest.rulesetId]:"event.vorlon-inf-1"}});
  const decks = roster.map(({seatId,race}) => {
    const deck = starterDeck(race,manifest.deckMinimum);
    if (seatId === "a") {
      deck.cards = deck.cards.map((entry,index) => {
        if (index === 0) return {...entry,definitionId:ambassador};
        if (index === 1) return {definitionId:marker,count:entry.count};
        const id = `fixture.vorlon-protection.a-${index}`;
        definitions.set(id,{...(([5,12,14].includes(index) || oddPool && index===13)?definitions.get(marker)!:event),id,identityKey:id});
        return {...entry,definitionId:id};
      });
      assert.ok(deck.cards[1].count>2);
      deck.cards[1].count-=2;
      deck.cards.push({definitionId:printed,count:1},{definitionId:outpost,count:1});
    } else {
      const opening = ["fixture.narn.ambassador","fixture.narn.cruiser","fixture.event.force-war","fixture.conflict.military"];
      deck.cards = deck.cards.map((entry,index) => {
        if (entry.definitionId === "fixture.narn.diplomat" && !deck.cards.some(card=>card.definitionId===opening[2])) return {...entry,definitionId:opening[2]};
        if (opening.includes(entry.definitionId)) return entry;
        const id = `fixture.vorlon-protection.b-${index}`;
        definitions.set(id,{...event,id,identityKey:id});
        return {...entry,definitionId:id};
      });
    }
    return deck;
  });
  const ids = [...new Set(decks.flatMap(deck => deck.cards.map(entry => entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id => [id,definitions.get(id)]));
  let engine = new Engine("resident-faction-military-aura-"+oddPool,manifest,roster,83,{catalog:definitions});
  const exchanges: Exchange[] = [];
  const reload = () => {
    if (!resumed && exchanges.length > 0) return;
    const snapshot = json(engine.snapshot());
    engine = loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  };
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command:MatchCommand = {matchId:engine.state.matchId,expectedVersion:engine.state.version,
      commandId:`faction-aura-${engine.state.version}-${exchanges.length}`,kind,args};
    const before = accepted ? undefined : json(engine.snapshot());
    const result = json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const after = json(engine.snapshot());
    if (before) {
      const normalized = json(after);
      delete normalized.receipts[command.commandId];
      assert.deepEqual(normalized,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  function owned(actor:string, definitionId:string) {
    const card = Object.values(engine.state.instances).find(card=>card.ownerSeat===actor&&card.definitionId===definitionId);
    assert.ok(card,definitionId);
    return card.id;
  }
  function choose(id:string,accepted=true) {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,`${pending.prompt}: ${id}, ${pending.options.map(o=>o.id)}`);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  }
  function advance(predicate:()=>boolean) {
    for (let step=0; !predicate(); step++) {
      const option=engine.state.pending?.options.find(option=>["pass","decline","none","done","sustain:none"].includes(option.id));
      assert.ok(option && step<48,JSON.stringify(engine.state.pending));
      choose(option.id);
    }
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))});
      exchanges.push({request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  reload();
  for (const seat of roster) run(seat.seatId,"acknowledge");
  for (const [index, seat] of roster.entries()) run(seat.seatId,"submitDeck",{deck:decks[index]});
  const delenn = owned("a",ambassador), source = owned("a",printed), asset = owned("a",outpost);
  const target = owned("b","fixture.narn.ambassador"), fleet = owned("b","fixture.narn.cruiser");
  run("a","selectOpening",{ambassadorId:delenn,otherIds:[source,asset,owned("a",marker)]});
  run("b","selectOpening",{ambassadorId:target,otherIds:[fleet,owned("b","fixture.event.force-war"),owned("b","fixture.conflict.military")]});
  const action = (seat:string)=>engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat===seat;
  advance(()=>action("a"));
  choose("sponsor:"+asset);
  const markPlay = (id:string) => id.startsWith("play:") && definitions.get(engine.state.instances[id.slice(5)]?.definitionId)?.behaviorRefsByRuleset[manifest.rulesetId]==="event.vorlon-inf-1";
  for (let marks = 1; marks < (oddPool ? 6 : 5); marks++) {
    advance(()=>action("a") && engine.state.pending!.options.some(option=>markPlay(option.id)));
    const option = engine.state.pending!.options.find(option=>markPlay(option.id));
    assert.ok(option);
    choose(option.id);
    if (engine.state.pending?.kind==="target") choose(delenn);
  }
  advance(()=>engine.state.pending?.kind==="declare" && engine.state.pending.chooserSeat==="a");
  reload();
  choose("declare:"+source);
  advance(()=>action("a"));
  const conflict = engine.state.conflicts.find(entry=>entry.cardInstanceId===source);
  assert.ok(conflict);
  choose("support:"+asset+":"+conflict.id,false);
  choose("support:"+delenn+":"+conflict.id);
  advance(()=>engine.state.phase==="draw");
  assert.equal(engine.state.instances[source].convertedCardType,"enhancement");
  assert.equal(engine.state.instances[source].enhancedFactionSeat,"a");
  assert.ok(engine.state.instances[source].conversionMargin);
  assert.equal(engine.state.instances[source].zone,"support");
  assert.ok(!engine.state.discardOrder.a.includes(source));
  reload();
  views();
  advance(()=>action("b"));
  choose("play:"+owned("b","fixture.event.force-war"));
  if (engine.state.pending?.kind==="target") choose(engine.state.pending.options[0].id);
  const pressure = ()=>engine.state.pending?.kind==="declare" && engine.state.pending.chooserSeat==="b";
  advance(pressure);
  choose("declare:"+owned("b","fixture.conflict.military"));
  const locationTarget = engine.state.pending?.options.find(option=>option.id==="war-loc:"+asset);
  assert.ok(locationTarget,JSON.stringify(engine.state.pending));
  choose(locationTarget.id);
  advance(()=>action("a"));
  assert.equal(engine.state.vorlonInfluence,oddPool ? 9 : 8);
  const defend = engine.state.pending!.options.find(option=>option.id.startsWith("oppose:"+asset+":"));
  assert.equal(defend?.participationStrength, Number(location.printedAbilities.military)+Math.ceil(engine.state.vorlonInfluence/2));
  reload();
  views();
  assert.ok(defend);
  choose(defend.id);
  advance(()=>engine.state.phase==="draw");
  const defense = engine.state.conflicts.find(entry=>entry.targetLocationId===asset);
  assert.equal(defense?.opposition,defend.participationStrength);
  reload();
  views();
  check(`Vorlon Protection location defense at ${engine.state.vorlonInfluence} Vorlon influence (${resumed ? "resumed" : "continuous"})`,exchanges);
}
for (const resumed of [false,true]) {
  compareFactionMilitaryAura(false,resumed);
  compareFactionMilitaryAura(true,resumed);
}








function compareMindGames(mode: "return" | "decline" | "intrigue-only" | "below-return" | "repeat" | "intrigue-attack" | "auto-decline" | "auto-decline-resumed" | "two-opponents") {
const manifest = resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
const roster = [
  {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
  {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
];
  const catalog=catalogMap();
  const printed=catalog.get("owner:914");
  const ambassador=catalog.get("fixture.centauri.ambassador");
  assert.ok(printed && ambassador);
  catalog.set(ambassador.id,{...ambassador,identityClass:"limited",printedAbilities:{...ambassador.printedAbilities,psi:mode==="below-return"?35:65}});
  const defender=catalog.get("fixture.narn.ambassador");
  assert.ok(defender);
  catalog.set(defender.id,{...defender,printedAbilities:{...defender.printedAbilities,psi:mode==="intrigue-only"?0:2}});
  if (mode==="two-opponents") {
    const diplomat=catalog.get("fixture.narn.diplomat");
    assert.ok(diplomat);
    catalog.set(diplomat.id,{...diplomat,printedAbilities:{...diplomat.printedAbilities,psi:2,intrigue:4}});
  }
  const decks=roster.map(seat=>starterDeck(seat.race,manifest.deckMinimum));
  const filler=decks[0].cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
  assert.ok(filler && filler.count>1);
  filler.count--;
  decks[0].cards.push({definitionId:printed.id,count:1});
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  let engine=new Engine("psi-reversal-oracle-"+mode,manifest,roster,83,{catalog});
  const queue: Exchange[] = [];
  function open(){
    const snapshot=json(engine.snapshot());
    engine=new Engine(snapshot.matchId,manifest,[],1,{catalog},json(snapshot));
    queue.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={},accepted=true){
    const command:MatchCommand={matchId:engine.state.matchId,commandId:"psi-reversal-"+queue.length,expectedVersion:engine.state.version,kind,args};
    const before=accepted ? undefined : json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if(before) {
      const after=json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
  }
  function card(actor:string,definitionId:string){
    const entry=Object.values(engine.state.instances).find(card=>card.ownerSeat===actor&&card.definitionId===definitionId);
    assert.ok(entry,definitionId);
    return entry.id;
  }
  function choose(optionId:string){
    const p=engine.state.pending;
    assert.ok(p?.options.some(option=>option.id===optionId),p?.prompt+" "+optionId);
    execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[optionId]});
  }
  function advance(test:()=>boolean){
    for(let step=0;!test();step++){
      const p=engine.state.pending;
      const option=p?.options.find(option=>["pass","decline","none","sustain:none","done"].includes(option.id));
      assert.ok(option&&step<24,p?.prompt);
      choose(option.id);
    }
  }
  function views() {
    for(const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  open();
  for(const seat of roster)execute(seat.seatId,"acknowledge");
  for(const [i,seat] of roster.entries())execute(seat.seatId,"submitDeck",{deck:decks[i]});
  const source=card("a",printed.id);
  const actor=card("a",ambassador.id);
  execute("a","selectOpening",{ambassadorId:actor,otherIds:[source,card("a","fixture.centauri.cruiser"),card("a","fixture.centauri.diplomat")]});
  execute("b","selectOpening",{ambassadorId:card("b","fixture.narn.ambassador"),
    otherIds:[card("b","fixture.event.vote"),card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat")]});
  const secondDefender=card("b","fixture.narn.diplomat");
  advance(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
  if(mode==="two-opponents") {
    choose("decline");
    advance(()=>engine.state.pending?.options.some(option=>option.id==="sponsor:"+secondDefender)===true);
    choose("sponsor:"+secondDefender);
    advance(()=>engine.state.turn===2&&engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
  }
  open();
  choose("declare:"+source);
  advance(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a");
  open();
  const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===source);
  assert.ok(conflict);
  choose(mode==="intrigue-attack"?"pass":"support:"+actor+":"+conflict.id);

  const defenderId=card("b","fixture.narn.ambassador");
  advance(()=>engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat==="b");
  open();
  views();
  if(mode==="repeat" || mode==="return" || mode==="intrigue-attack" || mode==="two-opponents"){
    execute("b","participate",{instanceId:defenderId,role:"oppose",conflictId:conflict.id,sourceAbility:"intrigue"});
  }else{
    choose("oppose:"+defenderId+":"+conflict.id);
  }
  assert.equal(engine.state.conflicts[0].commitments.find(e=>e.instanceId===defenderId)?.sourceAbility,mode==="decline"||mode==="below-return"||mode.startsWith("auto-decline")?"psi":"intrigue");
  if(mode==="two-opponents") {
    advance(()=>engine.state.pending?.options.some(option=>option.id==="oppose:"+secondDefender+":"+conflict.id)===true);
    execute("b","participate",{instanceId:secondDefender,role:"oppose",conflictId:conflict.id,sourceAbility:"intrigue"});
  }
  if(mode==="intrigue-attack") {
    open();
    views();
    choose("attack:"+actor+":"+defenderId+":"+conflict.id);
    assert.equal(engine.state.attackHistory?.at(-1)?.sourceAbility,"intrigue");
  } else if(mode==="auto-decline" || mode==="auto-decline-resumed") {
    if (mode==="auto-decline-resumed") {
      advance(()=>engine.state.pending?.resume.flow==="return-conflict-hand");
      open();
      views();
    }
    execute("a","setPreference",{autoDeclineOptional:true});
  } else if(mode!=="below-return") {
    advance(()=>engine.state.pending?.resume.flow==="return-conflict-hand");
    open();
    views();
    const pending=engine.state.pending;
    assert.ok(pending);
    execute("a","submitChoice",{decisionId:pending.decisionId,optionIds:["pass"]},false);
    const takesBack=mode==="repeat" || mode==="return";
    choose(takesBack?"return":"decline");
    assert.equal(engine.state.instances[source]?.zone,takesBack?"hand":"discard");
    views();
  }

  advance(()=>engine.state.phase==="draw");
  if (mode.startsWith("auto-decline")) assert.equal(engine.state.instances[source]?.zone,"discard");
  open();
  advance(()=>engine.state.turn===(mode==="two-opponents"?3:2));
  open();
  if(mode==="repeat") {
    advance(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
    open();
    choose("declare:"+source);
    advance(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a");
    const second=engine.state.conflicts.find(c=> c.cardInstanceId===source && c.id !== conflict.id);
    assert.ok(second);
    open();
    choose("support:"+actor+":"+second.id);
    advance(()=>engine.state.pending?.resume.flow==="return-conflict-hand");
    open();
    choose("decline");
    advance(()=>engine.state.phase==="draw");
    open();
    advance(()=>engine.state.turn===3);
    open();
  }
  check("Mind Games "+mode,queue);
}
for (const mode of ["return","decline","intrigue-only","below-return","repeat","intrigue-attack","auto-decline","auto-decline-resumed","two-opponents"] as const) compareMindGames(mode);

function compareInfluenceReversalAftermath(mode: "one" | "two" | "return" | "paid") {
  const manifest = resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const sponsoredPayer=mode==="two" || mode==="paid";
  const catalog=catalogMap();
  const printed=catalog.get("owner:914");
  const ambassador=catalog.get("fixture.centauri.ambassador");
  assert.ok(printed && ambassador);
  catalog.set(ambassador.id,{...ambassador,identityClass:"limited",printedAbilities:{...ambassador.printedAbilities,psi:mode==="return"?65:31}});
  const teep=catalog.get("fixture.centauri.diplomat");
  assert.ok(teep);
  catalog.set(teep.id,{...teep,identityClass:"limited",printedAbilities:{...teep.printedAbilities,psi:mode==="paid"?35:3}});
  const offDeckId="fixture.aftermath-off-deck-personality";
  if (mode==="two") catalog.set(offDeckId,{...teep,id:offDeckId,identityKey:offDeckId});
  const decks=roster.map(seat=>starterDeck(seat.race,manifest.deckMinimum));
  const filler=decks[0].cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
  assert.ok(filler && filler.count>1);
  filler.count-=2;
  decks[0].cards.push({definitionId:"owner:2",count:1});
  decks[0].cards.push({definitionId:printed.id,count:1});
  const ids=[...new Set([...decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)),
    ...(mode==="two"?[offDeckId]:[])])].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  let engine=new Engine("psi-reversal-oracle-"+mode,manifest,roster,83,{catalog});
  const queue: Exchange[] = [];
  function open(){
    const snapshot=json(engine.snapshot());
    engine=new Engine(snapshot.matchId,manifest,[],1,{catalog},json(snapshot));
    queue.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={}){
    const command:MatchCommand={matchId:engine.state.matchId,commandId:"psi-reversal-"+queue.length,expectedVersion:engine.state.version,kind,args};
    const result=json(engine.apply(actor,command));
    assert.ok(result.ok,JSON.stringify(result));
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
  }
  function card(actor:string,definitionId:string){
    const entry=Object.values(engine.state.instances).find(card=>card.ownerSeat===actor&&card.definitionId===definitionId);
    assert.ok(entry,definitionId);
    return entry.id;
  }
  function choose(optionId:string){
    const p=engine.state.pending;
    assert.ok(p?.options.some(option=>option.id===optionId),p?.prompt+" "+optionId);
    execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[optionId]});
  }
  function advance(test:()=>boolean){
    for(let step=0;!test();step++){
      const p=engine.state.pending;
      const option=p?.options.find(option=>["pass","decline","none","sustain:none","done"].includes(option.id));
      assert.ok(option&&step<24,p?.prompt);
      choose(option.id);
    }
  }
  function views() {
    for (const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  function reject(optionId: string) {
    const previous=json(engine.snapshot());
    assert.ok(previous.pending && !previous.pending.options.some(option=>option.id===optionId));
    const actor=previous.pending.chooserSeat;
    const command: MatchCommand={matchId:previous.matchId,commandId:"illegal-reversal-"+queue.length,
      expectedVersion:previous.version,kind:"submitChoice",args:{decisionId:previous.pending.decisionId,optionIds:[optionId]}};
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,false);
    const after=json(engine.snapshot());
    assert.deepEqual(after,{...previous,receipts:{...previous.receipts,[command.commandId]:result}});
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  open();
  for(const seat of roster)execute(seat.seatId,"acknowledge");
  for(const [i,seat] of roster.entries())execute(seat.seatId,"submitDeck",{deck:decks[i]});
  const source=card("a",printed.id);
  const actor=card("a",ambassador.id);
  execute("a","selectOpening",{ambassadorId:actor,otherIds:[source,card("a","fixture.centauri.diplomat"),card("a","owner:2")]});
  execute("b","selectOpening",{ambassadorId:card("b","fixture.narn.ambassador"),
    otherIds:[card("b","fixture.event.vote"),card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat")]});
  const payer=card("a","fixture.centauri.diplomat");
  advance(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
  if (sponsoredPayer) {
    choose("decline");
    advance(()=>engine.state.pending?.options.some(option=>option.id==="sponsor:"+payer)===true);
    choose("sponsor:"+payer);
    advance(()=>engine.state.turn===2&&engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
    choose("decline");
    advance(()=>engine.state.pending?.options.some(option=>option.id==="promote:"+payer)===true);
    choose("promote:"+payer);
    advance(()=>engine.state.turn===3&&engine.state.pending?.kind==="declare");
    advance(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
  }
  open();
  choose("declare:"+source);
  advance(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a");
  open();
  const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===source);
  assert.ok(conflict);
  if (mode==="paid") choose("build:"+actor);
  if (sponsoredPayer) {
    advance(()=>engine.state.pending?.options.some(option=>option.id==="support:"+payer+":"+conflict.id)===true);
    choose("support:"+payer+":"+conflict.id);
  }
  if(mode!=="paid") {
    advance(()=>engine.state.pending?.options.some(option=>option.id==="support:"+actor+":"+conflict.id)===true);
    choose("support:"+actor+":"+conflict.id);
  }

  if (mode==="return") {
    advance(()=>engine.state.pending?.resume.flow==="return-conflict-hand");
    open();
    views();
    choose("return");
    assert.equal(engine.state.instances[source]?.zone,"hand");
  }
  const reaction = card("a","owner:2");
  advance(()=>engine.state.pending?.options.some(option=>option.id==="aftermath:"+reaction)===true);
  const influence = ()=>engine.state.factions.find(seat=>seat.seatId==="a")?.influenceRating;
  const before = influence();
  const earned = engine.state.operations.find(op=>op.conflictId===conflict.id&&op.kind==="gainInfluence");
  assert.ok(earned);
  views();
  open();
  reject("aftermath:"+source);
  choose("aftermath:"+reaction);
  if(mode==="two") {
    assert.equal(engine.state.pending?.resume.flow,"aftermath-resolution");
    assert.deepEqual(engine.state.pending?.options.map(option=>option.id),[actor,payer]);
    open();
    views();
    reject(source);
    choose(payer);
  }
  assert.equal(engine.state.operations.find(op=>op.id===earned.id)?.reversed,true);
  assert.equal(engine.state.instances[sponsoredPayer?payer:actor]?.zone,"removed");
  assert.equal(engine.state.conflicts.find(entry=>entry.id===conflict.id)?.won,true);
  assert.equal(influence(),Number(before)-1);
  open();
  views();
  if(mode==="two") assert.ok(engine.state.bannedIdentityKeys.includes(offDeckId));
  if(mode==="paid") assert.equal(engine.state.factions[0].appliedInfluence,2);
  advance(()=>engine.state.turn===(sponsoredPayer?4:2));
  open();
  check("Influence reversal aftermath "+mode,queue);
}
for (const mode of ["one","two","return","paid"] as const) compareInfluenceReversalAftermath(mode);

function comparePrintedInfluenceLoss(
  mode: "fixture.responses.loss" | "fixture.agenda-round.loss-conflict",
  threeSeats: boolean,
) {
  const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"centauri",race:"Centauri",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
    {seatId:"c",factionId:"human",race:"Human",displayName:"C",designations:[]},
  ].slice(0, threeSeats ? 3 : 2);
  const catalog=catalogMap();
  const template=catalog.get("fixture.conflict.diplomacy");
  assert.ok(template);
  const id="fixture.conflict.targeted-influence-loss";
  const printed={...template,id,identityKey:id,name:"Influence Loss Probe",
    behaviorRefsByRuleset:{...template.behaviorRefsByRuleset,[manifest.rulesetId]:mode}};
  catalog.set(id,printed);
  const ambassador=catalog.get("fixture.centauri.ambassador");
  assert.ok(ambassador);
  catalog.set(ambassador.id,{...ambassador,identityClass:"limited",printedAbilities:{...ambassador.printedAbilities,intrigue:8}});
  const defender=catalog.get("fixture.narn.ambassador");
  assert.ok(defender);
  catalog.set(defender.id,{...defender,printedAbilities:{...defender.printedAbilities,psi:2}});
  const decks=roster.map(seat=>starterDeck(seat.race,manifest.deckMinimum));
  const filler=decks[0].cards.find(entry=>entry.definitionId==="fixture.event.gain-one");
  assert.ok(filler && filler.count>1);
  filler.count--;
  decks[0].cards.push({definitionId:printed.id,count:1});
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  let engine=new Engine("printed-loss-"+mode,manifest,roster,83,{catalog});
  const queue: Exchange[] = [];
  function open(){
    const snapshot=json(engine.snapshot());
    engine=new Engine(snapshot.matchId,manifest,[],1,{catalog},json(snapshot));
    queue.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function execute(actor:string,kind:string,args:Record<string,unknown>={}){
    const command:MatchCommand={matchId:engine.state.matchId,commandId:"printed-loss-"+queue.length,expectedVersion:engine.state.version,kind,args};
    const result=engine.apply(actor,command);
    assert.ok(result.ok,JSON.stringify(result));
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result:json(result)})},
      {request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
  }
  function inspectTarget(actor: string){
    const previous=json(engine.snapshot());
    const pending=previous.pending;
    const optionId="faction-target:"+actor;
    assert.ok(pending && !pending.options.some(option=>option.id===optionId));
    for (const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
    const command: MatchCommand={
      matchId:previous.matchId,commandId:"invalid-target-"+queue.length,expectedVersion:previous.version,
      kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[optionId]},
    };
    const result=engine.apply(actor,command);
    assert.equal(result.ok,false);
    const after=json(engine.snapshot());
    assert.deepEqual(after,{...previous,receipts:{...previous.receipts,[command.commandId]:result}});
    queue.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result:json(result)})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  function card(actor:string,definitionId:string){
    const entry=Object.values(engine.state.instances).find(card=>card.ownerSeat===actor&&card.definitionId===definitionId);
    assert.ok(entry,definitionId);
    return entry.id;
  }
  function choose(optionId:string){
    const p=engine.state.pending;
    assert.ok(p?.options.some(option=>option.id===optionId),p?.prompt+" "+optionId);
    execute(p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[optionId]});
  }
  function advance(test:()=>boolean){
    for(let step=0;!test();step++){
      const p=engine.state.pending;
      const option=p?.options.find(option=>["pass","decline","none","sustain:none","done"].includes(option.id));
      assert.ok(option&&step<24,p?.prompt);
      choose(option.id);
    }
  }
  open();
  for(const seat of roster)execute(seat.seatId,"acknowledge");
  for(const [i,seat] of roster.entries())execute(seat.seatId,"submitDeck",{deck:decks[i]});
  const source=card("a",printed.id);
  const actor=card("a",ambassador.id);
  execute("a","selectOpening",{ambassadorId:actor,otherIds:[source,card("a","fixture.centauri.cruiser"),card("a","fixture.centauri.diplomat")]});
  execute("b","selectOpening",{ambassadorId:card("b","fixture.narn.ambassador"),
    otherIds:[card("b","fixture.event.vote"),card("b","fixture.narn.cruiser"),card("b","fixture.narn.diplomat")]});
  if (threeSeats) {
    execute("c","selectOpening",{ambassadorId:card("c","fixture.human.ambassador"),
      otherIds:[card("c","fixture.event.vote"),card("c","fixture.human.cruiser"),card("c","fixture.human.diplomat")]});
  }
  advance(()=>engine.state.pending?.kind==="declare"&&engine.state.pending.chooserSeat==="a");
  if (threeSeats) open();
  choose("declare:"+source);
  if (engine.state.pending?.chooserSeat==="a" && engine.state.pending.options.some(option=>option.id==="faction-target:b")) {
    open();
    inspectTarget("a");
    choose("faction-target:b");
  }
  advance(()=>engine.state.pending?.kind==="action"&&engine.state.pending.chooserSeat==="a");
  open();
  const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===source);
  assert.ok(conflict);
  choose("support:"+actor+":"+conflict.id);

  assert.equal(conflict.targetFactionSeat,"b");
  const builder=card("b","fixture.narn.ambassador");
  if (threeSeats) advance(()=>engine.state.pending?.chooserSeat==="b" && engine.state.pending.options.some(option=>option.id==="build:"+builder));
  if (threeSeats) choose("build:"+builder);
  advance(()=>engine.state.phase==="draw");
  const receipt=engine.state.operations.find(op=>op.kind==="loseInfluence" && op.conflictId===conflict.id);
  assert.equal(receipt?.seatId,"b");
  assert.equal(receipt?.amount,1);
  assert.equal(receipt?.ordinaryApplied,threeSeats ? 1 : 0);
  assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.influenceRating,threeSeats ? 4 : 3);

  open();
  advance(()=>engine.state.turn===2);
  open();
  check(`Printed influence loss ${mode}, ${roster.length} seats`,queue);
}
comparePrintedInfluenceLoss("fixture.responses.loss", false);
comparePrintedInfluenceLoss("fixture.responses.loss", true);
comparePrintedInfluenceLoss("fixture.agenda-round.loss-conflict", true);

function compareFactionConflictReward(printing: string, mark: "shadow" | "vorlon", resumed: boolean, mode: "single" | "paired" | "war" | "war-capture" | "war-double-capture" | "untyped-win" | "untyped-loss" | "untyped-fleet" | "untyped-fleet-lead-ready" | "untyped-fleet-lead-committed" = "single") {
  const paired = mode === "paired";
  const untyped = mode.startsWith("untyped-");
  const withFleet = mode.startsWith("untyped-fleet");
  const leadTiming = mode === "untyped-fleet-lead-ready" ? "ready" : mode === "untyped-fleet-lead-committed" ? "committed" : undefined;
  const doubleCapture = mode === "war-double-capture";
  const withCapture = mode === "war-capture" || doubleCapture;
  const captureFirst = withCapture && mark === "shadow";
  const withWar = mode === "war" || withCapture;
  const opensWar = (seat: string) => withWar && (seat === "a" || (doubleCapture && seat === "c"));
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const definitions=catalogMap();
  const roster=[
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
    {seatId:"c",factionId:"minbari",race:"Minbari",displayName:"C",designations:[]},
    {seatId:"d",factionId:"centauri",race:"Centauri",displayName:"D",designations:[]},
  ];
  for (const {seatId,race} of roster) {
    const printedMark = paired ? ({a:"vorlon",b:null,c:"shadow",d:"shadow"} as const)[seatId as "a"|"b"|"c"|"d"] :
      (seatId==="b" || seatId==="c" ? mark : null);
    if (!printedMark) continue;
    const id="fixture."+race.toLowerCase()+".ambassador";
    const def=definitions.get(id);
    assert.ok(def);
    definitions.set(id,{
      ...def,printedMarks:{...def.printedMarks,[printedMark]:1},
      printedAbilities:captureFirst && seatId==="b" ? {...def.printedAbilities,diplomacy:0} : def.printedAbilities,
    });
  }
  if (untyped) {
    const ambassador=definitions.get("fixture.human.ambassador");
    assert.ok(ambassador);
    definitions.set(ambassador.id,{...ambassador,printedAbilities:{
      ...ambassador.printedAbilities,diplomacy:2,intrigue:6,psi:3,
    }});
  }
  const declarations = new Map([["a",printing],...(paired ? [["b","owner:1241"] as const] : [])]);
  const scenario = withCapture ? `${mode}-${printing}` : withWar ? "war" : paired ? "paired" : printing;
  let engine=new Engine(`elder-faction-target-${scenario}-${resumed?"resumed":"resident"}`,manifest,roster,15,{catalog:definitions});
  const queue: Exchange[]=[];
  const decks=roster.map(({seatId,race})=>{
    const deck=starterDeck(race,manifest.deckMinimum);
    const declared = declarations.get(seatId);
    if (declared) {
      const filler=deck.cards.find(entry=>entry.count>=2 && !entry.definitionId.endsWith(".cruiser") && entry.definitionId!=="fixture.event.gain-one");
      assert.ok(filler && filler.count>1);
      filler.count-=withWar ? 2 : 1;
      deck.cards=deck.cards.filter(entry=>entry.count>0);
      if (withWar) deck.cards.push({definitionId:"fixture.event.force-war",count:1});
      deck.cards.push({definitionId:declared,count:1});
      if (withCapture && !deck.cards.some(entry=>entry.definitionId==="fixture.human.outpost")) {
        const spare=deck.cards.find(entry=>entry.count>=2 && entry.definitionId!=="fixture.event.gain-one" && !entry.definitionId.endsWith(".cruiser"));
        assert.ok(spare);
        spare.count--;
        deck.cards.push({definitionId:"fixture.human.outpost",count:1});
      }
    }
    if (doubleCapture && seatId==="c") {
      const spare=deck.cards.find(entry=>entry.count>=2 && entry.definitionId!=="fixture.event.gain-one" && !entry.definitionId.endsWith(".cruiser"));
      assert.ok(spare);
      spare.count--;
      deck.cards.push({definitionId:"fixture.event.force-war",count:1});
    }
    return deck;
  });
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(c=>c.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  function open() {
    const snapshot=json(engine.snapshot());
    engine=new Engine(snapshot.matchId,manifest,[],1,{catalog:definitions},json(snapshot));
    queue.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function views() {
    for(const {seatId} of roster) {
      queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  open();
  let next = 1;
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true) {
    const command: MatchCommand = {matchId:engine.state.matchId,commandId:"elder-reward-"+next++,
      expectedVersion:engine.state.version,kind,args};
    const before = json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    queue.push({request:{op:"apply",actor,command},context:{phase:before.phase,flow:before.pending?.resume?.flow},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
    if (!accepted) {
      const after = json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  }
  function choose(answer:string,accepted=true) {
    const pending=engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===answer),accepted,
      JSON.stringify({answer,placement:pending.prompt,options:pending.options.map(option=>option.id)}));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[answer]},accepted);
  }
  function seek(predicate:()=>boolean) {
    for (let i=0;!predicate();i++) {
      const p=engine.state.pending;
      const declaration = withWar && engine.state.turn === 2 && p?.kind === "declare"
        && (p.chooserSeat === "b" || (doubleCapture && p.chooserSeat === "c"))
        ? p.options.find(option=>option.id==="declare-war") : undefined;
      let warTarget: ChoiceOption | undefined;
      if (withWar && p?.resume.flow === "war-target") {
        const targetId = withCapture ? "war-loc:"+card("a","fixture.human.outpost") : "war-seat:a";
        warTarget = p.options.find(option=>option.id===targetId);
        if (withCapture && warTarget) choose("war-loc:"+card("a","fixture.human.cruiser"),false);
      }
      const option=declaration ?? warTarget ?? p?.options.find(option=>["pass","decline","none","done","sustain:none","free"].includes(option.id));
      assert.ok(i<60 && option,JSON.stringify(p));
      choose(option.id);
    }
  }

  function card(owner:string,definitionId:string) {
    const result=Object.values(engine.state.instances).find(card=>card.ownerSeat===owner&&card.definitionId===definitionId);
    assert.ok(result,definitionId);
    return result.id;
  }
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [index,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[index]});
  for (const {seatId,race} of roster) {
    const prefix="fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),
      otherIds:[card(seatId,declarations.get(seatId) ?? "fixture.conflict.diplomacy"),card(seatId,withCapture && seatId==="a" ? "fixture.human.outpost" : prefix+".cruiser"),card(seatId,opensWar(seatId) ? "fixture.event.force-war" : "fixture.event.gain-one")]});
  }
  if (withWar) {
    const warAction="play:"+card("a","fixture.event.force-war");
    seek(() => engine.state.pending?.options.some(option=>option.id===warAction) === true);
    choose(warAction);
    if (engine.state.pending?.kind === "target") choose(card("b","fixture.narn.ambassador"));
    if (doubleCapture) {
      const secondWar="play:"+card("c","fixture.event.force-war");
      seek(() => engine.state.pending?.options.some(option=>option.id===secondWar) === true);
      choose(secondWar);
      if (engine.state.pending?.kind === "target") choose(card("a","fixture.human.ambassador"));
    }
    assert.ok(engine.state.relations.some(relation=>relation.kind==="war"));
    if (withCapture) {
      const location = card("a","fixture.human.outpost");
      seek(() => engine.state.pending?.options.some(option=>option.id==="sponsor:"+location) === true);
      choose("sponsor:"+location);
      assert.equal(engine.state.instances[location].zone,"support");
    }
    seek(() => engine.state.turn===2 && engine.state.pending?.kind==="declare" && engine.state.pending.chooserSeat==="a");
  }
  const source = card("a",printing);
  const fleet = card("a","fixture.human.cruiser");
  if (withFleet) {
    choose("decline");
    const sponsor = "sponsor:"+fleet;
    seek(() => engine.state.pending?.options.some(option=>option.id===sponsor) === true);
    choose(sponsor);
    assert.equal(engine.state.instances[fleet].zone,"support");
    seek(() => engine.state.turn===2 && engine.state.pending?.chooserSeat==="a" && engine.state.pending?.kind==="declare");
  }
  const action="declare:"+source;
  for(let i=0;engine.state.pending?.kind==="declare" && engine.state.pending.chooserSeat!=="a";i++){
    assert.ok(i<4);
    choose("decline");
  }
  choose(action);
  assert.deepEqual(engine.state.pending?.options.map(option=>option.id),paired ? ["faction-target:c","faction-target:d"] : ["faction-target:b","faction-target:c"]);
  if (resumed) open();
  views();
  choose(paired ? "faction-target:b" : "faction-target:d",false);
  choose("faction-target:c");
  assert.equal(engine.state.conflicts.at(-1)?.targetFactionSeat,"c");
  const conflictId = engine.state.conflicts.at(-1)?.id;
  assert.ok(conflictId);
  let secondConflictId: string | undefined;
  if (paired) {
    seek(() => engine.state.pending?.kind === "declare" && engine.state.pending?.chooserSeat === "b");
    choose("declare:"+card("b","owner:1241"));
    if (engine.state.pending?.resume.flow === "faction-conflict-target") choose("faction-target:a");
    const second = engine.state.conflicts.find(entry=>entry.initiatorSeat==="b");
    assert.ok(second);
    assert.equal(second.targetFactionSeat,"a");
    secondConflictId=second.id;
  }
  const supportA = "support:"+card("a","fixture.human.ambassador")+":"+conflictId;
  function commitFleet(strength: number) {
    const fleetAction = "support:"+fleet+":"+conflictId;
    seek(() => engine.state.pending?.options.some(option=>option.id===fleetAction) === true);
    assert.equal(engine.state.pending?.options.find(option=>option.id===fleetAction)?.participationStrength,strength);
    choose(fleetAction);
  }
  if (leadTiming) {
    if (leadTiming === "committed") commitFleet(3);
    const ambassador = card("a","fixture.human.ambassador");
    const lead = "lead:"+ambassador+":"+fleet;
    seek(() => engine.state.pending?.options.some(option=>option.id===lead) === true);
    const quotedLead = engine.state.pending?.options.find(option=>option.id===lead);
    assert.equal(quotedLead?.actionOpportunity?.plans[0]?.fleet?.before.abilities.military,3);
    assert.equal(quotedLead?.actionOpportunity?.plans[0]?.fleet?.after.abilities.military,4);
    if (resumed) open();
    views();
    choose("lead:"+fleet+":"+ambassador,false);
    choose(lead);
    if (leadTiming === "ready") commitFleet(4);
  } else if (mode !== "untyped-loss") {
    seek(() => engine.state.pending?.options.some(option => option.id===supportA) === true);
    if (untyped) assert.equal(engine.state.pending?.options.find(option=>option.id===supportA)?.participationStrength,6);
    choose(supportA);
    if (untyped) {
      assert.equal(engine.state.pending?.resume.flow,"participation-ability");
      if (resumed) open();
      views();
      choose("military:military:full",false);
      choose("psi:psi:full");
      if (withFleet) {
        commitFleet(3);
        assert.equal(engine.state.conflicts.find(entry=>entry.id===conflictId)?.commitments.length,2);
      }
    }
  }
  if (secondConflictId) {
    const supportB = "support:"+card("b","fixture.narn.ambassador")+":"+secondConflictId;
    seek(() => engine.state.pending?.options.some(option=>option.id===supportB) === true);
    choose(supportB);
  }
  seek(() => engine.state.phase === "draw");
  const conflict = engine.state.conflicts.find(entry => entry.id === conflictId);
  const won = mode !== "untyped-loss";
  assert.equal(conflict?.won,won);
  const receipts = engine.state.operations.filter(operation => operation.conflictId === conflictId);
  if (won) {
    assert.deepEqual(receipts.map(operation=>operation.kind),["gainInfluence","loseInfluence","markGrant"]);
    assert.deepEqual(receipts.map(receipt=>receipt.amount),[1,1,-1]);
    assert.equal(receipts[2]?.removedPrinted,1);
    if (untyped) {
      assert.equal(conflict?.support,leadTiming ? 4 : withFleet ? 6 : 3);
      assert.equal(engine.state.instances[card("a",printing)].zone,"hand");
    }
  } else {
    assert.deepEqual(receipts.map(operation=>[operation.kind,operation.amount]),[
      ["powerBonus",-1],["loseInfluence",1],[mark+"Influence",1],
    ]);
    assert.equal(engine.state.instances[card("a",printing)].zone,"discard");
  }
  if (secondConflictId) {
    assert.equal(engine.state.conflicts.find(entry=>entry.id===secondConflictId)?.won,true);
    const second = engine.state.operations.filter(operation=>operation.conflictId===secondConflictId);
    assert.deepEqual(second.map(operation=>[operation.kind,operation.seatId,operation.amount]),[
      ["gainInfluence","b",1],["loseInfluence","a",1],["markGrant","a",-1],
    ]);
    assert.ok(engine.state.operations.indexOf(receipts[2]) < engine.state.operations.indexOf(second[0]));
  }

  views();
  if (resumed) open();
  if (withWar) {
    const war=engine.state.conflicts.find(entry=>entry.origin==="war" && entry.initiatorSeat==="b");
    assert.ok(war?.won);
    if (withCapture) {
      const location = engine.state.instances[card("a","fixture.human.outpost")];
      assert.equal(war.targetLocationId,location.id);
      const firstCaptor = captureFirst || !doubleCapture ? "b" : "c";
      const lastCaptor = captureFirst && doubleCapture ? "c" : "b";
      assert.equal(location.capturedFromSeat,doubleCapture ? firstCaptor : "a");
      assert.equal(location.controllerSeat,lastCaptor);
      assert.equal(location.captureMethod,"war");
      assert.equal(location.locationControlRevision,doubleCapture ? 2 : 1);
      const captured = engine.state.events.find(event=>event.summary.includes("is captured from A."));
      const rewarded = engine.state.events.find(event=>event.summary.includes("A receives the conflict reward"));
      assert.ok(captured && rewarded);
      assert.equal(captured.sequence < rewarded.sequence,captureFirst);
      if (doubleCapture) {
        const secondWar = engine.state.conflicts.find(entry=>entry.origin==="war" && entry.initiatorSeat==="c");
        assert.equal(secondWar?.targetLocationId,location.id);
        assert.equal(secondWar?.won,true);
        const recaptured = engine.state.events.find(event=>event.summary.includes(`is captured from ${firstCaptor.toUpperCase()}.`));
        assert.ok(recaptured && captured.sequence < recaptured.sequence);
        assert.ok(rewarded.sequence < recaptured.sequence);
      }
    } else {
      assert.equal(engine.state.operations.filter(operation=>operation.conflictId===war.id && operation.kind==="gainInfluence").length,1);
    }
  }
  seek(() => engine.state.turn === (withWar || withFleet ? 3 : 2));
  views();
  if (withFleet) {
    seek(() => engine.state.pending?.kind === "action");
    if (resumed) open();
    choose("pass");
    views();
  }
  if (mode === "untyped-win" && resumed) {
    seek(() => engine.state.turn === 2 && engine.state.pending?.kind === "declare" && engine.state.pending.chooserSeat === "a");
    open();
    choose(action);
    const replayed = engine.state.conflicts.find(entry=>entry.declaredTurn===2 && entry.cardInstanceId===card("a",printing));
    assert.ok(replayed && replayed.targetFactionSeat==="b");
    const supportAgain = "support:"+card("a","fixture.human.ambassador")+":"+replayed.id;
    seek(() => engine.state.pending?.options.some(option=>option.id===supportAgain) === true);
    choose(supportAgain);
    choose("intrigue:intrigue:full");
    seek(() => engine.state.phase === "draw");
    assert.equal(engine.state.instances[card("a",printing)].zone,"hand");
    assert.equal(engine.state.conflicts.find(entry=>entry.id===replayed.id)?.support,6);
    open();
    seek(() => engine.state.turn === 3);
  }
  check(`Faction conflict reward ${printing} / ${mode} / reload=${resumed}`,queue);
}
for (const resumed of [false,true]) {
  compareFactionConflictReward("owner:109","shadow",resumed);
  compareFactionConflictReward("owner:1241","vorlon",resumed);
  compareFactionConflictReward("owner:109","shadow",resumed,"paired");
  compareFactionConflictReward("owner:109","shadow",resumed,"war");
  compareFactionConflictReward("owner:109","shadow",resumed,"war-capture");
  compareFactionConflictReward("owner:1241","vorlon",resumed,"war-capture");
  compareFactionConflictReward("owner:109","shadow",resumed,"war-double-capture");
  compareFactionConflictReward("owner:1241","vorlon",resumed,"war-double-capture");
  for (const mode of ["untyped-win","untyped-loss","untyped-fleet","untyped-fleet-lead-ready","untyped-fleet-lead-committed"] as const) {
    compareFactionConflictReward("owner:108","shadow",resumed,mode);
    compareFactionConflictReward("owner:1242","vorlon",resumed,mode);
  }
}

function compareMixedWarPolitics(civilFirst: boolean, resumed: boolean, printing?: "owner:323" | "owner:1086" | "owner:227" | "owner:704" | "owner:1110", directCivilWar = false, raisedBefore = false) {
  const roster = [
    {seatId:"a", factionId:"human", race:"Human", displayName:"A", designations:[]},
    {seatId:"b", factionId:"narn", race:"Narn", displayName:"B", designations:[]},
    {seatId:"c", factionId:"third", race:"Human", displayName:"C", designations:[]},
  ];
  const forceWar = "fixture.event.force-war";
  const reunify = "fixture.event.end-civil-war";
  const civilWar = "fixture.event.civil-war";
  const signed = printing==="owner:227";
  const signedUnrest = printing==="owner:1110";
  const directUnrest = signedUnrest || printing==="owner:704";
  const foreignActor = printing || directCivilWar ? "b" : "a";
  const openingEvent = (seat: string) => {
    if (printing==="owner:704" && seat==="b") return "published.not-meant-to-be";
    if (raisedBefore && seat==="b") return "owner:704";
    if (directCivilWar && seat!=="b") return civilWar;
    if (seat==="c" || seat===foreignActor) return forceWar;
    return printing ?? "fixture.event.gain-one";
  };
  const decks = roster.map(({seatId,race}) => {
    const deck = starterDeck(race,manifest.deckMinimum);
    const spare = deck.cards.find(entry=>entry.count>=2
      && !entry.definitionId.endsWith(".cruiser")
      && entry.definitionId!=="fixture.event.gain-one"
      && entry.definitionId!=="fixture.conflict.diplomacy");
    assert.ok(spare);
    const event = openingEvent(seatId);
    if (event!=="fixture.event.gain-one") {
      spare.count--;
      deck.cards.push({definitionId:event,count:1});
    }
    if (!printing && seatId==="c") {
      spare.count--;
      deck.cards.push({definitionId:reunify,count:1});
    }
    deck.cards=deck.cards.filter(entry=>entry.count>0);
    return deck;
  });
  const ids = [...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id=>[id,catalog.get(id)]));
  const name = directUnrest ? `${signedUnrest?"Political Realignment":"Internal Strife"} / decrease=${civilFirst} / raised=${raisedBefore} / reload=${resumed}`
    : printing==="owner:323" ? `Declaration of War at tension five / reload=${resumed}`
    : signed ? `Changing Opinion ${civilFirst?"−1":"+1"} / reload=${resumed}`
      : printing==="owner:1086" ? `Personal Insult toward ${civilFirst?"another Human faction":"Narn"} / reload=${resumed}`
      : `${directCivilWar?"Direct civil war":"mixed war"} / ${civilFirst?"civil-first":"foreign-first"} / reload=${resumed}`;
  let engine = new Engine(name,manifest,roster,15,{catalog});
  const trace: Exchange[] = [];
  const open = () => {
    engine = load(json(engine.snapshot()));
    recordFixtureCheckpoint(trace,engine,{eventCatalog,deckCatalogOrder:ids});
  };
  const run = (actor:string,kind:string,args:Record<string,unknown>,accepted=true) => {
    const command = {kind,args,matchId:engine.state.matchId,
      commandId:`mixed-war-${trace.length}`,expectedVersion:engine.state.version} as MatchCommand;
    const before = accepted ? undefined : json(engine.snapshot());
    const result = recordFixtureCommand(trace,engine,actor,command);
    assert.equal(result.ok,accepted,JSON.stringify(result));
    if (before) {
      const after = json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  };
  const choose = (id:string,accepted=true) => {
    const pending = engine.state.pending;
    assert.ok(pending);
    assert.equal(pending.options.some(option=>option.id===id),accepted,id);
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},accepted);
  };
  const seek = (predicate:()=>boolean) => {
    for (let step=0;!predicate();step++) {
      const option = engine.state.pending?.options.find(entry=>
        ["pass","decline","none","sustain:none","free","done"].includes(entry.id));
      assert.ok(step<70 && option,JSON.stringify(engine.state.pending));
      choose(option.id);
    }
  };
  const card = (seat:string,definitionId:string) => {
    const entry = Object.values(engine.state.instances).find(card=>card.ownerSeat===seat && card.definitionId===definitionId);
    assert.ok(entry,definitionId);
    return entry.id;
  };
  const views = () => {
    for (const {seatId} of roster) {
      trace.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  };
  open();
  for (const {seatId} of roster) run(seatId,"acknowledge",{});
  for (const [index,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[index]});
  for (const {seatId,race} of roster) {
    const prefix = "fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),otherIds:[
      card(seatId,prefix+".cruiser"),card(seatId,openingEvent(seatId)),
      card(seatId,"fixture.conflict.diplomacy"),
    ]});
  }
  if (directUnrest) {
    const source = card("a",printing);
    const action = "play:"+source;
    if (signedUnrest) {
      seek(()=>engine.state.pending?.chooserSeat==="a" && engine.state.pending?.options.some(option=>option.id==="build")===true);
      choose("build");
    }
    if (raisedBefore) {
      const raise = "play:"+card("b","owner:704");
      seek(()=>engine.state.pending?.options.some(option=>option.id===raise)===true);
      choose(raise);
      choose(card("a","fixture.human.ambassador"));
      assert.equal(engine.state.factions.find(seat=>seat.seatId==="a")?.unrest,2);
    }
    seek(()=>engine.state.pending?.options.some(option=>option.id===action)===true);
    if (resumed) open();
    choose(action);
    assert.equal(engine.state.pending?.resume.flow,"target");
    if (resumed) open();
    views();
    choose(card("b","fixture.narn.cruiser"),false);
    const recipient = signedUnrest ? "a" : "b";
    choose(card(recipient,`fixture.${signedUnrest?"human":"narn"}.ambassador`));
    if (signedUnrest) {
      assert.equal(engine.state.pending?.resume.flow,"signed-delta");
      if (resumed) open();
      views();
      choose("delta:+2",false);
      choose(civilFirst?"delta:-1":"delta:+1");
    }
    assert.equal(engine.state.factions.find(seat=>seat.seatId===recipient)?.unrest,civilFirst?1:2);
    const play = engine.state.eventPlays.at(-1)!;
    assert.equal(play.influencePaid,signedUnrest?5:1);
    assert.deepEqual(play.operationIds,[]);
    assert.deepEqual(engine.state.changeLog.map(change=>[change.kind,change.unrestSeatId,change.amount]),
      raisedBefore?[["unrest",recipient,1],["unrest",recipient,-1]]:civilFirst?[]:[["unrest",recipient,1]]);
    if (resumed) open();
    views();
    if (!signedUnrest) {
      const counter = "play:"+card("b","published.not-meant-to-be");
      seek(()=>engine.state.pending?.options.some(option=>option.id===counter)===true);
      choose(counter);
      assert.equal(engine.state.eventPlays.at(-1)?.reversed,true);
      assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.unrest,2);
      assert.equal(engine.state.changeLog.at(-1)?.reversed,false);
      if (resumed) open();
    }
    choose("pass");
    for (const audience of ["public","audit"] as const) {
      trace.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(name,trace);
    return;
  }
  for (const actor of civilFirst ? ["c",foreignActor] : [foreignActor,"c"]) {
    const source = card(actor,openingEvent(actor));
    const action = "play:"+source;
    seek(()=>engine.state.pending?.options.some(option=>option.id===action)===true);
    if (directCivilWar && actor==="c") {
      if (resumed) open();
      choose(action);
      assert.equal(engine.state.instances[source].zone,"discard");
      assert.deepEqual(engine.state.eventPlays.at(-1)?.operationIds,[]);
      assert.equal(engine.state.events.filter(event=>event.summary==="Human enters civil war.").length,1);
      views();
      continue;
    }
    choose(action);
    assert.equal(engine.state.pending?.resume.flow,"target");
    if (resumed) open();
    views();
    const target = engine.state.factions.find(seat=>seat.seatId===(actor==="a"?"b":"a"))?.ambassadorInstanceId;
    const own = engine.state.factions.find(seat=>seat.seatId===actor)?.ambassadorInstanceId;
    assert.ok(target && own);
    choose(own,false);
    choose(target);
  }
  if (directCivilWar) {
    const relations = json(engine.state.relations);
    const unrest = engine.state.factions.map(faction=>faction.unrest);
    const repeated = "play:"+card("a",civilWar);
    seek(()=>engine.state.pending?.options.some(option=>option.id===repeated)===true);
    if (resumed) open();
    choose("play:"+card("c",civilWar),false);
    choose(repeated);
    assert.deepEqual(engine.state.relations,relations);
    assert.deepEqual(engine.state.factions.map(faction=>faction.unrest),unrest);
    assert.equal(engine.state.events.filter(event=>event.summary==="Human enters civil war.").length,1);
  }
  const ambassador = (seat:string) => {
    const id = engine.state.factions.find(faction=>faction.seatId===seat)?.ambassadorInstanceId;
    assert.ok(id);
    return id;
  };
  if (printing==="owner:1086" || printing==="owner:227") {
    const source = card("a",printing);
    const play = "play:"+source;
    seek(()=>engine.state.pending?.options.some(option=>option.id===play)===true);
    choose(play);
    assert.deepEqual(new Set(engine.state.pending?.options.map(option=>option.id)),
      new Set([ambassador("b"),ambassador("c")]));
    if (resumed) open();
    views();
    choose(ambassador("a"),false);
    const seat = engine.state.factions.find(faction=>faction.seatId==="a");
    assert.ok(seat);
    const applied = seat.appliedInfluence;
    const target = civilFirst ? "c" : "b";
    const expectedKeys = civilFirst ? ["Human->Human","Human->Human"] : ["Human->Narn","Narn->Human"];
    const before = engine.state.changeLog.length;
    choose(ambassador(target));
    if (signed) {
      assert.equal(engine.state.pending?.resume.flow,"signed-delta");
      assert.deepEqual(engine.state.pending?.options.map(option=>option.id),["delta:+1","delta:-1"]);
      assert.equal(engine.state.factions.find(faction=>faction.seatId==="a")?.appliedInfluence,applied);
      assert.equal(engine.state.changeLog.length,before);
      if (resumed) open();
      views();
      choose("delta:+2",false);
      choose(civilFirst ? "delta:-1" : "delta:+1");
    }
    assert.equal(engine.state.instances[source].zone,"discard");
    assert.equal(engine.state.factions.find(faction=>faction.seatId==="a")?.appliedInfluence,applied+1);
    const changes = engine.state.changeLog.slice(before);
    assert.deepEqual(changes.map(change=>change.tensionKey),signed ? expectedKeys.slice(0,1) : expectedKeys);
    assert.deepEqual(changes.map(change=>change.amount),signed ? [civilFirst?-1:1] : [1,1]);
    assert.equal(engine.state.tensions[expectedKeys[0]],civilFirst ? signed?1:4 : 3);
    if (resumed) open();
    seek(()=>engine.state.turn===2 && engine.state.pending?.kind==="declare");
    while (engine.state.pending?.kind==="declare") {
      const actor = engine.state.pending.chooserSeat;
      choose(actor==="b"?"declare-war":"decline");
      if (engine.state.pending?.resume.flow==="war-target") choose("war-seat:a");
    }
    seek(()=>engine.state.phase==="draw");
    assert.equal(engine.state.tensions["human->Narn"],3);
    if (resumed) open();
    views();
    seek(()=>engine.state.turn===3 && engine.state.pending?.kind==="declare");
    check(name,trace);
    return;
  }
  if (printing==="owner:323") {
    const source = card("a",printing);
    const play = "play:"+source;
    for (let turn=2;turn<=4;turn++) {
      seek(()=>engine.state.turn===turn && engine.state.pending?.kind==="declare");
      while (engine.state.pending?.kind==="declare") {
        const actor = engine.state.pending.chooserSeat;
        choose(actor==="a"?"decline":"declare-war");
        if (engine.state.pending?.resume.flow==="war-target") choose("war-seat:a");
      }
      if (turn===4) {
        assert.equal(engine.state.tensions["human->Narn"],4);
        seek(()=>engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat==="a");
        choose(play,false);
      }
      seek(()=>engine.state.phase==="draw");
    }
    assert.equal(engine.state.tensions["human->Narn"],5);
    assert.equal(engine.state.tensions["human->third"],5);
    seek(()=>engine.state.turn===5 && engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat==="a");
    choose(play);
    assert.deepEqual(new Set(engine.state.pending?.options.map(option=>option.id)),
      new Set([ambassador("b"),ambassador("c")]));
    if (resumed) open();
    views();
    choose(ambassador("a"),false);
    const seat = engine.state.factions.find(faction=>faction.seatId==="a");
    assert.ok(seat);
    const applied = seat.appliedInfluence;
    choose(ambassador("b"));
    assert.equal(engine.state.factions.find(faction=>faction.seatId==="a")?.appliedInfluence,applied);
    assert.equal(engine.state.instances[ambassador("a")].rotated,true);
    assert.equal(engine.state.instances[source].zone,"discard");
    assert.deepEqual(engine.state.relations.at(-1)?.parties,["a","b"]);
    assert.deepEqual(engine.state.eventPlays.at(-1)?.operationIds,[]);
    if (resumed) open();
    views();
    seek(()=>engine.state.turn===6 && engine.state.pending?.kind==="declare");
    check(name,trace);
    return;
  }
  assert.deepEqual(engine.state.civilWarRaces,["Human"]);
  const foreign = engine.state.relations.find(entry=>entry.parties.includes("b"));
  assert.deepEqual(foreign?.parties,directCivilWar?["a","b"]:["b","a"]);
  assert.deepEqual(foreign?.civilWarRacesAtCreation,civilFirst?["Human"]:[]);
  assert.equal(engine.state.relations.length,2);
  if (resumed) open();
  seek(()=>engine.state.turn===2 && engine.state.pending?.kind==="declare");
  while (engine.state.pending?.kind==="declare") {
    const actor = engine.state.pending.chooserSeat;
    choose(actor==="a"?"decline":"declare-war");
    if (actor!=="a" && engine.state.pending?.resume.flow==="war-target") {
      if (resumed) open();
      views();
      choose("war-seat:a");
    }
  }
  seek(()=>engine.state.phase==="draw");
  const warKeys = engine.state.changeLog.filter(change=>change.kind==="tension" && change.turn===2).map(change=>change.tensionKey);
  assert.deepEqual([...warKeys].sort(),["human->Narn","human->third"]);
  assert.ok(engine.state.conflicts.filter(conflict=>conflict.war).every(conflict=>conflict.won));
  if (resumed) open();
  views();
  if (directCivilWar) {
    seek(()=>engine.state.turn===3 && engine.state.pending?.kind==="declare");
    assert.deepEqual(engine.state.civilWarRaces,["Human"]);
    assert.equal(engine.state.relations.length,2);
    views();
    check(name,trace);
    return;
  }
  const peace = "play:"+card("c",reunify);
  seek(()=>engine.state.turn===3 && engine.state.pending?.options.some(option=>option.id===peace)===true);
  choose(peace);
  assert.deepEqual(engine.state.civilWarRaces,[]);
  assert.deepEqual(engine.state.relations,[foreign]);
  assert.equal(engine.state.tensions["Human->Narn"],3);
  if (resumed) open();
  views();
  seek(()=>engine.state.turn===4 && engine.state.pending?.kind==="declare" && engine.state.pending.chooserSeat==="b");
  choose("declare-war");
  if (engine.state.pending?.resume.flow==="war-target") choose("war-seat:a");
  assert.ok(engine.state.conflicts.some(conflict=>
    conflict.declaredTurn===4 && conflict.war && conflict.initiatorSeat==="b" && conflict.targetFactionSeat==="a"));
  views();
  check(name,trace);
}
for (const civilFirst of [false,true]) {
  for (const resumed of [false,true]) {
    compareMixedWarPolitics(civilFirst,resumed);
    compareMixedWarPolitics(civilFirst,resumed,undefined,true);
  }
}
for (const resumed of [false,true]) {
  compareMixedWarPolitics(false,resumed,"owner:323");
  for (const civilFirst of [false,true]) compareMixedWarPolitics(civilFirst,resumed,"owner:1086");
  for (const civilFirst of [false,true]) compareMixedWarPolitics(civilFirst,resumed,"owner:227");
  compareMixedWarPolitics(false,resumed,"owner:704");
  for (const decrease of [false,true]) compareMixedWarPolitics(decrease,resumed,"owner:1110");
  compareMixedWarPolitics(true,resumed,"owner:1110",false,true);
}

function compareTensionReversal(resumed: boolean, fromConflict = false, halve = false) {
  const manifest = resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const isn = "owner:673";
  const insult = "owner:1086";
  const conflictPrinting = halve ? "owner:1408" : "fixture.conflict.diplomacy";
  const definitions = new Map(catalog);
  if (fromConflict && !halve) {
    const conflict = definitions.get(conflictPrinting);
    assert.ok(conflict);
    definitions.set(conflictPrinting,{
      ...conflict,behaviorRefsByRuleset:{[manifest.rulesetId]:"fixture.conflict.raises-tensions"},
    });
  }
  const decks = roster.map(({seatId,race}) => {
    const deck = starterDeck(race,manifest.deckMinimum);
    if (seatId==="b" && fromConflict && !halve) return deck;
    const filler = deck.cards.find(entry=>entry.count>=2 && !entry.definitionId.endsWith(".diplomat")
      && !entry.definitionId.endsWith(".cruiser") && entry.definitionId!=="fixture.event.gain-one");
    assert.ok(filler);
    filler.count--;
    deck.cards.push({definitionId:seatId==="a" ? isn : halve ? conflictPrinting : insult,count:1});
    if (halve && seatId==="a") {
      const spare = deck.cards.find(entry=>entry.definitionId==="fixture.event.reverse-build");
      assert.ok(spare);
      spare.count--;
      deck.cards = deck.cards.filter(entry=>entry.count>0);
      deck.cards.push({definitionId:insult,count:1});
    }
    return deck;
  });
  const ids = [...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  const name = `ISN reverses a tension change from ${halve ? "Strange Bedfellows" : fromConflict ? "conflict resolution" : "Personal Insult"} / reload=${resumed}`;
  let engine = new Engine(name,manifest,roster,15,{catalog:definitions});
  const trace: Exchange[] = [];
  const open = () => {
    engine = loadWithCatalog(json(engine.snapshot()),definitions);
    recordFixtureCheckpoint(trace,engine,{eventCatalog,deckCatalogOrder:ids});
  };
  const run = (actor:string,kind:string,args:Record<string,unknown>,error?:string) => {
    const command = {kind,args,matchId:engine.state.matchId,
      commandId:`tension-reversal-${trace.length}`,expectedVersion:engine.state.version} as MatchCommand;
    const before = error ? json(engine.snapshot()) : undefined;
    const result = recordFixtureCommand(trace,engine,actor,command);
    assert.equal(result.error?.message,error,JSON.stringify(result));
    assert.equal(result.ok,!error);
    if (before) {
      const after = json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  };
  const choose = (id:string,error?:string) => {
    const pending = engine.state.pending;
    assert.ok(pending?.options.some(option=>option.id===id),JSON.stringify({id,pending}));
    run(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[id]},error);
  };
  const seek = (predicate:()=>boolean) => {
    for (let step=0;!predicate();step++) {
      const pending = engine.state.pending;
      const option = pending?.options.find(entry=>
        (pending.chooserSeat==="a" && pending.kind==="action" && entry.id==="build"
          && engine.state.factions[0].influenceRating<8)) ?? pending?.options.find(entry=>
        ["pass","decline","none","sustain:none","free","done"].includes(entry.id));
      assert.ok(step<80 && option,JSON.stringify(pending));
      choose(option.id);
    }
  };
  const card = (seat:string,definitionId:string) => {
    const entry = Object.values(engine.state.instances).find(card=>card.ownerSeat===seat && card.definitionId===definitionId);
    assert.ok(entry,definitionId);
    return entry.id;
  };
  const views = () => {
    for (const {seatId} of roster) {
      trace.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  };
  open();
  for (const {seatId} of roster) run(seatId,"acknowledge",{});
  for (const [index,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[index]});
  for (const {seatId,race} of roster) {
    const prefix = "fixture."+race.toLowerCase();
    run(seatId,"selectOpening",{ambassadorId:card(seatId,prefix+".ambassador"),otherIds:[
      card(seatId,prefix+".cruiser"),
      card(seatId,seatId==="a" ? isn : fromConflict ? conflictPrinting : insult),
      card(seatId,seatId==="a" ? halve ? insult : "fixture.event.gain-one" : prefix+".diplomat"),
    ]});
  }
  const group = card("a",isn);
  const sponsor = "sponsor:"+group;
  const activate = "activate:"+group;
  const offered = (id:string) => engine.state.pending?.options.some(option=>option.id===id)===true;
  seek(()=>offered(sponsor));
  choose(sponsor);
  assert.equal(engine.state.instances[group].zone,"support");
  assert.equal(engine.state.ongoingSponsorships.at(-1)?.paid,8);
  seek(()=>offered(activate));
  if (resumed) open();
  choose(activate,"There is no tension change to reverse.");
  assert.equal(engine.state.instances[group].rotated,false);
  if (halve) {
    const raise = "play:"+card("a",insult);
    seek(()=>offered(raise));
    choose(raise);
    assert.equal(engine.state.tensions["Narn->Human"],3);
    assert.equal(engine.state.tensions["Human->Narn"],3);
    seek(()=>engine.state.pending?.kind==="action" && engine.state.pending.chooserSeat==="a");
  }
  choose("pass");
  if (fromConflict) {
    const declaredTurn = engine.state.turn+1;
    const conflict = card("b",conflictPrinting);
    const declare = "declare:"+conflict;
    seek(()=>engine.state.turn===declaredTurn && offered(declare));
    if (halve) {
      const pending = engine.state.pending;
      assert.ok(pending);
      run("b","submitChoice",{decisionId:pending.decisionId,optionIds:["declare:"+card("b","fixture.narn.cruiser")]},
        "That is not a legal choice.");
    }
    choose(declare);
    const id = engine.state.conflicts.find(entry=>entry.cardInstanceId===conflict)?.id;
    assert.ok(id);
    const support = "support:"+card("b","fixture.narn.ambassador")+":"+id;
    seek(()=>offered(support));
    choose(support);
    seek(()=>engine.state.phase==="draw");
    assert.equal(engine.state.conflicts.find(entry=>entry.id===id)?.won,true);
    assert.equal(engine.state.tensions["Narn->Human"],halve ? 1 : 3);
    if (halve) {
      assert.equal(engine.state.tensions["Human->Narn"],1);
      assert.deepEqual(engine.state.changeLog.map(change=>change.amount),[1,1,-2,-2]);
      if (resumed) open();
      views();
    }
    seek(()=>engine.state.turn===declaredTurn+1 && offered(activate));
  } else {
    const increase = "play:"+card("b",insult);
    seek(()=>offered(increase));
    choose(increase);
  }
  assert.deepEqual(engine.state.changeLog.map(change=>change.tensionKey),
    halve ? ["Human->Narn","Narn->Human","Narn->Human","Human->Narn"]
      : fromConflict ? ["Narn->Human"] : ["Narn->Human","Human->Narn"]);
  if (resumed) open();
  views();
  choose(activate);
  assert.equal(engine.state.instances[group].rotated,true);
  assert.equal(engine.state.tensions["Narn->Human"],halve ? 1 : fromConflict ? 2 : 3);
  assert.equal(engine.state.tensions["Human->Narn"],halve ? 3 : 2);
  const reversalFlags = halve ? [false,false,false,true] : fromConflict ? [true] : [false,true];
  assert.deepEqual(engine.state.changeLog.map(change=>change.reversed),reversalFlags);
  if (resumed) open();
  views();
  const nextTurn = engine.state.turn+1;
  seek(()=>engine.state.turn===nextTurn && engine.state.pending?.kind==="declare");
  seek(()=>engine.state.turn===nextTurn && offered(activate));
  assert.equal(engine.state.instances[group].rotated,false);
  if (!halve) {
    choose(activate,"There is no tension change to reverse.");
    assert.deepEqual(engine.state.changeLog.map(change=>change.reversed),reversalFlags);
  }
  views();
  check(name,trace);
}
for (const resumed of [false,true]) {
  compareTensionReversal(resumed);
  compareTensionReversal(resumed,true);
  compareTensionReversal(resumed,true,true);
}

function compareCrusadeOpening(hostDefinition: string, keyword: string, privateRandom: boolean, scenario?: "replacement" | "gameplay" | "named-replacement" | "succession" | "corporation-draw" | "forced-war" | "forced-civil-war" | "forced-war-isa" | "war-before-isa" | "voluntary-isa-war" | "voluntary-isa-civil-war", resumeSuccession = true) {
  const definitions = new Map(catalog);
  const openingReplacement = scenario==="named-replacement" || scenario==="succession";
  const succession = scenario==="succession";
  const warBeforeIsa = scenario === "war-before-isa";
  const voluntaryCivilWar = scenario === "voluntary-isa-civil-war";
  const voluntaryWar = scenario === "voluntary-isa-war" || voluntaryCivilWar;
  const ally = voluntaryCivilWar ? "c" : "b";
  const warWithIsa = scenario === "forced-war-isa" || warBeforeIsa || voluntaryWar;
  const warScenario = scenario === "forced-war" || scenario === "forced-civil-war" || warWithIsa;
  const corporationDraw = scenario === "corporation-draw" || warScenario;
  if (warScenario) {
    const doubleEvent = definitions.get("fixture.event.double")!;
    const windfall = definitions.get("fixture.event.gain-one")!;
    definitions.set(doubleEvent.id, {...windfall, id:doubleEvent.id, identityKey:doubleEvent.identityKey});
  }
  if (voluntaryWar) {
    // Use the same draw slot to exercise the voluntary declaration opcode.
    const forced = definitions.get("fixture.event.force-war")!;
    const declaration = definitions.get("fixture.event.war")!;
    definitions.set(forced.id, {...declaration, id:forced.id,identityKey:forced.identityKey});
    const boost = definitions.get("fixture.event.boost")!;
    const windfall = definitions.get("fixture.event.gain-one")!;
    definitions.set(boost.id,{...windfall,id:boost.id,identityKey:boost.identityKey});
  }
  const gameplay = scenario==="gameplay" || openingReplacement || corporationDraw;
  const base = catalog.get(openingReplacement?"fixture.human.diplomat":gameplay?"fixture.conflict.diplomacy":"fixture.crusade.asset")!;
  if (openingReplacement) {
    const officer=catalog.get("fixture.human.officer")!;
    definitions.set(officer.id,{...officer,name:"Ko'Dath"});
  }
  const supplies = Array.from({length:8},(_,index)=>{
    const id = `fixture.parity-crusade-${index}`;
    definitions.set(id,{
      ...base,id,identityKey:id,name:openingReplacement?"Na'Toth":`Pile fixture ${index}`,
      ...(openingReplacement?{
        identityClass:"multiple",personalityKey:null,
        behaviorRefsByRuleset:{"published-original-v1":"character.natoth"},
      }:{}),
      boldTraits:index===0 || gameplay?[]:[keyword.toLowerCase()],
      normalizedTraits:index===0 || gameplay?[keyword]:[],
    });
    return {definitionId:id,count:3};
  });
  let reference = new Engine(`resident-crusade-${keyword.toLowerCase()}`,manifest,[
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
    {seatId:"c",factionId:"third",race:"Human",displayName:"C",designations:[]},
  ],53,{catalog:definitions});
  // Keep the first ordinary draws within the ported card families on this trace.
  if (privateRandom) reference.state.privateRandom = {...privateFixture,counter:gameplay?97:0};
  const saved = () => json(reference.snapshot());
  const restore = (state: MatchState) => new Engine(state.matchId,state.manifest,[],1,{catalog:definitions},json(state));
  const queue: Exchange[] = [];
  const deck = starterDeck("Human",70);
  deck.cards = [...deck.cards,{definitionId:hostDefinition,count:1},...supplies];
  if (corporationDraw) {
    deck.cards = deck.cards.flatMap(card => card.definitionId === "fixture.event.gain-one"
      ? [{...card,count:card.count-1},{definitionId:"owner:707",count:1}]
      : [card]);
  }
  const rivalDeck = starterDeck("Narn",45);
  const thirdDeck = starterDeck("Human",45);
  if (voluntaryCivilWar) {
    thirdDeck.cards = thirdDeck.cards.map(card => card.definitionId === "fixture.event.gain-one"
      ? {...card,definitionId:"fixture.event.join-isa"}
      : card);
  }
  const deckCatalogOrder = [...new Set([...deck.cards,...rivalDeck.cards].map(card=>card.definitionId))]
    .sort((a,b)=>a.localeCompare(b));
  const eventCatalog = Object.fromEntries(deckCatalogOrder.map(id=>[id,definitions.get(id)]));
  const open = (snapshot = saved()) =>
    queue.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder},expected:ok(null)});
  const command = (id:string,kind:string,args:Record<string,unknown>):MatchCommand=>({
    matchId:reference.state.matchId,commandId:id,expectedVersion:reference.state.version,kind,args,
  });
  function snapshot() {
    const state = saved();
    const recipients = ["a","b","c","spectator"];
    const views = recipients.map(recipient=>json(reference.project(recipient)));
    queue.push({request:{op:"snapshot"},expected:ok(state),inspect:actual=>{
      // TypeScript drops absent optional keys on reload, which can reorder fields revealed later.
      if (!warScenario) assert.equal(JSON.stringify(actual),JSON.stringify(state));
      const resumed = restore(actual as MatchState);
      for (const [i,recipient] of recipients.entries()) {
        assert.deepStrictEqual(json(resumed.project(recipient)),views[i]);
      }
    }});
  }
  function apply(actor:string, cmd:MatchCommand, error?:string) {
    const result = json(reference.apply(actor,cmd));
    assert.equal(result.ok,error===undefined);
    assert.equal(result.error?.message,error);
    queue.push({request:{op:"apply",actor,command:cmd},expected:ok({status:"recorded",result})});
    snapshot();
  }
  open();
  apply("a",command("crusade-ack-a","acknowledge",{}));
  apply("b",command("crusade-ack-b","acknowledge",{}));
  if (keyword==="Crusade") apply("c",command("crusade-final-ack","acknowledge",{}));
  apply("a",command("crusade-deck-a","submitDeck",{deck}));
  apply("b",command("crusade-deck-b","submitDeck",{deck:rivalDeck}));
  const owned = (actor:string) => Object.values(reference.state.instances).filter(card=>card.ownerSeat===actor);
  const instance = (actor:string,id:string) => owned(actor).find(card=>card.definitionId===id)!.id;
  const opening = (actor:string,race:string) => ({
    ambassadorId:instance(actor,`fixture.${race}.ambassador`),
    otherIds:[`fixture.${race}.diplomat`,`fixture.${race}.cruiser`,warWithIsa && actor===ally?"fixture.event.join-isa":"fixture.event.gain-one"].map(id=>instance(actor,id)),
  });
  const selection = {
    ...opening("a","human"),
    ...(openingReplacement?{otherIds:["fixture.human.officer","fixture.human.cruiser",succession?"fixture.event.replace":"fixture.event.gain-one"].map(id=>instance("a",id))}:{}),
    ...(corporationDraw ? {
      otherIds: [instance("a","fixture.human.diplomat"),instance("a",warWithIsa?"fixture.event.isa":"fixture.human.cruiser"),instance("a","owner:707")],
    } : {}),
    crusadeId:instance("a",hostDefinition),
  };
  const suppliesIds = new Set(supplies.map(card=>card.definitionId));
  const candidates = owned("a").filter(card=>suppliesIds.has(card.definitionId)).map(card=>card.id);
  const chosen = candidates.slice(0,20).reverse();
  const reject = (id:string,pileIds:unknown,message:string) =>
    apply("a",command(id,"selectOpening",{...selection,pileIds}),message);
  reject("crusade-duplicate",[...chosen.slice(1),chosen[1]],"Choose each Crusade pile card once.");
  reject("crusade-short",chosen.slice(1),"Crusade pile must contain at least 20 eligible cards after extraction (D04).");
  reject("crusade-small-deck",candidates.slice(0,21),"After Crusade extraction, at least 70 cards must remain in the draw deck (D04).");
  reject("crusade-foreign",[...chosen.slice(1),opening("b","narn").ambassadorId],"Crusade pile cards must have the matching boldface keyword.");
  apply("a",command("crusade-in-hand","selectOpening",{
    ...selection,otherIds:[...selection.otherIds.slice(0,2),selection.crusadeId],pileIds:chosen,
  }),"A Crusade is not one of the three opening-hand cards (D04).");
  const beforePrompt = saved();
  const guided = command("crusade-guided","selectOpening",selection);
  apply("a",guided);
  const pending = saved();
  const choice = pending.pending!;
  assert.equal(choice.resume.flow,"crusade-pile");
  assert.deepStrictEqual(choice.options.map(option=>option.id),candidates);
  assert.equal(choice.min,20);
  assert.equal(choice.max,20);
  assert.deepStrictEqual(pending.instances,beforePrompt.instances);
  assert.deepStrictEqual(pending.randomLog,beforePrompt.randomLog);
  assert.equal(reference.project("a").pending?.decision?.options.length,candidates.length);
  for (const recipient of ["b","spectator"]) {
    assert.equal(reference.project(recipient).pending?.decision,null);
  }
  reference = restore(pending);
  open();
  queue.push({request:{op:"decision-stamp"},expected:ok({version:pending.version,decisionId:choice.decisionId})});
  apply("a",guided);
  const respond = (id:string) => command(id,"submitChoice",{decisionId:choice.decisionId,optionIds:chosen});
  apply("b",respond("crusade-not-chooser"),"It is not your decision.");
  const stale = respond("crusade-stale-decision");
  stale.args.decisionId = "dec-invalid";
  apply("a",stale,"That decision is no longer current.");
  const short = respond("crusade-short-answer");
  short.args.optionIds = chosen.slice(1);
  apply("a",short,"Choose a legal number of options.");
  const hidden = respond("crusade-hidden-option");
  hidden.args.optionIds = [...chosen.slice(1),opening("b","narn").ambassadorId];
  apply("a",hidden,"That is not a legal choice.");
  const duplicate = respond("crusade-duplicate-option");
  duplicate.args.optionIds = [...chosen.slice(1),chosen[1]];
  apply("a",duplicate,"Choose each Crusade pile card once.");
  apply("b",command("crusade-awaiting-answer","selectOpening",opening("b","narn")),"Finish the Crusade pile choice first.");
  const beforeAnswer = saved();
  const answer = respond("crusade-answer");
  const alteredPrompt = saved();
  alteredPrompt.pending!.options.pop();
  open(alteredPrompt);
  queue.push({request:{op:"apply",actor:"a",command:answer},expected:ok({status:"needs-gameplay"})});
  queue.push({request:{op:"snapshot"},expected:ok(alteredPrompt)});
  if (keyword==="Legacy") {
    const nearExhaustion = saved();
    nearExhaustion.privateRandom!.counter = Number.MAX_SAFE_INTEGER - 25;
    reference = restore(nearExhaustion);
    open();
    apply("a",respond("crusade-answer-rng-exhausted"),"Invalid private random state.");
    assert.deepStrictEqual(saved().pending,nearExhaustion.pending);
    assert.deepStrictEqual(saved().privateRandom,nearExhaustion.privateRandom);
    reference = restore(beforeAnswer);
  }
  open();
  apply("a",answer);
  assert.equal(reference.state.pending,null);
  assert.deepStrictEqual(reference.state.currentArgs,answer.args);
  assert.deepStrictEqual(new Set(reference.state.crusadeOrder.a),new Set(chosen));
  assert.deepStrictEqual(reference.state.randomLog.slice(0,beforeAnswer.randomLog.length),beforeAnswer.randomLog);
  const resolved = saved();
  reference = restore(resolved);
  open();
  apply("a",answer);
  assert.equal(reference.state.version,resolved.version);
  apply("b",command("crusade-follow-guided","selectOpening",opening("b","narn")));
  assert.deepStrictEqual(reference.state.crusadeOrder.a,resolved.crusadeOrder.a);
  if (gameplay) {
    apply("c",command("mounted-game-deck-c","submitDeck",{deck:thirdDeck}));
    apply("c",command("mounted-game-opening-c","selectOpening",opening("c","human")));
    const host = selection.crusadeId;
    const drawId = `crusade-draw:${host}:1`;
    for (let i=0;reference.state.pending?.chooserSeat!=="a";i++) {
      assert.ok(i<2);
      const action = reference.state.pending!;
      assert.equal(action.kind,"action");
      apply(action.chooserSeat,command(`mounted-game-opening-pass-${i}`,"pass",{}));
    }
    assert.ok(reference.state.pending?.options.some(option=>option.id===drawId));
    const checkpoint = saved();
    reference = restore(checkpoint);
    open();
    const action = reference.state.pending!;
    const answer = (id:string,option:string) => command(id,"submitChoice",{decisionId:action.decisionId,optionIds:[option]});
    apply("a",answer("mounted-game-old-host-generation",`crusade-draw:${host}:2`),"That is not a legal choice.");
    const [top,...remaining] = checkpoint.crusadeOrder.a;
    const draw = answer("mounted-game-draw",drawId);
    apply("a",draw);
    assert.deepStrictEqual(reference.state.crusadeOrder.a,remaining);
    assert.deepStrictEqual(reference.state.deckOrder.a,checkpoint.deckOrder.a);
    assert.equal(reference.state.instances[top].zone,"hand");
    assert.equal(reference.state.instances[host].rotated,true);
    assert.deepStrictEqual(reference.state.passMarks,[]);
    assert.equal(reference.state.drawHistory?.at(-1)?.instanceId,top);
    assert.equal(reference.state.drawHistory?.at(-1)?.pile,"crusade");
    assert.notEqual(reference.state.instances[top].secretKey,checkpoint.instances[top].secretKey);
    const drawn = saved();
    const corrupt = saved();
    corrupt.instances[host].rotationSequence!++;
    open(corrupt);
    const pass = command("mounted-game-corrupt-rotation","pass",{});
    queue.push({request:{op:"apply",actor:drawn.pending!.chooserSeat,command:pass},expected:ok({status:"needs-gameplay"})});
    queue.push({request:{op:"snapshot"},expected:ok(corrupt)});
    reference = restore(drawn);
    open();
    apply("a",draw);
    assert.equal(reference.state.version,drawn.version);
    if (openingReplacement) {
      const waitForHuman=(label:string,buildRival=false)=>{
        for (let i=0;reference.state.pending?.chooserSeat!=="a";i++) {
          assert.ok(i<2);
          const player=reference.state.pending!.chooserSeat;
          apply(player,command(label+"-"+i,buildRival && player==="b"?"build":"pass",{}));
        }
      };
      const answer=(id:string,option:string)=>{
        const pending=reference.state.pending!;
        const cmd=command(id,"submitChoice",{decisionId:pending.decisionId,optionIds:[option]});
        apply(pending.chooserSeat,cmd);
        return cmd;
      };
      waitForHuman("opening-replacement-before-sponsor");
      const officer=instance("a","fixture.human.officer");
      answer("opening-replacement-sponsor","sponsor:"+officer);
      for(let i=0;reference.state.pending?.kind==="response";i++){
        assert.ok(i<3);
        answer("opening-replacement-response-"+i,"decline");
      }
      waitForHuman("opening-replacement-before-target",true);
      const quote=reference.state.pending?.options.find(o=>o.id===`replace:${officer}:${top}`) as ChoiceOption | undefined;
      assert.equal(quote?.replacement?.influenceCost,0);
      assert.equal(quote?.replacement?.fullyModeled,false);
      assert.equal(quote?.replacement?.plans,undefined);
      if (succession) {
        const event=instance("a","fixture.event.replace");
        answer("opening-replacement-play-succession","play:"+event);
        assert.equal(reference.state.pending?.kind,"target");
        if (resumeSuccession) {
          reference=restore(saved());
          open();
        }
      }
      const replace=answer("opening-replacement-choose",succession?officer:quote!.id);
      const replaced=saved();
      assert.equal(replaced.turn,1);
      assert.equal(replaced.instances[officer].zone,"removed");
      assert.equal(replaced.instances[top].zone,"support");
      assert.equal(replaced.instances[top].lastEntryMethod,"replace");
      assert.deepEqual(replaced.factions.map(seat=>seat.appliedInfluence),[3,3,0]);
      assert.deepEqual(replaced.everEnteredNames,["Ko'Dath","Na'Toth"]);
      assert.equal(replaced.paymentReceipts?.length,2);
      assert.equal(replaced.specialCardPlayHistory?.at(-1)?.instanceId,top);
      reference=restore(replaced);
      open();
      apply("a",replace);
      assert.deepEqual(saved(),replaced);
      for(let step=0;reference.state.phase==="action";step++){
        assert.ok(step<4);
        const {chooserSeat}=reference.state.pending!;
        apply(chooserSeat,command("opening-replacement-pass-"+step,"pass",{}));
      }
      for(let step=0;reference.state.phase==="draw";step++){
        assert.ok(step<7);
        answer("opening-replacement-draw-"+step,reference.state.pending?.kind==="buy"?"decline":"none");
      }
      assert.equal(reference.state.turn,2);
      assert.equal(reference.state.instances[top].zone,"support");
      assert.equal(reference.state.instances[host].rotated,false);
      reference=restore(saved());
      open();
      if (reference.state.pending?.kind==="declare") answer("opening-replacement-next-declaration","decline");
      else {
        const actor=reference.state.pending!.chooserSeat;
        apply(actor,command("opening-replacement-next-action","pass",{}));
      }
      for(const audience of ["public","audit"] as const){
        queue.push({request:{op:"export-replay",audience},expected:ok(json(reference.exportReplay(audience)))});
      }
      check(succession?`Opening-turn Succession uses a character drawn from Crusade (reload=${resumeSuccession})`
        :"Opening-turn named replacement uses a character drawn from Crusade",queue);
      return;
    }
    for (let i=0;i<3;i++) {
      const next = reference.state.pending!;
      assert.equal(next.kind,"action");
      if (next.chooserSeat==="a") assert.ok(next.options.every(option=>option.id!==drawId));
      apply(next.chooserSeat,command(`mounted-game-pass-${i}`,"pass",{}));
    }
    assert.equal(reference.state.phase,"draw");
    const discard = reference.state.pending!;
    assert.equal(discard.kind,"discard");
    reference = restore(saved());
    open();
    apply(discard.chooserSeat,command("mounted-game-main-draw","submitChoice",{decisionId:discard.decisionId,optionIds:["none"]}));
    assert.deepStrictEqual(reference.state.crusadeOrder.a,remaining);
    assert.equal(reference.state.drawHistory?.at(-1)?.pile,"deck");
    for (let i=0;reference.state.phase==="draw";i++) {
      assert.ok(i<6);
      const next = reference.state.pending!;
      assert.ok(next.kind==="buy" || next.kind==="discard");
      apply(next.chooserSeat,command(`mounted-game-finish-draw-${i}`,"submitChoice",{
        decisionId:next.decisionId,optionIds:[next.kind==="buy"?"decline":"none"],
      }));
    }
    assert.equal(reference.state.turn,2);
    assert.equal(reference.state.instances[host].rotated,false);
    assert.equal(reference.state.instances[host].rotationSequence,drawn.instances[host].rotationSequence);
    assert.deepStrictEqual(reference.state.crusadeOrder.a,remaining);
    reference = restore(saved());
    open();
    if (corporationDraw) {
      const choose = (label:string, option:string) => {
        const pending = reference.state.pending!;
        assert.ok(pending.options.some(entry=>entry.id===option),pending.prompt + " " + option);
        const cmd=command(label,"submitChoice",{decisionId:pending.decisionId,optionIds:[option]});
        apply(pending.chooserSeat,cmd);
        return cmd;
      };
      const waitForA = (label:string) => {
        for(let i=0;reference.state.pending?.kind!=="action" || reference.state.pending.chooserSeat!=="a";i++){
          assert.ok(i<8);
          choose(label+"-"+i,["response","declare"].includes(reference.state.pending!.kind)?"decline":"pass");
        }
      };
      waitForA("crusade-before-corporation");
      const corporation=instance("a","owner:707");
      choose("crusade-sponsor-corporation","sponsor:"+corporation);
      waitForA("crusade-after-corporation");
      const payments = saved().paymentReceipts;
      const influence = saved().factions.map(seat=>seat.appliedInfluence);
      assert.equal(reference.state.instances[corporation].zone,"support");
      open();
      const drawAfterCorporation = choose("crusade-second-draw",drawId);
      assert.deepEqual(reference.state.paymentReceipts,payments);
      assert.deepEqual(reference.state.factions.map(seat=>seat.appliedInfluence),influence);
      open();
      apply("a",drawAfterCorporation);
      assert.deepStrictEqual(reference.state.crusadeOrder.a,remaining.slice(1));
      assert.equal(reference.state.drawHistory?.at(-1)?.instanceId,remaining[0]);
      assert.equal(reference.state.drawHistory?.at(-1)?.turn,2);

      if (warScenario) {
        for (let step=0; reference.state.turn < 3; step++) {
          assert.ok(step < 20, "Reach the next Conflict Round with Forced War in hand");
          const pending=reference.state.pending!;
          choose("forced-war-next-round-"+step,
            pending.kind==="action"?"pass":pending.kind==="discard"?"none":"decline");
        }
        waitForA("forced-war-before-play");
        const establishIsa = () => {
          const founder = owned("a").find(card => card.definitionId === "fixture.event.isa" && card.zone === "hand");
          assert.ok(founder);
          choose("forced-war-isa-found", "play:"+founder.id);
          for (let step=0; reference.state.pending?.chooserSeat !== ally; step++) {
            assert.ok(step<4);
            choose("forced-war-isa-to-b-"+step,"pass");
          }
          const join = owned(ally).find(card => card.definitionId === "fixture.event.join-isa" && card.zone === "hand");
          assert.ok(join);
          choose("forced-war-isa-join", "play:"+join.id);
          assert.deepEqual(reference.state.isa.members,["a",ally]);
          waitForA("forced-war-after-isa");
        };
        if (warWithIsa && !warBeforeIsa) establishIsa();
        const event = owned("a").find(card => card.definitionId === "fixture.event.force-war" && card.zone === "hand");
        assert.ok(event);
        open();
        const play = choose("forced-war-play", "play:"+event.id);
        assert.equal(reference.state.pending?.resume.flow,"target");
        open();
        apply("a",play);
        const civil = scenario==="forced-civil-war" || voluntaryCivilWar;
        const opponent = civil?"c":"b";
        const target = reference.state.factions.find(seat=>seat.seatId===opponent)?.ambassadorInstanceId;
        assert.ok(target);
        const select = choose("forced-war-target",target);
        const relation = reference.state.relations.at(-1);
        assert.deepEqual(relation?.parties,civil?["a","c"]:voluntaryWar?["a","b"]:["b","a"]);
        assert.equal(relation?.duringCivilWar,civil);
        assert.deepEqual(reference.state.civilWarRaces,civil?["Human"]:[]);
        assert.deepEqual(reference.state.factions.map(seat=>seat.unrest),civil?[2,1,2]:[1,1,1]);
        open();
        apply("a",select);
        if (warBeforeIsa) {
          waitForA("forced-war-before-founding");
          establishIsa();
        }
        for (let step = 0; reference.state.turn === 3 || reference.state.pending?.chooserSeat !== "a"; step++) {
          assert.ok(step < 20, "Reach the following Conflict Round with the war still active");
          const pending = reference.state.pending!;
          choose("forced-war-ready-"+step,
            pending.kind==="action"?"pass":pending.kind==="discard"?"none":"decline");
        }
        assert.equal(reference.state.pending?.kind,"declare");
        open();
        if (warWithIsa && !voluntaryWar) {
          assert.deepEqual(reference.state.isa.members,["a","b"]);
          assert.equal(reference.state.pending?.options.some(option=>option.id==="declare-war"),false);
        } else {
          if (voluntaryWar) assert.deepEqual(reference.state.isa.members,voluntaryCivilWar?[]:["b"]);
          choose("forced-war-declare-conflict","declare-war");
          if (reference.state.pending?.kind === "war-target") {
            assert.deepEqual(reference.state.pending.options.map(option=>option.id),["war-seat:"+opponent]);
            open();
            choose("forced-war-attack-faction","war-seat:"+opponent);
          }
          const conflict=reference.state.conflicts.at(-1);
          assert.equal(conflict?.origin,"war");
          assert.equal(conflict?.warDefenderSeat,opponent);
          assert.ok(conflict);
          reference = restore(saved());
          open();
          for (let step = 0; reference.state.turn === 4; step++) {
            assert.ok(step < 25, "Settle the generated war and enter Ready");
            const pending = reference.state.pending!;
            const option = pending.options.find(entry =>
              ["pass","decline","none","sustain:none","done"].includes(entry.id),
            );
            assert.ok(option,pending.prompt);
            choose("forced-war-settle-"+step,option.id);
          }
          assert.equal(reference.state.conflicts.find(entry=>entry.id===conflict.id)?.status,"resolved");
          open();
        }
      }
      for(const audience of ["public","audit"] as const){
        queue.push({request:{op:"export-replay",audience},expected:ok(json(reference.exportReplay(audience)))});
      }
      check(voluntaryCivilWar?"Voluntary civil war expels every ISA member of the declaring race"
        :voluntaryWar?"Voluntary war against an ISA ally expels the declaring race"
        :warBeforeIsa?"Opponents can found and join the ISA while their war is active"
        :warWithIsa?"Forced War preserves ISA membership and prevents targeting an ally"
        :scenario==="forced-civil-war"?"Forced War starts civil war in a mixed-race match"
        :warScenario?"Forced War records the target as initiator through reload and retry"
        :"Crusade draws remain free with Interstellar Corporation",queue);
      return;
    }
    let secondDraw = false;
    for (let i=0;!secondDraw;i++) {
      assert.ok(i<6);
      const next = reference.state.pending!;
      secondDraw = next.kind==="action" && next.chooserSeat==="a";
      const option = secondDraw ? drawId : next.kind==="declare" ? "decline" : "pass";
      assert.ok(next.options.some(entry=>entry.id===option));
      apply(next.chooserSeat,command(`mounted-game-turn-two-${i}`,"submitChoice",{decisionId:next.decisionId,optionIds:[option]}));
    }
    assert.deepStrictEqual(reference.state.crusadeOrder.a,remaining.slice(1));
    assert.equal(reference.state.drawHistory?.at(-1)?.instanceId,remaining[0]);
    assert.equal(reference.state.drawHistory?.at(-1)?.turn,2);

    reference = restore(beforePrompt);
    open();
    apply("b",command("mounted-final-open-b","selectOpening",opening("b","narn")));
    apply("c",command("mounted-final-deck-c","submitDeck",{deck:thirdDeck}));
    apply("c",command("mounted-final-open-c","selectOpening",opening("c","human")));
    apply("a",command("mounted-final-open-a","selectOpening",{...selection,pileIds:chosen}));
    for (let i=0;reference.state.pending?.chooserSeat!=="a";i++) {
      assert.ok(i<2);
      apply(reference.state.pending!.chooserSeat,command(`mounted-final-pass-${i}`,"pass",{}));
    }
    assert.ok(reference.state.pending?.options.some(option=>option.id===drawId));
    check("mounted Crusade draws across Action, Draw and Ready",queue);
    return;
  }
  if (scenario==="replacement") {
    const mounted = saved();
    assert.equal(mounted.activeSeat,"a");
    const ordinaryDeck = starterDeck("Human",45);
    function replace(deck: typeof ordinaryDeck) {
      reference = restore(mounted);
      open();
      const submit = command("crusade-replace-deck","submitDeck",{deck});
      apply("a",submit);
      const replaced = saved();
      assert.equal(replaced.openingsSelected.a,false);
      assert.equal(replaced.activeSeat,mounted.activeSeat);
      assert.equal(replaced.crusadeHostId.a,mounted.crusadeHostId.a);
      assert.deepStrictEqual(replaced.crusadeOrder.a,mounted.crusadeOrder.a);
      assert.deepStrictEqual(replaced.deckOrder.a,mounted.deckOrder.a);
      const removed = Object.values(mounted.instances).filter(card=>card.ownerSeat==="a");
      assert.ok(removed.every(card=>!replaced.instances[card.id]));
      const invalid = saved();
      invalid.crusadeOrder.a[0] = owned("a")[0].id;
      open(invalid);
      queue.push({request:{op:"apply",actor:"b",command:command("crusade-invalid-retired-pile","setPreference",{})},
        expected:ok({status:"needs-gameplay"})});
      queue.push({request:{op:"snapshot"},expected:ok(invalid)});
      reference = restore(replaced);
      open();
      apply("a",submit);
      assert.equal(reference.state.version,replaced.version);
    }
    replace({...deck,cards:[...deck.cards].reverse()});
    const newSelection = {...opening("a","human"),crusadeId:instance("a",hostDefinition)};
    apply("a",command("crusade-replacement-old-pile","selectOpening",{...newSelection,pileIds:chosen}),
      "Crusade pile cards must have the matching boldface keyword.");
    apply("a",command("crusade-replacement-guided","selectOpening",newSelection));
    const choice = reference.state.pending!;
    const pileIds = choice.options.slice(0,20).map(option=>option.id);
    assert.equal(choice.resume.flow,"crusade-pile");
    reference = restore(saved());
    open();
    apply("a",command("crusade-replacement-answer","submitChoice",{decisionId:choice.decisionId,optionIds:pileIds}));
    assert.equal(reference.state.crusadeHostId.a,newSelection.crusadeId);
    assert.notEqual(newSelection.crusadeId,mounted.crusadeHostId.a);
    assert.deepStrictEqual(new Set(reference.state.crusadeOrder.a),new Set(pileIds));
    reference = restore(saved());
    open();
    apply("c",command("crusade-remount-deck-c","submitDeck",{deck:ordinaryDeck}));
    const third = opening("c","human");
    const conflict = instance("c","fixture.conflict.diplomacy");
    apply("c",command("crusade-remount-open-c","selectOpening",{...third,otherIds:[...third.otherIds.slice(0,2),conflict]}));
    assert.equal(reference.state.pending?.kind,"declare");

    replace(ordinaryDeck);
    apply("a",command("crusade-replacement-open-ordinary","selectOpening",opening("a","human")));
    assert.equal(reference.state.crusadeHostId.a,mounted.crusadeHostId.a);
    assert.deepStrictEqual(reference.state.crusadeOrder.a,mounted.crusadeOrder.a);
    assert.equal(reference.state.deckOrder.a.length,41);
    reference = restore(saved());
    open();
    apply("c",command("crusade-ordinary-deck-c","submitDeck",{deck:ordinaryDeck}));
    apply("c",command("crusade-ordinary-open-c","selectOpening",opening("c","human")));
    assert.equal(reference.state.turn,1);
    assert.equal(reference.state.phase,"action");
    const action = reference.state.pending!;
    assert.equal(action.kind,"action");
    assert.ok(action.options.some(option=>option.id==="build"));
    apply(action.chooserSeat,command("crusade-replacement-build","submitChoice",{decisionId:action.decisionId,optionIds:["build"]}));
    for (let i=0;i<3;i++) {
      const pass = reference.state.pending!;
      assert.equal(pass.kind,"action");
      apply(pass.chooserSeat,command(`crusade-replacement-pass-${i}`,"pass",{}));
    }
    assert.equal(reference.state.phase,"draw");
    reference = restore(saved());
    open();
    const discard = reference.state.pending!;
    assert.equal(discard.kind,"discard");
    apply(discard.chooserSeat,command("crusade-replacement-draw","submitChoice",{decisionId:discard.decisionId,optionIds:["none"]}));
    assert.deepStrictEqual(reference.state.crusadeOrder.a,mounted.crusadeOrder.a);
    check("mounted Crusade deck replacement, remount and ordinary Draw Round",queue);
    return;
  }
  reference = restore(beforePrompt);
  open();
  if (privateRandom) {
    const ready = saved();
    const nearExhaustion = saved();
    nearExhaustion.privateRandom!.counter = Number.MAX_SAFE_INTEGER - 25;
    reference = restore(nearExhaustion);
    open();
    const failed = command("crusade-rng-exhausted","selectOpening",{...selection,pileIds:chosen});
    apply("a",failed,"Invalid private random state.");
    const {receipts: failedReceipts,...failedState} = saved();
    const {receipts: priorReceipts,...originalState} = nearExhaustion;
    assert.deepStrictEqual(failedState,originalState);
    assert.deepStrictEqual(failedReceipts,{...priorReceipts,[failed.commandId]:failedReceipts[failed.commandId]});
    reference = restore(ready);
    open();
  }
  const explicit = command("crusade-explicit","selectOpening",{...selection,pileIds:chosen});
  apply("a",explicit);
  assert.equal(reference.state.instances[selection.crusadeId].zone,"support");
  assert.equal(reference.state.crusadeHostId.a,selection.crusadeId);
  assert.deepStrictEqual(new Set(reference.state.crusadeOrder.a),new Set(chosen));
  assert.equal(reference.state.deckOrder.a.length,70);
  assert.equal(reference.state.randomLog.filter(entry=>entry.startsWith("crusade-pile:a:")).length,19);
  assert.ok(reference.state.randomLog[19].startsWith("shuffle:a:"));
  for (const recipient of ["b","spectator"]) {
    const view = reference.project(recipient);
    assert.equal(view.factions.find(seat=>seat.seatId==="a")?.crusadePile,20);
    assert.ok(view.cards.every(card=>!card.definitionId || !suppliesIds.has(card.definitionId)));
  }
  const checkpoint = saved();
  reference = restore(checkpoint);
  open();
  apply("a",explicit);
  assert.equal(reference.state.version,checkpoint.version);
  apply("b",command("crusade-next-opening","selectOpening",opening("b","narn")));
  assert.deepStrictEqual(reference.state.crusadeOrder.a,checkpoint.crusadeOrder.a);
  const invalid = saved();
  invalid.crusadeOrder.a.push(invalid.crusadeOrder.a[0]);
  open(invalid);
  queue.push({request:{op:"apply",actor:"c",command:command("crusade-inconsistent","selectOpening",{})},
    expected:ok({status:"needs-gameplay"})});
  queue.push({request:{op:"snapshot"},expected:ok(invalid)});
  if (keyword==="Crusade") {
    reference = restore(beforePrompt);
    open();
    apply("c",command("crusade-final-deck","submitDeck",{deck:thirdDeck}));
    apply("b",command("crusade-final-open-b","selectOpening",opening("b","narn")));
    const conflict = instance("c","fixture.conflict.diplomacy");
    const earlier = opening("c","human");
    apply("c",command("crusade-final-open-c","selectOpening",{...earlier,otherIds:[...earlier.otherIds.slice(0,2),conflict]}));
    apply("a",command("crusade-final-prompt","selectOpening",selection));
    const finalAnswer = command("crusade-final-answer","submitChoice",{
      decisionId:reference.state.pending!.decisionId,optionIds:chosen,
    });
    apply("a",finalAnswer);
    assert.equal(reference.state.turn,1);
    assert.equal(reference.state.pending?.kind,"declare");
    assert.equal(reference.state.pending?.chooserSeat,"c");
  }
  check(`${keyword} guided and explicit opening`,queue);
}

compareCrusadeOpening("published.a-crusade","Crusade",false);
compareCrusadeOpening("owner:6","Legacy",true);
compareCrusadeOpening("owner:7","Explorer",false);
compareCrusadeOpening("owner:8","Corporate",true);
compareCrusadeOpening("published.a-crusade","Crusade",true,"replacement");
compareCrusadeOpening("published.a-crusade","Crusade",true,"gameplay");
compareCrusadeOpening("published.a-crusade","Crusade",true,"corporation-draw");
compareCrusadeOpening("published.a-crusade","Crusade",true,"forced-war");
compareCrusadeOpening("published.a-crusade","Crusade",true,"forced-civil-war");
compareCrusadeOpening("published.a-crusade","Crusade",true,"forced-war-isa");
compareCrusadeOpening("published.a-crusade","Crusade",true,"war-before-isa");
compareCrusadeOpening("published.a-crusade","Crusade",true,"voluntary-isa-war");
compareCrusadeOpening("published.a-crusade","Crusade",true,"voluntary-isa-civil-war");
compareCrusadeOpening("published.a-crusade","Crusade",true,"named-replacement");
compareCrusadeOpening("published.a-crusade","Crusade",true,"succession");
compareCrusadeOpening("published.a-crusade","Crusade",true,"succession",false);

for (const snapshot of [
  {...predeck,decksSubmitted:{a:true}},
  {...predeck,monitoredDeals:{}},
]) {
  check("out-of-scope setup stays atomic",[
    {request:{op:"load",snapshot},expected:ok(null)},
    {request:{op:"apply",actor:"a",command:{matchId:snapshot.matchId,commandId:"guarded-ack",
      expectedVersion:snapshot.version,kind:"acknowledge",args:{}}},expected:ok({status:"needs-gameplay"})},
    {request:{op:"snapshot"},expected:ok(snapshot)},
  ]);
}
multiplayer.state.factions[0].reactionBudgetQuote={cardId:"test-quote",amount:2,active:true};
compare("three active seats",json(multiplayer.snapshot()));
multiplayer.state.factions[2].forfeitCause="concession";
compare("one remaining active seat",json(multiplayer.snapshot()));

const guarded = json(tutorial.snapshot());
const pendingEvent = json(tutorial.snapshot());
const card = Object.values(pendingEvent.instances).find(card => catalog.get(card.definitionId)?.primaryType === "event")!;
assert.ok(card, "The tutorial starts with an event in its catalog.");
const definition = catalog.get(card.definitionId)!;
const eventBase = {
  definitionId: card.definitionId,
  sourceInstanceId: card.id,
  playerSeat: "seat-1",
  influencePaid: 2,
  marksRequired: 0,
  operationIds: [],
  reversed: false,
};
card.eventApplicationStart = {generation:card.entryGeneration,index:0,sequence:pendingEvent.sequence};
card.eventDefinitionSnapshot = {...definition,printedCost:9};
card.eventApplicationActual = {generation:card.entryGeneration,amount:4,entryAmount:0};
card.eventApplicationDraft = {amount:99,effectTextPaid:3,mode:"migration-test"};
pendingEvent.eventPlays.push(
  {...eventBase,id:"earlier-event",sequence:pendingEvent.sequence},
  {...eventBase,id:"current-event",sequence:pendingEvent.sequence+1},
  {...eventBase,id:"missing-catalog-entry",definitionId:"migration-missing",sourceInstanceId:undefined,sequence:pendingEvent.sequence+1},
);
compare("event definitions and paid amounts",json(pendingEvent),settled => {
  const [earlier,current,missing] = settled.eventPlays;
  assert.deepStrictEqual(earlier.effectiveDefinition,definition);
  assert.deepStrictEqual(earlier.applicationContext,{amount:2});
  assert.equal(current.effectiveDefinition?.printedCost,9);
  assert.equal(current.influencePaid,4);
  assert.deepStrictEqual(current.applicationContext,{amount:4,effectTextPaid:3,mode:"migration-test"});
  assert.equal(missing.effectiveDefinition,undefined);
  assert.deepStrictEqual(missing.applicationContext,{amount:2});
});

const cases = [
  {...guarded,monitoredDeals:{}},
  {...guarded,monitoredPsi:{}},
  {...json(pendingEvent),eventPlays:[pendingEvent.eventPlays[1],pendingEvent.eventPlays[0]]},
];
function checkUnported(name: string, snapshot: MatchState, actor: string) {
  check(name,[
    {request:{op:"load",snapshot},expected:ok(null)},
    {request:{op:"apply",actor,command:{kind:"finishGame",commandId:"guarded-finish",
      matchId:snapshot.matchId,expectedVersion:snapshot.version}},expected:ok({status:"needs-gameplay"})},
    {request:{op:"snapshot"},expected:ok(snapshot)},
  ]);
}
for(const snapshot of cases) checkUnported("unported settlement is atomic",snapshot as MatchState,"seat-1");
for(const file of files) {
  const snapshot: MatchState = JSON.parse(readFileSync(file,"utf8"));
  if (snapshot.monitoredDeals || snapshot.monitoredPsi) {
    checkUnported(file + " (unported settlement)",snapshot,snapshot.factions[0].seatId);
  } else {
    compare(file,snapshot);
  }
}
if (addon) {
  const snapshot = json(tutorial.snapshot());
  const first = requestNative({op:"open",snapshot}).value;
  const second = requestNative({op:"open",snapshot}).value;
  assert.notEqual(first,second);
  assert.equal(requestNative({op:"apply", handle:first, actor:"seat-1",command:{
    commandId:"isolated-end",matchId:snapshot.matchId,expectedVersion:snapshot.version,kind:"finishGame",
  }}).value.result.ok,true);
  assert.deepStrictEqual(requestNative({op:"snapshot",handle:second}),ok(snapshot));
  assert.deepStrictEqual(requestNative({op:"close",handle:first}),ok(null));
  assert.equal(requestNative({op:"snapshot",handle:first}).ok,false);
  assert.deepStrictEqual(requestNative({op:"close",handle:second}),ok(null));
  console.log("Native handles are isolated and closed handles cannot be reused.");
}

comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"gift");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"loan");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"repay");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"refuse");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"extra-gift");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"extra-split");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"extra-loan");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"extra-chip");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"extra-chips");
comparePaidSheridanReplacement(false,false,3,undefined,undefined,false,undefined,undefined,undefined,undefined,"extra-reserve");
comparePaidSheridanReplacement();

comparePaidSheridanReplacement(true);

comparePaidSheridanReplacement(false,true);
comparePaidSheridanReplacement(false,true,1);
comparePaidSheridanReplacement(false,false,3,"choice");
comparePaidSheridanReplacement(false,false,3,"automatic");
comparePaidSheridanReplacement(false,false,3,"military-choice");
comparePaidSheridanReplacement(false,false,3,"military-automatic");
comparePaidSheridanReplacement(false,false,3,"military-choice","location");
comparePaidSheridanReplacement(false,false,3,"military-automatic","faction");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","location");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","faction");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-faction");
comparePaidSheridanReplacement(false,false,3,"military-automatic","multiplayer-location");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","location",true);
comparePaidSheridanReplacement(false,false,3,"military-automatic","location",true);
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","multiplayer-location",false,"join-after-declaration");
comparePaidSheridanReplacement(false,false,3,"military-automatic","third-faction",false,"join-before-extra");
comparePaidSheridanReplacement(false,false,3,"ordinary-military",undefined,false,undefined,"fighters");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","fighters");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","alliance");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,undefined,undefined,true);
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"discard");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"retain");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"action-override");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-after-spend");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-faction",false,"established","victory",undefined,"babylon-override");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-led");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-attached");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-attached-last");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-attached-final");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-wounded");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","victory",undefined,"override-repaired");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","alliance","after-commitment");
comparePaidSheridanReplacement(false,false,3,"ordinary-military","third-location",false,"established","alliance","later-turn");

function compareVictoryOpposition(kind: "restricted" | "ordinary" | "shadow" | "vorlon" | "wrong-mark" | "drakh" | "non-drakh" | "earned-shadow" | "blocked-shadow" | "support-shadow" | "blocked-choice-shadow" | "purged-shadow" | "purge-empty-shadow" | "spend-earned-shadow", role: "oppose" | "support", neutralized = false, earlyDeclaration = false, reversalCase?: "single" | "multiple" | "windfall" | "windfall-spent" | "windfall-floor" | "unaffordable" | "unaffordable-choice" | "corporation-sponsorship" | "corporation-gifted-event" | "corporation-trade-debt" | "credit-chip-build" | "credit-chip-keep" | "credit-chip-low-funds" | "credit-chip-corporation-self" | "credit-chip-corporation-gift" | "credit-chip-multiple" | "credit-chip-full-discount" | "credit-chip-sponsorship" | "credit-chip-promotion" | "credit-chip-free-sponsorship" | "credit-chip-free-promotion" | "credit-chip-leadership" | "credit-chip-heal" | "credit-chip-succession") {
  const giftedElder = reversalCase === "corporation-gifted-event";
  const tradeDebt = reversalCase === "corporation-trade-debt";
  const lowCredit = reversalCase === "credit-chip-low-funds";
  const fullDiscount = reversalCase === "credit-chip-full-discount";
  const freeSponsorship = reversalCase === "credit-chip-free-sponsorship";
  const creditSponsorship = reversalCase === "credit-chip-sponsorship" || freeSponsorship;
  const successionCredit = reversalCase === "credit-chip-succession";
  const healCredit = reversalCase === "credit-chip-heal";
  const leadCredit = reversalCase === "credit-chip-leadership";
  const freePromotion = reversalCase === "credit-chip-free-promotion";
  const creditPromotion = reversalCase === "credit-chip-promotion" || freePromotion;
  const multipleCredit = reversalCase === "credit-chip-multiple" || fullDiscount;
  const corporateGift = reversalCase === "credit-chip-corporation-gift";
  const corporateCredit = reversalCase === "credit-chip-corporation-self" || corporateGift;
  const creditChip = reversalCase === "credit-chip-build" || reversalCase === "credit-chip-keep" || lowCredit || corporateCredit || multipleCredit || creditSponsorship || creditPromotion || leadCredit || healCredit || successionCredit;
  const keepChip = reversalCase === "credit-chip-keep";
  const corporationSponsorship = reversalCase === "corporation-sponsorship" || giftedElder || tradeDebt;
  const reversePurge = reversalCase !== undefined;
  const unaffordable = reversalCase === "unaffordable" || reversalCase === "unaffordable-choice";
  const multipleReversals = reversePurge && reversalCase !== "single" && reversalCase !== "unaffordable" && !corporationSponsorship && !creditChip;
  const withCommonGood = reversalCase === "windfall-floor";
  const reverseWindfall = reversalCase === "windfall" || reversalCase === "windfall-spent" || withCommonGood || reversalCase === "unaffordable-choice";
  const withPriorSpend = reversalCase === "windfall-spent";
  const definitions = new Map(catalog);
  const military = "fixture.conflict.military";
  const purgeMark = kind === "purged-shadow" || kind === "purge-empty-shadow";
  const tradeWindfall = "owner:1556";
  const founder = tradeDebt ? "fixture.corporation.free-trade" : purgeMark ? "owner:805" : "fixture.event.isa";
  if (tradeDebt) {
    definitions.set(founder,{...definitions.get("fixture.event.trade")!,id:founder,identityKey:founder});
  }
  const victory = giftedElder ? "owner:707" : "owner:1624";
  const markGate = purgeMark || kind === "shadow" || kind === "vorlon" || kind === "wrong-mark";
  const spendEarnedShadow = kind === "spend-earned-shadow";
  const shadowsFall = "owner:1341";
  const reversal = successionCredit ? "fixture.event.replace" : healCredit ? "fixture.conflict.diplomacy" : leadCredit ? "fixture.human.cruiser" : lowCredit ? shadowsFall : corporateCredit ? "owner:707" : "published.not-meant-to-be";
  const corporation = creditChip ? "owner:295" : "owner:707";
  const chooseRecipient = kind === "support-shadow" || kind === "blocked-choice-shadow" || spendEarnedShadow;
  const blockedGrant = kind === "blocked-shadow" || kind === "blocked-choice-shadow";
  const earned = kind === "earned-shadow" || blockedGrant || chooseRecipient;
  const delenn = kind === "vorlon" || blockedGrant;
  const usesElderGate = markGate || earned;
  const markGrant = "fixture.victory.receive-shadow";
  if (earned) {
    const event = definitions.get("fixture.event.gain-one")!;
    definitions.set(markGrant, {...event, id: markGrant, identityKey: markGrant,
      behaviorRefsByRuleset: {[manifest.rulesetId]: "fixture.mobilization.shadow"}});
  }
  const drakhGate = kind === "drakh" || kind === "non-drakh";
  const markedDefender = purgeMark || spendEarnedShadow;
  const defenseRace = markedDefender ? "Minbari" : usesElderGate ? "Narn" : "Human";
  const attackerRace = delenn ? "Minbari" : usesElderGate ? "Human" : "Narn";
  const defender = markedDefender ? (healCredit ? "fixture.minbari.ambassador" : "owner:348") : usesElderGate ? "fixture.narn.ambassador" : "fixture.human.ambassador";
  const attacker = delenn ? "owner:348" : spendEarnedShadow ? "owner:1692" : earned ? "fixture.human.ambassador" : markGate ? "owner:1692" : "fixture.narn.ambassador";
  const defendingCharacter = markedDefender ? "fixture.minbari.diplomat" : usesElderGate ? "fixture.narn.diplomat" : "fixture.human.officer";
  const attackingCharacter = freePromotion ? "fixture.human.veteran" : freeSponsorship ? "fixture.human.diplomat" : delenn ? "fixture.minbari.diplomat" : usesElderGate ? "fixture.human.officer" : "fixture.narn.diplomat";
  const rivalFleet = "fixture." + attackerRace.toLowerCase() + ".cruiser";
  // The gift continuation also runs through the live authority's stock catalog.
  if (usesElderGate && !corporateGift) {
    const behavior = purgeMark || kind === "shadow" || earned ? "fixture.conflict.elder-mark" : "fixture.conflict.vorlon-mark";
    definitions.set(military, {...definitions.get(military)!, behaviorRefsByRuleset: {[manifest.rulesetId]: behavior}});
  }
  if (drakhGate) {
    definitions.set(military, {...definitions.get(military)!, behaviorRefsByRuleset: {[manifest.rulesetId]: "fixture.conflict.drakh-only"}});
  }
  if (kind === "restricted") {
    definitions.set(military, {...definitions.get(military)!, printedVorlonRequirement: 1});
  }
  if (neutralized) {
    const rival = definitions.get(rivalFleet)!;
    definitions.set(rivalFleet, {...rival, printedAbilities: {...rival.printedAbilities, military: 8}});
  }
  const roster = [
    {seatId: "a", factionId: defenseRace.toLowerCase(), race: defenseRace, displayName: "A", designations: []},
    {seatId: "b", factionId: attackerRace.toLowerCase(), race: attackerRace, displayName: "B",
      designations: kind === "drakh" ? ["drakh"] : (markGate && !delenn || spendEarnedShadow) ? ["home-faction"] : []},
  ];
  if (multipleReversals) roster.push({seatId:"c",factionId:"narn",race:"Narn",displayName:"C",designations:[]});
  const thirdHand = ["fixture.narn.ambassador","fixture.narn.diplomat","fixture.narn.cruiser","fixture.event.gain-one"];
  const decks = roster.map(({seatId, race}) => {
    const deck = starterDeck(race, manifest.deckMinimum);
    const preserved = seatId === "a" ? [defender, defendingCharacter, founder] : [attacker, attackingCharacter, rivalFleet, military];
    const filler = definitions.get("fixture.event.gain-one")!;
    deck.cards = deck.cards.map(entry => {
      if (seatId === "c" && thirdHand.includes(entry.definitionId)) return entry;
      if (tradeDebt && seatId === "a" && entry.definitionId === "fixture.event.boost") {
        return {...entry,definitionId:tradeWindfall};
      }
      if (withCommonGood && seatId === "c" && entry.definitionId === "fixture.event.spend-three") {
        return {...entry, definitionId:"owner:533", count:3};
      }
      if (seatId === "a" && entry.definitionId === "fixture." + race.toLowerCase() + ".cruiser") return {...entry, definitionId: victory};
      if (markedDefender && seatId === "a" && entry.definitionId === "fixture.minbari.ambassador") return {...entry, definitionId: defender};
      if (usesElderGate && seatId === "a" && entry.definitionId === "fixture.event.gain-one") return {...entry, definitionId: founder};
      if (usesElderGate && seatId === "b" && entry.definitionId === "fixture." + race.toLowerCase() + ".ambassador") return {...entry, definitionId: attacker};
      if (earned && seatId === "b" && entry.definitionId === "fixture.event.gain-one") return {...entry, definitionId: markGrant};
      if (spendEarnedShadow && seatId === "b" && entry.definitionId === military) return {...entry, definitionId: shadowsFall, count: 3};
      if ((corporationSponsorship || creditChip) && seatId === "b" && entry.definitionId === "fixture.event.gain-one") {
        return {...entry, definitionId: reversal};
      }
      if (reversePurge && seatId === "b" && entry.definitionId === rivalFleet) {
        return {...entry, definitionId: corporationSponsorship || creditChip ? corporation : reversal};
      }
      if (corporateGift || preserved.includes(entry.definitionId)) return entry;
      const id = "fixture.victory." + seatId + "." + entry.definitionId;
      definitions.set(id, {...filler, id, identityKey: id});
      return {...entry, definitionId: id};
    });
    return deck;
  });
  const name = tradeDebt ? "Trade Windfall collects a Corporation reimbursement through reload"
    : giftedElder ? "Interstellar Corporation gifts a paid Light Shines through reload"
    : corporationSponsorship ? "Interstellar Corporation sponsorship survives Ready and reload"
    : corporateCredit ? "Credit Chip discounts a Corporation-funded build with " + (corporateGift ? "a gift" : "self-payment")
    : successionCredit ? "Succession quotes the opening ambassador and resolves with Credit Chip attached"
    : healCredit ? "A character with Credit Chip attacks, readies and heals without paying influence"
    : leadCredit ? "A character with Credit Chip leads a fleet without paying influence"
    : freePromotion ? "Credit Chip pays an entire promotion without an influence receipt"
    : creditPromotion ? "Credit Chip discounts a character promotion through reload"
    : freeSponsorship ? "Credit Chip pays an entire sponsorship without an influence receipt"
    : creditSponsorship ? "Credit Chip discounts a new character sponsorship through reload"
    : fullDiscount ? "Two Credit Chips pay an entire build without an influence receipt"
    : multipleCredit ? "Two attached Credit Chips prompt in order and apply one discount"
    : lowCredit ? "Credit Chip covers a build after rejecting an unaffordable Keep"
    : creditChip ? (keepChip ? "Credit Chip stays attached after building influence" : "Credit Chip pays for building influence through reload")
    : reversalCase === "unaffordable-choice" ? "Unaffordable reversal target preserves the choice of an affordable event"
    : unaffordable ? "Unaffordable reversal preserves Light Shines and the pending action"
    : withCommonGood ? "Not Meant to Be reverses Windfall to the influence floor after For the Common Good"
    : withPriorSpend ? "Not Meant to Be reverses Windfall after its recipient spent influence"
    : reverseWindfall ? "Not Meant to Be reverses Windfall without reversing Light Shines"
    : multipleReversals ? "Not Meant to Be chooses a paid Light Shines among two eligible events"
    : reversePurge ? "Not Meant to Be reverses a paid Light Shines through the next declaration"
    : earlyDeclaration ? "Light Shines preserves a declaration that was legal at the time"
    : spendEarnedShadow ? "Shadows Fall pays an earned Shadow mark on a supporting character"
    : kind === "purged-shadow" ? "Light Shines purges the Shadow mark required for the next declaration"
    : kind === "purge-empty-shadow" ? "Light Shines can target a character without a Shadow mark"
    : kind === "wrong-mark" ? "Vorlon declaration rejects a Shadow-marked faction"
    : kind === "non-drakh" ? "Drakh declaration rejects an ordinary faction"
    : "Victory " + role + " in a " + kind + " conflict" + (neutralized ? " after neutralization" : "");
  let engine = new Engine("resident-" + name.replaceAll(" ", "-"), manifest, roster, withCommonGood ? 4 : spendEarnedShadow ? 3 : tradeDebt ? 15 : 83, {catalog: definitions});
  const queue: Exchange[] = [];
  let commandPrefix = "victory";
  const open = () => {
    const snapshot = json(engine.snapshot());
    engine = loadWithCatalog(snapshot, definitions);
    queue.push({request: {op: "load", snapshot, eventCatalog: Object.fromEntries(definitions),
      deckCatalogOrder: [...definitions.keys()].sort((a,b) => a.localeCompare(b)), completeCatalog: true}, expected: ok(null)});
  };
  function apply(actor: string, kind: MatchCommand["kind"], args: MatchCommand["args"], error?: string) {
    const command: MatchCommand = {kind, args, matchId: engine.state.matchId, commandId: commandPrefix + "-" + queue.length,
      expectedVersion: engine.state.version};
    const result = json(engine.apply(actor, command));
    assert.equal(result.error?.message, error);
    assert.equal(result.ok, error === undefined);
    queue.push({request: {op: "apply", actor, command}, expected: ok({status: "recorded", result})});
    queue.push({request: {op: "snapshot"}, expected: ok(json(engine.snapshot()))});
    return {command, result};
  }
  function choose(option: string) {
    const pending = engine.state.pending!;
    assert.ok(pending.options.some(entry => entry.id === option), option);
    apply(pending.chooserSeat, "submitChoice", {decisionId: pending.decisionId, optionIds: [option]});
  }
  function rejectUnaffordable(option: string) {
    const before = json(engine.snapshot());
    const pending = before.pending!;
    assert.equal(pending.chooserSeat, "b");
    const {command, result} = apply("b", "submitChoice", {
      decisionId: pending.decisionId, optionIds: [option],
    }, "Not enough influence after the willing payments.");
    const after = {...before, receipts: {...before.receipts, [command.commandId]: result}};
    assert.deepEqual(json(engine.snapshot()), after);
    assert.deepEqual(json(engine.apply("b", command)), result);
    queue.push({request:{op:"apply",actor:"b",command}, expected:ok({status:"recorded",result})});
    queue.push({request:{op:"snapshot"}, expected:ok(after)});
  }
  const owned = (seat: string, id: string) => Object.values(engine.state.instances)
    .find(card => card.ownerSeat === seat && card.definitionId === id)!.id;
  open();
  roster.forEach(({seatId}, index) => {
    apply(seatId, "acknowledge", {});
    apply(seatId, "submitDeck", {deck: decks[index]});
  });
  const ship = owned("a", victory);
  const rival = owned("b", reversePurge ? reversal : rivalFleet);
  const source = owned("b", spendEarnedShadow ? shadowsFall : military);
  const isa = owned("a", founder);
  apply("a", "selectOpening", {ambassadorId: owned("a", defender),
    otherIds: [owned("a", defendingCharacter), ship, isa]});
  const otherB = corporationSponsorship || creditChip
    ? [owned("b", attackingCharacter), owned("b", corporation), rival]
    : [owned("b", attackingCharacter), earned ? owned("b", markGrant) : rival, spendEarnedShadow ? rival : source];
  apply("b", "selectOpening", {ambassadorId: owned("b", attacker), otherIds: otherB});
  if (multipleReversals) {
    const [ambassadorId,...otherIds] = thirdHand.map(id => owned("c",id));
    apply("c","selectOpening",{ambassadorId,otherIds});
  }
  const credit = multipleReversals ? owned("c","fixture.event.gain-one") : undefined;
  const grant = earned ? owned("b", markGrant) : undefined;
  if (grant) assert.equal(engine.state.pending?.kind, "action");
  if (creditChip) {
    const chip = owned("b", corporation);
    const secondChip = Object.values(engine.state.instances).find(card =>
      card.ownerSeat === "b" && card.definitionId === corporation && card.id !== chip);
    function advance(turn: number) {
      for (let step=0; engine.state.turn<turn || engine.state.pending?.kind!=="action" ||
          engine.state.pending?.chooserSeat!=="b"; step++) {
        assert.ok(step<28,"Reach B's next action opportunity");
        const next=engine.state.pending!;
        const buy = multipleCredit && next.kind === "buy" && next.chooserSeat === "b" &&
          secondChip && engine.state.instances[secondChip.id].zone === "deck" &&
          next.options.some(option => option.id === "buy");
        choose(buy ? "buy" : next.options.find(option =>
          ["pass", "decline", "none"].includes(option.id)
          || leadCredit && ["sustain:none", "done"].includes(option.id),
        )!.id);
      }
    }
    if (healCredit) {
      while (engine.state.pending?.kind === "declare") choose("decline");
      if (engine.state.pending?.chooserSeat === "a") choose("pass");
    }
    assert.equal(engine.state.pending?.chooserSeat,"b");
    choose("build");
    advance(2);
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.influenceRating,5);
    const officer = owned("b", attackingCharacter);
    const host = owned("b", attacker);
    if (creditPromotion || leadCredit || successionCredit) {
      open();
      choose("sponsor:" + officer);
      while (engine.state.pending?.kind === "response") {
        open();
        choose("decline");
      }
      assert.equal(engine.state.instances[officer].zone, "support");
      advance(3);
    }
    if (corporateCredit) {
      open();
      choose("sponsor:" + rival);
      while (engine.state.pending?.kind === "response") {
        open();
        choose("decline");
      }
      advance(3);
    }
    open();
    choose("sponsor:" + chip);
    if (creditPromotion || leadCredit || successionCredit) {
      assert.equal(engine.state.pending?.kind, "attach-enhancement");
      open();
      choose(leadCredit ? officer : host);
    }
    while (engine.state.pending?.kind === "response" ||
           engine.state.pending?.resume.flow === "continuity-rule-choice") {
      open();
      choose(engine.state.pending?.resume.flow === "continuity-rule-choice" ? "self" : "decline");
    }
    assert.equal(engine.state.instances[chip].attachedTo,leadCredit ? officer : host);
    if (healCredit) {
      for (let step=0; engine.state.turn < 3 || engine.state.phase !== "action"; step++) {
        assert.ok(step < 28, "Reach the Diplomacy conflict");
        const pending = engine.state.pending!;
        const declaration = "declare:" + rival;
        const mayDeclare = engine.state.turn === 3 && pending.chooserSeat === "b"
          && pending.options.some(option => option.id === declaration);
        choose(mayDeclare ? declaration : pending.options.find(option =>
          ["pass", "decline", "none", "sustain:none", "done"].includes(option.id),
        )!.id);
      }
      const conflict = engine.state.conflicts.find(conflict => conflict.cardInstanceId === rival);
      assert.ok(conflict);
      const opponent = owned("a", defender);
      while (engine.state.pending?.chooserSeat !== "a") choose("pass");
      open();
      choose("oppose:" + opponent + ":" + conflict.id);
      const receipts = json(engine.state.paymentReceipts);
      open();
      apply("b", "attack", {attackerId:host, targetId:opponent, conflictId:conflict.id});
      assert.deepEqual(engine.state.paymentReceipts, receipts);
      assert.ok(engine.state.instances[host].normalDamage > 0);
      advance(4);
      const before = json(engine.state.paymentReceipts);
      open();
      apply("b", "heal", {instanceId:host});
      assert.deepEqual(engine.state.paymentReceipts, before);
      assert.equal(engine.state.instances[host].normalDamage, 0);
      assert.equal(engine.state.instances[chip].attachedTo, host);
      open();
      choose("pass");
      open();
      for (const audience of ["public","audit"] as const) {
        queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
      }
      check(name, queue);
      return;
    }
    advance(corporateCredit || creditPromotion || leadCredit || successionCredit ? 4 : 3);
    if (leadCredit) {
      open();
      choose("sponsor:" + rival);
      while (engine.state.pending?.kind === "response") {
        open();
        choose("decline");
      }
      assert.equal(engine.state.instances[rival].zone, "support");
      advance(5);
      const receipts = json(engine.state.paymentReceipts);
      open();
      assert.ok(engine.state.pending?.options.some(option => option.id === `lead:${officer}:${rival}`));
      apply("b", "lead", {characterId:officer, fleetId:rival});
      assert.deepEqual(engine.state.paymentReceipts, receipts);
      assert.equal(engine.state.instances[officer].leaderOf, rival);
      assert.equal(engine.state.instances[chip].attachedTo, officer);
      open();
      choose("pass");
      advance(6);
      assert.equal(engine.state.instances[chip].attachedTo, officer);
      assert.equal(engine.state.instances[officer].leaderOf, null);
      open();
      for (const audience of ["public","audit"] as const) {
        queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
      }
      check(name, queue);
      return;
    }
    if (successionCredit) {
      const receipts = json(engine.state.paymentReceipts);
      open();
      apply("b", "playEvent", {instanceId:rival});
      if (engine.state.pending?.resume.flow === "target") {
        open();
        choose(officer);
      }
      assert.equal(engine.state.instances[officer].zone, "removed");
      assert.equal(engine.state.instances[chip].attachedTo, host);
      assert.equal(engine.state.instances[rival].zone, "discard");
      assert.deepEqual(engine.state.paymentReceipts, receipts);
      open();
      choose("pass");
      open();
      for (const audience of ["public","audit"] as const) {
        queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
      }
      check(name, queue);
      return;
    }
    if (multipleCredit) {
      assert.ok(secondChip);
      for (let turn=4; engine.state.instances[secondChip.id].zone !== "hand"; turn++) {
        assert.ok(turn <= 18, "Draw the second Credit Chip");
        advance(turn);
      }
      open();
      choose("sponsor:" + secondChip.id);
      while (engine.state.pending?.kind === "response" ||
             engine.state.pending?.resume.flow === "continuity-rule-choice") {
        open();
        choose(engine.state.pending.resume.flow === "continuity-rule-choice" ? "keep" : "decline");
      }
      assert.equal(engine.state.instances[secondChip.id].attachedTo, host);
      advance(engine.state.turn + 1);
    }
    if (lowCredit) {
      choose("play:" + rival);
      choose(owned("a", defender));
      if (engine.state.pending?.chooserSeat === "b" &&
          engine.state.pending.options.some(option => option.id === host)) choose(host);
      if (engine.state.pending?.chooserSeat === "a") choose("pass");
      assert.equal(engine.state.factions.find(seat => seat.seatId === "b")?.appliedInfluence, 3);
    }
    open();
    if (creditPromotion) {
      choose("promote:" + officer);
      if (engine.state.pending?.resume.flow === "promote-pick") choose(host);
    } else {
      choose(creditSponsorship ? "sponsor:" + officer : "build:" + host);
    }
    assert.equal(engine.state.continuityRuleChoice?.kind,"credit-chip");
    open();
    if (lowCredit) {
      rejectUnaffordable("keep");
      open();
    }
    choose(keepChip ? "keep" : "discard");
    if (multipleCredit) {
      assert.ok(secondChip);
      assert.equal(engine.state.continuityRuleChoice?.kind, "credit-chip");
      assert.equal(engine.state.pending?.questionSourceId, secondChip.id);
      open();
      choose(fullDiscount ? "discard" : "keep");
      if (fullDiscount) {
        assert.equal(engine.state.instances[secondChip.id].zone, "discard");
      } else {
        assert.equal(engine.state.instances[secondChip.id].attachedTo, host);
      }
    }
    if (corporateCredit) {
      assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-request");
      open();
      choose(corporateGift ? JSON.stringify(["a",1]) : "self");
      if (corporateGift) {
        assert.equal(engine.state.continuityRuleChoice?.kind, "corporation-willing");
        assert.equal(engine.state.pending?.chooserSeat, "a");
        open();
        for (const {seatId:recipient} of roster) {
          queue.push({request:{op:"seat-visibility",recipient},expected:ok(seatVisibility(engine,recipient))});
        }
        const before = json(engine.snapshot());
        const {command, result} = apply("a", "submitChoice", {
          decisionId: engine.state.pending!.decisionId, optionIds: ["self"],
        }, "That is not a legal choice.");
        assert.deepEqual(json(engine.snapshot()), {
          ...before, receipts: {...before.receipts, [command.commandId]: result},
        });
        open();
        choose("gift");
      }
    }
    if (creditSponsorship) {
      while (engine.state.pending?.kind === "response") {
        open();
        choose("decline");
      }
      assert.equal(engine.state.instances[officer].zone, "support");
    }
    if (creditPromotion) {
      assert.equal(engine.state.instances[officer].zone, "innerCircle");
    }
    assert.equal(engine.state.instances[chip].zone,keepChip ? "support" : "discard");
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.influenceRating,creditSponsorship || creditPromotion ? 5 : 6);
    if (fullDiscount || freeSponsorship || freePromotion) {
      const credit = engine.state.characterPayments?.at(-1);
      assert.equal(credit?.remaining, fullDiscount ? 1 : 0);
      if (freeSponsorship) assert.equal(engine.state.ongoingSponsorships?.at(-1)?.paid, 0);
      assert.equal(engine.state.paymentReceipts?.some(receipt => receipt.actionKey === credit?.key), false);
    } else {
      assert.deepEqual(
        engine.state.paymentReceipts?.slice(-1).map(receipt => [receipt.actor, receipt.payer, receipt.amount, receipt.discount]),
        [["b", corporateGift ? "a" : "b", keepChip ? 3 : creditPromotion ? 2 : 1, keepChip ? undefined : 2]],
      );
    }
    open();
    choose("pass");
    if (fullDiscount) {
      advance(engine.state.turn + 1);
      open();
      choose("build:" + host);
      assert.deepEqual(
        engine.state.paymentReceipts?.slice(-1).map(receipt => [receipt.actor, receipt.payer, receipt.amount]),
        [["b", "b", 3]],
      );
    }
    open();
    for(const audience of ["public","audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(name, queue);
    return;
  }
  if (kind === "non-drakh") {
    const pending = engine.state.pending!;
    assert.equal(pending.kind, "declare");
    assert.equal(pending.chooserSeat, "b");
    assert.ok(pending.options.some(option => option.id === "declare:" + source));
    const forged = json(engine.snapshot());
    forged.factions.find(seat => seat.seatId === "b")!.drakh = true;
    queue.push({request: {op: "load", snapshot: forged, eventCatalog: Object.fromEntries(definitions),
      deckCatalogOrder: [...definitions.keys()].sort((a,b) => a.localeCompare(b)), completeCatalog: true}, expected: ok(null)});
    queue.push({request: {op: "apply", actor: "b", command: {
      kind: "submitChoice", args: {decisionId: pending.decisionId, optionIds: ["declare:" + source]},
      matchId: forged.matchId, commandId: "forged-drakh-declaration", expectedVersion: forged.version,
    }}, expected: ok({status: "needs-gameplay"})});
    queue.push({request: {op: "snapshot"}, expected: ok(forged)});
    open();
    apply("b", "submitChoice", {decisionId: pending.decisionId, optionIds: ["declare:" + source]},
      "Only a Drakh faction may initiate this conflict.");
    assert.deepEqual(json(engine.state.pending), json(pending));
    assert.equal(engine.state.conflicts.length, 0);
    assert.equal(engine.state.instances[source].zone, "hand");
    choose("decline");
    check(name, queue);
    return;
  }
  if (kind === "wrong-mark") {
    const pending = engine.state.pending!;
    assert.equal(pending.kind, "action");
    assert.ok(pending.options.every(option => option.id !== "declare:" + source));
    assert.equal(engine.state.instances[source].zone, "hand");
    open();
    apply(pending.chooserSeat, "submitChoice", {decisionId: pending.decisionId, optionIds: ["declare:" + source]},
      "That is not a legal choice.");
    assert.equal(engine.state.conflicts.length, 0);
    assert.equal(engine.state.instances[source].zone, "hand");
    check(name, queue);
    return;
  }
  if (giftedElder) {
    for (let step=0; engine.state.turn === 1 || engine.state.pending?.chooserSeat !== "a"; step++) {
      assert.ok(step < 30, "Reach A's next action");
      const pending = engine.state.pending!;
      choose(pending.chooserSeat === "a" && pending.options.some(option=>option.id === "sponsor:" + ship)
        ? "sponsor:" + ship : pending.options.find(option=>["pass","none","decline"].includes(option.id))!.id);
    }
    assert.equal(engine.state.turn,2);
    assert.equal(engine.state.instances[ship].zone,"support");
    open();
    choose("play:" + isa);
    open();
    choose(owned("b",attacker));
    open();
    choose(JSON.stringify(["b",3]));
    open();
    assert.equal(engine.state.pending?.chooserSeat,"b");
    choose("gift");
    assert.equal(engine.state.instances[isa].zone,"discard");
    assert.equal(engine.state.events.at(-2)?.data?.commandActorSeatId,"b");
    assert.equal(engine.state.events.at(-1)?.data?.commandActorSeatId,"b");
    assert.deepEqual(engine.state.paymentReceipts?.slice(-1).map(p=>[p.actor,p.payer,p.amount]),[["a","b",3]]);
    open();
    choose("pass");
    open();
    for (const audience of ["public","audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(name,queue);
    return;
  }
  if (corporationSponsorship) {
    const group = owned("b", corporation);
    assert.equal(engine.state.pending?.chooserSeat, "b");
    open();
    choose("sponsor:" + group);
    while (engine.state.pending?.kind === "response") {
      open();
      choose("decline");
    }
    assert.equal(engine.state.instances[group].zone, "support");
    assert.equal(engine.state.factions.find(seat => seat.seatId === "b")?.appliedInfluence, 4);
    for (let step = 0; engine.state.turn === 1; step++) {
      assert.ok(step < 12, "Reach Ready with a sponsored Interstellar Corporation");
      const next = engine.state.pending!;
      choose(next.options.find(option => ["pass", "none", "decline"].includes(option.id))!.id);
    }
    assert.equal(engine.state.turn, 2);
    assert.equal(engine.state.instances[group].zone, "support");
    assert.equal(engine.state.factions.find(seat => seat.seatId === "b")?.appliedInfluence, 0);
    if (tradeDebt) {
      open();
      choose("sponsor:" + owned("b",attackingCharacter));
      open();
      choose(JSON.stringify(["a",3]));
      open();
      choose("require");
      open();
      choose("accept");
      while (engine.state.pending?.kind === "response") {
        open();
        choose("decline");
      }
      choose("play:" + isa);
      if (engine.state.pending?.kind === "target") choose(owned("b",attacker));
      assert.ok(engine.state.relations.some(relation=>relation.kind === "free-trade"));
      for (let step=0; ; step++) {
        assert.ok(step<80,"Reach Trade Windfall capacity with a prior Corporation debt");
        const pending = engine.state.pending!;
        const faction = engine.state.factions.find(seat=>seat.seatId==="a")!;
        if (pending.kind==="action" && pending.chooserSeat==="a" && faction.influenceRating-faction.appliedInfluence>=7) break;
        if (pending.kind==="action" && pending.chooserSeat==="a" && faction.influenceRating<7
            && pending.options.some(option=>option.id==="build")) {
          choose("build");
          if (engine.state.pending?.options.some(option=>option.id==="later")) choose("later");
        } else {
          choose(pending.options.find(option=>["pass","none","decline"].includes(option.id))!.id);
        }
      }
      const windfall = Object.values(engine.state.instances).find(card=>card.ownerSeat==="a" &&
        card.definitionId===tradeWindfall && card.zone==="hand")!.id;
      open();
      choose("play:" + windfall);
      assert.deepEqual(engine.state.pending?.options.map(option=>option.id),["later","require"]);
      open();
      choose("require");
      assert.equal(engine.state.instances[windfall].zone,"discard");
      assert.equal(engine.state.eventPlays.find(play=>play.sourceInstanceId===windfall)?.influencePaid,7);
      assert.equal(engine.state.corporateDebts?.at(-1)?.settled,true);
      assert.deepEqual(engine.state.paymentReceipts?.slice(-2).map(p=>[p.actor,p.payer,p.amount]),[["a","b",3],["a","a",4]]);
      open();
      const next=engine.state.pending!;
      choose(next.options.find(option=>["pass","none","decline"].includes(option.id))!.id);
      open();
      for (const audience of ["public","audit"] as const) {
        queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
      }
      check(name,queue);
      return;
    }
    const beforeBuild = json(engine.snapshot());
    open();
    choose("pass");
    choose("play:" + isa);
    open();
    choose(owned("b", attacker));
    const action = engine.state.pending!;
    assert.equal(action.chooserSeat, "b");
    assert.ok(action.options.some(option => option.id === "play:" + rival && option.influenceCost === 5));
    assert.deepEqual(engine.state.paymentReceipts?.slice(-1).map(payment => [payment.actor, payment.payer, payment.amount]),
      [["a", "a", 3]]);
    open();
    for (const audience of ["public", "audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(name, queue);
    const initial = json(engine.snapshot());
    function paymentBranch(mode: "gift" | "loan" | "decline") {
      engine = loadWithCatalog(initial, definitions);
      queue.length = 0;
      commandPrefix = "corporation-" + mode;
      open();
      const receiptCount = engine.state.paymentReceipts?.length;
      const reversalId = engine.state.eventPlays.find(play => play.sourceInstanceId === isa)!.id;
      if (mode === "decline") apply("b","playEvent",{instanceId:rival});
      else choose("play:" + rival);
      const requested = JSON.stringify(["a",1]);
      assert.equal(engine.state.pending?.resume.flow, "continuity-rule-choice");
      assert.deepEqual(engine.state.pending?.options.map(option => option.id), [requested]);
      open();
      choose(requested);
      assert.equal(engine.state.pending?.chooserSeat,"a");
      assert.equal(engine.state.paymentReceipts?.length,receiptCount);
      open();
      if (mode === "decline") {
        choose("decline");
        assert.equal(engine.state.pending?.resume.flow,"corporation-refusal");
        assert.equal(engine.state.paymentReceipts?.length,receiptCount);
        assert.equal(engine.state.instances[rival].zone,"hand");
        open();
        choose("retry");
        assert.equal(engine.state.pending?.resume.flow,"continuity-rule-choice");
        open();
        choose(requested);
        open();
        choose("decline");
        open();
        choose("abandon");
        assert.equal(engine.state.pending?.kind,"action");
        assert.equal(engine.state.pending?.chooserSeat,"b");
        assert.equal(engine.state.eventPlays.find(play => play.id === reversalId)?.reversed,false);
        assert.equal(engine.state.paymentReceipts?.length,receiptCount);
      } else {
        choose(mode === "gift" ? "gift" : "require");
        if (mode === "loan") {
          assert.deepEqual(engine.state.pending?.options.map(option=>option.id),["decline","accept"]);
          open();
          choose("accept");
        }
        assert.equal(engine.state.paymentReceipts?.length,receiptCount);
        open();
        const decision = engine.state.pending!;
        const {command,result} = apply("b","submitChoice",{decisionId:decision.decisionId,optionIds:["self"]});
        assert.equal(engine.state.eventPlays.find(play => play.id === reversalId)?.reversed,true);
        assert.deepEqual(engine.state.paymentReceipts?.slice(-2).map(row=>[row.actor,row.payer,row.amount]),
          [["b","a",1],["b","b",4]]);
        open();
        assert.deepEqual(json(engine.apply("b",command)),result);
        queue.push({request:{op:"apply",actor:"b",command},expected:ok({status:"recorded",result})});
        queue.push({request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
        if (mode === "loan") {
          const loan = engine.state.corporateDebts?.at(-1);
          assert.deepEqual(loan && [loan.borrower,loan.lender,loan.amount,loan.settled],["b","a",1,false]);
          for (let step=0; ; step++) {
            assert.ok(step < 16, "Reach the lender's next action opportunity");
            const next = engine.state.pending!;
            if (engine.state.turn === 3 && next.kind === "action" && next.chooserSeat === "a") break;
            choose(next.options.find(option => ["pass","none","decline"].includes(option.id))!.id);
          }
          open();
          choose("build");
          assert.deepEqual(engine.state.pending?.options.map(option=>option.id),["later","require"]);
          open();
          choose("require");
          const settled = engine.state.corporateDebts?.at(-1);
          assert.equal(settled?.id,loan?.id);
          assert.equal(settled?.settled,true);
          assert.deepEqual(engine.state.paymentReceipts?.slice(-2).map(payment=>[payment.actor,payment.payer,payment.amount]),
            [["a","b",1],["a","a",2]]);
          open();
          assert.equal(engine.state.pending?.chooserSeat,"b");
          choose("pass");
        }
      }
      open();
      const snapshot = json(engine.snapshot());
      for (const audience of ["public", "audit"] as const) {
        queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
      }
      assert.deepEqual(json(engine.snapshot()),snapshot);
      check("Interstellar Corporation payment " + mode + " through reload", queue);
    }
    for (const mode of ["gift","loan","decline"] as const) paymentBranch(mode);
    engine = loadWithCatalog(beforeBuild,definitions);
    queue.length = 0;
    commandPrefix = "corporation-entire-build";
    open();
    apply("b","build",{});
    open();
    choose(JSON.stringify(["a",3]));
    open();
    assert.equal(engine.state.pending?.chooserSeat,"a");
    choose("gift");
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.influenceRating,5);
    assert.equal(engine.state.events.at(-1)?.data?.commandActorSeatId,"a");
    assert.deepEqual(engine.state.paymentReceipts?.slice(-1).map(payment=>[payment.actor,payment.payer,payment.amount]),
      [["b","a",3]]);
    open();
    choose("pass");
    open();
    check("Interstellar Corporation funds a build entirely through another seat",queue);
    for (const mode of ["full gift","partial gift","loan"] as const) {
      engine = loadWithCatalog(beforeBuild,definitions);
      queue.length = 0;
      commandPrefix = "corporation-sponsor-" + mode.replaceAll(" ","-");
      open();
      const officer = owned("b", attackingCharacter);
      if (mode === "loan") apply("b","sponsor",{instanceId:officer});
      else choose("sponsor:" + officer);
      open();
      choose(JSON.stringify(["a",mode === "partial gift" ? 1 : 3]));
      open();
      choose(mode === "loan" ? "require" : "gift");
      if (mode !== "full gift") {
        open();
        choose(mode === "loan" ? "accept" : "self");
      }
      assert.equal(engine.state.instances[officer].zone,"support");
      assert.equal(engine.state.ongoingSponsorships?.at(-1)?.paid,mode === "partial gift" ? 2 : 0);
      assert.deepEqual(engine.state.paymentReceipts?.slice(mode === "partial gift" ? -2 : -1)
        .map(row=>[row.actor,row.payer,row.amount]),
        mode === "partial gift" ? [["b","a",1],["b","b",2]] : [["b","a",3]]);
      if (mode === "loan") assert.equal(engine.state.corporateDebts?.at(-1)?.amount,3);
      while (engine.state.pending?.kind === "response") {
        open();
        choose("decline");
      }
      for (let step=0; engine.state.turn === 2; step++) {
        assert.ok(step < 16, "Reach Ready after funded sponsorship");
        const next = engine.state.pending!;
        choose(next.options.find(option=>["pass","none","decline"].includes(option.id))!.id);
      }
      assert.equal(engine.state.instances[officer].zone,"support");
      assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.appliedInfluence,0);
      open();
      for (const audience of ["public","audit"] as const) {
        queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
      }
      check("Interstellar Corporation sponsorship with " + mode + " through Ready",queue);
      if (mode === "loan") {
        const ready = json(engine.snapshot());
        for (const funding of ["gift","split","loan"] as const) {
          engine = loadWithCatalog(ready,definitions);
          queue.length = 0;
          commandPrefix = "corporation-promotion-" + funding;
          assert.equal(engine.state.pending?.chooserSeat,"b");
          open();
          if (funding === "gift") apply("b","promote",{instanceId:officer});
          else choose("promote:" + officer);
          assert.equal(engine.state.pending?.resume.flow,"continuity-rule-choice");
          open();
          choose(JSON.stringify(["a",funding === "split" ? 1 : 4]));
          open();
          choose(funding === "loan" ? "require" : "gift");
          if (funding !== "gift") {
            open();
            choose(funding === "loan" ? "accept" : "self");
          }
          assert.equal(engine.state.instances[officer].zone,"innerCircle");
          assert.deepEqual(engine.state.paymentReceipts?.slice(funding === "split" ? -2 : -1)
            .map(row=>[row.actor,row.payer,row.amount]),
            funding === "split" ? [["b","a",1],["b","b",3]] : [["b","a",4]]);
          assert.equal(engine.state.corporateDebts?.length,funding === "loan" ? 2 : 1);
          open();
          for (let step=0;engine.state.turn===3;step++) {
            assert.ok(step<14,"Reach Ready after promotion");
            const next=engine.state.pending!;
            choose(next.options.find(option=>["pass","none","decline"].includes(option.id))!.id);
          }
          assert.equal(engine.state.instances[officer].zone,"innerCircle");
          assert.equal(engine.state.instances[officer].rotated,false);
          open();
          for (const audience of ["public","audit"] as const) {
            queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
          }
          check("Interstellar Corporation promotion with " + funding + " through Ready",queue);
        }
        engine = loadWithCatalog(ready,definitions);
        queue.length = 0;
        commandPrefix = "corporation-elder-payment";
        open();
        if (engine.state.pending?.chooserSeat === "b") choose("pass");
        assert.equal(engine.state.pending?.chooserSeat,"a");
        choose("play:" + isa);
        open();
        choose(owned("b",attacker));
        assert.deepEqual(engine.state.pending?.options.map(option=>option.id),["later","require"]);
        open();
        const pending = engine.state.pending!;
        const {command,result} = apply("a","submitChoice",{decisionId:pending.decisionId,optionIds:["require"]});
        assert.equal(engine.state.instances[isa].zone,"discard");
        assert.equal(engine.state.eventPlays.find(play=>play.sourceInstanceId===isa)?.influencePaid,3);
        assert.equal(engine.state.corporateDebts?.at(-1)?.settled,true);
        assert.deepEqual(engine.state.paymentReceipts?.slice(-1).map(payment=>[payment.actor,payment.payer,payment.amount]),
          [["a","b",3]]);
        open();
        assert.deepEqual(json(engine.apply("a",command)),result);
        queue.push({request:{op:"apply",actor:"a",command},expected:ok({status:"recorded",result})});
        queue.push({request:{op:"snapshot"},expected:ok(json(engine.snapshot()))});
        choose("pass");
        open();
        for (const audience of ["public","audit"] as const) {
          queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
        }
        check("Interstellar Corporation reimburses a paid Light Shines through reload",queue);
      }
    }
    engine = loadWithCatalog(beforeBuild,definitions);
    queue.length = 0;
    commandPrefix = "corporation-free-event";
    open();
    const free = engine.state.pending!.options.find(option => option.id.startsWith("play:") && option.influenceCost === 0)!;
    assert.ok(free);
    const freeSource = free.id.slice(5);
    const payments = json(engine.state.paymentReceipts);
    const faction = engine.state.factions.find(seat=>seat.seatId==="b")!;
    const rating = faction.influenceRating;
    apply("b","playEvent",{instanceId:freeSource});
    assert.equal(engine.state.instances[freeSource].zone,"discard");
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.influenceRating,rating+1);
    assert.deepEqual(engine.state.paymentReceipts,payments);
    open();
    choose("pass");
    open();
    for (const audience of ["public","audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check("Interstellar Corporation allows a normal zero-cost event",queue);
    return;
  }
  let conflictId: string | undefined;
  let combatTurn: number | undefined;
  for (let i = 0; ; i++) {
    assert.ok(i < 100, "resolve the conflict and reach the following turn");
    if (combatTurn !== undefined && engine.state.turn > combatTurn) break;
    const {kind: choice, chooserSeat: actor, options} = engine.state.pending!;
    const has = (id: string) => options.some(option => option.id === id);
    const purgeCard = spendEarnedShadow && actor === "b" && options.map(option => option.id)
      .find(id => id.startsWith("play:") && engine.state.instances[id.slice(5)]?.definitionId === shadowsFall)?.slice(5);
    if (choice === "declare" && actor === "b" && !conflictId
        && (earlyDeclaration || engine.state.instances[ship].zone === "support")
        && (!neutralized || engine.state.instances[rival].zone === "support") && has("declare:" + source)) {
      open();
      choose("declare:" + source);
      if (engine.state.pending?.resume.flow === "war-target") choose("war-seat:a");
      conflictId = engine.state.conflicts.at(-1)!.id;
      combatTurn = engine.state.turn;
      open();
    } else if (choice !== "action") {
      choose(has("decline") ? "decline" : has("none") ? "none" : options[0].id);
    } else if (actor === "b" && chooseRecipient && grant && has("play:" + grant) &&
        has("sponsor:" + owned("b", attackingCharacter))) {
      choose("sponsor:" + owned("b", attackingCharacter));
      while (engine.state.pending?.kind === "response") choose("decline");
    } else if (actor === "b" && grant && has("play:" + grant)) {
      const before = engine.state.operations.length;
      const marked = owned("b", chooseRecipient ? attackingCharacter : attacker);
      open();
      choose("play:" + grant);
      if (chooseRecipient) {
        const pending = engine.state.pending!;
        assert.equal(pending.kind, "target");
        assert.deepEqual(pending.options.map(option => option.id), [owned("b", attacker), marked]);
        if (!blockedGrant) {
          const stale = json(engine.snapshot());
          const generations = stale.pending!.resume.targetGenerations as Record<string, number>;
          generations[marked] = 1;
          queue.push({request: {op: "load", snapshot: stale, eventCatalog: Object.fromEntries(definitions),
            deckCatalogOrder: [...definitions.keys()].sort((a,b) => a.localeCompare(b)), completeCatalog: true}, expected: ok(null)});
          queue.push({request: {op: "apply", actor: "b", command: {
            kind: "submitChoice", args: {decisionId: pending.decisionId, optionIds: [marked]},
            matchId: stale.matchId, commandId: "stale-shadow-recipient", expectedVersion: stale.version,
          }}, expected: ok({status: "needs-gameplay"})});
          queue.push({request: {op: "snapshot"}, expected: ok(stale)});
        }
        open();
        choose(marked);
      }
      assert.equal(engine.state.instances[grant].zone, "discard");
      if (blockedGrant) {
        assert.equal(engine.state.instances[marked].marks.shadow, undefined);
        assert.equal(engine.state.operations.length, before);
        assert.ok(engine.state.events.some(event => event.summary === "The mark grant fails."));
        open();
        const continuation = engine.state.pending!;
        const next = continuation.options.find(option => ["pass", "none", "decline"].includes(option.id));
        assert.ok(next, continuation.kind);
        choose(next.id);
        check(chooseRecipient ? "Chosen Shadow recipient blocked by a faction Vorlon mark"
          : "Shadow grant fails for the Vorlon-marked faction", queue);
        return;
      }
      assert.equal(engine.state.instances[marked].marks.shadow, 1);
      assert.equal(engine.state.operations.length, before + 1);
      assert.equal(engine.state.operations.at(-1)?.targetInstanceId, marked);
      assert.equal(engine.state.factions.find(seat => seat.seatId === actor)?.conflictDeclared, true);
      open();
    } else if (purgeCard) {
      const caster = owned("b", attacker);
      const payer = owned("b", attackingCharacter);
      const recipient = owned("a", defender);
      const before = engine.state.shadowInfluence;
      open();
      choose("play:" + purgeCard);
      assert.equal(engine.state.pending?.kind, "target");
      open();
      choose(recipient);
      const payment = engine.state.pending!;
      assert.equal(payment.kind, "event-mark-cost");
      assert.deepEqual(payment.options.map(option => option.id), [caster, payer]);
      assert.equal(engine.state.instances[payer].marks.shadow, 1);
      assert.equal(engine.state.instances[recipient].purgedPrintedMarks?.vorlon, undefined);
      const beforeIllegalPayer = json(engine.snapshot());
      for (const {seatId} of roster) {
        queue.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))});
      }
      const {command: illegalPayer} = apply("b", "submitChoice", {
        decisionId: payment.decisionId, optionIds: [recipient],
      }, "That is not a legal choice.");
      const afterIllegalPayer = json(engine.snapshot());
      delete afterIllegalPayer.receipts[illegalPayer.commandId];
      assert.deepEqual(afterIllegalPayer, beforeIllegalPayer);
      const stale = json(engine.snapshot());
      (stale.pending!.resume.entries as Record<string, number>)[payer] += 1;
      queue.push({request: {op: "load", snapshot: stale, eventCatalog: Object.fromEntries(definitions),
        deckCatalogOrder: [...definitions.keys()].sort((a,b) => a.localeCompare(b)), completeCatalog: true}, expected: ok(null)});
      queue.push({request: {op: "apply", actor: "b", command: {
        kind: "submitChoice", args: {decisionId: payment.decisionId, optionIds: [payer]},
        matchId: stale.matchId, commandId: "stale-shadows-fall-payer", expectedVersion: stale.version,
      }}, expected: ok({status: "needs-gameplay"})});
      queue.push({request: {op: "snapshot"}, expected: ok(stale)});
      open();
      choose(payer);
      assert.equal(engine.state.instances[purgeCard].zone, "discard");
      assert.equal(engine.state.instances[payer].marks.shadow, 0);
      assert.equal(engine.state.instances[caster].purgedPrintedMarks?.shadow, undefined);
      assert.equal(engine.state.instances[recipient].purgedPrintedMarks?.vorlon, 1);
      assert.equal(engine.state.shadowInfluence, before + 1);
      assert.deepEqual(engine.state.operations.slice(-3).map(op => [op.kind, op.targetInstanceId, op.amount]),
        [["markGrant", payer, -1], ["markGrant", recipient, -1], ["shadowInfluence", undefined, 1]]);
      open();
      const next = engine.state.pending!;
      choose(next.options.find(option => ["pass", "none", "decline"].includes(option.id))?.id ?? next.options[0].id);
      for (const audience of ["public", "audit"] as const) {
        queue.push({request: {op: "export-replay", audience}, expected: ok(json(engine.exportReplay(audience)))});
      }
      check(name, queue);
      return;
    } else if (reversePurge && engine.state.turn === 1) {
      choose(reversalCase !== "unaffordable" && actor === "b" && has("build") ? "build" : "pass");
    } else if (reversalCase === "unaffordable-choice" && engine.state.turn === 2
        && engine.state.factions.find(seat => seat.seatId === "b")?.appliedInfluence === 0) {
      choose(actor === "b" ? "build" : "pass");
    } else if (credit && actor === "c" && has("play:" + credit)) {
      const common = withCommonGood && options.find(option => option.id.startsWith("play:")
        && engine.state.instances[option.id.slice(5)]?.definitionId === "owner:533");
      if (common) {
        open();
        choose(common.id);
        assert.equal(engine.state.factions.find(seat => seat.seatId === "c")?.influenceRating, 3);
        assert.equal(engine.state.babylon5Influence, 6);
        open();
        continue;
      }
      const sponsor = "sponsor:" + owned("c", "fixture.narn.diplomat");
      if (withPriorSpend && has(sponsor)) {
        choose(sponsor);
        while (engine.state.pending?.kind === "response") choose("decline");
      } else {
        choose("play:" + credit);
      }
    } else if ((withPriorSpend || withCommonGood) && credit && engine.state.instances[credit].zone === "hand") {
      choose("pass");
    } else if (purgeMark && actor === "a" && has("play:" + isa)) {
      const caster = owned("a", defender);
      const opponent = owned("b", attacker);
      const removesShadow = kind === "purged-shadow";
      const recipient = removesShadow ? opponent : caster;
      const before = engine.state.vorlonInfluence;
      if (removesShadow) open();
      choose("play:" + isa);
      const pending = engine.state.pending!;
      assert.equal(pending.kind, "target");
      assert.deepEqual(pending.options.map(option => option.id), [
        caster, opponent, ...(multipleReversals ? [owned("c", "fixture.narn.ambassador")] : []),
        ...(withPriorSpend ? [owned("c", "fixture.narn.diplomat")] : []),
      ]);
      assert.equal(engine.state.instances[isa].zone, "hand");
      if (removesShadow) {
        const stale = json(engine.snapshot());
        (stale.pending!.resume.targetGenerations as Record<string, number>)[recipient] += 1;
        queue.push({request: {op: "load", snapshot: stale, eventCatalog: Object.fromEntries(definitions),
          deckCatalogOrder: [...definitions.keys()].sort((a,b) => a.localeCompare(b)), completeCatalog: true}, expected: ok(null)});
        queue.push({request: {op: "apply", actor: "a", command: {
          kind: "submitChoice", args: {decisionId: pending.decisionId, optionIds: [recipient]},
          matchId: stale.matchId, commandId: "stale-light-shines-target", expectedVersion: stale.version,
        }}, expected: ok({status: "needs-gameplay"})});
        queue.push({request: {op: "snapshot"}, expected: ok(stale)});
        open();
      }
      choose(recipient);
      assert.equal(engine.state.instances[isa].zone, "discard");
      assert.equal(engine.state.vorlonInfluence, before + 1);
      assert.equal(engine.state.instances[caster].purgedPrintedMarks?.vorlon, 1);
      assert.equal(engine.state.instances[opponent].purgedPrintedMarks?.shadow, removesShadow ? 1 : undefined);
      assert.equal(engine.state.eventPlays.at(-1)?.influencePaid, 3);
      assert.equal(engine.state.eventPlays.at(-1)?.marksRequired, 1);
      assert.deepEqual(engine.state.operations.slice(-3).map(op => [op.kind, op.targetInstanceId, op.amount || 0]),
        [["markGrant", caster, -1], ["markGrant", recipient, removesShadow ? -1 : 0],
          ["vorlonInfluence", undefined, 1]]);
      assert.equal(engine.state.paymentReceipts?.at(-1)?.eventSourceId, isa);
      if (reversePurge) {
        if (credit && engine.state.pending?.chooserSeat === "c") choose("play:" + credit);
        const play = engine.state.eventPlays.find(entry => entry.sourceInstanceId === isa)!;
        const response = engine.state.pending!;
        assert.equal(response.chooserSeat, "b");
        const quote = response.options.find(option => option.id === "play:" + rival);
        assert.equal(quote?.influenceCost, multipleReversals ? 0 : 5);
        assert.equal(quote?.reversalChoices?.length, multipleReversals ? 2 : 1);
        assert.equal(quote?.reversalChoices?.find(choice => choice.playId === play.id)?.fullyModeled, false);
        open();
        if (reversalCase === "unaffordable") {
          assert.equal(engine.state.factions.find(seat => seat.seatId === "b")?.influenceRating, 4);
          rejectUnaffordable("play:" + rival);
          open();
          choose("pass");
          check(name, queue);
          return;
        }
        choose("play:" + rival);
        if (multipleReversals) {
          assert.equal(engine.state.pending?.kind, "target");
          const reversalPrompt = engine.state.pending!;
          assert.ok(reversalPrompt.options.some(option => option.id === play.id));
          assert.equal(reversalPrompt.options.length, 2);
          open();
          apply("b", "submitChoice", {
            decisionId: reversalPrompt.decisionId, optionIds: ["event-play-missing"],
          }, "That is not a legal choice.");
          assert.deepEqual(json(engine.state.pending), json(reversalPrompt));
          if (reversalCase === "unaffordable-choice") {
            const payer = engine.state.factions.find(seat => seat.seatId === "b")!;
            assert.equal(payer.appliedInfluence, 3);
            assert.equal(payer.influenceRating - payer.appliedInfluence, 3);
            rejectUnaffordable(play.id);
            open();
          }
          const windfall = engine.state.eventPlays.find(entry => entry.sourceInstanceId === credit)!;
          const recipient = () => engine.state.factions.find(seat => seat.seatId === "c")!;
          const rating = recipient().influenceRating;
          const applied = recipient().appliedInfluence;
          const continuity = json(recipient().continuityApplication);
          const paymentReceipts = json(engine.state.paymentReceipts);
          choose(reverseWindfall ? windfall.id : play.id);
          if (reverseWindfall) {
            assert.equal(engine.state.eventPlays.find(entry => entry.id === windfall.id)?.reversed, true);
            assert.equal(engine.state.eventPlays.find(entry => entry.id === play.id)?.reversed, false);
            assert.equal(engine.state.vorlonInfluence, before + 1);
            assert.equal(recipient().influenceRating, rating - 1);
            if (withCommonGood) {
              assert.equal(recipient().influenceRating, 3);
              assert.equal(engine.state.babylon5Influence, 6);
            }
            assert.equal(applied > 0, withPriorSpend);
            assert.equal(recipient().appliedInfluence, Math.max(0, applied - 1));
            assert.deepEqual(json(recipient().continuityApplication), continuity);
            assert.deepEqual(json(engine.state.paymentReceipts), paymentReceipts);
            assert.equal(engine.state.instances[rival].zone, "discard");
            assert.equal(engine.state.instances[rival].eventApplicationActual?.amount, 0);
          }
        }
        if (!reverseWindfall) {
          const restored = engine.state.eventPlays.find(entry => entry.id === play.id)!;
          assert.equal(restored.reversed, true);
          assert.equal(engine.state.vorlonInfluence, before);
          assert.equal(engine.state.instances[caster].purgedPrintedMarks?.vorlon, 0);
          assert.equal(engine.state.instances[opponent].purgedPrintedMarks?.shadow, 0);
          assert.equal(engine.state.instances[isa].zone, "discard");
          assert.equal(engine.state.instances[rival].zone, "discard");
          assert.equal(engine.state.paymentReceipts?.find(receipt => receipt.eventSourceId === isa)?.refunded, false);
          assert.equal(engine.state.paymentReceipts?.find(receipt => receipt.eventSourceId === rival)?.amount, 5);
        }
      }
      open();
      const nextTurn = reversePurge ? 3 : 2;
      for (let step = 0; engine.state.turn < nextTurn; step++) {
        assert.ok(step < 20);
        const next = engine.state.pending!;
        choose(next.options.find(option => ["pass", "none", "decline"].includes(option.id))?.id ?? next.options[0].id);
      }
      assert.equal(engine.state.turn, nextTurn);
      if (earlyDeclaration) {
        const prior = engine.state.conflicts.find(conflict => conflict.id === conflictId);
        assert.equal(prior?.status, "resolved");
        assert.equal(prior?.cardInstanceId, source);
      }
      assert.equal(engine.state.pending?.options.some(option => option.id === "declare:" + source), !removesShadow || (reversePurge && !reverseWindfall));
      open();
      for (const audience of ["public", "audit"] as const) {
        queue.push({request: {op: "export-replay", audience}, expected: ok(json(engine.exportReplay(audience)))});
      }
      check(name, queue);
      return;
    } else if (actor === "a" && has("play:" + isa)) {
      choose("play:" + isa);
    } else if (actor === "a" && has("sponsor:" + ship)) {
      choose("sponsor:" + ship);
    } else if (neutralized && actor === "b" && has("sponsor:" + rival)) {
      choose("sponsor:" + rival);
    } else if (actor === "a" && has(role + ":" + ship + ":" + conflictId)) {
      const option = options.find(entry => entry.id === role + ":" + ship + ":" + conflictId)!;
      assert.equal(option.participationStrength, 5);
      open();
      choose(option.id);
    } else if (neutralized && actor === "b" && has("attack:" + rival + ":" + ship + ":" + conflictId)) {
      choose("attack:" + rival + ":" + ship + ":" + conflictId);
      assert.equal(engine.state.instances[ship].neutralized, true);
      open();
    } else {
      choose(actor === "a" && engine.state.instances[ship].zone === "hand" && has("build") ? "build" : "pass");
    }
  }
  const conflict = engine.state.conflicts.find(entry => entry.id === conflictId)!;
  assert.equal(conflict.status, "resolved");
  assert.equal(conflict.support, role === "support" ? 5 : 0);
  assert.equal(conflict.opposition, role === "support" || neutralized ? 0 : kind === "ordinary" ? 5 : 12);
  assert.equal(conflict.resolvedOppositionBySeat?.a, role === "support" ? undefined : neutralized ? 0 : 5);
  open();
  for (const audience of ["public", "audit"] as const) {
    queue.push({request: {op: "export-replay", audience}, expected: ok(json(engine.exportReplay(audience)))});
  }
  check(name, queue);
}

compareVictoryOpposition("restricted", "oppose");
compareVictoryOpposition("restricted", "support");
compareVictoryOpposition("ordinary", "oppose");
compareVictoryOpposition("restricted", "oppose", true);
compareVictoryOpposition("shadow", "oppose");
compareVictoryOpposition("vorlon", "oppose");
compareVictoryOpposition("wrong-mark", "oppose");
compareVictoryOpposition("drakh", "oppose");
compareVictoryOpposition("non-drakh", "oppose");
compareVictoryOpposition("earned-shadow", "oppose");
compareVictoryOpposition("blocked-shadow", "oppose");
compareVictoryOpposition("support-shadow", "oppose");
compareVictoryOpposition("blocked-choice-shadow", "oppose");
compareVictoryOpposition("purged-shadow", "oppose");
compareVictoryOpposition("purge-empty-shadow", "oppose");
compareVictoryOpposition("spend-earned-shadow", "oppose");
compareVictoryOpposition("purged-shadow", "oppose", false, true);
compareVictoryOpposition("purged-shadow", "oppose", false, false, "single");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "multiple");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "windfall");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "windfall-spent");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "windfall-floor");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "unaffordable");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "unaffordable-choice");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "corporation-sponsorship");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-build");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-keep");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-low-funds");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-corporation-self");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-corporation-gift");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-multiple");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-full-discount");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-sponsorship");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-promotion");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-free-sponsorship");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-free-promotion");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-leadership");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-heal");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "credit-chip-succession");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "corporation-gifted-event");
compareVictoryOpposition("purged-shadow", "oppose", false, false, "corporation-trade-debt");

function comparePaidTradeWindfall(mode: "paid" | "war" | "target" | "isa" | "war-after" | "civil" | "reunification" | "opening-sponsor", resumeOpening = false) {
  const trade = "fixture.event.trade";
  const windfall = "owner:1556";
  const openingSponsor = mode === "opening-sponsor";
  const civil = mode === "civil" || mode === "reunification" || openingSponsor;
  const multipleFactions = mode === "target" || civil;
  const thirdEvent = mode === "reunification" ? "fixture.event.end-civil-war" : "fixture.event.gain-one";
  const counterDefinition = mode === "war" || mode === "war-after" || civil ? "fixture.event.war"
    : mode === "isa" ? "fixture.event.isa" : "published.not-meant-to-be";
  const roster = [
    {seatId:"a",factionId:civil ? "human-a" : "human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:civil ? "human-b" : "narn",race:civil ? "Human" : "Narn",displayName:"B",designations:[]},
  ];
  if (multipleFactions) {
    roster.push({seatId:"c",factionId:civil ? "human-c" : "minbari",race:civil ? "Human" : "Minbari",displayName:"C",designations:[]});
  }
  const definitions = new Map(catalog);
  const decks = roster.map(({seatId, race}) => {
    const starter = starterDeck(race, manifest.deckMinimum);
    if (openingSponsor) return starter;
    const prefix = "fixture." + race.toLowerCase();
    return {...starter, cards: starter.cards.map(entry => {
      if ([prefix + ".ambassador", prefix + ".diplomat", prefix + ".cruiser"].includes(entry.definitionId)) return entry;
      if (entry.definitionId === "fixture.event.gain-one") {
        return {...entry, definitionId: seatId === "a" ? trade : seatId === "b" ? counterDefinition : thirdEvent};
      }
      if (seatId === "a" && entry.definitionId === "fixture.event.spend-three") {
        return {...entry, definitionId: windfall, count: 3};
      }
      const id = "fixture.paid-windfall." + seatId + "." + entry.definitionId;
      definitions.set(id, {...definitions.get("fixture.event.gain-one")!, id, identityKey:id});
      return {...entry, definitionId:id};
    })};
  });
  let engine = new Engine("resident-paid-trade-windfall-" + mode, manifest, roster, 3, {catalog:definitions});
  const queue: Exchange[] = [];
  const open = () => {
    const snapshot = json(engine.snapshot());
    engine = loadWithCatalog(snapshot, definitions);
    recordFixtureCheckpoint(queue,engine,{eventCatalog:Object.fromEntries(definitions),
      deckCatalogOrder:[...definitions.keys()].sort((a,b)=>a.localeCompare(b)),completeCatalog:true});
  };
  const apply = (actor: string,kind: MatchCommand["kind"],args: MatchCommand["args"], error?: string) => {
    const command:MatchCommand = {kind,args,matchId:engine.state.matchId,commandId:"trade-"+queue.length,
      expectedVersion:engine.state.version};
    const before=error===undefined?undefined:json(engine.snapshot());
    const result=recordFixtureCommand(queue,engine,actor,command);
    assert.equal(result.error?.message, error);
    assert.equal(result.ok, error === undefined);
    if (before) {
      const after=json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  };
  const choose = (option: string) => {
    const pending=engine.state.pending!;
    assert.ok(pending.options.some(item=>item.id===option),option);
    apply(pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:[option]});
  };
  const owned = (seat: string,id: string) => Object.values(engine.state.instances).find(card=>card.ownerSeat===seat && card.definitionId===id)!.id;
  const definitionIn = (option: {id:string}, id: string) => option.id.startsWith("play:") && engine.state.instances[option.id.slice(5)]?.definitionId===id;
  const rating = (seat: string) => engine.state.factions.find(f=>f.seatId===seat)!.influenceRating;
  const room = (seat: string) => {
    const entry=engine.state.factions.find(f=>f.seatId===seat)!;
    return entry.influenceRating-entry.appliedInfluence;
  };
  open();
  for(const [i, seat] of roster.entries()) {
    apply(seat.seatId,"acknowledge",{});
    apply(seat.seatId,"submitDeck",{deck:decks[i]});
  }
  const openings = openingSponsor ? [roster[1],roster[2],roster[0]] : roster;
  for(const seat of openings) {
    const prefix="fixture."+seat.race.toLowerCase();
    const event = openingSponsor ? "fixture.event.gain-one" : seat.seatId === "a" ? trade : seat.seatId === "b" ? counterDefinition : thirdEvent;
    const hand=[prefix+".diplomat",prefix+".cruiser",event];
    apply(seat.seatId,"selectOpening",{ambassadorId:owned(seat.seatId,prefix+".ambassador"),
      otherIds:hand.map(id=>owned(seat.seatId,id))});
  }
  const fallbackChoice = (pending: NonNullable<MatchState["pending"]>) =>
    pending.options.find(option=>["pass","none","decline"].includes(option.id))?.id ?? pending.options[0].id;
  const finish = (name: string) => {
    open();
    for (const {seatId: recipient} of roster) {
      queue.push(
        {request:{op:"seat-visibility",recipient},expected:ok(seatVisibility(engine,recipient))},
        {request:{op:"project-events",recipient},expected:ok(json(engine.projectEvents(recipient)))},
      );
    }
    for (const audience of ["public", "audit"] as const) {
      queue.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(name,queue);
  };
  if (openingSponsor) {
    const pending = engine.state.pending;
    const seat = openings.at(-1)?.seatId;
    assert.ok(seat && pending && pending.kind==="action" && pending.chooserSeat===seat);
    const ambassador = owned(seat,"fixture.human.ambassador");
    const diplomat = owned(seat,"fixture.human.diplomat");
    assert.deepEqual(pending.options.find(option=>option.id==="sponsor:"+diplomat)?.sponsorshipQuotes,
      [{sponsorRef:ambassador,cost:2}]);
    if (resumeOpening) open();
    apply(seat,"submitChoice",{decisionId:pending.decisionId,optionIds:["sponsor:"+ambassador]},
      "That is not a legal choice.");
    const before = room(seat);
    choose("sponsor:"+diplomat);
    assert.equal(engine.state.instances[diplomat].zone,"support");
    assert.equal(engine.state.instances[ambassador].rotated,true);
    assert.equal(room(seat),before-2);
    finish(`Final opening offers and accepts diplomat sponsorship / reload=${resumeOpening}`);
    return;
  }
  const reachNextTurn = () => {
    const next = engine.state.turn + 1;
    for (let step = 0; engine.state.turn < next; step++) {
      assert.ok(step < 20);
      choose(fallbackChoice(engine.state.pending!));
    }
    assert.equal(engine.state.turn,next);
  };
  for(let actions=0;actions<85;actions++) {
    const pending=engine.state.pending!;
    const actor=pending.chooserSeat;
    const windfallChoice=pending.options.find(option=>definitionIn(option,windfall));
    const tradeChoice=pending.options.find(option=>definitionIn(option,trade));
    const hasWindfallInHand = Object.values(engine.state.instances).some(card=>
      card.ownerSeat==="a" && card.zone==="hand" && card.definitionId===windfall);
    if (pending.kind==="action" && actor==="a" && tradeChoice && !engine.state.relations.length
        && (mode === "target" || (hasWindfallInHand && room("a")>=7 && room("b")>=7))) {
      assert.equal(windfallChoice, undefined);
      open();
      choose(tradeChoice.id);
      if (multipleFactions) {
        const target = engine.state.pending!;
        assert.equal(target.kind, "target");
        const ambassadorB = owned("b",civil ? "fixture.human.ambassador" : "fixture.narn.ambassador");
        const ambassadorC = owned("c",civil ? "fixture.human.ambassador" : "fixture.minbari.ambassador");
        assert.deepEqual(new Set(target.options.map(option=>option.id)), new Set([ambassadorB, ambassadorC]));
        open();
        apply("a","submitChoice",{decisionId:target.decisionId,optionIds:[owned("a","fixture.human.ambassador")]},
          "That is not a legal choice.");
        assert.deepEqual(json(engine.state.pending),json(target));
        open();
        choose(civil ? ambassadorC : ambassadorB);
      }
      const parties = civil ? "a,c" : "a,b";
      const hasTreaty = () => engine.state.relations.some(relation=>
        relation.kind==="free-trade" && relation.parties.join(",")===parties);
      assert.ok(hasTreaty());
      if (civil) {
        const until = (seat: string, continueSubstantively = false) => {
          for(let step=0;engine.state.pending?.chooserSeat!==seat;step++){
            assert.ok(step<6);
            const pending=engine.state.pending!;
            const other=continueSubstantively && pending.options.find(option=>option.id.startsWith("play:")
              && engine.state.instances[option.id.slice(5)]?.definitionId!==windfall);
            choose(other ? other.id : fallbackChoice(pending));
          }
        };
        until("b");
        const war = engine.state.pending!.options.find(option=>definitionIn(option,counterDefinition))!;
        open();
        choose(war.id);
        assert.equal(engine.state.pending?.kind,"target");
        open();
        choose(owned("a","fixture.human.ambassador"));
        assert.deepEqual(engine.state.civilWarRaces,["Human"]);
        assert.ok(hasTreaty());
        until("a");
        assert.equal(room("a"),7);
        assert.ok(!engine.state.pending!.options.some(option=>definitionIn(option,windfall)));
        if (mode === "civil") {
          finish("Civil war suppresses an earlier Free Trade agreement");
          return;
        }
        until("c",true);
        const end=engine.state.pending!.options.find(option=>definitionIn(option,thirdEvent))!;
        open();
        apply("c","submitChoice",{
          decisionId:engine.state.pending!.decisionId,
          optionIds:["play:"+owned("c","fixture.human.ambassador")],
        },"That is not a legal choice.");
        choose(end.id);
        assert.deepEqual(engine.state.civilWarRaces,[]);
        assert.ok(!engine.state.relations.some(relation=>relation.kind==="war"));
        assert.ok(hasTreaty());
        open();
        until("a");
        assert.ok(engine.state.pending?.options.some(option=>definitionIn(option,windfall)));
        finish("Reunification restores Free Trade and Trade Windfall availability");
        return;
      }
      if (mode === "target") {
        assert.equal(engine.state.relations.length,1);
        finish("Three-seat Free Trade target survives reload");
        return;
      }
      open();
      if (mode === "isa") {
        assert.equal(engine.state.pending?.chooserSeat,"b");
        const founder = engine.state.pending!.options.find(option=>definitionIn(option,counterDefinition))!;
        choose(founder.id);
        assert.deepEqual(json(engine.state.isa), {exists:true,founderSeat:"b",members:["b"]});
        assert.equal(engine.state.relations.at(0)?.kind,"free-trade");
        assert.ok(engine.state.pending!.options.some(option=>definitionIn(option,windfall)));
        open();
      }
      if (mode === "war") {
        assert.equal(engine.state.pending?.chooserSeat,"b");
        const war = engine.state.pending!.options.find(option=>definitionIn(option,counterDefinition))!;
        choose(war.id);
        assert.ok(engine.state.relations.some(relation=>relation.kind==="war" && relation.parties.join(",")==="b,a"));
        assert.ok(!engine.state.relations.some(relation=>relation.kind==="free-trade"));
        assert.equal(engine.state.pending?.chooserSeat,"a");
        assert.ok(!engine.state.pending!.options.some(option=>definitionIn(option,windfall)));
        assert.equal(room("a"),7);
        open();
        reachNextTurn();
        assert.ok(engine.state.pending?.options.some(option=>option.id==="declare-war"));
        finish("War ends Free Trade and removes Trade Windfall availability");
        return;
      }
    } else if (pending.kind==="action" && actor==="a" && windfallChoice && room("b")>=7) {
      const before=rating("a");
      const card=windfallChoice.id.slice(5);
      open();
      choose(windfallChoice.id);
      const play=engine.state.eventPlays.find(entry=>entry.sourceInstanceId===card)!;
      assert.equal(play.influencePaid,7);
      assert.equal(rating("a"),before+1);
      assert.equal(engine.state.paymentReceipts?.find(entry=>entry.eventSourceId===card)?.amount,7);
      if (mode === "isa") {
        open();
        reachNextTurn();
        assert.equal(engine.state.isa.exists,true);
        assert.equal(engine.state.relations.at(0)?.kind,"free-trade");
        finish("Free Trade and ISA coexist through paid Windfall and a turn boundary");
        return;
      }
      assert.equal(engine.state.pending?.chooserSeat,"b");
      const counter=engine.state.pending!.options.find(option=>definitionIn(option,counterDefinition))!;
      if (mode === "war-after") {
        open();
        choose(counter.id);
        assert.ok(!engine.state.relations.some(relation=>relation.kind==="free-trade"));
        assert.ok(engine.state.relations.some(relation=>relation.kind==="war"));
        assert.equal(engine.state.eventPlays.find(entry=>entry.id===play.id)?.reversed,false);
        assert.equal(engine.state.paymentReceipts?.find(entry=>entry.eventSourceId===card)?.amount,7);
        open();
        reachNextTurn();
        assert.equal(rating("a"),before+1);
        assert.ok(engine.state.pending?.options.some(option=>option.id==="declare-war"));
        finish("War preserves a Windfall paid before Free Trade ended");
        return;
      }
      assert.ok(counter.reversalChoices?.some(choice=>choice.playId===play.id && choice.influenceCost===7));
      open();
      choose(counter.id);
      if(!engine.state.eventPlays.find(entry=>entry.id===play.id)?.reversed) {
        open();
        choose(play.id);
      }
      assert.equal(rating("a"),before);
      assert.equal(engine.state.paymentReceipts?.find(entry=>entry.eventSourceId===card)?.refunded,false);
      assert.equal(engine.state.paymentReceipts?.find(entry=>entry.eventSourceId===counter.id.slice(5))?.amount,7);
      assert.equal(engine.state.relations.at(0)?.kind,"free-trade");
      assert.equal(engine.state.factions.find(seat=>seat.seatId==="a")?.appliedInfluence,6);
      open();
      reachNextTurn();
      assert.equal(engine.state.relations.at(0)?.kind,"free-trade");
      assert.ok(!engine.state.pending?.options.some(option=>option.id==="declare-war"));
      finish("Paid Trade Windfall under Free Trade and reversal");
      return;
    } else if(pending.kind==="action" && rating(actor)<7 && pending.options.some(option=>option.id==="build")) {
      choose("build");
    } else {
      choose(fallbackChoice(pending));
    }
  }
  assert.fail("Trade Windfall was not paid and reversed.");
}
comparePaidTradeWindfall("paid");
comparePaidTradeWindfall("war");
comparePaidTradeWindfall("target");
comparePaidTradeWindfall("isa");
comparePaidTradeWindfall("war-after");
comparePaidTradeWindfall("civil");
comparePaidTradeWindfall("reunification");
for (const resumed of [false,true]) comparePaidTradeWindfall("opening-sponsor",resumed);

function comparePaidElderContact(printing: string, mark: "shadow" | "vorlon", mode: "single" | "target" | "blocked", markGate?: "continuous" | "resumed" | "unrest-continuous" | "unrest-resumed") {
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster=[{seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]}];
  const definitions = new Map(catalog);
  const spreadUnrest = markGate?.startsWith("unrest-");
  const markedEvent = spreadUnrest ? "owner:1388" : "fixture.event.spend-three";
  const funding = "fixture.event.gain-one";
  if (spreadUnrest) {
    const ambassador = definitions.get("fixture.human.ambassador")!;
    definitions.set(ambassador.id,{...ambassador,printedMarks:{shadow:2}});
    const event = definitions.get(funding)!;
    definitions.set(funding,{...event,behaviorRefsByRuleset:{[manifest.rulesetId]:"event.gain-12"}});
  } else if (markGate) {
    const event = definitions.get(markedEvent);
    assert.ok(event);
    definitions.set(markedEvent, {...event, printedCost:2,
      behaviorRefsByRuleset:{[manifest.rulesetId]:"fixture.omen.elder"}});
  }
  if (mode === "blocked") {
    const id = "fixture.human.ambassador";
    const ambassador = definitions.get(id);
    assert.ok(ambassador);
    definitions.set(id, {...ambassador, printedMarks: {[mark === "shadow" ? "vorlon" : "shadow"]: 1}});
  }
  const decks=roster.map(({seatId,race})=>{
    const deck=starterDeck(race,manifest.deckMinimum);
    const filler=deck.cards.find(entry=>entry.count>1&&!entry.definitionId.endsWith(".cruiser")&&!entry.definitionId.endsWith(".diplomat"));
    assert.ok(filler);
    filler.count--;
    deck.cards.push({definitionId:seatId==="a"?printing:"published.not-meant-to-be",count:1});
    if (spreadUnrest && seatId === "a") {
      deck.cards.push({definitionId:markedEvent,count:1});
    }
    return deck;
  });
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  const seed = spreadUnrest ? 807 : markGate ? 45 : 83;
  let engine=new Engine("paid-elder-contact-"+printing+"-"+mode,manifest,roster,seed,{catalog:definitions});
  const exchanges: Exchange[]=[];
  function save(){
    const snapshot=json(engine.snapshot());
    engine=loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true){
    const command: MatchCommand={kind,args,matchId:engine.state.matchId,commandId:"elder-contact-"+exchanges.length,expectedVersion:engine.state.version};
    const before=accepted?undefined:json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const after=json(engine.snapshot());
    if(before){
      const same=json(after);
      delete same.receipts[command.commandId];
      assert.deepEqual(same,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  function card(owner:string,id:string){
    const found=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===id);
    assert.ok(found,id);
    return found.id;
  }
  function choose(id:string,accepted=true){
    const current=engine.state.pending;
    assert.ok(current);
    assert.equal(current.options.some(o=>o.id===id),accepted,current.prompt);
    run(current.chooserSeat,"submitChoice",{decisionId:current.decisionId,optionIds:[id]},accepted);
  }
  function seek(id:string){
    for(let n=0;!engine.state.pending?.options.some(o=>o.id===id);n++){
      const next=engine.state.pending?.options.find(o=>["decline","pass","done","none","sustain:none"].includes(o.id));
      assert.ok(next && n<12,`${id} at ${engine.state.pending?.kind}`);
      choose(next.id);
    }
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }
  save();
  for(const {seatId} of roster) run(seatId,"acknowledge");
  for(const [i,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[i]});
  const actor=card("a","fixture.human.ambassador"), target=card("b","fixture.narn.ambassador");
  const source=card("a",printing), diplomat=card("a","fixture.human.diplomat");
  const enemyCruiser=card("b","fixture.narn.cruiser");
  run("a","selectOpening",{ambassadorId:actor,otherIds:[source,card("a","fixture.human.cruiser"),diplomat]});
  run("b","selectOpening",{ambassadorId:target,otherIds:[card("b",spreadUnrest?funding:"published.not-meant-to-be"),enemyCruiser,card("b","fixture.conflict.diplomacy")]});
  let gatedAction: string | undefined;
  const waitForMarkedEvent = () => {
    for (let step=0; !gatedAction; step++) {
      const inHand = Object.values(engine.state.instances).find(card=>
        card.ownerSeat==="a" && card.zone==="hand" && card.definitionId===markedEvent);
      const counterReady = !spreadUnrest || engine.state.instances[card("b","published.not-meant-to-be")].zone==="hand";
      if (inHand && counterReady) {
        gatedAction = "play:"+inHand.id;
        break;
      }
      const option = engine.state.pending?.options.find(option=>["pass","decline","none","done","sustain:none"].includes(option.id));
      assert.ok(option && step<24,"Draw the mark-gated event before gaining the mark");
      choose(option.id);
    }
  };
  if (markGate && !spreadUnrest) waitForMarkedEvent();
  if (mode === "target") {
    seek("sponsor:"+diplomat);
    choose("sponsor:"+diplomat);
    assert.equal(engine.state.instances[diplomat].zone,"support");
  }
  const amount = mode === "blocked" ? 0 : 1;
  const recipient = mode === "target" ? diplomat : actor;
  const preview = (targetRef: string) => ({targetRef, mark, amount, influenceCost:1});
  seek("play:"+source);
  if (gatedAction) choose(gatedAction,false);
  const offer = engine.state.pending?.options.find(o=>o.id==="play:"+source);
  assert.equal(offer?.influenceCost,1);
  assert.deepEqual(offer?.markDevelopmentChoices,mode==="target" ? [preview(actor),preview(diplomat)] : [preview(actor)]);
  choose(target,false);
  choose("play:"+source);
  if (mode === "target") {
    assert.equal(engine.state.pending?.kind,"target");
    assert.deepEqual(engine.state.pending?.options.map(option => option.markDevelopmentChoices),[[preview(actor)],[preview(diplomat)]]);
    save();
    views();
    choose(target,false);
    choose(recipient);
  }
  assert.equal(engine.state.instances[recipient].marks[mark] ?? 0,amount);
  const pool=mark==="vorlon"?"vorlonInfluence":"shadowInfluence";
  assert.equal(engine.state[pool],5);
  assert.equal(engine.state.eventPlays.find(p=>p.sourceInstanceId===source)?.influencePaid,1);
  if (spreadUnrest) {
    const rivalFunding = "play:"+card("b",funding);
    seek(rivalFunding);
    choose(rivalFunding);
    seek("build");
    assert.equal(engine.state.pending?.chooserSeat,"a");
    choose("build");
    waitForMarkedEvent();
    assert.ok(gatedAction);
    seek(gatedAction);
    if (markGate === "unrest-resumed") save();
    views();
    const pending = engine.state.pending!;
    run("b","submitChoice",{decisionId:pending.decisionId,optionIds:[gatedAction]},false);
    choose(gatedAction);
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="a")?.unrest,1);
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.unrest,2);
    const play = engine.state.eventPlays.at(-1)!;
    assert.deepEqual([play.influencePaid,play.marksRequired],[5,3]);
    const change = engine.state.changeLog.at(-1)!;
    assert.deepEqual([change.kind,change.before,change.amount,change.reversed],["unrest",1,1,false]);
    if (markGate === "unrest-resumed") save();
    const counter = "play:"+card("b","published.not-meant-to-be");
    seek(counter);
    choose(counter);
    assert.equal(engine.state.factions.find(seat=>seat.seatId==="b")?.unrest,1);
    assert.equal(engine.state.changeLog.at(-1)?.reversed,true);
    assert.equal(engine.state.operations.find(op=>op.ruleEffectId===change.id)?.reversed,true);
    if (markGate === "unrest-resumed") save();
    choose("pass");
    views();
    for (const audience of ["public","audit"] as const) {
      exchanges.push({request:{op:"export-replay",audience},expected:ok(json(engine.exportReplay(audience)))});
    }
    check(`Spread Unrest and paid reversal (${markGate})`,exchanges);
    return;
  }
  if (gatedAction) {
    seek(gatedAction);
    if (markGate === "resumed") save();
    views();
    const before = engine.state.factions.find(seat=>seat.seatId === "a")!;
    const [rating, spent] = [before.influenceRating, before.appliedInfluence];
    choose(gatedAction);
    const after = engine.state.factions.find(seat=>seat.seatId === "a")!;
    assert.equal(after.influenceRating,rating+3);
    assert.equal(after.appliedInfluence,spent+2);
    assert.equal(engine.state.instances[recipient].marks[mark],1);
    assert.deepEqual(engine.state.eventPlays.slice(-1).map(play=>[play.influencePaid,play.marksRequired]),[[2,1]]);
    if (markGate === "resumed") save();
    views();
    const counter = "play:"+card("b","published.not-meant-to-be");
    seek(counter);
    choose(counter);
    assert.equal(engine.state.factions.find(seat=>seat.seatId === "a")?.influenceRating,rating);
    assert.equal(engine.state.instances[recipient].marks[mark],1);
    views();
    check(`Faction mark requirement and paid influence reversal (${markGate})`,exchanges);
    return;
  }
  save();
  views();
  const counter="play:"+card("b","published.not-meant-to-be");
  seek(counter);
  choose(counter);
  assert.equal(engine.state.instances[recipient].marks[mark] ?? 0,0);
  assert.equal(engine.state[pool],4);
  save();
  choose("pass");
  views();
  check("Paid elder contact "+printing+" "+mode,exchanges);
}

for (const [printing,mark] of [["owner:273","shadow"],["owner:274","vorlon"]] as const) {
  for (const mode of ["single","target","blocked"] as const) comparePaidElderContact(printing,mark,mode);
}
comparePaidElderContact("owner:273","shadow","single","continuous");
comparePaidElderContact("owner:273","shadow","single","resumed");
comparePaidElderContact("owner:273","shadow","single","unrest-continuous");
comparePaidElderContact("owner:273","shadow","single","unrest-resumed");

function compareIndividualCombatRestriction(
  printing: "owner:688" | "owner:1365" | "owner:1485",
  reload: boolean,
  fenMode: "expiry" | "reversal" | "neutralization" = "expiry",
) {
  const fen = printing === "owner:1485";
  const skirmish = printing === "owner:1365";
  const declaration = skirmish || fen ? "fixture.conflict.military" : "fixture.conflict.diplomacy";
  const counter = "published.not-meant-to-be";
  const manifest=resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster=[{seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]}];
  const definitions = new Map(catalog);
  if (skirmish) {
    for (const [race,military] of [["human",4],["narn",5]] as const) {
      const fleet = definitions.get("fixture."+race+".cruiser");
      assert.ok(fleet);
      definitions.set(fleet.id,{...fleet,printedAbilities:{...fleet.printedAbilities,military}});
    }
  } else if (fen && fenMode==="neutralization") {
    const fleet = definitions.get("fixture.narn.cruiser");
    assert.ok(fleet);
    definitions.set(fleet.id,{...fleet,printedAbilities:{...fleet.printedAbilities,military:2}});
  }
  const decks=roster.map(({seatId,race})=>{
    const deck=starterDeck(race,manifest.deckMinimum);
    const filler=deck.cards.find(entry=>entry.count>1&&!entry.definitionId.endsWith(".cruiser")&&!entry.definitionId.endsWith(".diplomat"));
    assert.ok(filler);
    filler.count--;
    deck.cards.push({definitionId:seatId==="a"?printing:counter,count:1});
    if (seatId === "b" && fen) {
      assert.ok(filler.count > 1);
      filler.count--;
      deck.cards.push({definitionId:printing,count:1});
    }
    if (seatId === "a" && (skirmish || fen) && !deck.cards.some(entry=>entry.definitionId===declaration)) {
      assert.ok(filler.count > 1);
      filler.count--;
      deck.cards.push({definitionId:declaration,count:1});
    }
    return deck;
  });
  const ids=[...new Set(decks.flatMap(deck=>deck.cards.map(entry=>entry.definitionId)))].sort((a,b)=>a.localeCompare(b));
  const eventCatalog=Object.fromEntries(ids.map(id=>[id,definitions.get(id)]));
  let engine=new Engine("individual-combat-restriction-"+printing,manifest,roster,83,{catalog:definitions});
  const exchanges: Exchange[]=[];
  function save(){
    if (!reload && exchanges.length) return;
    const snapshot=json(engine.snapshot());
    engine=loadWithCatalog(snapshot,definitions);
    exchanges.push({request:{op:"load",snapshot,eventCatalog,deckCatalogOrder:ids},expected:ok(null)});
  }
  function run(actor:string,kind:string,args:Record<string,unknown>={},accepted=true){
    const command: MatchCommand={kind,args,matchId:engine.state.matchId,commandId:"combat-restriction-"+exchanges.length,expectedVersion:engine.state.version};
    const before=accepted?undefined:json(engine.snapshot());
    const result=json(engine.apply(actor,command));
    assert.equal(result.ok,accepted,JSON.stringify(result));
    const after=json(engine.snapshot());
    if(before){
      const same=json(after);
      delete same.receipts[command.commandId];
      assert.deepEqual(same,before);
    }
    exchanges.push({request:{op:"apply",actor,command},expected:ok({status:"recorded",result})},
      {request:{op:"snapshot"},expected:ok(after)});
  }
  function card(owner:string,id:string){
    const found=Object.values(engine.state.instances).find(c=>c.ownerSeat===owner&&c.definitionId===id);
    assert.ok(found,id);
    return found.id;
  }
  function choose(id:string,accepted=true){
    const current=engine.state.pending;
    assert.ok(current);
    assert.equal(current.options.some(o=>o.id===id),accepted,current.prompt);
    run(current.chooserSeat,"submitChoice",{decisionId:current.decisionId,optionIds:[id]},accepted);
  }
  function seek(id:string){
    for(let n=0;!engine.state.pending?.options.some(o=>o.id===id);n++){
      const next=engine.state.pending?.options.find(o=>["decline","pass","none","done","sustain:none"].includes(o.id));
      assert.ok(next && n<24,id);
      choose(next.id);
    }
  }
  function views() {
    for (const {seatId} of roster) {
      exchanges.push({request:{op:"seat-visibility",recipient:seatId},expected:ok(seatVisibility(engine,seatId))},
        {request:{op:"project-events",recipient:seatId},expected:ok(json(engine.projectEvents(seatId)))});
    }
  }

  save();
  for (const {seatId} of roster) run(seatId,"acknowledge");
  for (const [i,{seatId}] of roster.entries()) run(seatId,"submitDeck",{deck:decks[i]});
  const a=card("a","fixture.human.ambassador"), b=card("b","fixture.narn.ambassador");
  const ownFleet=card("a","fixture.human.cruiser"), enemyFleet=card("b","fixture.narn.cruiser");
  const source=card("a",printing), conflictCard=card("a",declaration);
  const reversal=card("b",counter);
  const duplicate=fen && fenMode==="expiry"?card("b",printing):null;
  run("a","selectOpening",{ambassadorId:a,otherIds:[source,conflictCard,ownFleet]});
  run("b","selectOpening",{ambassadorId:b,otherIds:[duplicate??reversal,enemyFleet,card("b","fixture.narn.diplomat")]});
  if (skirmish || fen) {
    seek("sponsor:"+ownFleet);
    choose("sponsor:"+ownFleet);
    seek("sponsor:"+enemyFleet);
    choose("sponsor:"+enemyFleet);
  } else {
    seek("build:"+a);
    choose("build:"+a);
    seek("build:"+b);
    choose("build:"+b);
  }
  seek("declare:"+conflictCard);
  choose("declare:"+conflictCard);
  const conflict=engine.state.conflicts.find(entry=>entry.cardInstanceId===conflictCard);
  assert.ok(conflict);
  if (fen) {
    function advanceTurn() {
      const turn=engine.state.turn;
      for (let step=0;engine.state.turn===turn;step++) {
        const next=engine.state.pending?.options.find(option=>["decline","pass","none","done","sustain:none"].includes(option.id));
        assert.ok(next && step<20);
        choose(next.id);
      }
    }
    const lead="lead:"+a+":"+ownFleet;
    seek(lead);
    choose(lead);
    let wounds=0;
    if (fenMode==="neutralization") {
      const support="support:"+ownFleet+":"+conflict.id;
      seek(support);
      choose(support);
      const attack="attack:"+enemyFleet+":"+ownFleet+":"+conflict.id;
      seek(attack);
      choose(attack);
      wounds=engine.state.instances[ownFleet].normalDamage;
      assert.ok(wounds > 0);
      assert.equal(engine.state.instances[ownFleet].neutralized,false);
      advanceTurn();
      seek("sustain:"+a);
      choose("sustain:"+a);
      save();
      views();
    }
    seek("play:"+source);
    assert.equal(engine.state.pending?.options.find(o=>o.id==="play:"+source)?.influenceCost,1);
    choose("play:"+source);
    if (fenMode!=="neutralization") {
      assert.equal(engine.state.pending?.kind,"target");
      save();
      views();
      choose(a,false);
      choose(ownFleet);
    }
    const play=engine.state.eventPlays.find(row=>row.sourceInstanceId===source);
    assert.ok(play);
    assert.equal(play.influencePaid,1);
    assert.equal(play.sourceEntryGeneration,1);
    assert.equal(engine.state.instances[source].zone,"support");
    assert.ok(!engine.state.discardOrder.a.includes(source));
    assert.equal(engine.state.instances[ownFleet].combatRestrictions?.[0]?.kind,"ignore-leader-military");
    const fleetDefinition=definitions.get("fixture.human.cruiser");
    assert.ok(fleetDefinition);
    assert.equal(currentAbility(engine.state,engine.state.instances[ownFleet],fleetDefinition,"military",definitions),0);
    if (fenMode==="neutralization") {
      assert.equal(engine.state.instances[ownFleet].neutralized,true);
      assert.equal(engine.state.instances[ownFleet].normalDamage,0);
      assert.equal(engine.state.instances[ownFleet].severeDamage,wounds);
      assert.equal(engine.state.instances[a].neutralized,true);
    }
    save();
    views();
    if (duplicate) choose("play:"+duplicate,false);
    if (fenMode==="reversal") {
      choose("play:"+reversal);
      assert.equal(engine.state.instances[source].temporaryUntilEndOfTurn,true);
      assert.equal(engine.state.instances[ownFleet].printedDelta.military,0);
    } else {
      advanceTurn();
      assert.equal(engine.state.instances[source].temporaryUntilEndOfTurn,false);
    }
    assert.equal(engine.state.instances[source].zone,"discard");
    assert.equal(engine.state.instances[source].entryGeneration,2);
    assert.deepEqual(engine.state.instances[ownFleet].combatRestrictions,[]);
    save();
    views();
    if (duplicate) {
      seek("play:"+duplicate);
      choose("play:"+duplicate);
      if (engine.state.pending?.kind==="target") choose(ownFleet);
      assert.equal(engine.state.instances[duplicate].zone,"support");
      save();
      views();
    }
    check(`The Fen / ${fenMode} / ${reload ? "reloaded" : "resident"}`,exchanges);
    return;
  }
  const target=skirmish?ownFleet:a, attacker=skirmish?enemyFleet:b;
  const support="support:"+target+":"+conflict.id;
  if (skirmish) {
    seek(support);
    choose(support);
  }
  seek("play:"+source);
  const option = engine.state.pending?.options.find(o=>o.id==="play:"+source);
  assert.equal(option?.influenceCost,skirmish?0:5);
  choose("play:"+source);
  if (!skirmish) {
    assert.equal(engine.state.pending?.kind,"target");
    save();
    views();
    choose(ownFleet,false);
    choose(target);
  }
  const play=engine.state.eventPlays.find(entry=>entry.sourceInstanceId===source);
  assert.ok(play);
  assert.equal(play.influencePaid,skirmish?0:5);
  const receipt=engine.state.operations.find(op=>play.operationIds.includes(op.id));
  assert.ok(receipt);
  assert.equal(receipt.targetInstanceId,target);
  assert.equal(engine.state.instances[target].combatRestrictions?.[0]?.kind,
    skirmish?"no-large-fleet-attackers":"no-attack-damage");
  save();
  views();
  const attack="attack:"+attacker+":"+target+":"+conflict.id;
  if (skirmish) {
    choose(attack,false);
    choose("play:"+reversal);
    assert.equal(engine.state.operations.find(op=>op.id===receipt.id)?.reversed,true);
    assert.deepEqual(engine.state.instances[target].combatRestrictions,[]);
    save();
    views();
    seek(attack);
    choose(attack);
    assert.ok((engine.state.attackHistory?.at(-1)?.damage ?? 0)>0);
  } else {
    seek(support);
    choose(support);
    seek(attack);
    choose(attack);
    assert.equal(engine.state.attackHistory?.at(-1)?.damage,0);
    assert.equal(engine.state.instances[attacker].normalDamage,0);
    assert.equal(engine.state.instances[target].normalDamage,0);
    for (let step=0;engine.state.turn===play.turn;step++) {
      const next=engine.state.pending?.options.find(option=>["decline","pass","none","done","sustain:none"].includes(option.id));
      assert.ok(next && step<20);
      choose(next.id);
    }
    assert.deepEqual(engine.state.instances[target].combatRestrictions,[]);
    save();
  }
  views();
  check(`Individual combat restriction ${printing} / ${reload ? "reloaded" : "resident"}`,exchanges);
}
for (const reload of [false, true]) {
  compareIndividualCombatRestriction("owner:688",reload);
  compareIndividualCombatRestriction("owner:1365",reload);
  compareIndividualCombatRestriction("owner:1485",reload);
  compareIndividualCombatRestriction("owner:1485",reload,"reversal");
  compareIndividualCombatRestriction("owner:1485",reload,"neutralization");
}

const WORLD_EVENT_OUTCOMES = [
  "discard", "demote", "reverse", "reverse-promoted", "win", "win-with-eligible-aftermath",
  "doom-aftermath", "destiny-aftermath",
] as const;

function compareWorldEvent(reload: boolean, outcome: typeof WORLD_EVENT_OUTCOMES[number]) {
  const manifest = resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
  const roster = [
    {seatId:"a",factionId:"human",race:"Human",displayName:"A",designations:[]},
    {seatId:"b",factionId:"narn",race:"Narn",displayName:"B",designations:[]},
  ];
  const world = "owner:22";
  const reverse = outcome === "reverse" || outcome === "reverse-promoted";
  const promote = outcome === "demote" || outcome === "reverse-promoted";
  const aftermathMark = outcome === "doom-aftermath" ? {printing:"owner:997", mark:"doom" as const}
    : outcome === "destiny-aftermath" ? {printing:"owner:1684", mark:"destiny" as const} : undefined;
  const win = outcome === "win" || outcome === "win-with-eligible-aftermath" || !!aftermathMark;
  const eligibleAftermath = outcome === "win-with-eligible-aftermath";
  const heldAftermath = (seat: string) => aftermathMark && seat === "b" ? aftermathMark.printing
    : (seat === "b") === eligibleAftermath ? "owner:117" : "owner:124"; // Backlash / Battle Tested
  const responseCard = win ? "owner:543"
    : reverse ? "published.not-meant-to-be" : "fixture.event.gain-one";
  const decks = roster.map(({seatId,race}) => {
    const deck = starterDeck(race, manifest.deckMinimum);
    deck.cards = deck.cards.map(row => row.definitionId === "fixture.event.gain-one"
      ? {...row, definitionId:seatId === "a" ? world : responseCard} : row);
    if (win) {
      const filler = deck.cards.find(row => row.count > 1 && row.definitionId.endsWith(".cruiser"));
      assert.ok(filler);
      filler.count--;
      deck.cards.push({definitionId:heldAftermath(seatId), count:1});
    }
    return deck;
  });
  let engine = new Engine("world-penalty-trace",manifest,roster,83,{catalog});
  // Seed the printed directed-tension prerequisite before the first command, as
  // the oracle fixture does. All card entries and the obligation use real commands.
  engine.state.tensions["Narn->Human"] = 5;
  engine.state.startingTensions["Narn->Human"] = 5;
  const queue: Exchange[] = [];
  const open = () => {
    engine = load(json(engine.snapshot()));
    recordFixtureCheckpoint(queue,engine,{
      eventCatalog:Object.fromEntries(catalog),
      deckCatalogOrder:[...catalog.keys()].sort((a,b)=>a.localeCompare(b)),completeCatalog:true,
    });
  };
  const apply = (actor:string, kind:MatchCommand["kind"], args:MatchCommand["args"], illegal=false) => {
    const before = illegal ? json(engine.snapshot()) : undefined;
    const command = {matchId:engine.state.matchId, commandId:"world-"+queue.length,
      expectedVersion:engine.state.version,kind,args};
    const result = recordFixtureCommand(queue,engine,actor,command);
    assert.equal(result.ok,!illegal,JSON.stringify(result.error));
    if (before) {
      const after=json(engine.snapshot());
      delete after.receipts[command.commandId];
      assert.deepEqual(after,before);
    }
  };
  const pending = () => {
    assert.ok(engine.state.pending);
    return engine.state.pending;
  };
  const choose = (id:string, illegal=false) => apply(pending().chooserSeat,"submitChoice",{
    decisionId:pending().decisionId,optionIds:[id],
  },illegal);
  const skip = () => choose(pending().options.find(o=>["pass","decline","none","sustain:none","done"].includes(o.id))?.id
    ?? pending().options[0].id);
  const own = (seat:string, definitionId:string) => {
    const card=Object.values(engine.state.instances).find(c=>c.ownerSeat===seat && c.definitionId===definitionId);
    assert.ok(card,definitionId);
    return card.id;
  };
  const views=()=>{
    for (const {seatId:recipient} of roster) {
      queue.push({request:{op:"seat-visibility",recipient},expected:ok(seatVisibility(engine,recipient))});
    }
  };
  open();
  for (let i=0;i<roster.length;i++) {
    apply(roster[i].seatId,"acknowledge",{});
    apply(roster[i].seatId,"submitDeck",{deck:decks[i]});
  }
  const subject = own("b","fixture.narn.diplomat");
  const second = own("b", win ? heldAftermath("b") : "fixture.narn.cruiser");
  const source = own("a",world), ambassador = own("b","fixture.narn.ambassador");
  const human = own("a", "fixture.human.ambassador");
  apply("a","selectOpening",{ambassadorId:human,otherIds:[
    source,own("a","fixture.human.diplomat"),own("a", win ? heldAftermath("a") : "fixture.human.cruiser")
  ]});
  apply("b","selectOpening",{ambassadorId:ambassador,otherIds:[subject,second,own("b",responseCard)]});
  for(let i=0;i<100;i++) {
    const p = pending();
    if (p.kind==="action" && p.chooserSeat==="b" && p.options.some(o=>o.id==="sponsor:"+subject)) {
      choose("sponsor:"+subject);
    } else if (promote && p.kind === "action" && p.chooserSeat === "b"
      && p.options.some(option => option.id === "promote:" + subject)) {
      choose("promote:" + subject);
    } else if (reverse && p.kind === "action" && p.chooserSeat === "b"
      && engine.state.factions[1].influenceRating < 5 && p.options.some(option => option.id === "build")) {
      choose("build");
    } else if (p.kind==="action" && p.chooserSeat==="a"
      && engine.state.instances[subject].zone === (promote ? "innerCircle" : "support")
      && (!reverse || engine.state.factions[1].influenceRating - engine.state.factions[1].appliedInfluence >= 5)
      && (outcome !== "reverse-promoted" || Object.values(engine.state.instances).some(card =>
        card.definitionId === "fixture.aftermath.immediate" && card.ownerSeat === "b" && card.zone === "hand"))
      && p.options.some(o=>o.id==="play:"+source)) {
      break;
    } else if (p.kind==="action" && p.chooserSeat==="a" && engine.state.factions[0].influenceRating<5
      && p.options.some(o=>o.id==="build")) {
      choose("build");
    } else {
      skip();
    }
    assert.ok(i<99,"World must be affordable with an eligible target");
  }
  if (reload) open();
  choose("play:"+source);
  if(pending().resume.flow==="target") choose(subject);
  assert.equal(engine.state.continuityRuleChoice?.kind,"world-race");
  assert.deepEqual(pending().options.map(o=>o.id),["Human"]);
  views();
  if (reload) open();
  choose("Narn",true);
  choose("Human");
  assert.equal(engine.state.worldGoneMad?.[0].targetId,subject);
  const worldPlay = engine.state.eventPlays.at(-1);
  assert.ok(worldPlay);
  assert.equal(engine.state.worldGoneMad?.[0].playId, worldPlay.id);
  if (reload) open();
  const label = aftermathMark ? catalog.get(aftermathMark.printing)?.name : `A World Gone Mad ${outcome}`;
  const name = `${label}${reload ? " after reload" : ""}`;
  if (reverse) {
    const reversal = own("b", responseCard);
    assert.equal(pending().chooserSeat, "b");
    if (outcome === "reverse-promoted") {
      const aftermath = Object.values(engine.state.instances).find(card =>
        card.definitionId === "fixture.aftermath.immediate" && card.ownerSeat === "b" && card.zone === "hand");
      assert.ok(aftermath, "The reverse-promoted trace must include an aftermath in hand");
      const premature = "play:" + aftermath.id;
      assert.ok(!pending().options.some(option => option.id === premature));
      choose(premature, true);
    }
    assert.ok(pending().options.some(option => option.id === "play:" + reversal));
    choose("play:" + reversal);
    if (pending().resume.flow === "target") {
      if (reload) open();
      choose(worldPlay.id);
    }
    assert.equal(engine.state.eventPlays.find(play => play.id === worldPlay.id)?.reversed, true);
    assert.deepEqual(engine.state.worldGoneMad, []);
    assert.equal(engine.state.instances[subject].zone, promote ? "innerCircle" : "support");
    if (reload) open();
    skip();
    views();
    check(name, queue);
    return;
  }
  if (win) {
    const conflictCard = own("b", responseCard);
    const dueTurn = worldPlay.turn + 1;
    const declaration = "declare:" + conflictCard;
    for (let step = 0; ; step++) {
      const p = pending();
      assert.ok(step < 100 && engine.state.turn <= dueTurn, "Reach declaration on the turn the duty is due");
      if (engine.state.turn === dueTurn && p.chooserSeat === "b" && p.options.some(option => option.id === declaration)) {
        choose(declaration);
        break;
      }
      skip();
    }
    assert.equal(pending().kind, "any-in-play-conflict-target");
    views();
    if (reload) open();
    choose("any-play-target:" + human + "-missing", true);
    choose("any-play-target:" + human);
    const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === conflictCard);
    assert.ok(conflict);
    const support = "support:" + ambassador + ":" + conflict.id;
    for (let step = 0; ; step++) {
      const p = pending();
      assert.ok(step < 30 && engine.state.turn === dueTurn, "Reach legal support for Forced Impairment");
      if (p.chooserSeat === "b" && p.options.some(option => option.id === support)) {
        assert.deepEqual(engine.state.conflicts.find(entry => entry.id === conflict.id)?.worldTargetRaces, ["Human"]);
        if (reload) open();
        choose(support);
        break;
      }
      skip();
    }
    if (aftermathMark) {
      const secondSupport = "support:" + subject + ":" + conflict.id;
      for (let step = 0; ; step++) {
        const p = pending();
        assert.ok(step < 20 && engine.state.turn === dueTurn, "Commit a second eligible mark recipient");
        assert.notEqual(p.kind, "aftermath");
        if (p.chooserSeat === "b" && p.options.some(option => option.id === secondSupport)) {
          choose(secondSupport);
          break;
        }
        skip();
      }
    }
    for (let step = 0; engine.state.turn === dueTurn; step++) {
      assert.ok(step < 50, "Winning faction must complete Draw");
      assert.notEqual(engine.state.continuityRuleChoice?.kind, "world-penalty");
      if (aftermathMark && pending().kind === "aftermath") {
        const source = own("b", aftermathMark.printing);
        const offered = "aftermath:" + source;
        assert.equal(pending().chooserSeat, "b");
        assert.ok(pending().options.some(option => option.id === offered));
        views();
        if (reload) open();
        choose("aftermath:" + own("a","owner:117"), true);
        choose(offered);
        const play = engine.state.aftermathPlays.at(-1);
        assert.equal(play?.definitionId, aftermathMark.printing);
        assert.deepEqual(play?.targets, [ambassador]);
        const receipt = engine.state.operations.find(operation => operation.id === play?.operationIds[0]);
        assert.equal(receipt?.aftermathPlayId, play?.id);
        assert.equal(receipt?.mark, aftermathMark.mark);
        assert.equal(engine.state.instances[ambassador].marks[aftermathMark.mark], 1);
        assert.equal(engine.state.instances[subject].marks[aftermathMark.mark], undefined);
        if (reload) open();
        continue;
      }
      assert.notEqual(pending().kind, "aftermath");
      if (eligibleAftermath && pending().kind === "action") {
        if (reload) open();
        const before = json(engine.snapshot());
        const p = pending();
        const command: MatchCommand = {
          matchId:before.matchId, commandId:"world-" + queue.length, expectedVersion:before.version,
          kind:"submitChoice", args:{decisionId:p.decisionId, optionIds:["pass"]},
        };
        const oracle = load(before);
        assert.ok(oracle.apply(p.chooserSeat,command).ok);
        const aftermath = oracle.state.pending;
        if (aftermath?.kind === "aftermath") {
          assert.equal(aftermath.chooserSeat, "b");
          assert.ok(aftermath.options.some(option => option.id === "aftermath:" + own("b","owner:117")));
          queue.push(
            {request:{op:"apply", actor:p.chooserSeat, command},expected:ok({status:"needs-gameplay"}),
              context:{phase:"action",flow:"action"}},
            {request:{op:"snapshot"},expected:ok(before)},
          );
          views();
          check(name, queue);
          return;
        }
      }
      skip();
    }
    assert.equal(eligibleAftermath, false, "TypeScript must offer Backlash to the participant");
    if (aftermathMark) {
      assert.equal(engine.state.instances[ambassador].marks[aftermathMark.mark], 1);
    }
    assert.equal(engine.state.conflicts.find(entry => entry.id === conflict.id)?.won, true);
    assert.equal(engine.state.worldGoneMad?.[0].settled, true);
    assert.equal(engine.state.instances[subject].zone, "support");
    if (reload) open();
    skip();
    if (aftermathMark) {
      for (let step = 0; pending().kind !== "action"; step++) {
        assert.ok(step < 20, "Reach the action round after the mark was granted");
        skip();
      }
      skip();
    }
    views();
    check(name, queue);
    return;
  }
  skip();
  for (let step = 0; engine.state.continuityRuleChoice?.kind !== "world-penalty"; step++) {
    assert.ok(step < 100, "World penalty must become due");
    skip();
  }
  assert.deepEqual(pending().options.map(option => option.id),
    outcome === "discard" ? ["discard"] : ["discard", "demote"]);
  assert.equal(pending().chooserSeat, "b");
  views();
  if (reload) open();
  choose(outcome === "discard" ? "demote" : "keep", true);
  choose(outcome);
  assert.equal(engine.state.instances[subject].zone, outcome === "discard" ? "discard" : "support");
  assert.equal(engine.state.worldGoneMad?.[0].settled, true);
  if (outcome === "demote") {
    const operation = engine.state.operations.at(-1);
    assert.equal(operation?.kind, "rowTransition");
    assert.equal(operation?.targetInstanceId, subject);
    assert.equal(operation?.rowReceipt?.revision, 2);
    assert.equal(engine.state.eventPlays.at(-1)?.operationIds.at(-1), operation?.id);
  }
  if (reload) open();
  skip();
  views();
  if (outcome === "demote") {
    for (let step = 0; ; step++) {
      assert.ok(step < 100, "Demoted target must become eligible for promotion");
      const p = pending();
      if (p.kind === "action" && p.chooserSeat === "b" && p.options.some(option => option.id === "promote:" + subject)) {
        choose("promote:" + subject);
        break;
      }
      skip();
    }
    assert.equal(engine.state.instances[subject].rowRevision, 3);
    if (reload) open();
    skip();
    views();
  }
  check(name, queue);
}
for (const outcome of WORLD_EVENT_OUTCOMES) {
  compareWorldEvent(false, outcome);
  compareWorldEvent(true, outcome);
}
