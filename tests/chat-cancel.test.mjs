import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatHost} from '../host-chat.js';
import {defaultChat} from '../core/chat.js';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({read,generate,friend}={}) {
 const thread={id:'one',type:'dm',members:['A'],messages:[],friend};
 const chat=defaultChat();chat.presets[0].lore=false;
 const settings={chat,routes:[],general:{},text:{source:'tavern'},promptRules:{'chat-forum':{enabled:false},'chat-groups':{enabled:false}}};
 const events=[],writes=[];let calls=0;
 const backend={chats:{get:read|| (async()=>structuredClone(thread)),append:async(id,items)=>{const added=items.map((item,i)=>({...item,id:'m'+(writes.length+i)}));writes.push(...added);thread.messages.push(...added);return structuredClone(thread);}},
  contacts:()=>[{name:'A'}],socialEntry:()=>null,socialAssert:()=>{},socialScopeFor:()=>'',voiceFormat:()=>'',here:()=>'',socialSnapshot:()=>({entries:[]}),
  generateText:async(...args)=>{calls++;return generate(...args)},emit:(type,event)=>events.push({type,...event}),chatMutate:async(id,fn)=>fn(),subscribe:()=>{},socialFilter:async(t,items)=>items};
 const host=createChatHost({context:()=>({name1:'U',chat:[],chatId:'story'}),settings:()=>settings,backend,notice:()=>{},storage:null});
 return {host,events,writes,calls:()=>calls};
}
test('stop releases a chat even if the model ignores AbortSignal; late response is discarded',async()=>{
 const pending=deferred();const f=fixture({generate:()=>pending.promise});
 const job=f.host.reply('one');const rejected=assert.rejects(job,{name:'AbortError'});await tick();assert.equal(f.calls(),1);
 f.host.cancel('one');await rejected;assert.equal(f.host.typing('one'),false);assert.equal(f.events.at(-1).typing,false);
 pending.resolve('A：迟到的消息');await tick();assert.equal(f.writes.length,0);
});
test('cancel during context loading never starts generation, and retry stays cancellable',async()=>{
 const reading=deferred(),answer=deferred();let reads=0;
 const f=fixture({read:()=>++reads===1?reading.promise:Promise.resolve({id:'one',type:'dm',members:['A'],messages:[]}),generate:()=>answer.promise});
 const old=f.host.reply('one');const oldRejected=assert.rejects(old,{name:'AbortError'});await tick();f.host.cancel('one');await oldRejected;
 const fresh=f.host.reply('one');const freshRejected=assert.rejects(fresh,{name:'AbortError'});await tick();assert.equal(f.calls(),1);
 reading.resolve({id:'one',type:'dm',members:['A'],messages:[]});await tick();assert.equal(f.calls(),1);assert.equal(f.host.typing('one'),true);
 f.host.cancel('one');await freshRejected;assert.equal(f.host.typing('one'),false);answer.reject(Error('late network failure'));await tick();
});
test('cancelAll releases all chat requests',async()=>{
 const f=fixture({generate:()=>new Promise(()=>{})});const a=f.host.reply('one'),b=f.host.reply('two');const checks=[assert.rejects(a,{name:'AbortError'}),assert.rejects(b,{name:'AbortError'})];await tick();f.host.cancelAll();await Promise.all(checks);assert.equal(f.host.typing('one'),false);assert.equal(f.host.typing('two'),false);
});
test('friend verification uses the same stop button and ignores late acceptance',async()=>{
 const pending=deferred(),f=fixture({friend:{by:'them'},generate:()=>pending.promise});const job=f.host.askFriend('one','hello');const rejected=assert.rejects(job,{name:'AbortError'});await tick();assert.equal(f.calls(),1);f.host.cancel('one');await rejected;assert.equal(f.host.typing('one'),false);const before=f.writes.length;pending.resolve('A：[通过好友申请]');await tick();assert.equal(f.writes.length,before);
});

