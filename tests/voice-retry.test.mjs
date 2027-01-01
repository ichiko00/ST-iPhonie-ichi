import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Providers} from '../core/providers.js';
import {DialoguePlayer} from '../core/player.js';
import {freshState} from '../core/state.js';

const request={engine:'mimo',url:'https://speech.example.test/v1/chat/completions',format:'wav',body:{model:'mimo-v2-tts',messages:[{role:'assistant',content:'原文不改写。'}],audio:{voice:'mimo_default',format:'wav'}}};
const success=()=>Response.json({choices:[{finish_reason:'stop',message:{audio:{data:'AQI='}}}]});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
function provider(send){const p=new Providers(send);p.keys.set('mimo','test-key');p.mimoRetryWaits=[0,0];return p;}
const contentRefusals=[
 ()=>Response.json({error:{type:'content_filter',message:'refused'}},{status:403}),
 ()=>Response.json({error:{code:'content_policy_violation',message:'refused'}}),
 ()=>Response.json({choices:[{finish_reason:'content_filter',message:{audio:{data:'AQI='}}}]}),
 ()=>Response.json({choices:[{message:{refusal:'not allowed',audio:{data:'AQI='}}}]}),
 ()=>Response.json({choices:[{message:{content:'含敏感字段，拒绝生成'}}]}),
 ()=>Response.json({error:{message:'内容审核未通过'}},{status:400}),
];

test('MiMo retries a disconnected request with the identical speech payload and records success once',async()=>{
 const calls=[];let spent=0;
 const p=provider(async(url,init)=>{calls.push({url,body:init.body});if(calls.length===1)throw TypeError('network disconnected');return success();});
 p.onSpend=()=>spent++;
 assert.equal((await p.synthesize(request,new AbortController().signal)).size,2);
 assert.deepEqual(calls,Array(2).fill({url:request.url,body:JSON.stringify(request.body)}));assert.equal(spent,1);
});

test('MiMo gives up after two retries with increasing delays instead of looping indefinitely',async t=>{
 const delays=[];t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 0;});
 let calls=0;const p=provider(async()=>{calls++;throw TypeError('offline');});delete p.mimoRetryWaits;
 await assert.rejects(p.synthesize(request),error=>error.code==='TTS_NETWORK'&&/重试 2 次/.test(error.message));
 assert.equal(calls,3);assert.deepEqual(delays,[1200,3000]);
});

test('MiMo transient HTTP and logical server errors share the same retry budget',async()=>{
 let calls=0;const p=provider(async()=>{
  calls++;if(calls===1)return new Response('{}',{status:503});
  if(calls===2)return Response.json({error:{type:'server_error',message:'service busy'}});
  return success();
 });
 assert.equal((await p.synthesize(request)).size,2);assert.equal(calls,3);
});

test('MiMo retries timeouts and every supported temporary HTTP status',async()=>{
 for(const status of [408,429,500,502,503,504,'timeout']){
  let calls=0;const p=provider(async()=>{if(++calls>1)return success();if(status==='timeout')throw new DOMException('timed out','TimeoutError');return new Response('{}',{status});});
  assert.equal((await p.synthesize(request)).size,2);assert.equal(calls,2,String(status));
 }
});

test('MiMo retries a response body interrupted during download',async()=>{
 let calls=0;const p=provider(async()=>++calls===1?new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"choices":'));controller.error(TypeError('connection lost'));}})):success());
 assert.equal((await p.synthesize(request)).size,2);assert.equal(calls,2);
});

test('MiMo retries malformed JSON, empty audio and damaged base64 without caching them',async()=>{
 for(const bad of [()=>new Response('{"choices":'),()=>Response.json({choices:[]}),()=>Response.json({choices:[{message:{audio:{data:'!!!'}}}]})]){
  let calls=0;const p=provider(async()=>++calls===1?bad():success());
  assert.equal((await p.synthesize(request)).size,2);assert.equal(calls,2);
 }
});

test('MiMo respects Retry-After and declines an excessively long cooldown',async t=>{
 const delays=[];t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 0;});
 let calls=0;const p=provider(async()=>++calls===1?new Response('{}',{status:429,headers:{'Retry-After':'5'}}):success());
 await p.synthesize(request);assert.deepEqual(delays,[5000]);
 calls=0;p.fetcher=async()=>{calls++;return new Response('{}',{status:503,headers:{'Retry-After':'60'}});};
 await assert.rejects(p.synthesize(request),/HTTP 503/);assert.equal(calls,1);assert.deepEqual(delays,[5000]);
});

