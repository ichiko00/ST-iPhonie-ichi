import test from 'node:test';import assert from 'node:assert/strict';
import {storySnapshot,storyHash,phoneContent,legacyPhoneHash,reconcileStoryRows,validateStoryArchives} from '../core/story-sync.js';
import {attachStoryNotes,recoverStoryNotes} from '../core/story-transfer.js';
import {writeBackup,readBackup} from '../core/backup.js';
import {pathToFileURL} from 'node:url';
const A='<phone>A：旧版消息</phone>',B='<phone>A：新版消息</phone>';
function setup(text=A){let n=0;const ctx={chatId:'chat1',chatMetadata:{},chat:[{name:'A',send_date:'2026-11-05 10:00',mes:text,swipes:[text]}]};const snap=()=>storySnapshot(ctx,{makeId:()=> 'uid'+(++n)});return{ctx,snap};}
const row=(messages=[],members=['A','B'])=>({id:'T',type:'group',name:'同学群',members,messages,unread:0});
const msg=(id,source,at=2)=>({id,from:'A',kind:'text',text:id,at,story:source.story,storyVer:source.ver});
function start(){const f=setup(),view=f.snap(),source=view.sources[0];const rows=[row([{id:'user',from:'me',kind:'text',text:'独立发言',at:1},msg('old',source),{id:'manual',from:'me',kind:'text',text:'我已回复过',at:3}])];return{...f,view,source,result:reconcileStoryRows(rows,[],view)};}
test('hiding a delivered floor cannot write a deletion, replay or notify; deleting still can',async()=>{
 const f=coordinatorFixture(),gone=[];
 f.backend.noteGone=(part,keys)=>gone.push(...keys);
 try{
  await f.timeline.sync({floor:0});
  const first=f.ctx.chat[0],original=structuredClone(f.rows()[0].messages);
  first.is_system=true;
  first.extra.bbs_hidden=true;
  assert.equal(f.timeline.source(0),null);
  await f.timeline.sync({floor:0,allowEmpty:true});
  f.ctx.chat.push({name:'A',mes:'新正文',send_date:'later'});
  await f.timeline.sync({floor:1});
  assert.deepEqual(f.rows()[0].messages,original);
  assert.deepEqual(gone,[]);
  first.is_system=false;
  await f.timeline.sync({floor:0});
  assert.deepEqual(f.rows()[0].messages,original);
  assert.deepEqual(f.notifications,[0]);
  first.is_system=true;
  await f.timeline.sync();
  f.ctx.chat.shift();
  await f.timeline.sync({allowEmpty:true});
  assert.deepEqual(gone,['T/generated1']);
  assert.equal(f.rows()[0].messages.length,0);
 }finally{f.timeline.dispose();}
});
test('portable rows survive hidden floors without a local archive and with stripped identifiers',()=>{
 const f=start(),m=f.ctx.chat[0];
 m.is_system=true;
 delete m.myPhoneFloorId;delete m.extra;
 f.ctx.chat.unshift({name:'System',is_system:true,mes:A},{name:'B',mes:'new'});
 const s=f.snap();
 assert.deepEqual(s.hidden,[{story:f.source.story,index:2}]);
 assert.equal(s.sources.length,1);
 assert.equal(m.myPhoneFloorId,undefined);
 const r=reconcileStoryRows(f.result.rows,[],s);
 assert.deepEqual(r.removed,[]);assert.deepEqual(r.needsDelivery,[]);
 assert.deepEqual(r.rows,f.result.rows);
 // A previous removal is not an instruction to silently restore a hidden archive.
 const removed=reconcileStoryRows(f.result.rows,f.result.archives,{...s,hidden:[]});
 const stored=reconcileStoryRows(removed.rows,removed.archives,s);
 assert.deepEqual(stored.rows,removed.rows);
});
test('hiding a group event preserves membership during another floor change',()=>{
 const f=start(),doc=f.result.archives[0];
 doc.versions[f.source.ver].groups=[{root:'T',before:['A','B'],after:['A','B','C'],added:['C'],removed:[],messageIds:['join']}];
 f.result.rows[0].members.push('C');
 f.result.rows[0].messages.push({...msg('join',f.source),kind:'system'});
 f.ctx.chat[0].is_system=true;
 f.ctx.chat.push({name:'A',mes:B,send_date:'later'});
 const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap());
 assert.deepEqual(r.rows,f.result.rows);
 assert.deepEqual(r.needsDelivery,[f.snap().sources[0].story]);
 f.ctx.chat.shift();
 const deleted=reconcileStoryRows(r.rows,r.archives,f.snap());
 assert.deepEqual(deleted.rows[0].members,['A','B']);
 assert.ok(!deleted.rows[0].messages.some(m=>m.id==='join'));
});
test('stable floor ID survives insertion and deletion of earlier floors',()=>{const f=setup();f.ctx.chat.unshift({name:'B',send_date:'earlier',mes:'较早楼层'});const a=f.snap(),key=a.sources[1].story;f.ctx.chat.shift();assert.equal(f.snap().sources[0].story,key)});
test('switching swipes keeps floor ID while changing version',()=>{const f=setup(),a=f.snap();f.ctx.chat[0].swipes.push(B);f.ctx.chat[0].mes=B;const b=f.snap();assert.equal(a.sources[0].story,b.sources[0].story);assert.notEqual(a.sources[0].ver,b.sources[0].ver)});
test('metadata recovers floor identity if a swipe replaces message extra',()=>{const f=setup(),a=f.snap();delete f.ctx.chat[0].myPhoneFloorId;delete f.ctx.chat[0].extra;assert.equal(f.snap().sources[0].story,a.sources[0].story)});
test('a new same-text floor with a different timestamp gets a new identity',()=>{const f=setup(),a=f.snap();f.ctx.chat=[{name:'A',send_date:'different date',mes:A}];assert.notEqual(f.snap().sources[0].story,a.sources[0].story)});
test('cloned metadata under another tavern chat is not linked to original chat',()=>{const f=setup(),a=f.snap();f.ctx.chatId='branch';assert.notEqual(f.snap().chatUid,a.chatUid)});
test('deletion removes source messages even when user replied later, preserving manual replies',()=>{const f=start();f.ctx.chat=[];const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap(),{allowEmpty:true});assert.deepEqual(r.rows[0].messages.map(m=>m.id),['user','manual']);assert.equal(r.archives[0].versions[f.source.ver].messages[0].message.id,'old')});
test('temporary empty chat without delete event does not erase phone messages',()=>{const f=start();f.ctx.chat=[];const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap());assert.equal(r.rows[0].messages.length,3);assert.match(r.warnings[0],/暂未加载/)});
test('reroll removes only prior version and asks for delivery of unseen new version',()=>{const f=start();f.ctx.chat[0].mes=B;const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap());assert.deepEqual(r.rows[0].messages.map(m=>m.id),['user','manual']);assert.deepEqual(r.needsDelivery,[f.source.story])});
test('switching back restores old text and media with fresh IDs while preserving standalone conversation',()=>{const f=start();f.result.rows[0].messages[1].photoId='photo-kept';f.ctx.chat[0].mes=B;let r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap());const next=f.snap().sources[0];r.rows[0].messages.push(msg('new',next,4));r=reconcileStoryRows(r.rows,r.archives,f.snap());f.ctx.chat[0].mes=A;r=reconcileStoryRows(r.rows,r.archives,f.snap());assert.deepEqual(r.rows[0].messages.map(m=>m.text),['独立发言','old','我已回复过']);assert.notEqual(r.rows[0].messages[1].id,'old');assert.equal(r.rows[0].messages[1].photoId,'photo-kept');assert.equal(r.needsDelivery.length,0)});
test('source edit that removes the phone block removes old phone messages without creating replacements',()=>{const f=start();f.ctx.chat[0].mes='这一版没有手机内容';const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap());assert.deepEqual(r.rows[0].messages.map(m=>m.id),['user','manual']);assert.equal(r.needsDelivery.length,0)});
test('repeated sync does not duplicate source messages or reorder manual messages',()=>{const f=start();const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap());assert.deepEqual(r.rows[0].messages,f.result.rows[0].messages);assert.equal(r.changed.length,0)});
test('an image and its messages move ahead of the replies to their original floor',()=>{
 const f=setup(),source=f.snap().sources[0],at=source.orderAt;
 const before={id:'before',from:'me',kind:'text',at:at-5};
 const reply={id:'reply',from:'me',kind:'text',at:at+500};
 const photo={...msg('photo',source,at+1000),kind:'photo',photoId:'original-image'};
 const text=msg('text',source,at+1001);
 const first=reconcileStoryRows([row([before,reply,photo,text])],[],f.snap());
 assert.deepEqual(first.rows[0].messages.map(m=>m.id),['before','photo','text','reply']);
 assert.equal(first.rows[0].messages[1].photoId,'original-image');
 assert.equal(first.rows[0].messages[1].at,at);
 assert.equal(first.rows[0].messages[2].at,at+1);
 assert.deepEqual(first.removed,[]);
 const again=reconcileStoryRows(first.rows,first.archives,f.snap());
 assert.equal(again.changed.length,0);
});
test('an old floor edited outside its phone block retains the same delivered messages',()=>{
 const f=start(), previous=f.result.rows[0].messages[1], chat=f.ctx.chat;
 previous.photoId='already-drawn';
 previous.kind='photo';
 // Existing archives stored the legacy hash before phoneVer was added.
 delete f.result.archives[0].source.variants[0].phoneVer;
 chat[0].mes='改过的正文。'+A;
 chat.push({name:'A',send_date:'later',mes:'下一轮没有手机消息'});
 const snap=f.snap(), refs=snap.sources;
 const r=reconcileStoryRows(f.result.rows,f.result.archives,snap);
 assert.deepEqual(r.needsDelivery,[]);
 assert.deepEqual(r.removed,[]);
 assert.deepEqual(r.rows[0].messages[1],{...previous,storyVer:refs[0].ver});
 assert.doesNotThrow(()=>validateStoryArchives(r.archives));
 chat[0].mes=A;
 const back=reconcileStoryRows(r.rows,r.archives,f.snap());
 assert.deepEqual(back.rows[0].messages[1],previous);
 assert.deepEqual(back.needsDelivery,[]);
});
test('uniquely provable legacy source is migrated without deleting or duplicating messages',()=>{const f=setup(),v=f.snap();const legacy={id:'L',from:'A',kind:'text',text:'旧版消息',at:1,story:'chat1|0',storyVer:legacyPhoneHash(phoneContent(A))};const r=reconcileStoryRows([row([legacy])],[],v);assert.equal(r.rows[0].messages[0].story,v.sources[0].story);assert.equal(r.needsDelivery.length,0)});
test('ambiguous legacy phone content is left unchanged instead of guessed',()=>{const f=setup();f.ctx.chat.push({name:'A',send_date:'later',mes:A});const legacy={id:'L',from:'A',kind:'text',text:'old',at:1,story:'chat1|0',storyVer:legacyPhoneHash(phoneContent(A))};const r=reconcileStoryRows([row([legacy])],[],f.snap());assert.equal(r.rows[0].messages[0].story,'chat1|0')});
test('other tavern chat sources are never deleted',()=>{const f=start();f.result.rows[0].messages.push({id:'other',from:'B',kind:'text',text:'别的正文',story:'mp2:other/floor',storyVer:'x'});f.ctx.chat=[];const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap(),{allowEmpty:true});assert.ok(r.rows[0].messages.some(m=>m.id==='other'))});
test('story group membership and its system notice roll back on delete',()=>{const f=start(),doc=f.result.archives[0];doc.versions[f.source.ver].groups=[{root:'T',space:'',save:'',before:['A','B'],after:['A','B','C'],added:['C'],removed:[],messageIds:['join']}];f.result.rows[0].members.push('C');f.result.rows[0].messages.push({...msg('join',f.source,4),kind:'system',text:'C加入群聊'});f.ctx.chat=[];const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap(),{allowEmpty:true});assert.deepEqual(r.rows[0].members,['A','B']);assert.ok(!r.rows[0].messages.some(m=>m.id==='join'))});
test('manual group changes are preserved rather than forcibly overwritten by rollback',()=>{const f=start(),doc=f.result.archives[0];doc.versions[f.source.ver].groups=[{root:'T',space:'',save:'',before:['A','B'],after:['A','B','C'],added:['C'],removed:[],messageIds:[]}];f.result.rows[0].members=['A','B','C','手动加的人'];f.ctx.chat=[];const r=reconcileStoryRows(f.result.rows,f.result.archives,f.snap(),{allowEmpty:true});assert.ok(r.rows[0].members.includes('手动加的人'));assert.match(r.warnings[0],/独立修改/)});
test('portable archive notes split large versions and validate chunk completeness',()=>{const f=start();f.result.archives[0].versions[f.source.ver].messages[0].message.text='长'.repeat(700000);const library=attachStoryNotes({},f.result.archives);assert.equal(library.notes.length,2);assert.equal(recoverStoryNotes(library)[0].versions[f.source.ver].messages[0].message.text.length,700000);library.notes.pop();assert.throws(()=>recoverStoryNotes(library),/缺失/)});
test('archive source mismatch rejects import before any writes',()=>{const f=start();f.result.archives[0].versions[f.source.ver].messages[0].message.story='wrong';assert.throws(()=>validateStoryArchives(f.result.archives),/不匹配/)});
test('actual original iPhonie can read and rewrite backup with stable source fields and archive notes',async()=>{const f=start(),library=attachStoryNotes({},f.result.archives);const backup=await writeBackup({chats:f.result.rows,library});const base=(process.env.IPHONIE_UPSTREAM_DIR||(process.env.APPDATA+'/com.tauritavern.client/data/extensions/third-party/ST-iPhonie'))+'/';const old=await import(pathToFileURL(base+'core/backup.js').href);const loaded=await old.readBackup(backup);assert.equal(loaded.chats[0].messages[1].story,f.source.story);const next=await old.writeBackup({chats:loaded.chats,library:loaded.library});const returned=await readBackup(next);assert.deepEqual(returned.storyArchives,f.result.archives);assert.equal(returned.chats[0].messages[1].story,f.source.story)});
import {createStorySync} from '../host-story-sync.js';
function coordinatorFixture(){const f=setup();let rows=[row([])],archives=[],calls=0;const listeners=new Set(),notifications=[];
 const backend={chats:{exportThreads:async()=>structuredClone(rows),get:async id=>structuredClone(rows.find(r=>r.id===id)),syncStory:async(s,o)=>{const r=reconcileStoryRows(rows,archives,s,o);rows=r.rows;archives=r.archives;return{changed:r.changed.map(t=>t.id),removed:r.removed,needsDelivery:r.needsDelivery,warnings:r.warnings}},markStoryDelivered:async src=>{const d=archives.find(a=>a.story===src.story);d.versions[src.ver].delivered=true;}},emit:(type,data)=>{for(const fn of listeners)fn({type,...data})},subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)}};
 const timeline=createStorySync({context:()=>f.ctx,backend,deliver:async(index,{source})=>{calls++;notifications.push(index);rows[0].messages.push(msg('generated'+calls,source,10+calls));return 1;}});
 return{...f,timeline,backend,rows:()=>rows,archives:()=>archives,calls:()=>calls,notifications};}
