// Local-only host for the table theme test bench (apps/client/table-design-preview.html): the real live table with a sample match.
// shortcut: copies the asset routes of serve-table-visual-review.ts, share them if a third host appears.
import { createServer } from "vite";
import { createReadStream } from "node:fs";
import { resolve, relative, extname } from "node:path";
import { loadOwnerCatalog } from "@b5/card-catalog/owner";

const root = process.cwd();
const catalog = loadOwnerCatalog(resolve(root,"data.sqlite"),resolve(root,"card_images")).cards;
const server = await createServer({root:resolve(root,"apps/client"),configFile:false,server:{host:"127.0.0.1",port:Number(process.env.PORT)||5177,strictPort:true},plugins:[{
  name:"table-design-preview-assets",
  configureServer(server) {
    server.middlewares.use((req,res,next)=>{
      const url=new URL(req.url??"/","http://localhost");
      if(url.pathname==="/review/catalog") {res.setHeader("Content-Type","application/json");res.end(JSON.stringify(catalog));return;}
      const match=/^\/assets\/(graphics|cards)\/(.+)$/.exec(url.pathname);
      if(!match)return next();
      const base=resolve(root,match[1]==="cards"?"card_images":"graphics"),file=resolve(base,decodeURIComponent(match[2]));
      if(relative(base,file).startsWith("..")){res.statusCode=403;res.end();return;}
      const types:Record<string,string>={".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp"};
      res.setHeader("Content-Type",types[extname(file)]??"application/octet-stream");
      createReadStream(file).on("error",()=>{res.statusCode=404;res.end();}).pipe(res);
    });
  },
}]});
await server.listen();
console.log("Table theme test bench: http://127.0.0.1:5177/table-design-preview.html?theme=Console&cards=Steel");