test('MiMo also respects an HTTP-date Retry-After',async t=>{
 const now=Date.parse('2027-01-01T00:00:00Z'),delays=[];
 t.mock.method(Date,'now',()=>now);t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 0;});
 let calls=0;const p=provider(async()=>++calls===1?new Response('{}',{status:503,headers:{'Retry-After':new Date(now+8000).toUTCString()}}):success());
 await p.synthesize(request);assert.deepEqual(delays,[8000]);
});

test('stopping during MiMo backoff cancels the pending retry',async()=>{
 let calls=0;const p=provider(async()=>{calls++;throw TypeError('offline');});p.mimoRetryWaits=[10000,10000];
 const controller=new AbortController(),job=p.synthesize(request,controller.signal),rejected=assert.rejects(job,{name:'AbortError'});
 await tick();controller.abort();await rejected;assert.equal(calls,1);
 await assert.rejects(p.synthesize(request,controller.signal),{name:'AbortError'});assert.equal(calls,1);
});

test('stopping while the response downloads never retries or records a successful generation',async()=>{
 let calls=0,spent=0;const controller=new AbortController();
 const p=provider(async(url,init)=>{calls++;return new Response(new ReadableStream({start(stream){init.signal.addEventListener('abort',()=>stream.error(new DOMException('stopped','AbortError')),{once:true});}}));});p.onSpend=()=>spent++;
 const rejected=assert.rejects(p.synthesize(request,controller.signal),{name:'AbortError'});
 await tick();controller.abort();await rejected;assert.equal(calls,1);assert.equal(spent,0);
});

test('MiMo authentication, quota, invalid parameters and missing keys do not auto-retry',async()=>{
 for(const [status,detail] of [[401,{}],[403,{}],[402,{}],[400,{code:'invalid_parameter'}],[429,{code:'insufficient_quota'}]]){
  let calls=0;const p=provider(async()=>{calls++;return Response.json({error:detail},{status});});
  await assert.rejects(p.synthesize(request));assert.equal(calls,1);
 }
 let calls=0;const p=provider(async()=>{calls++;return success();});p.keys.clear();
 await assert.rejects(p.synthesize(request),/API Key/);assert.equal(calls,0);
});

test('MiMo content refusals stop after two retries without switching keys or accepting partial audio',async()=>{
 for(const refusal of contentRefusals){
  let calls=0,spent=0;const p=provider(async()=>{calls++;return refusal();});p.keys.set('mimo','first-key\nsecond-key');p.onSpend=()=>spent++;
  await assert.rejects(p.synthesize(request),error=>error.contentBlocked===true&&/重试 2 次/.test(error.message));
  assert.equal(calls,3);assert.equal(spent,0);assert.equal(p.currentKey('mimo'),'first-key');
  assert.equal(p.keyPool('mimo').refused,0);
 }
});

test('MiMo automatically retries each content refusal with the identical speech request and key',async()=>{
 for(const refusal of contentRefusals){
  const calls=[];let spent=0;const p=provider(async(url,init)=>{
   calls.push({url,body:init.body,key:init.headers.Authorization});return calls.length===1?refusal():success();
  });
  p.keys.set('mimo','first-key\nsecond-key');p.onSpend=()=>spent++;
  assert.equal((await p.synthesize(request)).size,2);assert.equal(spent,1);
  assert.deepEqual(calls,Array(2).fill({url:request.url,body:JSON.stringify(request.body),key:'Bearer first-key'}));
  assert.equal(p.keyPool('mimo').refused,0);
 }
});

test('MiMo content retries use increasing delays and stop at the shared retry limit',async t=>{
 const delays=[];t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 0;});
 let calls=0;const p=provider(async()=>{calls++;return contentRefusals[0]();});delete p.mimoRetryWaits;
 await assert.rejects(p.synthesize(request),error=>error.contentBlocked&&/重试 2 次/.test(error.message));
 assert.equal(calls,3);assert.deepEqual(delays,[1200,3000]);
});

test('MiMo network and content failures cannot restart each others retry budget',async()=>{
 for(const failures of [['network','content','content'],['content','network','content']]){
  let calls=0;const p=provider(async()=>{
   const failure=failures[calls++];if(failure==='network')throw TypeError('offline');
   return failure==='content'?contentRefusals[0]():success();
  });
  await assert.rejects(p.synthesize(request),error=>error.contentBlocked&&/重试 2 次/.test(error.message));assert.equal(calls,3);
 }
});

