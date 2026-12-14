import {CanvasLabelCache} from "./canvas-label-cache";
import {it,expect,vi} from 'vitest';
import {MultiplayerHud,barSocialLayout} from './multiplayer-hud';

it('releases reserved table space before a resize can repaint a departed match',()=>{
 const hud=Object.create(MultiplayerHud.prototype) as MultiplayerHud;
 const menuButton={hidden:false};Reflect.set(hud,'menuButton',menuButton);
 const canvas={style:{} as Record<string,string>},bridge={hidden:false},targets=[{style:{}},{style:{}}];
 Reflect.set(hud,'canvas',canvas);Reflect.set(hud,'bridge',bridge);Reflect.set(hud,'observation',{factions:[]});hud.height=400;
 vi.stubGlobal('document',{documentElement:{style:{setProperty:vi.fn()}},getElementById:(id:string)=>targets[id==='table'?0:1]});
 const resize=vi.fn(()=>Reflect.get(hud,'draw').call(hud));vi.stubGlobal('window',{dispatchEvent:resize});
 try{
  hud.hide();expect(menuButton.hidden).toBe(true);
  expect(hud.height).toBe(0);expect(canvas.style.display).toBe('none');expect(bridge.hidden).toBe(true);
  expect(targets[0].style).toEqual({top:'0px',height:'calc(100dvh - 0px)'});
  expect(resize).toHaveBeenCalledOnce();
 }finally{vi.unstubAllGlobals();}
});

