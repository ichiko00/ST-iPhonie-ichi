import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStreamingPlayback} from '../core/streaming-playback.js';

function fixture({on=true,maxChecks=30}={}) {
 const ctx={chatId:'A',chat:[{is_user:true,mes:'继续'}]},played=[],errors=[],timers=new Map();
 let clock=0,enabled=on,busy=false,activity=0;
 const controller=createStreamingPlayback({context:()=>ctx,enabled:()=>enabled,busy:()=>busy,activity:()=>activity,
  play:id=>played.push({id,text:ctx.chat[id].mes,chat:ctx.chatId,swipe:ctx.chat[id].swipe_id}),error:e=>errors.push(e),maxChecks,
  schedule:fn=>{timers.set(++clock,fn);return clock;},unschedule:id=>timers.delete(id)});
 const tick=async()=>{const jobs=[...timers.values()];timers.clear();jobs.forEach(fn=>fn());await Promise.resolve();};
 return {ctx,played,errors,timers,controller,tick,
  async settle(){await tick();await tick();},
  enable:value=>enabled=value,busy:value=>busy=value,touch:()=>activity++,
  reply(text='完整的新正文'){ctx.chat.push({mes:text,swipe_id:0,send_date:'new',name:'A'});},
 };
}

test('the default-off mode and loading old replies never schedule automatic speech',async()=>{
 const f=fixture({on:false});f.reply('旧正文');f.controller.ended();assert.equal(f.timers.size,0);
 f.controller.started('normal');f.reply();f.controller.ended();await f.settle();
 assert.equal(f.timers.size,0);assert.deepEqual(f.played,[]);
 f.enable(true);f.controller.ended();await f.settle();assert.deepEqual(f.played,[]);
});

test('new reply plays only after generation ended and its final text is stable, once per turn',async()=>{
 const f=fixture();f.controller.started('normal');f.reply('还在生成');await f.settle();assert.deepEqual(f.played,[]);
 f.controller.ended();await f.tick();f.ctx.chat[1].mes='最后完整正文';await f.tick();assert.deepEqual(f.played,[]);
 await f.tick();assert.deepEqual(f.played,[{id:1,text:'最后完整正文',chat:'A',swipe:0}]);
 f.controller.ended();await f.settle();assert.equal(f.played.length,1);
 f.ctx.chat[1].mes+='（同步修补）';f.controller.changed('MESSAGE_UPDATED',1);await f.settle();assert.equal(f.played.length,1);
});

test('streamed text and existing separate voice preparation must finish before automatic speech',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();f.busy(true);f.controller.ended();
 await f.settle();assert.deepEqual(f.played,[]);f.busy(false);
 let release;const existingWork=new Promise(resolve=>release=resolve);f.controller.waitFor(1,existingWork);
 await f.settle();assert.deepEqual(f.played,[]);
 f.ctx.chat[1].mes='正文和已补好的语音标签';release();await Promise.resolve();await f.settle();
 assert.equal(f.played.length,1);assert.equal(f.played[0].text,'正文和已补好的语音标签');
});

test('failed existing preparation is settled without another text request or unhandled rejection',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();f.controller.waitFor(1,Promise.reject(Error('existing preparation failed')));
 f.controller.ended();await Promise.resolve();await f.settle();assert.equal(f.played.length,1);assert.deepEqual(f.errors,[]);
});

test('a late received reply after the end event can be read, but no unchanged old chapter can',async()=>{
 const f=fixture();f.controller.started('normal');f.controller.ended();await f.settle();assert.deepEqual(f.played,[]);
 f.reply();await f.settle();assert.equal(f.played.length,1);
 f.controller.started('normal');f.controller.ended();await f.settle();assert.equal(f.played.length,1);f.controller.dispose();
});

test('stopping generation and its trailing end notification never read partial text',async()=>{
 const f=fixture();f.controller.started('normal');f.reply('半截正文');f.controller.ended(true);f.controller.ended();
 await f.settle();assert.deepEqual(f.played,[]);assert.equal(f.timers.size,0);
});