test('MiMo content retries respect Retry-After and leave a long cooldown for manual retry',async t=>{
 const delays=[];t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 0;});
 let calls=0;const refusal=seconds=>Response.json({error:{code:'content_filter',message:'refused'}},{status:403,headers:{'Retry-After':String(seconds)}});
 const p=provider(async()=>++calls===1?refusal(5):success());
 await p.synthesize(request);assert.equal(calls,2);assert.deepEqual(delays,[5000]);
 calls=0;p.fetcher=async()=>{calls++;return refusal(60);};
 await assert.rejects(p.synthesize(request),error=>error.contentBlocked);assert.equal(calls,1);assert.deepEqual(delays,[5000]);
});

test('stopping during a content retry delay cancels further speech requests',async()=>{
 let calls=0,spent=0;const p=provider(async()=>{calls++;return contentRefusals[0]();});p.mimoRetryWaits=[10000,10000];p.onSpend=()=>spent++;
 const controller=new AbortController(),job=p.synthesize(request,controller.signal).catch(error=>error);
 await tick();controller.abort();assert.equal((await job).name,'AbortError');assert.equal(calls,1);assert.equal(spent,0);
});

test('a permanent account error after a content retry stops further automatic attempts',async()=>{
 for(const [status,code] of [[401,'invalid_api_key'],[429,'insufficient_quota'],[400,'invalid_parameter']]){
  let calls=0;const p=provider(async()=>++calls===1?contentRefusals[0]():Response.json({error:{code}},{status}));
  await assert.rejects(p.synthesize(request),error=>error.code===code);assert.equal(calls,2);
 }
});

test('MiMo truncated audio is not treated as a completed paragraph',async()=>{
 let calls=0;const p=provider(async()=>{calls++;return Response.json({choices:[{finish_reason:'length',message:{audio:{data:'AQI='}}}]});});
 await assert.rejects(p.synthesize(request),{code:'MIMO_TRUNCATED'});assert.equal(calls,1);
});

test('MiMo retains configured key rotation for authentication without an infinite exhausted-pool loop',async()=>{
 const keys=[];const p=provider(async(url,init)=>{keys.push(init.headers.Authorization);return keys.length===1?new Response('{}',{status:401}):success();});
 p.keys.set('mimo','first-key\nsecond-key');await p.synthesize(request);
 assert.deepEqual(keys,['Bearer first-key','Bearer second-key']);
 keys.length=0;p.fetcher=async(url,init)=>{keys.push(init.headers.Authorization);return new Response('{}',{status:401});};
 await assert.rejects(p.synthesize(request),/可用密钥/);assert.ok(keys.length<=2);
});

test('MiMo error responses redact saved credentials before displaying them',async()=>{
 const secret='example-private-key-123456';const p=provider(async()=>Response.json({error:{code:'invalid_api_key',message:'key '+secret}}));p.keys.set('mimo',secret);
 await assert.rejects(p.synthesize(request),error=>!error.message.includes(secret)&&error.message.includes('***'));
});

test('other engines do not acquire a second layer of automatic retries',async()=>{
 let calls=0;const p=provider(async()=>{calls++;throw TypeError('offline');});p.keys.set('eleven','test-key');
 await assert.rejects(p.synthesize({...request,engine:'eleven'}));assert.equal(calls,1);
});

const lines=[{role:'旁白',narration:true,text:'开头旁白',readingIndex:0},{role:'A',text:'中间台词',readingIndex:1},{role:'旁白',narration:true,text:'结尾旁白',readingIndex:2}];
function readingFixture(){
 const settings=freshState();settings.general.cacheEnabled=false;settings.narration.voice='role';
 settings.routes=[{name:'A',engine:'mimo',voice:'test'},{name:'旁白',engine:'mimo',voice:'test'}];
 const events=[],requests=[],states=[];let valid=true,failed=true;
 const player=new DialoguePlayer({settings:()=>settings,providers:{synthesize:async(request,signal)=>{
  requests.push(request.body.text);if(failed&&request.body.text===lines[1].text)throw Object.assign(Error('temporary outage'),{code:'TTS_NETWORK'});return new Blob([request.body.text]);
 }},cache:{epoch:0},change:s=>states.push(s),sink:{unlock:async()=>{},stop(){},pause:async()=>{},resume:async()=>{},play:async b=>events.push(await b.text())}});
 // Use real make/deduplication/cache/session code with a fixed local test payload.
 player.buildVoiceRequest=(engine,connection,route,line)=>({engine,url:request.url,format:'wav',body:{text:line.text,voice:route.voice}});
 return {player,settings,events,requests,states,valid:()=>valid,invalidate:()=>valid=false,recover:()=>failed=false,
  start:options=>player.start(lines,()=>valid,null,{retainOnFailure:true,...options})};
}

