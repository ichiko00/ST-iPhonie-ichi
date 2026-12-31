import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatHost} from '../host-chat.js';
import {createStorySync} from '../host-story-sync.js';
import {defaultChat} from '../core/chat.js';
import {reconcileStoryRows} from '../core/story-sync.js';
import {mergePart, prune} from '../core/sync.js';
import {copiedParts} from '../core/phone-delivery.js';

const phone=(...lines)=>'<phone>'+lines.map(line=>'A→U：'+line).join('\n')+'</phone>';
const pair=phone('第一条','第二条');
const space={space:'card',save:'chat'};

// Drive the normal event handler, manual recovery and the timeline through
// the same store. No browser, model, keys or network needed.
function fixture(ctx={name1:'U',chatId:'chat',chatMetadata:{},chat:[]}, data) {
  let rows=data || ['A','B'].map(name=>({...space,type:'dm',id:name,name,members:[name],messages:[],unread:0,phoneReceipts:[]}));
  let docs=[], sequence=0, host;
  const events=[], errors=[], deleted=[];
  const settings={chat:defaultChat(),routes:[],general:{},promptRules:{}};
  settings.chat.proactive={on:true,every:0,dailyMax:0};
  const thread=id=>rows.find(t=>t.id===id);
  const chats={
    get:async id=>structuredClone(thread(id)),
    exportThreads:async()=>structuredClone(rows),
    async append(id,items,{receipt}={}) {
      const t=thread(id);
      if(!t.phoneReceipts.includes(receipt)) {
        t.phoneReceipts.push(receipt);
        t.messages.push(...items.map(m=>({...m,id:'msg'+(++sequence),at:Date.now()})));
        t.unread+=items.length;
      }
      return structuredClone(t);
    },
    async syncStory(view, options) {
      const result=reconcileStoryRows(rows,docs,view,options);
      rows=result.rows; docs=result.archives;
      return {...result,changed:result.changed.map(t=>t.id)};
    },
    async markStoryDelivered(ref) {
      const pack=docs.find(d=>d.story===ref.story).versions[ref.ver];
      pack.delivered=true;
      delete pack.pendingTail;
    }
  };
  const backend={
    settings,chats,threads:chats.exportThreads,storyThreads:async story=>structuredClone(rows.filter(t=>t.messages.some(m=>m.story===story))),
    contacts:()=>[{name:'A'},{name:'B'}],socialBlocked:()=>false,socialWaiting:()=>false,
    here:()=>space,cardKey:()=>space.space,saveKey:()=>space.save,spaceTag:()=>space,
    chatMutate:async(id,fn)=>fn(),emit:(type,e)=>{if(e.incoming)events.push(e.incoming);},
    noteGone:(_,keys)=>deleted.push(...keys),reportDiagnostic:(_,err)=>errors.push(err),
    generateText:async()=>{errors.push('unexpected text API');throw Error('offline');}
  };
  const context=()=>ctx;
  const timeline=createStorySync({context,backend,deliver:(...args)=>host.deliver(...args)});
  host=createChatHost({context,settings:()=>settings,backend,timeline,storage:null,notice:()=>{}});
  const send=(mes,index=ctx.chat.length)=>{
    if(ctx.chat[index])ctx.chat[index].mes=mes;
    else ctx.chat.push({name:'Char',mes,send_date:new Date(1670000000000+index*60000).toISOString()});
    return host.deliver(index);
  };
  return {ctx,host,timeline,thread,send,events,errors,deleted,rows:chats.exportThreads};
}

test('prose edits, concurrent completion events, a click and recovery leave one delivery', async()=>{
  const f=fixture();
  await Promise.all([f.send(pair),f.host.deliver(0),f.host.deliver(0)]);
  const ids=f.thread('A').messages.map(m=>m.id);
  assert.equal(ids.length,2);
  await f.send('插图'+pair.replace('\n','\n  - '),0);
  assert.equal(await f.host.phoneTextTarget(0,0,'A')('A'),'A');
  assert.equal(await f.host.restoreLatestPhoneText(),0);
  assert.deepEqual(f.thread('A').messages.map(m=>m.id),ids);
  assert.deepEqual([f.events.length,f.thread('A').unread,f.errors.length,f.deleted.length],[1,2,0,0]);
});

test('a later floor can quote an entire old exchange alongside a new image and new text', async()=>{
  const f=fixture();
  await f.send(pair);
  await f.send('过渡');
  await f.send(phone('[图片]风景照')+phone('第一条','第二条','新消息'));
  assert.equal(await f.host.phoneTextTarget(2,1,'A')('A'),'A');
  assert.equal(await f.host.restoreLatestPhoneText(),0);
  assert.deepEqual(f.thread('A').messages.map(m=>m.text),['第一条','第二条','风景照','新消息']);
  assert.deepEqual(f.events.map(e=>e.count),[2,2]);
  assert.deepEqual(f.errors,[]);
});