test('quiet, impersonated and dry-run operations do not count as completed story generations',async()=>{
 for(const [type,dry] of [['quiet',false],['impersonate',false],['normal',true]]){
  const f=fixture();f.controller.started(type,{},dry);f.reply();f.controller.ended();await f.settle();assert.deepEqual(f.played,[]);
 }
});

test('switching chats and returning cannot resurrect a pending automatic read',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();f.controller.ended();await f.tick();
 f.ctx.chatId='B';f.controller.changed('CHAT_CHANGED');f.ctx.chatId='A';await f.settle();assert.deepEqual(f.played,[]);
});

test('a changed chat ID also invalidates pending playback without a change notification',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();f.controller.ended();f.ctx.chatId='B';await f.settle();assert.deepEqual(f.played,[]);
});

test('reroll and continuation read the new revision of the same floor, including identical text with a new swipe',async()=>{
 for(const type of ['swipe','regenerate','continue']){
  const f=fixture();f.reply('旧正文');f.controller.started(type);
  if(type==='swipe')f.ctx.chat[1].swipe_id++;else f.ctx.chat[1].mes='新正文';
  f.controller.changed('MESSAGE_SWIPED',1);f.controller.ended();await f.settle();
  assert.equal(f.played.length,1);assert.equal(f.played[0].id,1);
  assert.equal(f.played[0].text,type==='swipe'?'旧正文':'新正文');
 }
});

test('a new generation supersedes the previous pending turn and its asynchronous preparation',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();let finish;
 f.controller.waitFor(1,new Promise(resolve=>finish=resolve));f.controller.ended();await f.tick();
 f.controller.started('regenerate');f.ctx.chat[1].mes='重 roll 后的正文';f.controller.ended();finish();await f.settle();
 assert.deepEqual(f.played.map(p=>p.text),['重 roll 后的正文']);
});

test('manually changing a swipe or deleting any floor cancels pending automatic speech',async()=>{
 for(const [event,id] of [['MESSAGE_SWIPED',1],['MESSAGE_DELETED',1],['MESSAGE_DELETED',0]]){
  const f=fixture();f.controller.started('normal');f.reply();f.controller.ended();await f.tick();
  f.controller.changed(event,id);await f.settle();assert.deepEqual(f.played,[]);
 }
});

test('manual playback or stop while waiting takes precedence over the pending automatic start',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();f.controller.ended();await f.tick();
 f.touch();await f.settle();assert.deepEqual(f.played,[]);
});

test('turning the mode off or disposing cancels pending reading; enabling mid-generation is supported',async()=>{
 for(const action of ['off','dispose']){
  const f=fixture();f.controller.started('normal');f.reply();f.controller.ended();await f.tick();
  if(action==='off'){f.enable(false);f.controller.cancel();}else f.controller.dispose();
  await f.settle();assert.deepEqual(f.played,[]);
 }
 const f=fixture({on:false});f.controller.started('normal');f.enable(true);f.reply();f.controller.ended();await f.settle();assert.equal(f.played.length,1);
});

test('copied stable messages with persisted identity remain readable while system and empty replies do not',async()=>{
 const f=fixture();f.controller.started('normal');f.reply();f.controller.ended();await f.tick();
 f.ctx.chat[1]={...f.ctx.chat[1]};await f.tick();assert.equal(f.played.length,1);
 for(const message of [{mes:''},{mes:'系统',is_system:true},{mes:'用户',is_user:true}]){
  const g=fixture({maxChecks:3});g.controller.started('normal');g.ctx.chat.push(message);g.controller.ended();
  await g.settle();await g.tick();assert.deepEqual(g.played,[]);assert.equal(g.timers.size,0);
 }
});

