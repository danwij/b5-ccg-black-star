import {it,expect} from 'vitest';
import {cosmicTable,cosmicFleet,markedSupport,useAgendaChoice,ambassadorOf,sponsorCosmic} from './cosmic-power-agendas-fixtures';
import {HUMAN,NARN,factionOf,play} from './helpers';
import {injectCard} from './card-matrix/inject';
import {chooseAction} from './passive-wave-fixtures';

// Printed prohibition, R1 marks/sponsorship and spec §8.6.
it('owner:336 rejects sponsorship and direct entry with a printed Shadow mark',()=>{
 const {engine,card}=cosmicTable('owner:336');
 const seed=markedSupport(engine,HUMAN,'destiny',0);
 const original=engine['deps'].catalog.get(seed.definitionId)!;
 const def={...original,id:'cosmic-printed-mark',identityKey:'cosmic-printed-mark',printingIds:['cosmic-printed-mark'],printedCost:1,printedMarks:{shadow:1},marksGranted:{},startingAmbassador:false};
 engine['deps'].catalog.set(def.id,def);
 const incoming=injectCard(engine,HUMAN,def,'hand');
 incoming.marks={};
 expect(engine['canSponsor'](factionOf(engine,HUMAN),incoming)).toBe(false);
 expect(chooseAction(engine,HUMAN,`sponsor:${incoming.id}`).ok).toBe(false);
 expect(engine.state.instances[incoming.id].zone).toBe('hand');
 expect(factionOf(engine,HUMAN).appliedInfluence).toBe(0);
 expect(() => engine['enterPlay'](engine.state.instances[incoming.id],'support',HUMAN)).toThrow('prohibited faction mark');
});

it('owner:542 pays full printed cost despite a sponsorship discount after restoring its payment choice',()=>{
 const {engine,card}=cosmicTable('owner:542');
 markedSupport(engine,HUMAN,'shadow',5);engine.state.shadowInfluence=6;
 const fleet=cosmicFleet(engine,NARN,2,4);
 factionOf(engine,HUMAN).bankedSponsorshipDiscount=2;
 useAgendaChoice(engine,card,'neutralize');
 if(engine.state.pending?.resume.flow==='activate-target')expect(play(engine,HUMAN,fleet.id).ok).toBe(true);
 expect(engine.state.pending?.resume.flow).toBe('activated-mark-payment');
 const saved=engine.snapshot();engine.restore(saved);
 expect(play(engine,HUMAN,engine.state.pending!.options[0].id).ok).toBe(true);
 expect(engine.state.instances[fleet.id].neutralized).toBe(true);
 expect(factionOf(engine,HUMAN).appliedInfluence).toBe(4);
 expect(factionOf(engine,HUMAN).bankedSponsorshipDiscount).toBe(2);
});

function ulkesh(engine: ReturnType<typeof cosmicTable>['engine']){
 const base=engine['deps'].catalog.get('owner:735')!;
 const def={...base,id:'review-ulkesh',printingIds:['review-ulkesh'],identityKey:'review-ulkesh',identityClass:'multiple' as const,behaviorRefsByRuleset:{'published-original-v1':'character.ulkesh-kosh'}};
 engine['deps'].catalog.set(def.id,def);return injectCard(engine,NARN,def,'support');
}
// R2:p89:e5 (2000-01-27): blanked Playing Both Sides bestows no marks.
it('owner:1105 removal while blanked does not create a Vorlon mark',()=>{
 const {engine,card}=cosmicTable('owner:1105');ulkesh(engine);
 const ambassador=ambassadorOf(engine);card.suppressed=true;
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(0);
 const event=injectCard(engine,HUMAN,engine['deps'].catalog.get('fixture.event.remove-agenda')!,'hand');
 expect(chooseAction(engine,HUMAN,`play:${event.id}`).ok).toBe(true);
 expect(engine.state.instances[card.id].zone).toBe('removed');
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(0);
});
it('owner:1105 discard from hand does not grant a Vorlon mark',()=>{
 const {engine,card}=cosmicTable('owner:1105','hand');ulkesh(engine);
 const ambassador=ambassadorOf(engine);
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(0);
 engine['removeInstance'](card,'discard');
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(0);
});
// R2:p89:e11 (1999-01-22), e13 (1999-01-13): retain one, without a first-mark gain.
it('owner:1105 retains exactly one Vorlon mark for Sheridan',()=>{
 const {engine,card}=cosmicTable('owner:1105');ulkesh(engine);
 const ambassador=ambassadorOf(engine),base=engine['deps'].catalog.get(ambassador.definitionId)!;
 engine['deps'].catalog.set(base.id,{...base,behaviorRefsByRuleset:{'published-original-v1':'character.john-sheridan'}});
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(1);
 engine['removeInstance'](card,'discard');
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(1);
});

