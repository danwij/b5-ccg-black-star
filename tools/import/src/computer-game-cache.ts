import {createHash} from "node:crypto";
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,readdirSync,statSync,statfsSync} from "node:fs";
import {join} from "node:path";

export const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function fileBytes(path:string){try{return statSync(path).size;}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return 0;throw error;}}
export function directoryBytes(path:string):number {
 return readdirSync(path,{withFileTypes:true}).reduce((sum,e)=>sum+(e.isDirectory()?directoryBytes(join(path,e.name)):fileBytes(join(path,e.name))),0);
}
/** One atomic record per completed simulation, including failures and unfinished games. */
export class ComputerGameCache {
 constructor(readonly root:string,readonly identity:string,readonly maxBytes=128*1024*1024,readonly minimumFreeBytes=2048*1024*1024,readonly reserveBytes=24*1024*1024){mkdirSync(join(root,"games"),{recursive:true});}
 private path(key:unknown){return join(this.root,"games",digest([this.identity,key])+".json");}
 read(key:unknown):any|undefined {
  const path=this.path(key);if(!existsSync(path))return undefined;
  const record=JSON.parse(readFileSync(path,"utf8"));
  if(record.identity!==this.identity||record.keyHash!==digest(key)||record.checksum!==digest(record.game))throw new Error("Invalid cached game; refusing reuse.");
  return record.game;
 }
 write(key:unknown,game:unknown){
  const path=this.path(key),encoded=JSON.stringify({identity:this.identity,keyHash:digest(key),game,checksum:digest(game)});
  const disk=statfsSync(this.root);
  if(Buffer.byteLength(encoded)>8*1024*1024||directoryBytes(this.root)+Buffer.byteLength(encoded)+this.reserveBytes>this.maxBytes||disk.bavail*disk.bsize<this.minimumFreeBytes+Buffer.byteLength(encoded))throw new Error("Game checkpoint disk limit reached.");
  const tmp=path+".tmp-"+process.pid;writeFileSync(tmp,encoded);renameSync(tmp,path);
 }
}
