import test from 'node:test';
import assert from 'node:assert/strict';
import {backupPhotoRows,writeBackup,readBackup} from '../core/backup.js';
import {buildRequest} from '../core/providers.js';
import {freshState} from '../core/state.js';

test('photo backup reads each original separately and restores its bytes', async () => {
 const reads = [];
 const library = {
  backupPhotoIds: async () => ['first','second'],
  getPhoto: async id => {
   reads.push(id);
   const blob = new Blob([id], {type:'image/png'});
   return {id,name:id,blob,type:blob.type,size:blob.size};
  }
 };
 const backup = await readBackup(await writeBackup({library:{photos:backupPhotoRows(library)}}));
 assert.deepEqual(reads,['first','second']);
 assert.deepEqual(await Promise.all(backup.library.photos.map(row=>row.blob.text())),reads);
});
test('an unreadable photo is recovered or reported instead of silently omitted', async () => {
 const library = {backupPhotoIds:async()=>['old'],getPhoto:async()=>({
  id:'old',name:'old',size:3,type:'image/png',
  blob:{size:3,arrayBuffer:async()=>{throw new DOMException('unreadable','NotReadableError');}}
 })};
 await assert.rejects(writeBackup({library:{photos:backupPhotoRows(library)}}),/1\/1.*读取原图/);
 const recover = async () => new Uint8Array([1,2,3]);
 const backup=await readBackup(await writeBackup({library:{photos:backupPhotoRows(library,recover)}}));
 assert.deepEqual([...new Uint8Array(await backup.library.photos[0].blob.arrayBuffer())],[1,2,3]);
});
test('Fish S3 uses the selected model and role ID while S2 retains compatibility routing', () => {
 const connection=freshState().connections.fish;
 for(const model of ['s3-pro','s3-pro-free']){
  const q=buildRequest('fish',connection,{model,voice:'voice-id'},{role:'A',emotion:'强忍着笑',text:'你好。'});
  assert.equal(q.headers.model,model);
  assert.equal(q.body.reference_id,'voice-id');
  assert.match(q.body.text,/^\[强忍着笑\]/);
 }
 const q=buildRequest('fish',connection,{model:'s2.1-pro-free',voice:'voice-id'},{role:'A',text:'你好。'});
 assert.equal(q.body.voice,'voice-id');
 assert.equal(q.body.model,'fish-audio/s2.1-pro-free');
});
