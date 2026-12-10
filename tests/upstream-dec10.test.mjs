import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {addressedPhoneLines, parseChatReply, resolveChatQuote} from '../core/chat.js';
import {phoneMatches} from '../core/phone-blocks.js';
import {parseBookBeats} from '../core/book-theater.js';
import {GAMES} from '../ui/games.js';
import {lookupLocalArtist, parseArtistIndexText} from '../core/artist-lab.js';
import {addAppearancePreset, normalizeRoute, selectAppearancePreset} from '../core/routes.js';
import {editLoras, inspectLoras} from '../core/comfy-loras.js';
import {TTSBackend} from '../core/backend.js';
import {freshState} from '../core/state.js';
import {createJournalHost} from '../host-journal.js';
import {createBedtimeHost} from '../host-bedtime.js';
import {useWidePhotoViewer} from '../ui/album-viewer.js';

test('formatted story messages still require the correct recipient', () => {
 const body = '<foundation>示例 <phone>甲→我：假话</phone></foundation><phone>- 「甲→我：到了」\n1. “甲→乙：私聊”\n• 甲：没有收件人</phone>';
 const blocks = phoneMatches(body);
 assert.equal(blocks.length, 1);
 assert.deepEqual(addressedPhoneLines(blocks[0][2], '我', new Set(['甲'])), ['甲：到了']);
 assert.deepEqual(addressedPhoneLines('• 「小甲→我：收到」', '我', new Set(['甲']), who => who === '小甲' ? '甲' : ''), ['甲：收到']);
});

test('a formatted quote targets the named speaker even when another role repeats that line', () => {
 const [item] = parseChatReply('小顾：「回复 小林：那就八点见」好。', {members:[{name:'小顾'}]});
 const target = {from:'me', kind:'text', text:'那就八点见'};
 assert.equal(item.text, '好。');
 assert.equal(resolveChatQuote([target, {from:'小何', kind:'text', text:target.text}], item.quoteFind, '小林'), target);
});

test('the three new offline games load and a book produces dialogue beats', () => {
 assert.deepEqual(GAMES.slice(0,3).map(g=>g.name), ['星轨矿车','解压百宝箱','星尘弹珠台']);
 assert.equal(new Set(GAMES.map(g=>g.id)).size, GAMES.length);
 const beats=parseBookBeats(['屋外下雨了。','小林说：“快进来吧。”']);
 assert.ok(beats.some(b=>b.text.includes('快进来吧')));
 assert.ok(beats.some(b=>b.text.includes('下雨')));
});

test('the bundled artist dictionary parses locally and supports exact lookup', async () => {
 const text=await readFile(new URL('../data/danbooru-artists.txt',import.meta.url), 'utf8');
 const index=parseArtistIndexText(text);
 assert.ok(index.map.size >= 80000);
 assert.equal(lookupLocalArtist('dairi',index)?.status,'verified');
});

test('role appearance presets restore the old look and preserve voice identity', () => {
 const route={name:'小顾',engine:'fish',voice:'voice-id',appearance:'blue eyes',negative:'glasses'};
 const created=addAppearancePreset(route,{name:'雨天',appearance:'raincoat'});
 const previous=route.appearances[0];
 assert.equal(previous.appearance,'blue eyes');
 selectAppearancePreset(route,previous.id);
 const restored=normalizeRoute(JSON.parse(JSON.stringify(route)));
 assert.equal(restored.appearance,'blue eyes');
 assert.equal(restored.negative,'glasses');
 assert.equal(restored.voice,'voice-id');
 assert.ok(restored.appearances.some(p=>p.id===created.id));
});

test('LoRA Manager updates strength and enabled state in the active workflow', () => {
 const wf=JSON.stringify({'1':{class_type:'CheckpointLoaderSimple',inputs:{}},'2':{class_type:'LoraLoaderLM',inputs:{model:['1',0],loras:[{name:'test.safetensors',strength:0.7,active:true}]}}});
 const [row]=inspectLoras(wf).nodes;
 const graph=JSON.parse(editLoras(wf,{enabled:{[row.id]:false},updates:[{id:row.id,strength_model:0.4}]}));
 assert.deepEqual(graph['2'].inputs.loras,[{name:'test.safetensors',strength:0.4,active:false}]);
 assert.deepEqual(graph['2'].inputs.model,['1',0]);
 const settings=freshState();
 const c=settings.draw.comfy;
 c.workflows.push({...c.workflows[0],id:'user-workflow',workflow:wf,name:'Workflow'});
 c.activeWorkflow='user-workflow';
 const fake={assertOpen(){},getState:()=>structuredClone(settings),save(s){ Object.assign(settings,s); },comfyLoraInfo(){ return inspectLoras(settings.draw.comfy.workflows.find(w=>w.id==='user-workflow').workflow); }};
 const changed=TTSBackend.prototype.editComfyLoras.call(fake,{enabled:{[row.id]:false}});
 assert.equal(changed.info.nodes[0].active,false);
});

