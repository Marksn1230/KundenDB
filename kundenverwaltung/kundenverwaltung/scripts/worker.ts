import {mapTick} from './map-update';
import {schedulerTick} from '../lib/messages';
import {telegramLoop} from '../lib/telegram-poller';
import {audit,closeDatabase} from '../lib/db';
import {writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const shutdown=new AbortController();
const stop=()=>shutdown.abort();
process.on('SIGTERM',stop);process.on('SIGINT',stop);
const telegram=process.argv.includes('--once')?undefined:telegramLoop(shutdown.signal);
console.log('Benachrichtigungsdienst gestartet · Europe/Vienna · Versand gemäß Datenbankschaltern.');
while(!shutdown.signal.aborted){
 if(!process.argv.includes('--once'))void mapTick();
 try{await schedulerTick();await writeFile(path.join(tmpdir(),'kundenraum-worker-heartbeat'),new Date().toISOString());}
 catch{try{await audit('scheduler','scheduler.error','worker',{status:'configuration_or_transport_error'});}catch{console.error('Worker: Datenbank nicht bereit.');}}
 if(process.argv.includes('--once')||shutdown.signal.aborted)break;
 await new Promise<void>(resolve=>{
   const done=()=>{clearTimeout(timer);shutdown.signal.removeEventListener('abort',done);resolve();};
   const timer=setTimeout(done,60000);shutdown.signal.addEventListener('abort',done,{once:true});
 });
}
await telegram;
await closeDatabase();
