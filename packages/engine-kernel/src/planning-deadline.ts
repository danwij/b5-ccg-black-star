/** Synchronous, stack-scoped cancellation for speculative computation only. */
export class PlanningDeadlineExceeded extends Error {
  constructor(){super("Planning deadline reached.");this.name="PlanningDeadlineExceeded";}
}
interface Scope {deadline:number;expired:boolean;checks:number}
let current:Scope|undefined;

export function isPlanningDeadline(error:unknown):error is PlanningDeadlineExceeded{return error instanceof PlanningDeadlineExceeded;}

/** Hot loops amortize clock reads; entry/exit always force an exact check. */
export function checkPlanningDeadline(force=false):void{
  const scope=current;if(!scope)return;
  if(scope.expired || (force || (++scope.checks&31)===0) && performance.now()>=scope.deadline){
    scope.expired=true;throw new PlanningDeadlineExceeded();
  }
}

/** Never span an await: concurrent decisions cannot share a cancellation scope. */
export function withPlanningDeadline<T>(deadline:number,read:()=>T):T{
  const previous=current,scope:Scope={deadline:Math.min(deadline,previous?.deadline??Infinity),expired:false,checks:0};
  current=scope;
  try{checkPlanningDeadline(true);const value=read();checkPlanningDeadline(true);return value;}
  finally{current=previous;if(scope.expired&&previous)previous.expired=true;}
}