test('failed preloaded paragraph stays paused at its full queue index and retries only missing audio',async()=>{
 const f=readingFixture();await f.start({prebuffer:true,ahead:true});
 assert.equal(f.player.phase,'paused');assert.equal(f.player.retryPending,true);assert.equal(f.player.index,1);
 assert.equal(f.player.queue.length,3);assert.equal(f.player.line.readingIndex,1);assert.equal(f.player.buffered.size,0);
 assert.deepEqual(f.events,[lines[0].text]);assert.ok(f.player.controller.signal.aborted);
 assert.equal(f.player.snapshot().retryPending,true);assert.ok(!f.states.some(s=>s.message==='播放完成'));
 f.recover();await f.player.toggle();
 assert.deepEqual(f.events,lines.map(l=>l.text));assert.equal(f.player.phase,'idle');assert.equal(f.player.retryPending,false);
 assert.equal(f.requests.filter(text=>text===lines[0].text).length,1);
 assert.equal(f.requests.filter(text=>text===lines[1].text).length,2);
 assert.equal(f.requests.filter(text=>text===lines[2].text).length,1);
});

test('each explicit retry is one new attempt after a permanent failure and never advances on its own',async()=>{
 const f=readingFixture();await f.start();await f.player.toggle();
 assert.equal(f.player.phase,'paused');assert.equal(f.player.index,1);assert.equal(f.player.retryPending,true);
 assert.deepEqual(f.events,[lines[0].text]);assert.equal(f.requests.length,3);
 f.recover();await f.player.toggle();assert.deepEqual(f.events,lines.map(l=>l.text));
});

test('changing chat or rerolling the failed floor invalidates a pending manual retry',async()=>{
 const f=readingFixture();await f.start();const before=f.requests.length;
 f.invalidate();await f.player.toggle();assert.equal(f.player.phase,'idle');assert.equal(f.player.retryPending,false);
 assert.equal(f.requests.length,before);assert.equal(f.player.queue.length,0);
});

test('stop after failure clears retry state and pressing continue cannot restart abandoned speech',async()=>{
 const f=readingFixture();await f.start();const before=f.requests.length;
 f.player.stop();await f.player.toggle();assert.equal(f.player.retryPending,false);assert.equal(f.player.queue.length,0);
 assert.equal(f.requests.length,before);
});

test('selecting the following narration after failure uses the full queue and cached audio',async()=>{
 const f=readingFixture();f.player.sink.play=async blob=>{
  f.events.push(await blob.text());
  for(let i=0;i<30&&!f.player.sessionAudio.has(f.player.lineId(f.player.history[2]));i++)await tick();
 };
 await f.start({prebuffer:true});const before=f.requests.length;
 assert.ok(f.player.sessionAudio.has(f.player.lineId(f.player.history[2])));
 await f.player.jump(2,0,{resume:true});assert.deepEqual(f.events,[lines[0].text,lines[2].text]);
 assert.equal(f.requests.length,before);assert.equal(f.player.retainOnFailure,true);
});

test('a prefetch abandoned by failure cannot overwrite or delay the new retry session',async()=>{
 const f=readingFixture(),calls=[];let rejectFirst,releaseOld;
 f.player.providers.synthesize=async request=>{
  const text=request.body.text;calls.push(text);const attempt=calls.filter(t=>t===text).length;
  if(text===lines[0].text&&attempt===1)await new Promise((resolve,reject)=>rejectFirst=reject);
  if(text===lines[1].text&&attempt===1)await new Promise(resolve=>releaseOld=resolve);
  return new Blob([text]);
 };
 const first=f.start({prebuffer:true});
 for(let i=0;i<20&&(!rejectFirst||!releaseOld);i++)await tick();
 assert.equal(typeof rejectFirst,'function');assert.equal(typeof releaseOld,'function');
 rejectFirst(Error('offline'));await first;assert.equal(f.player.retryPending,true);
 await f.player.toggle();assert.equal(f.player.phase,'idle');assert.deepEqual(f.events,lines.map(l=>l.text));
 const before=f.states.length;releaseOld();await tick();assert.equal(f.states.length,before);
 assert.deepEqual(f.events,lines.map(l=>l.text));assert.equal(calls.filter(t=>t===lines[1].text).length,2);
});

