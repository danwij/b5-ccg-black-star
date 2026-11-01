export interface ComputerProfile {
  schema:"b5.computer-profile.v1"; id:string; revision:number;
  /** Positive multipliers preserve the distinction between useful and rejected actions. */
  actions:Record<string,number>; factors:Record<string,number>;
}
export function resolveComputerProfile(value?:ComputerProfile):ComputerProfile {
  const profile=value??{schema:"b5.computer-profile.v1",id:"balanced",revision:1,actions:{},factors:{}};
  if(profile.schema!=="b5.computer-profile.v1" || !profile.id?.trim() || !Number.isInteger(profile.revision)||profile.revision<1)throw new Error("Invalid computer profile identity.");
  for(const weights of [profile.actions,profile.factors]){
    if(!weights||Array.isArray(weights)||typeof weights!=="object"||Object.entries(weights).some(([key,value])=>!key||!Number.isFinite(value)||value<=0||value>4))throw new Error("Profile weights must be finite, positive and at most 4.");
  }
  return structuredClone(profile);
}
export function computerStyle(style:"balanced"|"offensive"|"defensive"):ComputerProfile {
  const actions:Record<string,number>=style==="offensive"?{attack:1.2,declare:1.15,support:1.1}:style==="defensive"?{heal:1.2,repair:1.2,oppose:1.15}:{};
  return resolveComputerProfile({schema:"b5.computer-profile.v1",id:style,revision:1,actions,factors:{}});
}
export function weightOption<T extends {id:string;score:number;factors?:Record<string,number>}>(option:T,profile:ComputerProfile):T {
  // Never turn a rejected/unmodeled action into an attractive action through style alone.
  if(option.score<=0)return option;
  const adjustment=Object.entries(option.factors??{}).reduce((sum,[key,value])=>sum+value*((profile.factors[key]??1)-1),0);
  return {...option,score:(option.score+adjustment)*(profile.actions[option.id.split(":")[0]]??1)};
}
