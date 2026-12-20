import {createHash} from 'node:crypto';
import {request as localRequest, type IncomingMessage} from 'node:http';
import {Readable} from 'node:stream';
import {z} from 'zod';
import {type Actor, rateLimit, requireFreshAdmin} from './auth';
import {audit} from './db';
import {fail} from './domain';
import {input, json} from './http';

const jobId = z.string().uuid();
const actions = z.enum(['check', 'backup', 'install']);
type Action = z.infer<typeof actions> | 'status' | 'download';
const filename = /^kundenraum-\d{8}T\d{6}Z-\d+\.tar\.age$/;
const unavailable = 'Der lokale Updatedienst ist nicht erreichbar.';
const revision = z.string().regex(/^[0-9a-f]{40,64}$/);
const updateStatus = z.object({
  enabled:z.literal(true), own:z.boolean(), id:jobId.optional(),
  status:z.enum(['idle','checking','current','available','preparing','ready','installing','complete','failed']),
  current:revision.optional(), target:revision.optional(), phase:z.string().max(40).optional(),
  filename:z.string().regex(filename).optional(), bytes:z.number().int().positive().optional(),
  expires:z.number().int().optional(), error:z.string().max(300).optional(),
});
export type UpdateState = (z.infer<typeof updateStatus> & {fresh:boolean}) | {enabled:false};

function connect(action:Action, actor:Actor, id='', receipt='') {
  return new Promise<IncomingMessage>((resolve,reject) => {
    const socketPath = process.env.UPDATE_SOCKET;
    if (!socketPath) return reject(new Error('disabled'));
    const req = localRequest({
      agent:false, socketPath, path:'/'+action, method:action === 'status' || action === 'download' ? 'GET' : 'POST',
      headers:{'X-Owner':createHash('sha256').update(actor.subject).digest('hex'),'X-Job':id,'X-Receipt':receipt},
    },resolve);
    req.setTimeout(30000,()=>req.destroy(new Error('timeout')));
    req.on('error',reject);
    req.end();
  });
}

async function result(response: IncomingMessage) {
  let text = '';
  for await (const part of response) {
    text += part;
    if (text.length > 8192) fail(unavailable,502);
  }
  const data = JSON.parse(text);
  if (response.statusCode === 409) fail(z.string().max(300).parse(data.message),409);
  if (response.statusCode !== 200 && response.statusCode !== 202) fail(unavailable,502);
  return updateStatus.parse(data);
}

async function download(id:string, actor:Actor) {
  const stream = await connect('download',actor,id).catch(()=>fail(unavailable,503));
  if (stream.statusCode !== 200) {
    await result(stream);
    return fail(unavailable,502);
  }
  const name = stream.headers['content-disposition']?.match(/^attachment; filename="([^"]+)"$/)?.[1];
  const bytes = Number(stream.headers['content-length']);
  if (!name || !filename.test(name) || !Number.isSafeInteger(bytes) || bytes < 128) {
    stream.destroy();
    return fail('Ungültige Sicherungsdatei.',502);
  }
  try { await audit(actor.subject,'update.download',id,{filename:name,bytes}); }
  catch (error) { stream.destroy(); throw error; }
  // Forward the encrypted file with backpressure, even for multi-gigabyte installations.
  return new Response(Readable.toWeb(stream,{strategy:{highWaterMark:4}}) as ReadableStream<Uint8Array>,{headers:{
    'Content-Type':'application/octet-stream','Content-Length':String(bytes),
    'Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'private, no-store, no-transform',
    'X-Content-Type-Options':'nosniff',
  }});
}

export async function serverUpdates(request:Request, path:string[], actor:Actor) {
  if (request.headers.has('authorization') || actor.role !== 'admin' || !actor.csrf) {
    fail('Updates sind nur in einer angemeldeten Administratorsitzung möglich.',403);
  }
  const fresh = !!actor.authenticated_at && Date.now()-actor.authenticated_at <= 300000;
  if (request.method === 'GET' && path.length === 1) {
    const response = await connect('status',actor).catch(()=>null);
    if (!response) return json({enabled:false});
    return json({...await result(response),fresh});
  }
  if (request.method === 'GET' && path.length === 3 && path[2] === 'download') {
    return download(jobId.parse(path[1]),actor);
  }
  if (request.method !== 'POST' || path.length !== 2) fail('Updateaktion nicht gefunden.',404);
  const action = actions.parse(path[1]);
  const body = await input(request);
  let id='', receipt='';
  if (action === 'check') z.object({}).strict().parse(body);
  else {
    requireFreshAdmin(actor, 'das Serverupdate');
    if (action === 'backup') id = z.object({id:jobId,confirm:z.literal(true)}).strict().parse(body).id;
    else ({id,receipt} = z.object({
      id:jobId, receipt:z.string().regex(/^[0-9a-f]{64}$/), confirm:z.literal(true),
    }).strict().parse(body));
  }
  await rateLimit('update:'+action+':'+actor.subject,action === 'check' ? 12 : 4);
  await audit(actor.subject,'update.'+action,id || 'github',{branch:'master'});
  const response = await connect(action,actor,id,receipt).catch(()=>fail(unavailable,503));
  return json({...await result(response),fresh},202);
}
