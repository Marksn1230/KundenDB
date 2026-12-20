import {createServer} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';

export async function updateService(dir:string) {
  const socket = process.platform==='win32' ? '\\\\.\\pipe\\kundenraum-test-'+randomUUID() : path.join(dir,'update.sock');
  const bytes = randomBytes(130023);
  const target = 'bd76f001'.repeat(5);
  const files = {filename:'kundenraum-20261220T081500Z-1234.tar.age',bytes:bytes.length,expires:Math.floor(Date.now()/1000)+3600};
  const calls:string[] = [];
  let id = randomUUID(), status='idle', downloaded=false;
  const server = createServer((req,res)=>{
    const action = req.url?.slice(1) || '';
    calls.push(action);
    const deny = () => {res.writeHead(409);res.end(JSON.stringify({message:'Sicherung erforderlich.'}));};
    if (!/^[a-f0-9]{64}$/.test(String(req.headers['x-owner']))) return deny();
    if (action !== 'status' && action !== 'check' && req.headers['x-job'] !== id) return deny();
    if (action === 'check') {id=randomUUID();status='checking';downloaded=false;}
    if (action === 'backup') status='preparing';
    if (action === 'download') {
      if(status!=='ready') return deny();
      res.writeHead(200,{'Content-Disposition':'attachment; filename="'+files.filename+'"','Content-Length':bytes.length});
      downloaded=true;res.end(bytes);return;
    }
    if (action === 'install') {
      if (!downloaded || req.headers['x-receipt']!==bytes.subarray(-32).toString('hex')) return deny();
      status='installing';
    }
    res.writeHead(action==='status'?200:202,{'Content-Type':'application/json'});
    res.end(JSON.stringify({id,enabled:true,own:true,status,current:status==='complete'?target:'42c872f7'.repeat(5),target,
      ...(status==='ready'?files:{})}));
    if (status==='checking') status='available';
    if (status==='preparing') status='ready';
    if (status==='installing') status='complete';
  });
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(socket,resolve));
  return {socket,server,calls,bytes,files,id:()=>id};
}
