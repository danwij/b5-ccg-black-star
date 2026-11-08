import {describe,it,expect} from 'vitest';
import {factionPolitics,tensionTableView,type PoliticsObservation} from './politics-model';
const setup=():PoliticsObservation=>({
  factions:[
    {seatId:'a',factionId:'earth',race:'Human',displayName:'Earth',unrest:1},
    {seatId:'b',factionId:'psi',race:'Human',displayName:'Psi Corps',unrest:4},
    {seatId:'c',factionId:'narn',race:'Narn',displayName:'Narn',unrest:2},
    {seatId:'d',factionId:'home',race:'Narn',displayName:'Narn Home',unrest:3},
  ] as PoliticsObservation['factions'],
  civilWarRaces:[],tensions:[{from:'Human',to:'Narn',value:3},{from:'Narn',to:'Human',value:1},
    {from:'earth',to:'psi',value:4},{from:'psi',to:'earth',value:2}],
});
describe('published-original politics presentation (R1 pp29–30)',()=>{
  it('shows a single race value despite multiple factions and separates directional internal tension and unrest',()=>{
    const o=setup(),grid=tensionTableView(o),pairs=factionPolitics(o);
    expect(grid.races).toEqual(['Human','Narn']);expect(grid.cells).toEqual([['—','3'],['1','—']]);
    expect(pairs).toHaveLength(2);expect(pairs[0]).toMatchObject({kind:'internal',towardRight:4,towardLeft:2});
    expect(pairs[1]).toMatchObject({kind:'internal',towardRight:2,towardLeft:2});
    expect(grid.description).toContain('Psi Corps: unrest 4');expect(grid.note).toBeUndefined();
    o.tensions.push({from:'earth',to:'narn',value:5});
    expect(tensionTableView(o).cells[0][1]).toBe('3'); // Stale split keys do not override the reunified race.
  });
  it('flags civil-war cells rather than averaging them or displaying the old shared value',()=>{
    const o=setup();o.civilWarRaces=['Human'];o.tensions.push({from:'earth',to:'Narn',value:5},{from:'psi',to:'Narn',value:1});
    const grid=tensionTableView(o),external=factionPolitics(o).filter(p=>p.kind==='civil-war');
    expect(grid.cells).toEqual([['—','*'],['*','—']]);expect(grid.note).toContain('Separate faction values');
    expect(factionPolitics(o)[0].kind).toBe('civil-war');expect(external).toHaveLength(2);expect(external.map(p=>p.towardRight)).toEqual([5,1]);
    expect(external.every(p=>p.right.name==='Narn (shared)')).toBe(true);
    o.civilWarRaces=[];expect(tensionTableView(o).cells[0][1]).toBe('3');
    expect(factionPolitics(o).every(p=>p.kind==='internal')).toBe(true);
  });
  it('keeps all cross-race pairs when both races are in civil war',()=>{
    const o=setup();o.civilWarRaces=['Human','Narn'];
    expect(factionPolitics(o).filter(p=>p.kind==='civil-war')).toHaveLength(4);
  });
  it('supports old observations without silently averaging divergent faction values',()=>{
    const o=setup();delete o.civilWarRaces;o.tensions=o.tensions.filter(t=>t.from!=='Human');
    o.tensions.push({from:'earth',to:'narn',value:5},{from:'psi',to:'narn',value:1});
    expect(tensionTableView(o).cells[0][1]).toBe('*');
    expect(factionPolitics(o).some(p=>p.kind==='civil-war'&&p.towardRight===5)).toBe(true);
  });
});