test('regrouping a received exchange across phone tags keeps the new photo only',async()=>{
  const split=phone('第一条')+phone('第二条');
  for(const [old,next] of [[split,split],[pair,split],[split,pair]]){
    const f=fixture();
    await f.send(old);
    await f.send('下一楼');
    await f.send(phone('[图片]路标')+next);
    await f.host.restoreLatestPhoneText();
    assert.deepEqual(f.thread('A').messages.map(m=>m.text),['第一条','第二条','路标']);
    assert.deepEqual(f.events.map(e=>e.count),[2,1]);
  }
});

test('finishing a partial block keeps the first messages and alerts only for its tail', async()=>{
  const f=fixture();
  await f.send(pair);
  const before=f.thread('A').messages.map(m=>m.id);
  f.ctx.chat[0].mes=phone('第一条','第二条','第三条');
  await f.timeline.sync();
  await f.host.deliver(0);
  await f.host.deliver(0);
  assert.deepEqual(f.thread('A').messages.slice(0,2).map(m=>m.id),before);
  assert.deepEqual(f.events.map(e=>e.count),[2,1]);
  assert.equal(f.deleted.length,0);
  assert.equal(f.thread('A').unread,3);
});

test('manual actions on an echoed block navigate to the original, without a new notification', async()=>{
  const f=fixture();
  await f.send(pair);
  await f.send('其他剧情');
  await f.send(pair);
  assert.equal(await f.host.phoneTextTarget(2,0,'A')('A'),'A');
  assert.equal(await f.host.restoreLatestPhoneText(),0);
  assert.deepEqual([f.events.length,f.thread('A').messages.length,f.thread('A').unread],[1,2,2]);
});

test('replies, intentional repetition, different speakers and different groups are independent', async()=>{
  const f=fixture();
  await f.send(phone('好','好'));
  await f.send(phone('好'));
  await f.send(pair);
  await f.send(pair.replaceAll('A→','B→'));
  assert.deepEqual(f.thread('A').messages.map(m=>m.text),['好','好','好','第一条','第二条']);
  assert.equal(f.thread('B').messages.length,2);
  assert.deepEqual(copiedParts([{group:'1',text:'A：一\nB：二'}],[{group:'2',text:'A：一\nB：二'}]),[]);
});

test('no live receipt means no suppression; a temporary tag removal restores without re-notifying', async()=>{
  const f=fixture();
  await f.send(pair.replaceAll('→U','→B'));
  await f.send(pair);
  assert.equal(f.events.length,1);
  await f.send('渲染中',1);
  await f.send('渲染后'+pair,1);
  assert.equal(f.thread('A').messages.length,2);
  assert.equal(f.events.length,1);
});

test('a new device can identify legacy receipts without a local archive, even after a prose edit', async()=>{
  const f=fixture();
  await f.send(pair);
  const rows=await f.rows();
  for(const t of rows)for(const m of t.messages)delete m.storyPhone;
  const b=fixture(structuredClone(f.ctx),rows);
  await b.send('旁白修改'+pair,0);
  assert.deepEqual(b.thread('A').messages.map(m=>m.id),f.thread('A').messages.map(m=>m.id));
  assert.deepEqual([b.events.length,b.errors.length,b.deleted.length],[0,0,0]);
});

test('old photos with only a thread receipt survive edits and manual collection', async()=>{
  const f=fixture();
  const block=phone('[图片]风景照','消息');
  await f.send(block);
  const rows=await f.rows();
  for(const m of rows[0].messages){ delete m.storyPhone; delete m.storyReceipt; }
  const b=fixture(structuredClone(f.ctx),rows);
  await b.send('编辑'+block,0);
  assert.equal(await b.host.restoreLatestPhoneText(),0);
  assert.deepEqual(b.thread('A').messages.map(m=>m.kind),['photo','text']);
  assert.deepEqual([b.events.length,b.deleted.length],[0,0]);
});

test('two device IDs for the same delivery merge once, with read state, regardless of merge direction', async()=>{
  const f=fixture();
  await f.send(phone('好','好'));
  const a=await f.rows(),b=structuredClone(a);
  for(const m of b[0].messages){m.id+='-copy';delete m.storyPhone;}
  b[0].unread=0;
  const merge=(x,y)=>mergePart('chats',x,y).find(t=>t.id==='A');
  const result=merge(a,b);
  assert.deepEqual(result.messages,merge(b,a).messages);
  assert.equal(result.messages.length,2);
  assert.equal(result.unread,0);
  assert.equal(merge([result],a).messages.length,2);
  const manual={id:'other',from:'A',text:'好',kind:'text'};
  const mixed={...a[0],messages:[...a[0].messages,...b[0].messages,manual]};
  assert.equal(prune('chats',[mixed])[0].messages.length,3);
});
