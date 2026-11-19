import {it,expect,vi} from "vitest";
import {GameGateway} from "./gateway";
import {MemoryMatchStore} from "./store";
import type {MatchCommand,SeatObservation} from "@b5/rules-api";

it("answers a private bot draft while a human owns the native action, then persists and publishes",async()=>{
 const gateway=new GameGateway(new MemoryMatchStore());
 const commands:{seat:string;command:MatchCommand}[]=[];
 const clause={id:"peace",kind:"no-war",obligatedSeat:"human",beneficiarySeat:"bot",until:{kind:"turn",turn:137}};
 const state={matchId:"real-match",version:7,pending:{chooserSeat:"human"},monitoredDeals:{drafts:[{}]}};
 const view={recipient:"bot",version:7,manifest:{manifestHash:"rules-hash"},monitoredDeals:{
  contexts:[{id:"context",status:"drafting",expiresTurn:1}],acceptanceOpen:true,
  drafts:[{id:"draft",contextId:"context",revision:9,fingerprint:"exact-revision",authorSeat:"human",audience:["human","bot"],acceptedBy:["human"],terms:{parties:["human","bot"],clauses:[clause]}}],contracts:[],
  authoring:{clock:{turn:1,sequence:10,phase:"action"},activeSeats:["human","bot"],entries:[],conflicts:[],ballots:[]},
 }} as unknown as SeatObservation;
 const project=vi.fn((seat:string)=>{expect(seat).toBe("bot");return view;});
 const engine={state,project,apply(seat:string,command:MatchCommand){commands.push({seat,command});state.version++;state.monitoredDeals.drafts=[];return {ok:true};}};
 const lobby={engine,seats:[{seatId:"human",controller:"human"},{seatId:"bot",controller:"computer"}]};
 const persist=vi.fn(async()=>{}),publish=vi.fn();
 const adapter=gateway as unknown as {advanceComputers(lobby:unknown):Promise<void>;persist(lobby:unknown):Promise<void>;projections(lobby:unknown):unknown[];publish:typeof publish};
 adapter.persist=persist;adapter.projections=()=>[];adapter.publish=publish;
 await adapter.advanceComputers(lobby);
 expect(commands).toHaveLength(1);
 expect(commands[0]).toMatchObject({seat:"bot",command:{matchId:"real-match",expectedVersion:7,kind:"monitoredDeal",args:{op:"accept",contextId:"context",revision:9,fingerprint:"exact-revision"}}});
 expect(state.pending.chooserSeat).toBe("human");expect(persist).toHaveBeenCalledOnce();expect(publish).toHaveBeenCalledOnce();
});
