import {appendFile,mkdir} from "node:fs/promises";
import {join} from "node:path";

/** Private administrator telemetry; never attach this to a public seat projection. */
export async function recordComputerDiagnostics(directory:string|undefined,row:{matchId:string;[key:string]:unknown}):Promise<void>{
  if(!directory)return;
  if(!/^[a-zA-Z0-9-]+$/.test(row.matchId))throw new Error("Invalid diagnostic match identifier.");
  await mkdir(directory,{recursive:true});
  await appendFile(join(directory,`${row.matchId}.jsonl`),JSON.stringify(row)+"\n","utf8");
}
