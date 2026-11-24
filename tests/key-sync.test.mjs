import test from 'node:test';
import assert from 'node:assert/strict';
import {KeyStore,normalizeKeySync} from '../core/keys.js';
import {TTSBackend} from '../core/backend.js';
import {freshState} from '../core/state.js';
const storage=()=>{const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};};
async function device(remote){const local=storage();let synced;const store=new KeyStore('account',{indexedDB:null,storage:()=>local,onChange:s=>synced=structuredClone(s)});await store.open();if(remote)store.sync(remote);return {store,local,snapshot:()=>synced};}
test('TT settings round-trip restores voice, multi-key and per-preset model credentials on a new device',async()=>{
 const pc=await device();pc.store.save('fish','fish-one\nfish-two');pc.store.save('llm','default\ttext-one\nsecond\ttext-two');pc.store.save('nai','default\timage-key');pc.store.save('custom','default\tcustom-key');
 const phone=await device(JSON.parse(JSON.stringify(pc.snapshot())));assert.deepEqual(phone.store.load(),pc.store.load());await pc.store.flush();await phone.store.flush();
});
test('newer local changes win over an older TT archive, while newer TT changes restore',async()=>{
 const f=await device();f.store.save('fish','local',{updatedAt:200});f.store.sync({version:1,entries:{fish:{key:'old',updatedAt:100}}});assert.equal(f.store.load().get('fish'),'local');f.store.sync({version:1,entries:{fish:{key:'remote',updatedAt:300}}});assert.equal(f.store.load().get('fish'),'remote');await f.store.flush();
});
test('deleting a key carries a receipt to prevent restoration from stale local data',async()=>{
 const pc=await device();pc.store.save('fish','old-key',{updatedAt:100});const phone=await device(pc.snapshot());pc.store.save('fish','',{updatedAt:200});phone.store.sync(pc.snapshot());assert.equal(phone.store.load().has('fish'),false);assert.equal(phone.snapshot().entries.fish.key,'');await pc.store.flush();await phone.store.flush();
});
test('legacy local keys migrate once when TT has no synchronized copy',async()=>{
 const local=storage();local.setItem('myphone.keys.v1:account:fish','legacy-key');let snapshot;const store=new KeyStore('account',{indexedDB:null,storage:()=>local,onChange:s=>snapshot=s});await store.open();store.sync(null);assert.equal(snapshot.entries.fish.key,'legacy-key');assert.ok(snapshot.entries.fish.updatedAt>0);await store.flush();
});
test('malformed remote rows cannot erase valid local keys',()=>{
 assert.deepEqual(normalizeKeySync({version:1,entries:{fish:{updatedAt:123},arbitrary:{key:'x',updatedAt:1}}}).entries,{});
});
test('TT persistence contains keys, while public settings and ordinary backups exclude them',()=>{
 let persisted;const raw={...freshState(),keySync:{version:1,entries:{fish:{key:'dummy-secret',updatedAt:10}}}};
 const b=new TTSBackend({settings:raw,indexedDB:null,persist:s=>persisted=s});
 assert.equal(b.getState().keySync,undefined);assert.equal(JSON.stringify(b.getSnapshot()).includes('dummy-secret'),false);
 b.save(b.getState());assert.equal(persisted.keySync.entries.fish.key,'dummy-secret');assert.equal(b.getState().keySync,undefined);
 b.persistKeySync({version:1,entries:{fish:{key:'new-secret',updatedAt:20}}});assert.equal(persisted.keySync.entries.fish.key,'new-secret');assert.equal(JSON.stringify(b.getState()).includes('new-secret'),false);
});

test('backend initialization restores runtime credentials before any model request',async()=>{
 const phone=await device();let mirror;
 const keySync={version:1,entries:{fish:{key:'voice-key',updatedAt:10},llm:{key:'default\ttext-key',updatedAt:10},nai:{key:'default\timage-key',updatedAt:10},embed:{key:'embed-key',updatedAt:10}}};
 const configured=new Map();const fake={assertOpen(){},keyStore:phone.store,credentialSync:keySync,providers:{setKey:(e,k)=>configured.set(e,k)},imageKeys:{nai:new Map(),gpt:new Map()},textKeys:new Map(),songKeys:{},activateImageKeys(){},library:{getPhone:async()=>({volume:1})},player:{setVolume(){}},loadReferences:async()=>{},loadVibes:async()=>{},resumeSongs:async()=>{},notify:message=>assert.fail(message)};
 await TTSBackend.prototype.initialize.call(fake);assert.equal(configured.get('fish'),'voice-key');assert.equal(fake.textKeys.get('default'),'text-key');assert.equal(fake.imageKeys.nai.get('default'),'image-key');assert.equal(fake.embedKey,'embed-key');await phone.store.flush();
});