test('retry preserves stepwise mode and playback callback without duplicating completed paragraphs',async()=>{
 const f=readingFixture();f.player.sink.play=async(blob,signal,options)=>{f.events.push(await blob.text());options.onStart?.();};
 let starts=0;const job=f.start({stepwise:true,onStart:()=>starts++});await tick();
 assert.equal(f.player.boundary,true);await f.player.toggle();await job;assert.equal(f.player.retryPending,true);
 f.recover();const retry=f.player.toggle();await tick();assert.equal(f.player.boundary,true);assert.equal(f.player.stepwise,true);
 assert.equal(starts,2);await f.player.toggle();await retry;assert.equal(starts,3);assert.deepEqual(f.events,lines.map(l=>l.text));
});

test('explicit content refusal cannot trigger the existing too-long splitting fallback',async()=>{
 const f=readingFixture();let calls=0;
 f.player.providers.synthesize=async()=>{calls++;throw Object.assign(Error('content filtered: text too long'),{contentBlocked:true});};
 await f.start();assert.equal(calls,1);assert.equal(f.player.index,0);assert.equal(f.player.retryPending,true);assert.deepEqual(f.events,[]);
});

test('MiMo automatic recovery integrates with the real player without skipping or marking failure as played',async()=>{
 const f=readingFixture(),calls=[];f.player.providers=provider(async(url,init)=>{
  const text=JSON.parse(init.body).text;calls.push(text);
  if(text===lines[1].text&&calls.filter(t=>t===text).length===1)throw TypeError('offline');
  return Response.json({choices:[{message:{audio:{data:Buffer.from(text).toString('base64')}}}]});
 });
 await f.start({prebuffer:true});assert.deepEqual(f.events,lines.map(l=>l.text));assert.equal(f.player.phase,'idle');
 assert.equal(calls.filter(t=>t===lines[1].text).length,2);assert.equal(f.player.played.size,3);
 assert.ok(!f.states.some(s=>s.retryPending));
});

test('MiMo content recovery continues full narration once in normal, ahead, prebuffer and streaming modes',async()=>{
 for(const mode of [{},{ahead:true},{prebuffer:true},{ahead:true,startupSegments:3}]){
  const f=readingFixture(),calls=[];f.player.providers=provider(async(url,init)=>{
   const text=JSON.parse(init.body).text;calls.push(text);
   if(text===lines[1].text&&calls.filter(t=>t===text).length===1)return contentRefusals[2]();
   return Response.json({choices:[{finish_reason:'stop',message:{audio:{data:Buffer.from(text).toString('base64')}}}]});
  });
  await f.start(mode);assert.deepEqual(f.events,lines.map(l=>l.text));assert.equal(f.player.phase,'idle');
  assert.deepEqual(lines.map(l=>calls.filter(t=>t===l.text).length),[1,2,1]);assert.equal(f.player.played.size,3);
  assert.ok(!f.states.some(s=>s.retryPending||s.phase==='error'));
 }
});

test('exhausted content retries retain the failed paragraph and reuse later preloaded audio on manual retry',async()=>{
 const f=readingFixture(),calls=[];let refused=true;
 f.player.providers=provider(async(url,init)=>{
  const text=JSON.parse(init.body).text;calls.push(text);
  if(refused&&text===lines[1].text)return contentRefusals[2]();
  return Response.json({choices:[{message:{audio:{data:Buffer.from(text).toString('base64')}}}]});
 });
 f.player.sink.play=async blob=>{
  f.events.push(await blob.text());
  for(let i=0;i<30&&!f.player.sessionAudio.has(f.player.lineId(f.player.history[2]));i++)await tick();
 };
 await f.start({prebuffer:true});assert.equal(f.player.phase,'paused');assert.equal(f.player.index,1);
 assert.equal(f.player.retryPending,true);assert.equal(f.player.queue.length,3);assert.equal(f.player.played.size,1);
 assert.deepEqual(f.events,[lines[0].text]);assert.deepEqual(lines.map(l=>calls.filter(t=>t===l.text).length),[1,3,1]);
 assert.ok(!f.player.sessionAudio.has(f.player.lineId(f.player.history[1])));
 assert.ok(f.player.sessionAudio.has(f.player.lineId(f.player.history[2])));
 refused=false;await f.player.toggle();assert.deepEqual(f.events,lines.map(l=>l.text));assert.equal(f.player.phase,'idle');
 assert.deepEqual(lines.map(l=>calls.filter(t=>t===l.text).length),[1,4,1]);
});