test('host coordinator delivers a new version once and restores old version without a model request',async()=>{const f=coordinatorFixture();try{await f.timeline.sync({floor:0});await f.timeline.sync({floor:0});assert.equal(f.calls(),1);f.ctx.chat[0].mes=B;await f.timeline.sync({floor:0});assert.equal(f.calls(),2);f.ctx.chat[0].mes=A;await f.timeline.sync();assert.equal(f.calls(),2);assert.equal(f.rows()[0].messages[0].text,'generated1');assert.notEqual(f.rows()[0].messages[0].id,'generated1');}finally{f.timeline.dispose()}});
test('older phone blocks are not delivered alongside a newer floor or on chat load',async()=>{
 const f=coordinatorFixture();
 try{
  assert.equal((await f.timeline.sync()).delivered,0);
  f.ctx.chat.push({name:'A',send_date:'later',mes:'新正文'});
  assert.equal((await f.timeline.sync({floor:1})).delivered,0);
  assert.equal((await f.timeline.sync({floor:0})).delivered,0);
  assert.deepEqual(f.notifications,[]);
  assert.equal(f.rows()[0].messages.length,0);
  f.ctx.chat.push({name:'A',send_date:'more recent',mes:B});
  const latest=await f.timeline.sync({floor:2});
  assert.equal(latest.delivered,1);
  assert.deepEqual(f.notifications,[2]);
  assert.equal(f.rows()[0].messages.length,1);
 }finally{f.timeline.dispose();}
});
test('coordinator delete event removes derived messages while keeping independent phone text',async()=>{const f=coordinatorFixture();try{await f.timeline.sync({floor:0});f.rows()[0].messages.push({id:'standalone',kind:'text',from:'me',text:'保留',at:20});f.ctx.chat=[];await f.timeline.sync({allowEmpty:true});assert.deepEqual(f.rows()[0].messages.map(m=>m.id),['standalone']);}finally{f.timeline.dispose()}});
test('debounced phone refresh does not override an explicit delete-all sync flag',async()=>{const f=coordinatorFixture();try{await f.timeline.sync({floor:0});f.ctx.chat=[];f.timeline.schedule({allowEmpty:true});f.backend.emit('chat',{threadId:'T'});await new Promise(r=>setTimeout(r,250));assert.equal(f.rows()[0].messages.length,0);}finally{f.timeline.dispose()}});
import {hydrateStoryMetadata} from '../core/story-sync.js';
test('archive sidecar reconnects floor IDs after a backup roundtrip without tavern message metadata',()=>{const f=start();const fresh={chatId:'chat1',chatMetadata:{},chat:[{name:'A',send_date:'2026-11-05 10:00',mes:A,swipes:[A]}]};assert.equal(hydrateStoryMetadata(fresh,f.result.archives),true);assert.equal(storySnapshot(fresh).sources[0].story,f.source.story)});
test('archive hydration never assumes that a different chat is the original',()=>{const f=start(),ctx={chatId:'unrelated',chat:[{name:'A',mes:A}]};assert.equal(hydrateStoryMetadata(ctx,f.result.archives),false)});
import {createStoryFinalizer} from '../core/story-finalizer.js';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('generation ending without a new reply does not activate stored phone blocks',async()=>{
 const ctx={chatId:'finished',chat:[{mes:A}]},calls=[];
 const finalizer=createStoryFinalizer({context:()=>ctx,delay:5,settled:async i=>calls.push(i)});
 try{
  finalizer.started();
  finalizer.ended();
  await pause(22);
  assert.deepEqual(calls,[]);
  finalizer.started();
  ctx.chat.push({mes:B});
  finalizer.ended();
  await pause(25);
  assert.deepEqual(calls,[1]);
 }finally{finalizer.dispose();}
});
test('streaming early received waits for final phone block without requiring edit',async()=>{const ctx={chatId:'stream',chat:[{mes:'正文尚未写完'}]};let generating=true;const calls=[];const f=createStoryFinalizer({context:()=>ctx,streaming:()=>generating,delay:5,settled:async i=>calls.push(ctx.chat[i].mes)});try{f.schedule(0);await pause(18);assert.equal(calls.length,0);ctx.chat[0].mes+='\n<phone>望盼：我猜缺德。</phone>';generating=false;f.schedule();await pause(35);assert.equal(calls.length,1);assert.match(calls[0],/望盼/);f.schedule(0);await pause(25);assert.equal(calls.length,1);}finally{f.dispose()}});
test('render after received catches late final text and cancels pending work on chat switch',async()=>{const ctx={chatId:'one',chat:[{mes:'未完成'}]};const calls=[];const f=createStoryFinalizer({context:()=>ctx,delay:5,settled:async i=>calls.push(ctx.chat[i].mes)});try{f.schedule(0);await pause(6);ctx.chat[0].mes='<phone>望盼：消息</phone>';f.schedule(0);await pause(30);assert.deepEqual(calls,['<phone>望盼：消息</phone>']);ctx.chat[0].mes='另一次生成';f.schedule(0);ctx.chatId='two';await pause(25);assert.equal(calls.length,1);}finally{f.dispose()}});
test('received and ended events do not run the same in-flight completion twice',async()=>{const ctx={chatId:'one',chat:[{mes:'正文'}]};let calls=0;let release;const gate=new Promise(r=>release=r);const f=createStoryFinalizer({context:()=>ctx,delay:5,settled:async()=>{calls++;await gate;}});try{f.schedule(0);await pause(25);f.schedule();await pause(25);assert.equal(calls,1);release();await pause(5);f.schedule();await pause(25);assert.equal(calls,1);}finally{release();f.dispose()}});
test('coordinator defers all reconciliation during streaming',async()=>{const f=setup();let writes=0;const timeline=createStorySync({context:()=>f.ctx,busy:()=>true,backend:{chats:{exportThreads:async()=>{writes++;return[]}},subscribe:()=>()=>{}},deliver:async()=>{writes++;return 1}});try{assert.equal((await timeline.sync()).deferred,true);assert.equal(writes,0);}finally{timeline.dispose()}});
