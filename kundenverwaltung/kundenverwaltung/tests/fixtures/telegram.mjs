// The browser and the poller use the same local-only Telegram stub.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const original=globalThis.fetch;
const file=process.env.TELEGRAM_TEST_FILE;
if(!file||process.env.TELEGRAM_BOT_TOKEN!=='123:fixture'||!process.env.APP_URL.startsWith('http://127.0.0.1:'))throw Error('Local test only');
globalThis.fetch=async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:input);
  if(url.hostname!=='api.telegram.org')return original(input,init);
  assert.ok(url.pathname.startsWith('/bot123:fixture/'));
  const body=await new Request(input,init).json();
  if(url.pathname.endsWith('/sendMessage')){
    assert.equal(body.chat_id,'987654');
    writeFileSync(file,JSON.stringify(body));
  }
  if(url.pathname.endsWith('/getUpdates')){
    const data=JSON.parse(readFileSync(file,'utf8')).reply_markup.inline_keyboard[0][0].callback_data;
    const chat={type:'private',id:987654};
    return Response.json({ok:true,result:[{update_id:456,callback_query:{id:'fixture',data,from:{id:987654,is_bot:false},message:{chat}}}]});
  }
  return Response.json({ok:true,result:true});
};
