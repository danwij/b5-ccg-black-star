import {expect,it,vi} from "vitest";
import {createTutorialEngine} from "../../../../tools/server-data/tutorial";
import {createLiveMatchView,liveMatchView} from "./live-match-view";

const noop=()=>{};

it("reuses one immutable observation while refreshing callbacks and caller-owned fields",()=>{
 const {engine}=createTutorialEngine(),observation=engine.project("seat-1"),catalog:never[]=[],render=createLiveMatchView();
 const args=[observation,catalog,"status","full",null,undefined,noop,noop] as const;
 const first=render(...args);first.showCommandMenu=true;
 const action=vi.fn(),inspect=vi.fn();
 const second=render(observation,catalog,"status","full",null,undefined,action,inspect);
 expect(second.presentation).toBe(first.presentation);expect(second.showCommandMenu).toBeUndefined();
 second.onAction("leave");second.onCard("missing");second.onInspectCard?.("inspect");
 expect(action).toHaveBeenCalledWith("leave");expect(inspect.mock.calls).toEqual([["missing"],["inspect"]]);
 expect(second).toEqual({...liveMatchView(observation,catalog,"status","full",null,undefined,action,inspect),onCard:expect.any(Function)});
 render.clear();expect(render(...args).presentation).not.toBe(first.presentation);
});

it("invalidates new observations and catalogs, changed local status, graphics and lab views",()=>{
 const {engine}=createTutorialEngine(),observation=engine.project("seat-1"),catalog:never[]=[],render=createLiveMatchView();
 const make=(o=observation,c=catalog,status="status",quality:"full"|"reduced"="full",lab:any=null)=>render(o,c,status,quality,lab,undefined,noop,noop);
 const first=make();expect(make().presentation).toBe(first.presentation);
 for(const next of [make({...observation}),make(observation,[]),make(observation,catalog,"changed"),make(observation,catalog,"status","reduced"),
  make(observation,catalog,"status","full",{seats:[],activeSeatId:observation.recipient,note:"lab"})])expect(next.presentation).not.toBe(first.presentation);
 const changed={...observation,recipient:"different",cards:[]};expect(make(changed).presentation).not.toBe(first.presentation);
});
