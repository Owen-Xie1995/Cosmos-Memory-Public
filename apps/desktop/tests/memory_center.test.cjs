'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../renderer/memory_center.js'),'utf8');
const moduleURL='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
test('Destructive controls need explicit managed enablement and preserve snapshot counts when unavailable',async()=>{
 const {managementView}=await import(moduleURL),snapshot={nodes:[{galaxy:'A'},{galaxy:'A'},{galaxy:'B'}],links:[{}]};
 assert.equal(managementView(null,snapshot).enabled,false);
 assert.deepEqual(managementView({ok:false,enabled:true},snapshot).counts,{memories:3,projects:2,relations:1});
 assert.equal(managementView({ok:true,status:'READY',management_enabled:true},snapshot).enabled,true);
 const recovery=managementView({ok:true,management:{enabled:true,phase:'RECOVERY_REQUIRED',counts:{memories:9,projects:1,relations:2},backups:[{id:'b1'},null,{path:'/not-a-backup-id'}]}},snapshot);
 assert.equal(recovery.requiresRecovery,true);assert.equal(recovery.backups.length,1);assert.equal(recovery.counts.memories,9);
 assert.equal(managementView({ok:true,management:{enabled:true,phase:'PREPARED'}}).requiresRecovery,true);
 assert.equal(managementView({ok:true,management:{enabled:true,phase:'READY',recovery_required:true}}).requiresRecovery,true);
});
test('Queue display cannot turn UNKNOWN into a retry or invent recent memory IDs',async()=>{
 const {pipelineView}=await import(moduleURL);
 const p=pipelineView({ok:true,pipeline:{phase:'OUTCOME_UNKNOWN',can_retry:true,progress:{processed:1,total:5,imported:1,skipped:0,failed:1},recent_ids:['star-000000000001','../../private.sqlite3','star-000000000001'],engine:'deterministic_local_rules'}});
 assert.equal(p.canRetry,false);assert.deepEqual(p.recentIds,['star-000000000001']);assert.equal(p.phase,'outcome_unknown');assert.equal(p.modelUsed,false);
 const backend=pipelineView({ok:true,pipeline:{state:'paused',counts:{saved:3,skipped:2,failed:1,total:8},items:[{memory_id:'star-000000000002'}],engine:'local_rules_v1'}});
 assert.equal(backend.imported,3);assert.equal(backend.processed,6);assert.deepEqual(backend.recentIds,['star-000000000002']);
});
test('An active cooperative lease is BUSY, not an interrupted transition to recover',async()=>{
 const {managementView}=await import(moduleURL),m=managementView({ok:true,management:{enabled:true,phase:'BUSY',recovery_required:false}}, {nodes:[{galaxy:'A'}],links:[]});
 assert.equal(m.enabled,true);assert.equal(m.phase,'BUSY');assert.equal(m.requiresRecovery,false);assert.equal(m.counts.memories,1);
});