test('journal rejects copied branch metadata and writes only to the open chat', async () => {
 let chat={chatId:'one', characterId:0, characters:[{avatar:'a.png'}], name1:'我', name2:'甲', chat:[{name:'甲',mes:'正文'}], chatMetadata:{}};
 const host=createJournalHost({context:()=>chat, settings:()=>({routes:[]}), backend:{saveKey:()=>chat.chatId}});
 const initial=await host.snapshot();
 assert.equal(initial.items.length,0);
 await host.saveManual({kind:'item',name:'钥匙'});
 const saved=await host.snapshot();
 assert.equal(saved.items[0].name,'钥匙');
 const branch={...chat,chatId:'branch',chatMetadata:structuredClone(chat.chatMetadata)};
 chat=branch;
 assert.equal((await host.snapshot()).items.length,0);
 assert.throws(()=>host.assertOwner(saved.chatKey),/已切换/);
 assert.equal(chat.chatMetadata.stIphonieJournal.ownerChatId,'one');
 await host.saveManual({kind:'item',name:'地图'});
 assert.equal(chat.chatMetadata.stIphonieJournal.ownerChatId,'branch');
 assert.equal((await host.snapshot()).items[0].name,'地图');
 assert.equal(host.storyPlan('normal').length,0);
});

test('bedtime unlocks audio in the tap and stopping cancels a still-loading story', async () => {
 let release, started=0;
 const sequence=[];
 const host=createBedtimeHost({context:()=>({}),settings:()=>({routes:[]}),backend:{
  player:{sink:{unlock:()=>sequence.push('unlock')},start:()=>started++},
  library:{getBook:()=>{sequence.push('load');return new Promise(r=>{release=r;});}},
 }});
 const play=host.play('id');
 assert.deepEqual(sequence,['unlock','load']);
 host.stop();
 release({bedtime:{steps:[{kind:'say',text:'你好'}]}});
 await play;
 assert.equal(started,0);
});

test('zoom uses the wide view for desktop and desktop-mode iPad, and leaves phone gestures intact', () => {
 assert.equal(useWidePhotoViewer({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}),true);
 assert.equal(useWidePhotoViewer({userAgent:'Windows NT 10.0'}),true);
 assert.equal(useWidePhotoViewer({userAgent:'iPhone'}),false);
 assert.equal(useWidePhotoViewer({userAgent:'Android'}),false);
});


test('journal extraction ignores a response after the contributing story was edited', async () => {
 const chat={chatId:'one',characterId:0,characters:[{avatar:'a.png'}],chat:[{name:'甲',mes:'旧正文'},{name:'甲',mes:'同样的最后一楼'}],chatMetadata:{}};
 let finish;
 const host=createJournalHost({context:()=>chat,settings:()=>({routes:[]}),backend:{
  saveKey:()=>chat.chatId,generateText:()=>new Promise(resolve=>{finish=resolve;}),
 }});
 const pending=host.extractFromStory();
 chat.chat[0].mes='新正文';
 finish(JSON.stringify({items:[{name:'过时的道具'}]}));
 await assert.rejects(pending,/正文已变化/);
 assert.equal(chat.chatMetadata.stIphonieJournal,undefined);
});

test('queued journal actions are scoped and consumed only by a real story generation', async () => {
 const chat={chatId:'one',characterId:0,characters:[{avatar:'a.png'}],chat:[{mes:'正文'}],chatMetadata:{}};
 const host=createJournalHost({context:()=>chat,settings:()=>({routes:[]}),backend:{saveKey:()=>chat.chatId}});
 host.setAction({kind:'item',label:'钥匙'});
 assert.match(host.storyPlan('normal',true)[0].text,/钥匙/);
 chat.chatId='other';
 assert.deepEqual(host.storyPlan('normal'),[]);
 chat.chatId='one';
 assert.match(host.storyPlan('normal')[0].text,/钥匙/);
 assert.deepEqual(host.storyPlan('normal'),[]);
});