it('owner:336 allows printed Vorlon marks while blanked, and keeps acquired marks when unblanked',()=>{
 const {engine,card}=cosmicTable('owner:336');
 const seed=markedSupport(engine,HUMAN,'destiny',0),original=engine['deps'].catalog.get(seed.definitionId)!;
 const def={...original,id:'cosmic-printed-vorlon',identityKey:'cosmic-printed-vorlon',printingIds:['cosmic-printed-vorlon'],printedCost:1,printedMarks:{vorlon:1},marksGranted:{},startingAmbassador:false};
 engine['deps'].catalog.set(def.id,def);
 const incoming=injectCard(engine,HUMAN,def,'hand');
 incoming.marks={};
 expect(chooseAction(engine,HUMAN,`sponsor:${incoming.id}`).ok).toBe(false);
 engine.state.instances[card.id].suppressed=true;
 expect(sponsorCosmic(engine,engine.state.instances[incoming.id]).ok).toBe(true);
 expect(engine.state.instances[incoming.id].zone).toBe('support');
 expect(engine['factionMarkTotal'](factionOf(engine,HUMAN),'vorlon')).toBe(1);
 engine.state.instances[card.id].suppressed=false;
 expect(engine['factionMarkTotal'](factionOf(engine,HUMAN),'vorlon')).toBe(1);
});

it('owner:542 cannot use a sponsorship discount to afford a neutralization',()=>{
 const {engine,card}=cosmicTable('owner:542');
 markedSupport(engine,HUMAN,'shadow',5);engine.state.shadowInfluence=6;
 cosmicFleet(engine,NARN,2,4);
 factionOf(engine,HUMAN).influenceRating=3;
 factionOf(engine,HUMAN).bankedSponsorshipDiscount=2;
 expect(chooseAction(engine,HUMAN,`activate:${card.id}`).ok).toBe(false);
 expect(engine.state.instances[card.id].rotated).toBe(false);
 expect(factionOf(engine,HUMAN).appliedInfluence).toBe(0);
});

it('owner:1105 replacement retains one Vorlon mark for Sheridan across a snapshot',()=>{
 const {engine,card}=cosmicTable('owner:1105');ulkesh(engine);
 const ambassador=ambassadorOf(engine),base=engine['deps'].catalog.get(ambassador.definitionId)!;
 engine['deps'].catalog.set(base.id,{...base,behaviorRefsByRuleset:{'published-original-v1':'character.john-sheridan'}});
 const replacement=injectCard(engine,HUMAN,engine['deps'].catalog.get('fixture.agenda.generate')!,'hand');
 expect(sponsorCosmic(engine,replacement).ok).toBe(true);
 expect(engine.state.instances[replacement.id].zone).toBe('agenda');
 expect(engine.state.instances[card.id].zone).not.toBe('agenda');
 expect(engine['markTotal'](engine.state.instances[ambassador.id],'vorlon')).toBe(1);
 expect(engine['markTotal'](engine.state.instances[ambassador.id],'shadow')).toBe(0);
 const saved=engine.snapshot();engine.restore(saved);
 expect(engine['markTotal'](engine.state.instances[ambassador.id],'vorlon')).toBe(1);
});

it('owner:1105 departure without active Ulkesh removes both symbolic marks',()=>{
 const {engine,card}=cosmicTable('owner:1105');const blocker=ulkesh(engine);
 blocker.suppressed=true;
 const ambassador=ambassadorOf(engine);
 engine['removeInstance'](card,'discard');
 expect(engine['markTotal'](ambassador,'vorlon')).toBe(0);
 expect(engine['markTotal'](ambassador,'shadow')).toBe(0);
});
