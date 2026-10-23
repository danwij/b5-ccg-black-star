import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,command,powerOf} from "./power-basis-card-fixtures";
export function relayAdmissionSetup(){
 const s=powerSetup("owner:1543","hand");
 // This permission-only host fixture does not implement or enable owner1670.
 const hostDefinition={...s.catalog.get("owner:1670")!,behaviorRefsByRuleset:{"published-original-v1":"fixture.enhancement.isa-relay-host"}};s.catalog.set(hostDefinition.id,hostDefinition);
 const host=injectCard(s.engine,HUMAN,hostDefinition,"support");host.uncontrolledGlobal=true;
 s.engine.state.isa={exists:true,founderSeat:HUMAN,members:[HUMAN,NARN]};
 const second=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"innerCircle");second.rotated=false;
 return {...s,relayHost:host,second};
}
export function selectRelay(s:ReturnType<typeof relayAdmissionSetup>){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="faction-enhancement-destination")must(play(s.engine,HUMAN,`relay:${s.relayHost.id}`));}
export function paySponsor(s:ReturnType<typeof relayAdmissionSetup>){if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));}
export {HUMAN,NARN,must,play,chooseAction,injectCard,command,powerOf};
