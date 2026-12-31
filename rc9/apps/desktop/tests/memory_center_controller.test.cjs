'use strict';
// Exercise the real SQLite manager, original Core and independently spawned
// desktop Reader against new synthetic stores. No installed app/store is used.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {createBridge}=require('../bridge.cjs');
const {createMemoryCenterController}=require('../memory_center_controller.cjs');
const ROOT=path.resolve(__dirname,'../../..');
const PY=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12';
const CORE=path.join(ROOT,'cosmos-memory/scripts/cosmos.py');
const MANAGER=path.join(ROOT,'cosmos-memory/adapters/memory_store_manager.py');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');

function fixture({managed=true}={}){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-memory-center-')));
 const store=path.join(root,'store'),stateDirectory=path.join(root,'state'),sources=path.join(root,'sources');
 for(const p of [store,stateDirectory,sources])fs.mkdirSync(p,{mode:0o700});
 const database=path.join(store,'memory.sqlite3'),index=path.join(store,'unbuilt-index.sqlite3');
 function core(...args){const r=spawnSync(PY,['-I','-S','-B',CORE,'--db',database,...args],{encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr||r.stdout);return r.stdout;}
 core('init');fs.chmodSync(database,0o600);
 function add(title,content){const text=core('add','--galaxy','Synthetic project','--kind','decision','--title',title,'--content',content,'--source','synthetic://memory-center/'+encodeURIComponent(title),'--privacy','public','--tags','topic:版本發布');return text.match(/star-[a-f0-9]{12}/)[0];}
 const ids=[add('r1','決策：舊版使用藍色信標。'),add('r2','決策：新版改用琥珀色信標。')];
 for(const id of ids)core('approve','--id',id);
 core('relate','--from',ids[1],'--to',ids[0],'--relation','supersedes');
 function manager(command,payload={}){const r=spawnSync(PY,['-I','-S','-B',MANAGER,command],{input:JSON.stringify({database,...payload}),encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr||r.stdout);return JSON.parse(r.stdout);}
 if(managed)manager('enable',{synthetic:true});
 const binding=path.join(root,'binding.json');fs.writeFileSync(binding,JSON.stringify({format:'cosmos-daily-binding-v1',database,galaxy:'cosmos-memory-project',index,python:PY}),{mode:0o600});
 const beforeBinding=process.env.COSMOS_MEMORY_BINDING;process.env.COSMOS_MEMORY_BINDING=binding;
 const bridge=createBridge({root:store,database,python:PY,worker:path.join(ROOT,'cosmos-memory/adapters/local_memory.py'),cwd:root});
 if(beforeBinding===undefined)delete process.env.COSMOS_MEMORY_BINDING;else process.env.COSMOS_MEMORY_BINDING=beforeBinding;
 let picked=[],importerFailure=false,notifications=0;const events=[],centers=[];
 const importer={async quiesce(){events.push('quiesce');return{ok:true};},async clearForReset(generation){events.push('clear:'+generation);return importerFailure?{ok:false,code:'SYNTHETIC_IMPORT_CACHE_BLOCKED'}:{ok:true};}};
 function create({bridge:chosenBridge=bridge,activeImporter=importer,getSnapshotId=()=>'snapshot-a'}={}){const c=createMemoryCenterController({getSnapshotId,database,index,python:PY,worker:MANAGER,bridge:chosenBridge,stateDirectory,getImporter:()=>activeImporter,dialog:{async showOpenDialog(){return{canceled:!picked.length,filePaths:picked};}},getWindow:()=>null,setMaintenance:value=>events.push('maintenance:'+value),onChange:()=>notifications++});centers.push(c);return c;}
 async function close(){for(const c of centers)await c.shutdown();await bridge.shutdown();fs.rmSync(root,{recursive:true,force:true});}
 return{root,store,sources,stateDirectory,database,index,binding,bridge,ids,core,add,manager,create,events,close,setPicked:p=>picked=p,setImporterFailure:v=>importerFailure=v,notifications:()=>notifications};
}
async function confirm(center,action,extra={}){const p=await center.preview({action,...extra});assert.equal(p.ok,true,p.code);const r=await center.commit({...(action==='rebuild'?{project:extra.project,snapshot_id:extra.snapshot_id}:{}),previewId:p.previewId,confirmation:action==='restore'?'RESTORE':action==='recover'?'RECOVER':'RESET'});return r;}
async function idle(center,bridge){for(let i=0;i<400;i++){const s=center.pipelineStatus().pipeline;if(!['running'].includes(s.phase)&&!s.counts.in_progress&&!bridge.isBusy())return s;await new Promise(r=>setTimeout(r,20));}assert.fail('Synthetic pipeline did not become idle');}

test('Actual manager reset and restore preserve stable binding/inode, IDs, versions, supersedes and archive derived index',async()=>{
 const x=fixture();try{const c=x.create();await c.initialize();const original=await x.bridge.refresh();assert.equal(original.ok,true,original.code);const binding=fs.readFileSync(x.binding),inode=fs.statSync(x.database).ino;
  let status=await c.status();assert.deepEqual(status.management.counts,{memories:2,projects:1,relations:1,audit:5});assert.equal(c.generation(),'1');
  fs.writeFileSync(x.index,'synthetic stale derived index');const skillIndex=path.join(x.store,'unbuilt-sidecar.sqlite3');fs.writeFileSync(skillIndex,'synthetic stale Skill sidecar');
  const reset=await confirm(c,'reset');assert.equal(reset.ok,true,reset.code);assert.equal(reset.code,'STORE_RESET');assert.equal(reset.state.nodes.length,0);assert.equal(reset.generation,2);assert.equal(c.generation(),'2');assert.equal(c.isBlocked(),false);
  assert.equal(fs.existsSync(x.index),false);assert.equal(fs.existsSync(skillIndex),false);assert.ok(fs.readdirSync(path.join(x.store,'.cosmos-management/derived-state')).length);assert.equal(fs.statSync(x.database).ino,inode);assert.deepEqual(fs.readFileSync(x.binding),binding);
  assert.ok(x.events.indexOf('quiesce')<x.events.indexOf('clear:2'));assert.equal(c.pipelineStatus().pipeline.generation,'2');
  const restored=await confirm(c,'restore',{backupId:reset.backup_id});assert.equal(restored.ok,true,restored.code);assert.equal(restored.code,'STORE_RESTORED');assert.deepEqual(restored.state.nodes.map(n=>n.id).sort(),x.ids.slice().sort());
  const link=restored.state.links.find(l=>l.relation==='supersedes');assert.equal(link.from_id,x.ids[1]);assert.equal(link.to_id,x.ids[0]);
  for(const n of original.state.nodes)assert.equal(restored.state.nodes.find(r=>r.id===n.id).row_version,n.row_version);
  assert.equal(link.link_version,original.state.links.find(l=>l.relation==='supersedes').link_version);
  assert.equal(fs.statSync(x.database).ino,inode);assert.deepEqual(fs.readFileSync(x.binding),binding);assert.equal(c.isBlocked(),false);assert.ok(Object.values(restored.permissions).every(v=>v===false));
 }finally{await x.close();}
});

test('Native-picked rebuild token crosses reset then actual Core imports source-preserving classified Drafts with new IDs',async()=>{
 const x=fixture();try{const file=path.join(x.sources,'new-universe.md');fs.writeFileSync(file,'決策：記憶介面採用 WebGL 版本。\n\n下一步：核對研究來源與引用。');x.setPicked([file]);const c=x.create();await c.initialize();
  const picked=await c.pick({kind:'files',snapshot_id:'snapshot-a',project:'Rebuilt synthetic project'});assert.equal(picked.ok,true,picked.code);assert.equal(picked.source_preview.records_count,2);assert.equal(picked.source_preview.model_used,false);
  const r=await confirm(c,'rebuild',{project:'Rebuilt synthetic project',snapshot_id:'snapshot-a',approved:true,sourceToken:picked.source_preview.token,automatic:false});assert.equal(r.ok,true,r.code);assert.equal(r.code,'STORE_RESET_REBUILD_STARTED');const s=await idle(c,x.bridge);assert.equal(s.counts.saved,2);assert.equal(s.phase,'completed');
  const read=await x.bridge.refresh();assert.equal(read.ok,true,read.code);assert.equal(read.state.nodes.length,2);assert.ok(read.state.nodes.every(n=>!x.ids.includes(n.id)&&n.galaxy==='Rebuilt synthetic project'&&n.status==='draft'));
  assert.deepEqual(read.state.nodes.map(n=>n.kind).sort(),['decision','task']);assert.ok(read.state.nodes.every(n=>n.source.includes('#sha256=')&&n.source.includes('offset=utf16')));assert.equal(read.state.links.length,0);
  assert.ok(read.state.nodes.every(n=>JSON.parse(n.tags).includes('classification:local-rule-v1')));assert.ok(x.notifications()>=2);assert.equal(c.generation(),'2');assert.equal(c.isBlocked(),false);
 }finally{await x.close();}
});

test('Changed sources, wrong confirmations and unexpected action fields stop before actual reset or import',async()=>{
 const x=fixture();try{const file=path.join(x.sources,'selected.md');fs.writeFileSync(file,'決策：保留原始來源。');x.setPicked([file]);const c=x.create();await c.initialize();const before=hash(fs.readFileSync(x.database));
  assert.equal((await c.preview({action:'reset',backupId:'unexpected'})).code,'INVALID_MANAGEMENT_REQUEST');
  const picked=await c.pick({kind:'files',snapshot_id:'snapshot-a',project:'Synthetic'}),p=await c.preview({action:'rebuild',project:'Synthetic',snapshot_id:'snapshot-a',approved:true,sourceToken:picked.source_preview.token});assert.equal(p.ok,true,p.code);fs.appendFileSync(file,'\n來源在批准前已變更。');
  assert.equal((await c.commit({project:'Synthetic',snapshot_id:'snapshot-a',previewId:p.previewId,confirmation:'RESET'})).code,'PIPELINE_SOURCE_CHANGED');assert.equal(hash(fs.readFileSync(x.database)),before);assert.equal(c.generation(),'1');assert.equal(c.isBlocked(),false);
  const p2=await c.preview({action:'reset'});assert.equal((await c.commit({previewId:p2.previewId,confirmation:'APPROVE'})).code,'MANAGEMENT_CONFIRMATION_REQUIRED');assert.equal((await c.commit({previewId:p2.previewId,confirmation:'RESET'})).code,'MANAGEMENT_PREVIEW_EXPIRED');assert.equal(hash(fs.readFileSync(x.database)),before);
  assert.equal((await c.start({token:'anything',automatic:'true'})).code,'INVALID_PIPELINE_REQUEST');
 }finally{await x.close();}
});

test('Derived-cache failure after committed reset blocks all writes, persists across restart and requires explicit no-replay reconciliation',async()=>{
 const x=fixture();try{let c=x.create();await c.initialize();x.setImporterFailure(true);const r=await confirm(c,'reset');assert.equal(r.ok,false);assert.equal(r.code,'SYNTHETIC_IMPORT_CACHE_BLOCKED');assert.equal(r.store_transition_completed,true);assert.equal(r.backup_preserved,true);assert.equal(c.isBlocked(),true);
  assert.equal((await c.status()).management.requires_recovery,true);assert.equal((await c.preview({action:'reset'})).code,'STORE_RECOVERY_REQUIRED');assert.equal((await c.control({action:'resume'})).ok,false);
  const dbHash=hash(fs.readFileSync(x.database));const stateBefore=x.manager('status');assert.equal(stateBefore.generation,2);assert.equal(stateBefore.counts.memories,0);
  await c.shutdown();x.setImporterFailure(false);c=x.create();await c.initialize();assert.equal(c.isBlocked(),true);assert.equal((await c.status()).management.derived_state_pending,true);
  const recovered=await confirm(c,'recover');assert.equal(recovered.ok,true,recovered.code);assert.equal(recovered.code,'STORE_DERIVED_STATE_RECONCILED');assert.equal(recovered.operation_replayed,false);assert.equal(c.isBlocked(),false);assert.equal(hash(fs.readFileSync(x.database)),dbHash);assert.equal(x.manager('status').generation,2);assert.equal(x.manager('status').backups.length,1);assert.equal(fs.existsSync(path.join(x.stateDirectory,'memory-center-transition-v1.json')),false);
 }finally{await x.close();}
});

test('Source DB change between preview and confirmation keeps original rows and explicit recovery does not clear unchanged-generation queues',async()=>{
 const x=fixture();try{const c=x.create();await c.initialize();const p=await c.preview({action:'reset'});x.add('newer','決策：預覽後另有一筆真實寫入。');
  const r=await c.commit({previewId:p.previewId,confirmation:'RESET'});assert.equal(r.code,'STORE_CHANGED_REVIEW_AGAIN');assert.equal(c.isBlocked(),true);assert.equal(x.manager('status').counts.memories,3);const before=hash(fs.readFileSync(x.database)),events=x.events.length;
  const recovered=await confirm(c,'recover');assert.equal(recovered.ok,true,recovered.code);assert.equal(recovered.operation_replayed,false);assert.equal(hash(fs.readFileSync(x.database)),before);assert.equal(x.manager('status').generation,1);assert.equal(x.manager('status').backups.length,0);assert.equal(x.events.slice(events).some(e=>e.startsWith('clear:')),false);assert.equal(c.isBlocked(),false);
 }finally{await x.close();}
});

test('Real interrupted manager transaction is resolved only through explicit recovery without rebuilding original rows',async()=>{
 const x=fixture();try{const p=x.manager('preview',{action:'reset'});const code='import sys,json,os;sys.path.insert(0,sys.argv[1]);import memory_store_manager as m\ndef stop(point):\n if point=="before_activation":os._exit(79)\nm.commit(json.loads(sys.argv[2]),fault=stop)\n';
  const child=spawnSync(PY,['-I','-S','-B','-c',code,path.dirname(MANAGER),JSON.stringify({database:x.database,previewId:p.previewId,confirmed:true})],{timeout:10000});assert.equal(child.status,79,child.stderr.toString());
  const c=x.create();await c.initialize();assert.equal(c.isBlocked(),true);const s=await c.status();assert.equal(s.management.requires_recovery,true);const r=await confirm(c,'recover');assert.equal(r.ok,true,r.code);assert.equal(r.code,'ABORTED_RETAINED_ORIGINAL');assert.deepEqual(r.state.nodes.map(n=>n.id).sort(),x.ids.slice().sort());assert.equal(x.manager('status').generation,1);assert.equal(c.isBlocked(),false);
 }finally{await x.close();}
});

test('Unmanaged stores preserve legacy pipeline access but cannot reset; malformed transition records cannot be silently deleted',async()=>{
 const x=fixture({managed:false});try{const c=x.create();const status=await c.initialize();assert.equal(status.code,'STORE_MANAGEMENT_NOT_ENABLED');assert.equal(c.generation(),'legacy');assert.equal(c.isBlocked(),false);assert.equal((await c.preview({action:'reset'})).code,'STORE_MANAGEMENT_NOT_ENABLED');
  x.manager('enable',{synthetic:true});await c.shutdown();fs.writeFileSync(path.join(x.stateDirectory,'memory-center-transition-v1.json'),'not a valid transition',{mode:0o600});const next=x.create();await next.initialize();assert.equal(next.isBlocked(),true);const before=hash(fs.readFileSync(x.database));assert.equal((await next.preview({action:'recover'})).code,'MANAGEMENT_TRANSITION_RECORD_REVIEW_REQUIRED');assert.equal(hash(fs.readFileSync(x.database)),before);assert.equal(fs.readFileSync(path.join(x.stateDirectory,'memory-center-transition-v1.json'),'utf8'),'not a valid transition');
 }finally{await x.close();}
});

test('Fixed management paths reject active DB as derived index before any data transition',()=>{
 assert.throws(()=>createMemoryCenterController({database:'/synthetic/memory.sqlite3',index:'/synthetic/memory.sqlite3',python:'/fixed/python',worker:'/fixed/worker',stateDirectory:'/synthetic/state'}),/FIXED_MANAGEMENT_PATH_REQUIRED/);
 assert.throws(()=>createMemoryCenterController({database:'/synthetic/memory.sqlite3',index:'/elsewhere/index.sqlite3',python:'/fixed/python',worker:'/fixed/worker',stateDirectory:'/synthetic/state'}),/FIXED_MANAGEMENT_PATH_REQUIRED/);
});

test('A rejected request leaves current maintenance in the hands of its owner',async()=>{
 const x=fixture();
 let signalQuiescing,releaseQuiesce;
 const quiescing=new Promise(resolve=>{signalQuiescing=resolve;});
 const quiesceResult=new Promise(resolve=>{releaseQuiesce=resolve;});
 const activeImporter={quiesce(){signalQuiescing();return quiesceResult;}};
 let transition;
 try{
  const center=x.create({activeImporter});await center.initialize();
  const preview=await center.preview({action:'reset'});assert.equal(preview.ok,true,preview.code);
  transition=center.commit({previewId:preview.previewId,confirmation:'RESET'});
  await quiescing;
  assert.equal((await center.commit({})).code,'INVALID_MANAGEMENT_CONFIRMATION');
  assert.equal(center.isBusy(),true);
  assert.deepEqual(x.events,['maintenance:true']);
 }finally{
  releaseQuiesce({ok:false,code:'SYNTHETIC_QUIESCE_STOPPED'});
  if(transition)await transition;
  await x.close();
 }
 assert.equal((await transition).code,'SYNTHETIC_QUIESCE_STOPPED');
 assert.deepEqual(x.events,['maintenance:true','maintenance:false']);
});

test('A concurrent GUI Reader is coordinated before the first actual pipeline call, without retrying a returned failed write',async()=>{
 const x=fixture();try{const file=path.join(x.sources,'concurrent.md');fs.writeFileSync(file,'決策：來源記憶保留版本。\n\n下一步：核對排程來源。');x.setPicked([file]);const c=x.create();await c.initialize();const p=await c.pick({kind:'files',snapshot_id:'snapshot-a',project:'Concurrent synthetic project'});assert.equal(p.ok,true,p.code);
  const guiRead=x.bridge.refresh();assert.equal(x.bridge.isBusy(),true);const started=await c.start({project:'Concurrent synthetic project',snapshot_id:'snapshot-a',approved:true,token:p.source_preview.token,automatic:false});assert.equal(started.ok,true,started.code);assert.equal((await guiRead).ok,true);
  const s=await idle(c,x.bridge);assert.equal(s.phase,'completed');assert.equal(s.counts.saved,2);assert.equal(s.counts.failed,0);assert.equal(s.counts.unknown,0);const read=await x.bridge.refresh();assert.equal(read.ok,true,read.code);assert.equal(read.state.nodes.length,4);
 }finally{await x.close();}
});

test('Successful reset with blocked subsequent Reader is reported as completed transition plus failed readback, never a fake Snapshot',async()=>{
 const x=fixture();try{const c=x.create({bridge:{...x.bridge,refresh:async()=>({ok:false,code:'SYNTHETIC_READBACK_BLOCKED'})}});await c.initialize();const r=await confirm(c,'reset');assert.equal(r.ok,false);assert.equal(r.code,'STORE_TRANSITION_READBACK_BLOCKED');assert.equal(r.store_transition_completed,true);assert.equal(r.state,null);assert.deepEqual(r.readback,{ok:false,code:'SYNTHETIC_READBACK_BLOCKED'});assert.equal(x.manager('status').counts.memories,0);assert.equal(c.isBlocked(),false);assert.equal(fs.existsSync(path.join(x.stateDirectory,'memory-center-transition-v1.json')),false);
  const real=await x.bridge.refresh();assert.equal(real.ok,true,real.code);assert.equal(real.state.nodes.length,0);
 }finally{await x.close();}
});


test('Interrupted pipeline state remains preserved and inspectable instead of aborting the entire App initialization',async()=>{
 const x=fixture();try{const pending=path.join(x.stateDirectory,'knowledge-pipeline-v1.json.pending');const original=Buffer.from('synthetic interrupted state');fs.writeFileSync(pending,original,{mode:0o600});const c=x.create();await c.initialize();assert.equal(c.isBlocked(),true);const s=await c.status();assert.equal(s.management.enabled,true);assert.equal(s.management.requires_recovery,true);assert.equal(c.pipelineStatus().code,'PIPELINE_STATE_RECOVERY_REQUIRED');assert.deepEqual(fs.readFileSync(pending),original);const p=await c.preview({action:'reset'});assert.equal(p.ok,false);assert.equal((await x.bridge.refresh()).state.nodes.length,2);
 }finally{await x.close();}
});

test('RC4: replacing a scope rejects late sources, stale starts and rebuild approval before reset',async()=>{
 const x=fixture();try{
  const c=x.create();await c.initialize();
  const A={project:'Alpha',snapshot_id:'snapshot-a'},B={...A,project:'Beta'};
  x.setPicked([x.sources]);fs.writeFileSync(path.join(x.sources,'one.txt'),'Synthetic folder');
  const pick=()=>c.pick({...A,kind:'folder'});
  const late=pick();c.invalidateImportScope('project');c.invalidateImportScope('project');
  assert.equal((await late).ok,false);
  for(const wrong of [B,{project:''},{snapshot_id:'other'},{approved:false}]){
   const source=await pick();assert.ok(source.ok,source.code);
   const start={...A,token:source.source_preview.token,approved:true,automatic:true};
   assert.equal((await c.start({...start,...wrong})).ok,false);
   if(wrong.approved!==false)assert.equal((await c.start(start)).ok,false,'a scope mismatch invalidates the token');
   const replacement=await pick();assert.ok(replacement.ok,replacement.code);
   const rebuild={...A,action:'rebuild',sourceToken:replacement.source_preview.token,approved:true};
   assert.equal((await c.preview({...rebuild,...wrong})).ok,false);
   if(wrong.approved!==false)assert.equal((await c.preview(rebuild)).ok,false);
  }
  const old=await pick();assert.ok(old.ok,old.code);
  const token=old.source_preview.token;
  const start={...A,token,approved:true,automatic:true};
  const rebuild={...A,action:'rebuild',sourceToken:token,approved:true};
  const reviewed=await c.preview(rebuild);assert.ok(reviewed.ok,reviewed.code);
  c.invalidateImportScope('project');c.invalidateImportScope('project');
  assert.equal((await c.start(start)).ok,false);
  assert.equal((await c.preview(rebuild)).ok,false);
  assert.equal((await c.commit({...A,previewId:reviewed.previewId,confirmation:'RESET'})).ok,false);
  const fresh=await pick();assert.ok(fresh.ok,fresh.code);
  const pending=c.preview({...rebuild,sourceToken:fresh.source_preview.token});
  c.invalidateImportScope();assert.equal((await pending).ok,false);
  assert.equal(c.generation(),'1');assert.equal(x.manager('status').counts.memories,2);
  assert.equal(x.manager('status').backups.length,0);
 }finally{await x.close();}
});

test('RC4: approved rebuild must still match the live database after asynchronous quiescence',async()=>{
 const x=fixture();try{
  const snapshot=(await x.bridge.refresh()).state;
  const getSnapshotId=()=>x.bridge.isCurrentSnapshot(snapshot)?snapshot.snapshot_id:null;
  const c=x.create({getSnapshotId,activeImporter:{async quiesce(){c.invalidateImportScope('project');return {ok:true};}}});
  await c.initialize();
  const a={project:'Alpha',snapshot_id:snapshot.snapshot_id};
  x.setPicked([x.sources]);fs.writeFileSync(path.join(x.sources,'one.txt'),'Synthetic folder');
  const v=await c.pick({...a,kind:'folder'});assert.ok(v.ok,v.code);
  const p=await c.preview({...a,action:'rebuild',sourceToken:v.source_preview.token,approved:true});
  assert.ok(p.ok,p.code);
  const result=await c.commit({...a,previewId:p.previewId,confirmation:'RESET'});
  assert.equal(result.ok,false);assert.equal(c.generation(),'1');assert.equal(c.isBlocked(),false);
  assert.equal(x.manager('status').backups.length,0);
  const second=await c.pick({...a,kind:'folder'});assert.ok(second.ok,second.code);
  x.add('changed','Synthetic database changed outside the window');
  const start=await c.start({...a,token:second.source_preview.token,approved:true});
  assert.equal(start.ok,false);assert.equal(c.pipelineStatus().pipeline.job_id,null);
 }finally{await x.close();}
});
