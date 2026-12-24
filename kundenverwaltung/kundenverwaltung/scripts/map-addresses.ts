import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {buildAddressIndex} from '../lib/round-address';

// Isolate the bulk SQLite import from Telegram polling and the worker heartbeat.
const dir=process.argv[2];
const counts=await buildAddressIndex(dir);
if(counts.wien<100000||counts.niederosterreich<350000||counts.burgenland<70000)throw Error('Incomplete region');
await writeFile(path.join(dir,'counts.json'),JSON.stringify(counts));