it('retains backing pixels across opponent updates and resets transforms at DPR changes',()=>{
 const hud=Object.create(MultiplayerHud.prototype) as MultiplayerHud;
 let width=0,height=0;const allocated=vi.fn();
 const ctx={font:'14px sans-serif',beginPath:vi.fn(),roundRect:vi.fn(),fill:vi.fn(),setTransform:vi.fn(),fillRect:vi.fn(),fillText:vi.fn(),measureText:(s:string):{width:number}=>({width:s.length*(ctx.font.startsWith("12")?6:7)})};
 const canvas={style:{},getContext:()=>ctx,get width(){return width;},set width(n:number){width=n;allocated();},get height(){return height;},set height(n:number){height=n;allocated();}};
 const bridge={hidden:false,replaceChildren:vi.fn(),append:vi.fn()};
 const bar={style:{},width:0,height:0,getContext:()=>ctx};Reflect.set(hud,'bar',bar);
 const menuButton={style:{},hidden:true};Reflect.set(hud,'menuButton',menuButton);
 Reflect.set(hud,'canvas',canvas);Reflect.set(hud,'bridge',bridge);Reflect.set(hud,'catalog',[]);Reflect.set(hud,'hits',[]);
 Reflect.set(hud,'images',new Map());Reflect.set(hud,'labels',new CanvasLabelCache());Reflect.set(hud,'focusKey','');Reflect.set(hud,'page',0);hud.height=0;
 const win={innerWidth:1280,innerHeight:800,devicePixelRatio:2,dispatchEvent:vi.fn()};
 vi.stubGlobal('window',win);vi.stubGlobal('document',{activeElement:null,documentElement:{style:{setProperty:vi.fn()}},getElementById:()=>null,createElement:()=>({dataset:{},focus:vi.fn()})});
 const o={recipient:'you',cards:[],factions:[{seatId:'you',displayName:'You'},{seatId:'other',displayName:'Other'}],initiative:['you','other'],conflicts:[],log:[]} as unknown as import('@b5/rules-api').SeatObservation;
 try{
  hud.show(o,'other',true,false);expect(hud.height).toBe(78);expect(canvas.style).toMatchObject({display:'none'});
  expect(menuButton).toMatchObject({hidden:false,style:{width:'44px'}});
  ctx.fillRect.mockClear();hud.show({...o,status:'finished'},'other',true,false);
  expect(menuButton).toMatchObject({hidden:false,textContent:'Return home'});expect(ctx.fillRect).toHaveBeenCalledWith(win.innerWidth-32,26,18,2);
  for(const y of [16,21,26]) expect(ctx.fillRect).toHaveBeenCalledWith(win.innerWidth-32,y,18,2);
  Reflect.set(hud,'pinned',true);
  hud.show(o,'other',true,false);expect(allocated).toHaveBeenCalledTimes(2);
  hud.show({...o,activeSeat:'other'},'other',true,false);expect(allocated).toHaveBeenCalledTimes(2);
  expect(ctx.setTransform).toHaveBeenLastCalledWith(2,0,0,2,0,0);
  win.devicePixelRatio=1;hud.show(o,'other',true,false);expect(allocated).toHaveBeenCalledTimes(4);
  expect(ctx.setTransform).toHaveBeenLastCalledWith(1,0,0,1,0,0);
  win.innerWidth=390;win.innerHeight=844;
  const factions=Array.from({length:10},(_,i)=>({seatId:`seat-${i}`,factionId:`f-${i}`,displayName:`Player ${i+1}`,race:i<3?'Human':'Narn',unrest:i%5+1,availableInfluence:4,influenceRating:4,power:4}));
  const large={...o,recipient:'seat-0',globals:{babylon5Influence:5,shadowInfluence:4,vorlonInfluence:3},factions,initiative:factions.map(f=>f.seatId),log:[{data:{initiative:{turn:1,ranked:factions.map(f=>({seatId:f.seatId,rating:4,abilities:[1,2,3,4]}))}}}],turn:1} as unknown as typeof o;
  hud.show(large,'seat-1',true,false);const stableHeight=hud.height;
  expect(menuButton.style).toMatchObject({width:'44px'});
  for(const y of [16,21,26]) expect(ctx.fillRect).toHaveBeenCalledWith(win.innerWidth-32,y,18,2);
  const hits=()=>Reflect.get(hud,'hits') as Array<{label:string;run:()=>void}>;
  hits().find(h=>h.label.startsWith('Players 1'))!.run();
  hits().find(h=>h.label.startsWith('Players 5'))!.run();
  expect(hits().some(h=>h.label==='View Player 10, Narn')).toBe(true);
  expect(hud.height).toBe(stableHeight);
  hits().find(h=>h.label==='Why this initiative order?')!.run();
  expect(hits().some(h=>h.label.startsWith('Order 1/4'))).toBe(true);
  hits().find(h=>h.label.startsWith('Order 1/4'))!.run();
  expect(hits().some(h=>h.label.startsWith('Order 2/4'))).toBe(true);
  hits().find(h=>h.label==='Why this initiative order?')!.run();
  hits().find(h=>h.label==='Faction politics')!.run();
  expect(Reflect.get(hud,'politicsOpen')).toBe(true);
  expect(hits().some(h=>h.label.startsWith('Pairs 1/'))).toBe(true);
  hits().find(h=>h.label.startsWith('Pairs 1/'))!.run();
  expect(hits().some(h=>h.label.startsWith('Pairs 2/'))).toBe(true);
  expect(ctx.fillText.mock.calls.some(args=>args[0]==='Unrest')).toBe(true);
  expect(ctx.fillText.mock.calls.some(args=>String(args[0]).includes('Babylon 5  5'))).toBe(true);
  hits().find(h=>h.label==='Close politics')!.run();
  expect(hud.height).toBe(stableHeight);
  const resized=win.dispatchEvent.mock.calls.length;
  Reflect.set(hud,'pinned',false);Reflect.set(hud,'hovered',false);hud.show(large,'seat-1',true,false);
  expect(canvas.style).toMatchObject({display:'none'});expect(hud.height).toBe(118);
  Reflect.set(hud,'hovered',true);hud.show(large,'seat-1',true,false);
  expect(canvas.style).toMatchObject({display:'block'});expect(hud.height).toBe(118);
  expect(win.dispatchEvent.mock.calls.length).toBe(resized);
  win.innerWidth=844;win.innerHeight=390;
  hud.show(large,'seat-1',true,false);
  expect(hits().some(h=>h.label.startsWith('Players '))).toBe(true);
  expect(parseFloat((canvas.style as {height:string}).height)).toBeLessThanOrEqual(win.innerHeight-hud.height);
 }finally{vi.unstubAllGlobals();}
});

it('reserves a touch-sized game menu at the right edge with or without chat and call',()=>{
 for(const width of [320,375,599,600,1280]){
  const plain=barSocialLayout(width,false),social=barSocialLayout(width,true);
  expect(plain.chat).toBeNull();expect(plain.call).toBeNull();expect(plain.slotsEnd).toBeLessThan(plain.menu.x);
  const chat=social.chat!,call=social.call!;
  expect(plain.menu).toEqual(social.menu); expect(social.menu.x+social.menu.w).toBe(width);
  expect(social.menu.w).toBeGreaterThanOrEqual(44);
  expect(social.slotsEnd).toBeLessThanOrEqual(chat.x);
  expect(chat.x+chat.w).toBeLessThanOrEqual(call.x);
  expect(call.x+call.w).toBeLessThan(social.menu.x);
  // Touch targets: the bar is 44px tall, so width decides.
  expect(chat.w).toBeGreaterThanOrEqual(44);expect(call.w).toBeGreaterThanOrEqual(44);
  if(width>=375) expect((social.slotsEnd-social.labelWidth)/10).toBeGreaterThanOrEqual(20);
 }
 // A phone gives the caption's room to the seats; a desktop keeps it.
 expect(barSocialLayout(375,true).labelWidth).toBe(0);expect(barSocialLayout(1280,true).labelWidth).toBe(76);
});
