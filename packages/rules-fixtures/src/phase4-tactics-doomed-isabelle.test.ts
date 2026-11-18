import {expect,it} from "vitest";
import {doomedSetup} from "./tactics-doomed-fixtures";
import {put,action,settle,pick,HUMAN,NARN} from "./ongoing-twenty-fixtures";
for(const restart of [false,true]){
  it(`Doomed Expedition retains Isabelle's pre-discard action provenance (restart=${restart})`,()=>{
    const s=doomedSetup();
    const source=put(s,NARN,s.make("isabelle-search-source","character",{diplomacy:2},[],"character.isabelle"));
    const generation=source.entryGeneration;
    const galen=put(s,NARN,s.make("Galen","character",{diplomacy:4}),"deck");
    const ship=put(s,NARN,s.make("Galen's Ship","fleet",{military:6}),"deck");
    action(s,`activate:${source.id}`,NARN);
    for(let n=0;n<30;n++){
      const p=s.engine.snapshot().pending!;
      if(p.resume.flow==="character-search-select")break;
      const choice=p.options.find(o=>o.id==="deck"||o.id==="search")?.id??p.options.find(o=>o.id==="decline")?.id??p.options[0].id;
      pick(s,choice,restart);
    }
    expect(s.engine.snapshot().pending?.resume.flow).toBe("character-search-select");
    pick(s,[galen.id,ship.id],restart);settle(s,restart);
    expect(s.engine.state.instances[source.id].zone).toBe("discard");
    expect(s.engine.state.instances[source.id].entryGeneration).toBeGreaterThan(generation);
    expect(s.engine.state.doomedSearches!.at(-1)).toMatchObject({sourceId:source.id,sourceGeneration:generation});
    expect(s.engine.state.doomedSearches!.at(-1)!.cards.map(c=>c.id)).toEqual([galen.id,ship.id]);
    action(s,`play:${s.subjectId}`);settle(s,restart,NARN,s.other.ambassadorInstanceId!);
    expect(s.engine.state.instances[galen.id].zone).toBe("discard");
    expect(s.engine.state.instances[ship.id].zone).toBe("discard");
    s.engine.state.pending=null;s.engine["expireEndOfTurn"]();
    expect(s.engine.state.instances[source.id].zone).toBe("discard");
  });
}
