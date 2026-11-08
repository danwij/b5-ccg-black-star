import {it,expect,vi} from 'vitest';
import {MultiplayerHud} from './multiplayer-hud';

it('releases reserved table space before a resize can repaint a departed match',()=>{
 const hud=Object.create(MultiplayerHud.prototype) as MultiplayerHud;
 const canvas={style:{} as Record<string,string>},bridge={hidden:false},targets=[{style:{}},{style:{}}];
 Reflect.set(hud,'canvas',canvas);Reflect.set(hud,'bridge',bridge);Reflect.set(hud,'observation',{factions:[]});hud.height=400;
 vi.stubGlobal('document',{documentElement:{style:{setProperty:vi.fn()}},getElementById:(id:string)=>targets[id==='table'?0:1]});
 const resize=vi.fn(()=>Reflect.get(hud,'draw').call(hud));vi.stubGlobal('window',{dispatchEvent:resize});
 try{
  hud.hide();
  expect(hud.height).toBe(0);expect(canvas.style.display).toBe('none');expect(bridge.hidden).toBe(true);
  expect(targets[0].style).toEqual({top:'0px',height:'calc(100dvh - 0px)'});
  expect(resize).toHaveBeenCalledOnce();
 }finally{vi.unstubAllGlobals();}
});

it('retains backing pixels across opponent updates and resets transforms at DPR changes',()=>{
 const hud=Object.create(MultiplayerHud.prototype) as MultiplayerHud;
 let width=0,height=0;const allocated=vi.fn();
 const ctx={setTransform:vi.fn(),fillRect:vi.fn(),fillText:vi.fn(),measureText:(s:string)=>({width:s.length*7})};
 const canvas={style:{},getContext:()=>ctx,get width(){return width;},set width(n:number){width=n;allocated();},get height(){return height;},set height(n:number){height=n;allocated();}};
 const bridge={hidden:false,replaceChildren:vi.fn(),append:vi.fn()};
 Reflect.set(hud,'canvas',canvas);Reflect.set(hud,'bridge',bridge);Reflect.set(hud,'catalog',[]);Reflect.set(hud,'hits',[]);
 Reflect.set(hud,'images',new Map());Reflect.set(hud,'focusKey','');Reflect.set(hud,'page',0);hud.height=0;
 const win={innerWidth:1280,innerHeight:800,devicePixelRatio:2,dispatchEvent:vi.fn()};
 vi.stubGlobal('window',win);vi.stubGlobal('document',{activeElement:null,documentElement:{style:{setProperty:vi.fn()}},getElementById:()=>null,createElement:()=>({dataset:{},focus:vi.fn()})});
 const o={recipient:'you',cards:[],factions:[{seatId:'you',displayName:'You'},{seatId:'other',displayName:'Other'}],initiative:['you','other'],conflicts:[],log:[]} as unknown as import('@b5/rules-api').SeatObservation;
 try{
  hud.show(o,'other',true,false);expect(allocated).toHaveBeenCalledTimes(2);
  hud.show({...o,activeSeat:'other'},'other',true,false);expect(allocated).toHaveBeenCalledTimes(2);
  expect(ctx.setTransform).toHaveBeenLastCalledWith(2,0,0,2,0,0);
  win.devicePixelRatio=1;hud.show(o,'other',true,false);expect(allocated).toHaveBeenCalledTimes(4);
  expect(ctx.setTransform).toHaveBeenLastCalledWith(1,0,0,1,0,0);
  win.innerWidth=390;win.innerHeight=844;
  const factions=Array.from({length:10},(_,i)=>({seatId:`seat-${i}`,displayName:`Player ${i+1}`}));
  const large={...o,factions,initiative:factions.map(f=>f.seatId),log:[{data:{initiative:{turn:1,ranked:factions.map(f=>({seatId:f.seatId,rating:4,abilities:[1,2,3,4]}))}}}],turn:1} as unknown as typeof o;
  hud.show(large,'seat-1',true,false);const stableHeight=hud.height;
  const hits=()=>Reflect.get(hud,'hits') as Array<{label:string;run:()=>void}>;
  hits().find(h=>h.label.startsWith('Players 1'))!.run();
  hits().find(h=>h.label.startsWith('Players 5'))!.run();
  expect(hits().some(h=>h.label==='View Player 10, undefined')).toBe(true);
  expect(hud.height).toBe(stableHeight);
  hits().find(h=>h.label==='Why this initiative order?')!.run();
  expect(hits().some(h=>h.label.startsWith('Order 1/4'))).toBe(true);
  hits().find(h=>h.label.startsWith('Order 1/4'))!.run();
  expect(hits().some(h=>h.label.startsWith('Order 2/4'))).toBe(true);
 }finally{vi.unstubAllGlobals();}
});