test('playback rejection is reported once and never silently restarts a completed turn',async()=>{
 const f=fixture();f.controller.dispose();let attempts=0;
 const errors=[],controller=createStreamingPlayback({context:()=>f.ctx,enabled:()=>true,
  schedule:fn=>{f.timers.set(1,fn);return 1;},unschedule:id=>f.timers.delete(id),
  play:()=>{attempts++;return Promise.reject(Error('audio locked'));},error:e=>errors.push(e.message)});
 controller.started('normal');f.reply();controller.ended();await f.settle();await Promise.resolve();
 controller.ended();await f.settle();assert.equal(attempts,1);assert.deepEqual(errors,['audio locked']);
});

test('live generation subscriptions connect completion, stop and full narration buffering without replaying duplicate events',async()=>{
 const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
 const start=source.indexOf(' streamingPlayback?.dispose();',source.indexOf('async function enableInternal'));
 const code=source.slice(start,source.indexOf('if(ctx.eventTypes.CHAT_COMPLETION_SETTINGS_READY)',start));
 const f=fixture(),handlers=new Map(),plays=[],ctx=f.ctx,player={epoch:0},storyGeneration={running:false};
 f.controller.dispose();ctx.eventTypes={GENERATION_STARTED:'start',GENERATION_ENDED:'end',GENERATION_STOPPED:'stop'};
 ctx.eventSource={on:(name,fn)=>handlers.set(name,fn)};
 const deps={ctx,context:()=>ctx,createStreamingPlayback:options=>createStreamingPlayback({...options,
  schedule:fn=>{f.timers.set(1,fn);return 1;},unschedule:id=>f.timers.delete(id)}),
  streamingPlaybackOn:()=>true,storyGeneration,streaming:()=>false,backend:{here:()=>({pending:false})},player,
  preparing:null,playWindowFull:(...args)=>{plays.push(args);player.epoch++;},notice(){},listeners:[],storyHost:null,
  startStoryGeneration:()=>storyGeneration.running=true,finishStoryGeneration:()=>storyGeneration.running=false};
 Function(...Object.keys(deps),'let streamingPlayback=null;'+code)(...Object.values(deps));
 handlers.get('start')('normal');f.reply();handlers.get('end')();handlers.get('end')();await f.settle();
 assert.deepEqual(plays,[[1,true,{startupSegments:3}]]);
 handlers.get('start')('regenerate');ctx.chat[1].mes='被停止的半篇';handlers.get('stop')();handlers.get('end')();await f.settle();
 assert.equal(plays.length,1);
 handlers.get('start')('regenerate');ctx.chat[1].mes='新的一篇';handlers.get('end')();await f.tick();
 player.phase='paused';await f.settle();assert.equal(plays.length,1);
});

test('live receive handler preserves existing voice picking but avoids a second pregeneration stream',()=>{
 const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
 const start=source.indexOf('subscribe(ctx.eventTypes.MESSAGE_RECEIVED,id=>{const floorId');
 const code=source.slice(start,source.indexOf('subscribe(ctx.eventTypes.MESSAGE_SENT',start));
 for(const on of [true,false]){
  let handler,picks=0,prepares=0,received=0,waits=0;
  const deps={subscribe:(_,fn)=>handler=fn,ctx:{eventTypes:{MESSAGE_RECEIVED:'received'}},context:()=>({chat:[{mes:'正文'}]}),
   tagSpeakers(){},journalHost:null,hasActiveGenerationTurn:()=>true,vnHost:null,soundHost:null,
   settings:{general:{voiceMode:'inline'}},voiceAhead:()=>{picks++;return Promise.resolve();},
   streamingPlayback:{waitFor:()=>waits++},streamingPlaybackOn:()=>on,prepareReply:()=>prepares++,
   receiveStoryReply:()=>received++,wardrobeHost:null,storyHost:null};
  Function(...Object.keys(deps),code)(...Object.values(deps));handler(0);
  assert.equal(picks,1);assert.equal(waits,1);assert.equal(prepares,on?0:1);assert.equal(received,1);
 }
});
