// Deterministic road times for CI. Address lookup, solver, HTTP handlers and UI
// run normally. Use KUNDENRAUM_TEST_MAPS to exercise the actual Java process.
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const root=process.env.KUNDENRAUM_MAPS_DIR;
const folder='set-76543210-1234-1234-1234-123456789012';
const dir=path.join(root,folder);
mkdirSync(path.join(dir,'roads'),{recursive:true});
for(const file of ['places.tsv','roads/properties','roads/edges','roads/shortcuts_car']){
  writeFileSync(path.join(dir,file),'sample');
}
writeFileSync(path.join(process.env.KUNDENRAUM_ROUTER_HOME,'Router.class'),'sample');
const db=new DatabaseSync(path.join(dir,'addresses.sqlite'));
db.exec('CREATE TABLE IF NOT EXISTS locations (k TEXT, postal TEXT, city TEXT, lat INTEGER, lon INTEGER)');
for(const [i,[key,postal]] of [['!wienwestbahnhof',''],['hutteldorferstrasse#84','1140'],['marzstrasse#1','1150'],['keisslergasse#6','1140']].entries()){
  db.prepare('INSERT INTO locations VALUES (?,?,?,?,?)').run(key,postal,'wien',48200000+i*500,16325000);
}
db.close();
writeFileSync(path.join(root,'active.json'),JSON.stringify({format:1,folder,bytes:249000000,dataAt:Date.now(),addresses:1000000}));

const spawn=childProcess.spawn;
childProcess.spawn=function(command,args,options){
  if(command!=='java'||args.at(-2)!=='Router')return spawn(command,args,options);
  return spawn(process.execPath,['--input-type=module','-e',`
    import {createInterface} from 'node:readline';
    for await(const line of createInterface({input:process.stdin})){
      const message=JSON.parse(line);
      if(message.optimize){
        const n=message.points.length;
        const seconds=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>j===i-1||i===0&&j===n-1?180:450));
        console.log(JSON.stringify({seconds}));
        continue;
      }
      const n=(message.points||message).length;
      console.log(JSON.stringify({meters:1000*n,markers:Array.from({length:n},(_,i)=>[(i+1)/(n+1),.5]),
        image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XHHzWQAAAABJRU5ErkJggg=='}));
      break;
    }
  `],options);
};
syncBuiltinESMExports();
