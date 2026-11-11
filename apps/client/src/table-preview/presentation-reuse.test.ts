import {expect,it,vi} from "vitest";
import {createTutorialEngine} from "../../../server/src/tutorial";
import {createLiveMatchView,liveMatchView} from "./live-match-view";

const noop=()=>{};
const social={enabled:false,channel:"all" as const,messages:[],draft:"",speakingSeats:new Set<string>(),micMuted:true,voiceStatus:"",humans:[],catalog:[]};

it("reuses one immutable observation while refreshing callbacks and caller-owned fields",()=>{
 const {engine}=createTutorialEngine(),observation=engine.project("seat-1"),catalog:never[]=[],render=createLiveMatchView();
 const args=[observation,catalog,"status","full",social,null,undefined,noop,noop,noop] as const;
 const first=render(...args);first.showCommandMenu=true;
 const action=vi.fn(),inspect=vi.fn(),draft=vi.fn();
 const second=render(observation,catalog,"status","full",social,null,undefined,action,inspect,draft);
 expect(second.presentation).toBe(first.presentation);expect(second.showCommandMenu).toBeUndefined();
 second.onAction("leave");second.onCard("missing");second.onInspectCard?.("inspect");
 expect(action).toHaveBeenCalledWith("leave");expect(inspect.mock.calls).toEqual([["missing"],["inspect"]]);
 expect(second).toEqual({...liveMatchView(observation,catalog,"status","full",social,null,undefined,action,inspect,draft),onCard:expect.any(Function)});
 render.clear();expect(render(...args).presentation).not.toBe(first.presentation);
});

it("invalidates new observations and catalogs, changed local status, graphics, social content and lab views",()=>{
 const {engine}=createTutorialEngine(),observation=engine.project("seat-1"),catalog:never[]=[],render=createLiveMatchView();
 const make=(o=observation,c=catalog,status="status",quality:"full"|"reduced"="full",s=social,lab:any=null)=>render(o,c,status,quality,s,lab,undefined,noop,noop,noop);
 const first=make();expect(make().presentation).toBe(first.presentation);
 for(const next of [make({...observation}),make(observation,[]),make(observation,catalog,"changed"),make(observation,catalog,"status","reduced"),
  make(observation,catalog,"status","full",{...social,enabled:true,draft:"new"}),
  make(observation,catalog,"status","full",social,{seats:[],activeSeatId:observation.recipient,note:"lab"})])expect(next.presentation).not.toBe(first.presentation);
 const changed={...observation,recipient:"different",cards:[]};expect(make(changed).presentation).not.toBe(first.presentation);
});

it("returns current chat callbacks on cached views",()=>{
 const {engine}=createTutorialEngine(),observation=engine.project("seat-1"),catalog:never[]=[],render=createLiveMatchView();
 const enabled={...social,enabled:true,draft:"hello"};render(observation,catalog,"","full",enabled,null,undefined,noop,noop,noop);
 const action=vi.fn(),draft=vi.fn(),v=render(observation,catalog,"","full",enabled,null,undefined,action,noop,draft);
 v.chat?.onDraft("changed");v.chat?.onSend();expect(draft).toHaveBeenCalledWith("changed");expect(action).toHaveBeenCalledWith("send");
});