test('a successful reply still saves and notifies exactly once',async()=>{
 const f=fixture({generate:async()=> 'A：你好'});const saved=await f.host.reply('one');assert.equal(saved.id,'one');assert.equal(f.writes.length,1);assert.equal(f.writes[0].text,'你好');assert.equal(f.events.filter(e=>e.incoming).length,1);assert.equal(f.host.typing('one'),false);
});
import {TTSBackend} from '../core/backend.js';
test('cancelled tavern generation cannot launch an empty-answer streaming retry',async()=>{
 const controller=new AbortController();let listener,retries=0;
 const fake={settings:{text:{source:'tavern'}},requestLog:{add:()=>0,finish:()=>{}},streamTavern:()=>{retries++;}};
 const ctx={eventTypes:{CHAT_COMPLETION_SETTINGS_READY:'ready'},eventSource:{on:(event,fn)=>listener=fn,removeListener:()=>{}},generateRaw:async outgoing=>{listener({type:'quiet',messages:outgoing.prompt});controller.abort();return '';}};
 await assert.rejects(TTSBackend.prototype.generateTextRaw.call(fake,ctx,{prompt:[{role:'user',content:'hello'}]},controller.signal),{name:'AbortError'});assert.equal(retries,0);
});
test('streaming retry passes AbortSignal to fetch',async()=>{
 const controller=new AbortController();let received;
 const fake={textFetch:async(url,options)=>{received=options.signal;return {ok:true,body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'));c.close();}})}}};
 const result=await TTSBackend.prototype.streamTavern.call(fake,{getRequestHeaders:()=>({})},{},controller.signal);assert.equal(received,controller.signal);assert.equal(result,'ok');
});

import {activeText, CHAT_TAVERN, customRequest, normalizeText} from '../core/llm.js';
import {RequestLog} from '../core/request-log.js';
const arkPlan = 'https://ark.cn-beijing.volces.com/api/plan/v3';
const arkText = {url:arkPlan, model:'ark-code-latest', stream:false};

test('TT relays Ark Agent Plan with the MyPhone key and does not use the main model', async () => {
 const prior = globalThis.__TAURITAVERN__;
 globalThis.__TAURITAVERN__ = {};
 try {
  const fake = {
   settings:{text:{source:'custom',presets:[{id:'default',...arkText}]}},
   textKeys:new Map([['default','myphone-test-secret']]),
   textFetch:async (url, init) => {
    assert.equal(url,'/api/backends/chat-completions/generate');
    assert.equal(init.headers['X-CSRF-Token'],'tt-token');
    assert.equal(init.headers.Authorization,undefined);
    const body = JSON.parse(init.body);
    assert.equal(body.reverse_proxy,arkPlan);
    assert.equal(body.proxy_password,'myphone-test-secret');
    assert.equal(body.model,'ark-code-latest');
    assert.equal(body.messages[0].content,'hello');
    assert.equal(new RequestLog().clean(body).proxy_password,'[已隐藏]');
    return Response.json({choices:[{message:{content:'ok'}}]});
   },
  };
  const ctx = {getRequestHeaders:() => ({'X-CSRF-Token':'tt-token'}), generateRaw:() => assert.fail('used the main API')};
  assert.equal(await TTSBackend.prototype.generateTextRaw.call(fake,ctx,{prompt:'hello'}),'ok');
 } finally {
  if (prior === undefined) delete globalThis.__TAURITAVERN__;
  else globalThis.__TAURITAVERN__ = prior;
 }
});

test('Ark relay preserves the thinking setting and surfaces upstream errors without retry', async () => {
 let calls=0;
 const key='myphone-test-secret';
 await assert.rejects(customRequest({
  text:{...arkText,thinking:'off'}, key, prompt:'hello', tavernHeaders:() => ({}),
  fetch:async (_,init) => {
   calls++;
   const body=JSON.parse(init.body);
   assert.equal(body.custom_url,arkPlan);
   assert.deepEqual(JSON.parse(body.custom_include_body),{thinking:{type:'disabled'}});
   assert.equal(JSON.parse(body.custom_include_headers).Authorization,'Bearer '+key);
   return Response.json({error:{status:403,message:'Model not allowed for '+key}});
  },
 }), error => error.message.includes('Model not allowed') && !error.message.includes(key));
 assert.equal(calls,1);
});

test('ordinary Ark usage remains on its explicitly configured direct endpoint', async () => {
 const url='https://ark.cn-beijing.volces.com/api/v3';
 const result=await customRequest({
  text:{...arkText,url,model:'ordinary-model'},key:'test-key',prompt:'hello',
  tavernHeaders:() => assert.fail('ordinary endpoint should stay direct'),
  fetch:async (target,init) => {
   assert.equal(target,url+'/chat/completions');
   assert.equal(init.headers.Authorization,'Bearer test-key');
   return Response.json({choices:[{message:{content:'ok'}}]});
  },
 });
 assert.equal(result,'ok');
});

test('WeChat requests use their selected connection without changing other MyPhone defaults', async () => {
 const settings={source:'tavern',active:'main',chatPreset:'wechat',presets:[
  {id:'main',name:'Default',url:'https://main.example/v1',model:'main-model'},
  {id:'wechat',name:'WeChat',url:'https://chat.example/v1',model:'chat-model',stream:false}
 ]};
 const routed=[];
 const fake={settings:{text:settings}, textKeys:new Map([['wechat','chat-key']]),
  requestLog:{run:(_kind,data,run)=>{routed.push(data.source);return run();}},
  ledger:{text(){}}, generateTextRaw:TTSBackend.prototype.generateTextRaw,
  textFetch:async (url,init) => {
   assert.equal(url,'https://chat.example/v1/chat/completions');
   assert.equal(init.headers.Authorization,'Bearer chat-key');
   assert.equal(JSON.parse(init.body).model,'chat-model');
   return Response.json({choices:[{message:{content:'chat'}}]});
  }
 };
 const ctx={generateRaw:async ()=>'default'};
 assert.equal(await TTSBackend.prototype.generateText.call(fake,ctx,{use:'chat',prompt:'hi'}),'chat');
 assert.equal(await TTSBackend.prototype.generateText.call(fake,ctx,{use:'moments',prompt:'hi'}),'default');
 assert.deepEqual(routed,['custom','tavern']);
 assert.equal(normalizeText({...settings,presets:settings.presets.slice(0,1)}).chatPreset,'');
 assert.equal(activeText(normalizeText({...settings,chatPreset:''}),'chat').source,'tavern');
});

test('saving a new text preset preserves the active preset and isolates its key', () => {
 const original={id:'main',name:'Main',url:'https://main.example/v1',model:'main-model'};
 const fake={settings:{text:normalizeText({source:'custom',active:'main',presets:[original]})},
  textWith:TTSBackend.prototype.textWith, saveText:TTSBackend.prototype.saveText,
  getState(){return structuredClone(this.settings);},save(next){this.settings=next;return next;},
  textKeys:new Map([['main','old-key']]),setTextKey(id,key){this.textKeys.set(id,key);}
 };
 const save=TTSBackend.prototype.saveTextPreset.bind(fake);
 const copy=save({...original,name:'Copy',model:'chat-model'},'new-key');
 assert.equal(fake.settings.text.active,'main');
 assert.equal(fake.settings.text.presets[0].model,'main-model');
 assert.equal(fake.textKeys.get('main'),'old-key');
 assert.equal(fake.textKeys.get(copy.id),'new-key');
 assert.equal(fake.textKeys.get(save({...original,name:'Same provider'}).id),'old-key');
 assert.equal(fake.textKeys.has(save({...original,name:'New provider',url:'https://elsewhere.example/v1'}).id),false);
});


test('WeChat can explicitly use the tavern main API with a custom MyPhone default', async () => {
 const text = normalizeText({source:'custom',active:'mine',chatPreset:CHAT_TAVERN,presets:[
  {id:'mine',url:'https://custom.example/v1',model:'custom-model',stream:false}
 ]});
 assert.equal(text.chatPreset,CHAT_TAVERN);
 const fake = {
  settings:{text}, textKeys:new Map(),
  requestLog:{run:(_kind,_data,run)=>run()}, ledger:{text(){}},
  generateTextRaw:TTSBackend.prototype.generateTextRaw,
  textFetch:async (url) => {
   assert.equal(url,'https://custom.example/v1/chat/completions');
   return Response.json({choices:[{message:{content:'from-custom'}}]});
  }
 };
 const ctx={generateRaw:async ()=>'from-tavern'};
 const send=use=>TTSBackend.prototype.generateText.call(fake,ctx,{use,prompt:'hello'});
 assert.equal(await send('chat'),'from-tavern');
 assert.equal(await send('moments'),'from-custom');
 fake.settings.text = normalizeText({...text,chatPreset:''});
 assert.equal(await send('chat'),'from-custom');
});

test('renaming keeps the selected preset and key, and deleting clears only its key', () => {
 const main={id:'main',name:'Main',url:'https://main.example/v1',model:'main-model'};
 const other={id:'chat',name:'Chat',url:'https://chat.example/v1',model:'chat-model'};
 const fake={settings:{text:normalizeText({source:'custom',active:'main',chatPreset:'chat',presets:[main,other]})},
  textWith:TTSBackend.prototype.textWith, saveText:TTSBackend.prototype.saveText,
  getState(){return structuredClone(this.settings);}, save(next){return this.settings=next;},
  textKeys:new Map([['main','main-key'],['chat','chat-key']]),storeTextKeys(keys){this.textKeys=keys;}
 };
 const rename=TTSBackend.prototype.renameTextPreset.bind(fake);
 const remove=TTSBackend.prototype.deleteTextPreset.bind(fake);
 assert.throws(()=>rename('chat','   '),/预设名称/);
 const renamed=rename('chat','  人物聊天  ');
 assert.equal(renamed.chatPreset,'chat');
 assert.equal(renamed.presets[1].name,'人物聊天');
 assert.equal(renamed.presets[1].model,'chat-model');
 assert.equal(fake.textKeys.get('chat'),'chat-key');
 const deleted=remove('chat');
 assert.equal(deleted.chatPreset,'');
 assert.equal(deleted.active,'main');
 assert.deepEqual([...fake.textKeys],[['main','main-key']]);
 const empty=remove('main');
 assert.equal(empty.source,'custom');
 assert.equal(empty.presets.length,1);
 assert.notEqual(empty.active,'main');
 assert.equal(empty.presets[0].url,'');
 assert.equal(fake.textKeys.size,0);
});
