import { expect, it } from "vitest";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { ChoiceSelection } from "./choice-selection";
import { turnActionPrompt } from "./turn-action-prompt";
import { decisionChoiceCard, sortDecisionCardChoices } from "./decision-card-choices";

const card = (viewRef: string, race: string, controllerSeat: string, name: string): PublicCard => ({
  viewRef, race, controllerSeat, ownerSeat: controllerSeat, name, zone: "support", hidden: false,
  rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0, marks: {},
});

it("sorts by race, controlling faction and card name independently of checkbox state", () => {
  const observation = { cards: [card("n", "Narn", "a", "A"), card("hz", "Human", "z", "A"),
    card("hb", "Human", "a", "Z"), card("ha", "Human", "a", "A")], hand: [],
    factions: [{seatId:"z",displayName:"Zulu"},{seatId:"a",displayName:"Alpha"}] } as unknown as SeatObservation;
  const actions = ["n", "hz", "hb", "ha"].map(id => ({id:`local:selection:toggle:sustain:${id}`,label:`[ ] ${id}`}));
  const sorted = sortDecisionCardChoices(observation, [...actions, {id:"decline",label:"Decline"}]);
  expect(sorted.map(action => action.viewRef)).toEqual(["ha","hb","hz","n",undefined]);
  const selected = actions.map(action => ({...action,label:action.label.replace("[ ]","[x]")}));
  expect(sortDecisionCardChoices(observation, selected).map(action => action.id)).toEqual(sorted.slice(0,4).map(action=>action.id));
  expect(actions.every(action=>action.label.startsWith("[ ]"))).toBe(true);
});

it("uses explicit references, deduplicates source cards and never resolves hidden names", () => {
  const source=card("source","Human","you","Same name"), target=card("target","Narn","other","Same name");
  const observation={ cards:[source,target,{...card("hidden","Human","other","Secret"),hidden:true}],hand:[],
    pending:{decision:{sourceCard:source,options:[{id:"choose",targetRefs:["target"]}]}},factions:[] } as unknown as SeatObservation;
  expect(decisionChoiceCard(observation,"choose")?.viewRef).toBe("target");
  expect(decisionChoiceCard(observation,"sustain:source")?.viewRef).toBe("source");
  expect(decisionChoiceCard(observation,"hidden")).toBeUndefined();
  expect(decisionChoiceCard(observation,"Same name")).toBeUndefined();
});

it("tells two factions of one race apart by player and ambassador", () => {
  const options = [{id:"faction-target:b",label:"Human"},{id:"faction-target:c",label:"Human"}];
  const observation = { recipient:"a", version:1, hand:[], conflicts:[],
    cards:[card("sinclair","Human","b","Jeffrey Sinclair"),card("bester","Human","c","Alfred Bester")],
    factions:[{seatId:"a",race:"Minbari",displayName:"Player",ambassadorViewRef:null},
      {seatId:"b",race:"Human",displayName:"Guest",ambassadorViewRef:"sinclair"},
      {seatId:"c",race:"Human",displayName:"Computer · Human · Psi Corps",ambassadorViewRef:"bester"}],
    legalActions:options.map(option=>({...option,explanation:option.label})),
    pending:{decisionId:"d",chooserSeat:"a",youAreChooser:true,publicPrompt:"",decision:{decisionId:"d",chooserSeat:"a",
      kind:"faction-conflict-target",optional:false,prompt:"Choose the target faction.",min:1,max:1,options}} } as unknown as SeatObservation;
  expect(turnActionPrompt(new ChoiceSelection().view(observation))?.actions).toEqual([
    {id:"faction-target:c",label:"Computer · Human · Psi Corps\nAlfred Bester",viewRef:"bester",showFace:true},
    {id:"faction-target:b",label:"Human · Guest\nJeffrey Sinclair",viewRef:"sinclair",showFace:true},
  ]);
});