test('an exhausted lookahead MiMo retry budget is not restarted when that paragraph becomes current',async()=>{
 for(const failures of [['content','content','content'],['content','content','network'],['network','content','network'],['network','network','network']]){
  const f=readingFixture(),calls=[];f.player.providers=provider(async(url,init)=>{
   const text=JSON.parse(init.body).text;calls.push(text);
   if(text===lines[1].text){
    const failure=failures[Math.min(calls.filter(t=>t===text).length-1,failures.length-1)];
    if(failure==='network')throw TypeError('offline');
    return contentRefusals[0]();
   }
   return Response.json({choices:[{message:{audio:{data:Buffer.from(text).toString('base64')}}}]});
  });
  await f.start({ahead:true});assert.equal(f.player.phase,'paused');assert.equal(f.player.index,1);
  assert.equal(f.player.retryPending,true);assert.deepEqual(f.events,[lines[0].text]);
  assert.deepEqual(lines.map(l=>calls.filter(t=>t===l.text).length),[1,3,0],failures.join(', '));assert.equal(f.player.played.size,1);
 }
});

test('stopping full narration cancels both current and preloaded MiMo content retry waits',async()=>{
 const f=readingFixture(),calls=[];f.player.providers=provider(async(url,init)=>{
  calls.push(JSON.parse(init.body).text);return contentRefusals[0]();
 });f.player.providers.mimoRetryWaits=[10000,10000];
 const job=f.start({prebuffer:true});for(let i=0;i<30&&calls.length<2;i++)await tick();
 assert.equal(calls.length,2);f.player.stop();await job;await tick();
 assert.equal(calls.length,2);assert.equal(f.player.phase,'idle');assert.equal(f.player.queue.length,0);
 assert.equal(f.player.sessionAudio.size,0);assert.deepEqual(f.events,[]);
});

test('automatic content recovery preserves manual pauses between narration paragraphs',async()=>{
 const f=readingFixture(),calls=[];let starts=0;
 f.player.providers=provider(async(url,init)=>{
  const text=JSON.parse(init.body).text;calls.push(text);
  if(text===lines[1].text&&calls.filter(t=>t===text).length===1)return contentRefusals[0]();
  return Response.json({choices:[{message:{audio:{data:Buffer.from(text).toString('base64')}}}]});
 });
 f.player.sink.play=async(blob,signal,options)=>{f.events.push(await blob.text());options.onStart?.();};
 const job=f.start({prebuffer:true,stepwise:true,onStart:()=>starts++});
 for(let i=0;i<30&&!f.player.boundary;i++)await tick();
 assert.equal(f.player.boundary,true);assert.deepEqual(f.events,[lines[0].text]);
 await f.player.toggle();for(let i=0;i<30&&(!f.player.boundary||f.events.length<2);i++)await tick();
 assert.equal(f.player.boundary,true);assert.deepEqual(f.events,lines.slice(0,2).map(l=>l.text));
 await f.player.toggle();await job;assert.equal(starts,3);assert.deepEqual(f.events,lines.map(l=>l.text));
 assert.deepEqual(lines.map(l=>calls.filter(t=>t===l.text).length),[1,2,1]);
});

test('live paragraph and mode entry points retain recoverable failures; island exposes the retry state',()=>{
 const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
 for(const [first,last] of [['switchVoiceMode','playWindowFull'],['playWindowFull','playWindowLine'],['playWindowLine','openVoiceWindow']]){
  const body=source.slice(source.indexOf('function '+first+'('),source.indexOf('function '+last+'('));assert.match(body,/retainOnFailure:true/);
 }
 const start=source.indexOf('voiceIsland=createVoiceIsland(')+'voiceIsland='.length;
 const code=source.slice(start,source.indexOf(';vnHost=',start));
 const player={queue:lines,index:1,phase:'paused',retryPending:true,transport:()=>({}),toggle(){this.toggled=true;}};
 const deps={createVoiceIsland:options=>options,settings:{general:{voiceIsland:true}},voiceOn:()=>true,voiceWindowLines:()=>({id:1,lines}),playbackMessage:{id:1},player,playWindowLine(){},playWindowFull(){},switchVoiceMode(){},panel:null,callIsland:null};
 const ui=Function(...Object.keys(deps),'return '+code)(...Object.values(deps));
 assert.equal(ui.now().retryPending,true);assert.equal(ui.now().index,1);ui.toggle();assert.equal(player.toggled,true);
});
