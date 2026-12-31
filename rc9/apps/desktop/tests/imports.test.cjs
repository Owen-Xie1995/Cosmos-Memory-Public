'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createImportManager}=require('../import_manager.cjs');
function setup(){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-import-check-')));for(const d of ['source','state'])fs.mkdirSync(path.join(root,d),{mode:0o700});let picked=null,calls=[],pending=null,n=0,unknown=false;const bridge={async preview(op){pending=op;return{ok:true,previewId:'p'};},async commit(){if(unknown)return{ok:false,code:'CORE_LOST_RECEIPT',write_outcome:'UNKNOWN'};const op=pending;calls.push(op);return{ok:true,last_write:{action:op.action,memory_id:'star-'+String(++n).padStart(12,'0')}};}};const options={getSnapshotId:()=>'snapshot-a',dialog:{async showOpenDialog(){return{canceled:false,filePaths:[picked]};}},getWindow:()=>null,bridge,stateDirectory:path.join(root,'state')};return{root,source:path.join(root,'source'),calls,options,pick:p=>picked=p,unknown:()=>unknown=true};}
test('manual: preview, exact bytes hash, project, duplicate suppression and changed-file new version',async()=>{const x=setup(),p=path.join(x.source,'需求.md');fs.writeFileSync(p,'手動與自動匯入須寫入相同資料庫。');x.pick(p);const m=createImportManager(x.options);try{let r=await m.importPick(scope('匯入功能'));assert.equal(r.ok,true);assert.equal(x.calls.length,0);assert.deepEqual(r.import_preview.scope,['匯入功能']);r=await m.importCommit({...scope('匯入功能'),token:r.import_preview.token});assert.equal(r.imported,1);assert.equal(x.calls[0].galaxy,'匯入功能');assert.match(x.calls[0].source,/sha256=/);r=await m.importPick(scope('匯入功能'));r=await m.importCommit({...scope('匯入功能'),token:r.import_preview.token});assert.equal(r.skipped,1);assert.equal(x.calls.length,1);fs.writeFileSync(p,'原始檔案改變後，另存新草稿。');r=await m.importPick(scope('匯入功能'));r=await m.importCommit({...scope('匯入功能'),token:r.import_preview.token});assert.equal(r.imported,1);assert.equal(x.calls.length,2);}finally{m.shutdown();}});
test('changed preview and symlink are rejected before a write',async()=>{const x=setup(),p=path.join(x.source,'需求.txt');fs.writeFileSync(p,'這是使用者選取的來源。');x.pick(p);const m=createImportManager(x.options);try{let r=await m.importPick(scope('來源核對'));fs.appendFileSync(p,'新增內容。');r=await m.importCommit({...scope('來源核對'),token:r.import_preview.token});assert.equal(r.code,'IMPORT_SOURCE_CHANGED');assert.equal(x.calls.length,0);const link=path.join(x.source,'別名.txt');fs.symlinkSync(p,link);x.pick(link);r=await m.importPick(scope('來源核對'));assert.equal(r.code,'SOURCE_SYMLINK_REJECTED');}finally{m.shutdown();}});
test('automatic: explicit folder, nested files, unchanged skip, source change and restart/disable',async()=>{const x=setup();fs.mkdirSync(path.join(x.source,'nested'));const p=path.join(x.source,'nested','進度.md');fs.writeFileSync(p,'自動匯入只讀明示選取的資料夾。');x.pick(x.source);let m=createImportManager(x.options);try{assert.equal(m.autoStatus().enabled,false);let r=await m.autoPick(scope('資料夾匯入'));await m.autoEnable({...scope('資料夾匯入'),token:r.token});await m.scanNow();assert.equal(x.calls.length,1);await m.scanNow();assert.equal(x.calls.length,1);m.shutdown();m=createImportManager(x.options);await m.scanNow();assert.equal(x.calls.length,1);fs.appendFileSync(p,'檔案變更需要保存新版。');await m.scanNow();assert.equal(x.calls.length,2);await m.autoDisable();fs.appendFileSync(p,'停止後不得繼續匯入。');await m.scanNow();assert.equal(x.calls.length,2);}finally{m.shutdown();}});
test('long text keeps all non-whitespace content and unknown writes stop automatic use',async()=>{const x=setup(),p=path.join(x.source,'長文.md');const text='來源與範圍。'.repeat(4000);fs.writeFileSync(p,text);x.pick(p);let blocked=false;const m=createImportManager({...x.options,onUnknown:()=>blocked=true});try{let r=await m.importPick(scope('長文匯入'));assert.ok(r.import_preview.records_count>1);r=await m.importCommit({...scope('長文匯入'),token:r.import_preview.token});assert.equal(x.calls.map(c=>c.content).join(''),text);fs.writeFileSync(p,'接續內容不能在不明回執後重送。');x.unknown();r=await m.importPick(scope('長文匯入'));r=await m.importCommit({...scope('長文匯入'),token:r.import_preview.token});assert.equal(r.ok,false);assert.equal(blocked,true);assert.equal(m.autoStatus().enabled,false);}finally{m.shutdown();}});
test('Codex export routing excludes analysis/tools and tool-only appends do not duplicate memories',async()=>{const x=setup(),p=path.join(x.source,'對話.jsonl');const events=[{type:'session_meta',payload:{cwd:'/work/論文檢查'}},{type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'請保留論文檢查的來源。'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'analysis',content:[{type:'output_text',text:'not-imported-reasoning'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'final',content:[{type:'output_text',text:'來源仍需核對。'}]}}];fs.writeFileSync(p,events.map(JSON.stringify).join('\n')+'\n');x.pick(p);const m=createImportManager(x.options);try{let r=await m.importPick(scope(''));assert.deepEqual(r.import_preview.scope,['論文檢查']);await m.importCommit({...scope(''),token:r.import_preview.token});assert.equal(x.calls.length,1);assert.equal(x.calls[0].galaxy,'論文檢查');assert.ok(!x.calls[0].content.includes('not-imported-reasoning'));fs.appendFileSync(p,JSON.stringify({type:'item.completed',item:{type:'command_execution',aggregated_output:'not-imported-tool-output'}})+'\n');r=await m.importPick(scope(''));r=await m.importCommit({...scope(''),token:r.import_preview.token});assert.equal(r.imported,0);assert.equal(x.calls.length,1);}finally{m.shutdown();}});

test('Codex exec export without session metadata is parsed',()=>{const{exportedGroups}=require('../import_manager.cjs');const x=exportedGroups(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'來源與工作進度已保存。'}}),' .jsonl'.trim(),'原生接續');assert.equal(x[0].name,'原生接續');assert.ok(x[0].text.includes('來源與工作進度'));});

test('progress reports actual completed chunks while a later write is pending; history stays bounded and contains no source text',async()=>{
 const x=setup(),p=path.join(x.source,'private-title.md');fs.writeFileSync(p,'sensitive-source-body '.repeat(340));x.pick(p);
 const commit=x.options.bridge.commit;let release,entered;const waiting=new Promise(resolve=>entered=resolve);let count=0;
 x.options.bridge.commit=async()=>{count++;if(count===2){entered();await new Promise(resolve=>release=resolve);}return commit();};
 const m=createImportManager(x.options);
 try{
  let preview=await m.importPick(scope('Progress'));const total=preview.import_preview.records_count;assert.ok(total>1);
  const pending=m.importCommit({...scope('Progress'),token:preview.import_preview.token});await waiting;let status=m.autoStatus();
  assert.equal(status.progress.phase,'importing');assert.equal(status.progress.total,total);assert.equal(status.progress.processed,1);assert.equal(status.progress.imported,1);assert.equal(status.progress.failed,0);
  release();const result=await pending;assert.equal(result.ok,true);status=m.autoStatus();assert.equal(status.progress.phase,'completed');assert.equal(status.progress.processed,total);assert.equal(status.progress.imported,total);
  preview=await m.importPick(scope('Progress'));await m.importCommit({...scope('Progress'),token:preview.import_preview.token});status=m.autoStatus();assert.equal(status.progress.imported,0);assert.equal(status.progress.skipped,total);assert.equal(status.progress.processed,total);
  for(let i=0;i<6;i++){fs.writeFileSync(p,'changed source '+i);preview=await m.importPick(scope('Progress'));await m.importCommit({...scope('Progress'),token:preview.import_preview.token});}
  status=m.autoStatus();assert.equal(status.history.length,5);const summary=JSON.stringify({progress:status.progress,history:status.history});assert.ok(!summary.includes('private-title'));assert.ok(!summary.includes(x.root));assert.ok(!summary.includes('sensitive-source-body'));
  status.history[0].imported=999;status.progress.imported=999;assert.notEqual(m.autoStatus().progress.imported,999);assert.notEqual(m.autoStatus().history[0].imported,999);
 }finally{if(release)release();m.shutdown();}
});

test('failed and UNKNOWN import progress never claims completed or a successful new record',async()=>{
 const x=setup(),p=path.join(x.source,'receipt.md');fs.writeFileSync(p,'Synthetic source awaiting an actual receipt.');x.pick(p);const m=createImportManager(x.options);
 try{
  let preview=await m.importPick(scope('Unknown'));x.unknown();const result=await m.importCommit({...scope('Unknown'),token:preview.import_preview.token});assert.equal(result.ok,false);
  const status=m.autoStatus();assert.equal(status.progress.phase,'outcome_unknown');assert.equal(status.progress.imported,0);assert.equal(status.progress.failed,1);assert.equal(status.history[0].phase,'outcome_unknown');assert.equal(x.calls.length,0);
 }finally{m.shutdown();}
});

test('SQLite import progress counts rows and preserved links and skips the whole known source',async()=>{
 const crypto=require('node:crypto'),x=setup(),p=path.join(x.source,'selected.sqlite3');fs.writeFileSync(p,'synthetic database-reader test source');x.pick(p);
 const rows=[1,2].map(i=>({id:'old-'+i,galaxy:'Database project',kind:'fact',title:'Record '+i,content:'Synthetic row body '+i,source:'synthetic://source/'+i,tags:'[]'}));
 const links=[{from_id:'old-2',to_id:'old-1',relation:'related'}];
 const m=createImportManager({...x.options,databaseReader:async()=>({rows,links,source_sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')})});
 try{
  let preview=await m.importExistingPreview(scope('')),result=await m.importExistingCommit({...scope(''),token:preview.import_preview.token});assert.equal(result.ok,true);assert.equal(result.imported,2);assert.equal(x.calls.length,3);
  let status=m.autoStatus();assert.equal(status.progress.phase,'completed');assert.equal(status.progress.total,3);assert.equal(status.progress.processed,3);assert.equal(status.progress.imported,3);assert.equal(status.progress.failed,0);assert.equal(status.progress_unit,'records_and_links');
  preview=await m.importExistingPreview(scope(''));result=await m.importExistingCommit({...scope(''),token:preview.import_preview.token});assert.equal(result.imported,0);assert.equal(x.calls.length,3);status=m.autoStatus();assert.equal(status.progress.skipped,3);assert.equal(status.progress.processed,3);
 }finally{m.shutdown();}
});

const scope = project => ({project, snapshot_id:'snapshot-a'});
test('RC4: a native folder selection is single-scope, never a bearer token',async t=>{
 const x=setup();x.pick(x.source);
 let snapshot='snapshot-a';
 const m=createImportManager({...x.options,getSnapshotId:()=>snapshot});
 t.after(()=>{m.shutdown();fs.rmSync(x.root,{recursive:true});});
 const A=scope('Alpha'), B=scope('Beta');
 for(const wrong of [token=>token,token=>({...B,token}),token=>({...A,token,snapshot_id:'prior'}),token=>({...scope(''),token})]){
  const pick=await m.autoPick(A);assert.ok(pick.ok,pick.code);
  assert.equal((await m.autoEnable(wrong(pick.token))).ok,false);
  assert.equal(m.autoStatus().enabled,false);
 }
 const old=await m.autoPick(A);
 m.invalidateImportScope('project');m.invalidateImportScope('project');
 assert.equal((await m.autoEnable({...A,token:old.token})).ok,false);
 const late=await m.autoPick(A);snapshot='snapshot-b';
 assert.equal((await m.autoEnable({...A,token:late.token})).ok,false);
 snapshot=A.snapshot_id;
 const fresh=await m.autoPick(A);
 assert.equal((await m.autoEnable({...A,token:fresh.token})).ok,true);
 m.invalidateImportScope();assert.equal(m.autoStatus().enabled,true);
 m.invalidateImportScope('project');assert.equal(m.autoStatus().enabled,false);
 assert.deepEqual(x.calls,[]);
});
test('RC4: delayed picker and both manual commit routes reject superseded selections',async t=>{
 const x=setup(), A=scope('Alpha'), file=path.join(x.source,'alpha.md');
 fs.writeFileSync(file,'Synthetic note');x.pick(file);
 const m=createImportManager({...x.options,getSnapshotId:()=>A.snapshot_id,databaseReader:async()=>({source_sha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'),rows:[],links:[]})});
 t.after(()=>{m.shutdown();fs.rmSync(x.root,{recursive:true});});
 for(const [pick,commit] of [['importPick','importCommit'],['importExistingPreview','importExistingCommit']]){
  const r=await m[pick](A);assert.ok(r.ok,r.code);m.invalidateImportScope('project');
  assert.equal((await m[commit]({...A,token:r.import_preview.token})).ok,false);
 }
 for(const pick of ['autoPick','importPick','importExistingPreview']){
  x.pick(pick==='autoPick'?x.source:file);
  const pending=m[pick](A);m.invalidateImportScope('project');
  assert.equal((await pending).ok,false);
 }
 assert.deepEqual(x.calls,[]);
});

test('RC4: a project change during Core preview prevents any unissued import writes',async t=>{
 for(const kind of ['text','database','folder']){
  const x=setup(), A=scope('Alpha'),file=path.join(x.source,'source.txt');
  fs.writeFileSync(file,'Synthetic note');x.pick(kind==='folder'?x.source:file);
  const m=createImportManager({...x.options,databaseReader:async()=>({
   source_sha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
   rows:[{id:'x',galaxy:'Other',content:'Synthetic',tags:'[]'}],links:[]})});
  t.after(()=>{m.shutdown();fs.rmSync(x.root,{recursive:true});});
  const save=x.options.bridge.preview;
  x.options.bridge.preview=async op=>{const v=await save(op);m.invalidateImportScope('project');return v;};
  if(kind==='folder'){
   const picked=await m.autoPick(A);await m.autoEnable({...A,token:picked.token});await m.scanNow();
  }else{
   const v=await (kind==='database'?m.importExistingPreview(A):m.importPick(A));
   assert.deepEqual(v.import_preview.scope,['Alpha']);
   const request={...A,token:v.import_preview.token};
   const result=await (kind==='database'?m.importExistingCommit(request):m.importCommit(request));
   assert.equal(result.ok,false);
  }
  assert.deepEqual(x.calls,[]);
 }
});

test('RC4: finish an already dispatched chunk, retain its ID and require a new review for the remainder',async t=>{
 const x=setup(),a=scope('Alpha'),f=path.join(x.source,'chunks.txt');
 fs.writeFileSync(f,'x'.repeat(6400));x.pick(f);
 const m=createImportManager(x.options);
 t.after(()=>{m.shutdown();fs.rmSync(x.root,{recursive:true});});
 const commit=x.options.bridge.commit;
 let release,entered;
 const first=new Promise(resolve=>entered=resolve);
 x.options.bridge.commit=async()=>{entered();await new Promise(resolve=>release=resolve);return commit();};
 const pick=await m.importPick(a);
 const writing=m.importCommit({...a,token:pick.import_preview.token});
 await first;m.invalidateImportScope('project');release();
 assert.equal((await writing).ok,false);assert.equal(x.calls.length,1);
 const state=JSON.parse(fs.readFileSync(path.join(x.options.stateDirectory,'imports-v1.json')));
 assert.deepEqual(Object.values(state.seen)[0].ids,['star-000000000001']);
 x.options.bridge.commit=commit;
 const next=await m.importPick(a);
 const result=await m.importCommit({...a,token:next.import_preview.token});
 assert.ok(result.ok,result.code);assert.equal(result.imported,2);assert.equal(x.calls.length,3);
});

test('RC6 exact project binds preview and commit even when names differ only at the edges', async t => {
 const x=setup(),file=path.join(x.source,'handbook.md'),m=createImportManager(x.options);
 t.after(()=>{m.shutdown();fs.rmSync(x.root,{recursive:true});});
 fs.writeFileSync(file,'Synthetic scope check');x.pick(file);
 const exact=scope(' Atlas ');
 const picked=await m.importPick(exact);
 assert.ok(picked.ok,picked.code);
 assert.deepEqual(picked.import_preview.scope,[exact.project]);
 const stale=await m.importCommit({...scope('Atlas'),token:picked.import_preview.token});
 assert.equal(stale.ok,false);
 assert.equal(x.calls.length,0);
 const fresh=await m.importPick(exact);
 assert.ok((await m.importCommit({...exact,token:fresh.import_preview.token})).ok);
 assert.equal(x.calls[0].galaxy,exact.project);
 assert.equal((await m.importPick(scope('   '))).ok,false);
});

function guardedImport(t, kind='text', text='Sample') {
 const x=setup(),file=path.join(x.source,kind==='text'?'sample.md':'sample.db');
 fs.writeFileSync(file,text);x.pick(file);
 const options={...x.options,databaseReader:async()=>({
  source_sha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
  rows:['a','b'].map(id=>({id,galaxy:'Other',content:id,tags:'[]'})),
  links:[{from_id:'a',to_id:'b',relation:'related'}]})};
 let manager=createImportManager(options);
 t.after(()=>{manager.shutdown();fs.rmSync(x.root,{recursive:true});});
 const [pick,commit]=kind==='text'?['importPick','importCommit']:['importExistingPreview','importExistingCommit'];
 return {...x,file,current:()=>manager,reopen(){manager.shutdown();manager=createImportManager(options);},
  async attempt(project=' Atlas '){
   const request=scope(project),preview=await manager[pick](request);
   assert.ok(preview.ok,preview.code);
   return manager[commit]({...request,token:preview.import_preview.token});
  }};
}

const refused=()=>({ok:false,code:'USER_STORE_BUSY_OR_RECOVERY_REQUIRED',write_outcome:'NOT_WRITTEN'});

test('RC6: a rejected preview or writer refusal allows a fresh explicit import after restart',async t=>{
 for(const kind of ['text','database'])for(const phase of ['preview','commit']){
  const x=guardedImport(t,kind),bridge=x.options.bridge,original=bridge[phase];
  bridge[phase]=async()=>phase==='preview'?{ok:false,code:'BUSY'}:refused();
  assert.equal((await x.attempt()).code,phase==='preview'?'BUSY':refused().code);
  assert.equal(x.calls.length,0);
  bridge[phase]=original;x.reopen();
  const fresh=await x.attempt();assert.ok(fresh.ok,fresh.code);
  assert.equal(x.calls.length,kind==='text'?1:3);
  assert.equal(x.calls[0].galaxy,' Atlas ');
 }
});

test('RC6: a later refusal preserves committed chunks and blocks partial database replays',async t=>{
 for(const [kind,stop] of [['text',2],['database',2],['database',3]]){
  const x=guardedImport(t,kind,'a'.repeat(6200)),bridge=x.options.bridge,commit=bridge.commit;
  let n=0;bridge.commit=async()=>++n===stop?refused():commit();
  assert.equal((await x.attempt()).code,refused().code);
  assert.equal(x.calls.length,stop-1);x.reopen();
  const fresh=await x.attempt();
  if(kind==='text'){
   assert.ok(fresh.ok,fresh.code);assert.equal(fresh.imported,2);
   assert.equal(new Set(x.calls.map(call=>call.source)).size,3);
   assert.equal(x.calls.length,3);
  }else{
   assert.equal(fresh.code,'IMPORT_PARTIAL_REVIEW_REQUIRED');
   assert.equal(x.calls.length,stop-1);
  }
 }
});

test('RC6: a refused watch stops until approval and a missing receipt stays unknown across restarts',async t=>{
 const x=guardedImport(t),s=scope(' Atlas '),bridge=x.options.bridge,commit=bridge.commit;
 x.pick(x.source);let attempts=0;bridge.commit=async()=>{attempts++;return refused();};
 const m=x.current(),selection=await m.autoPick(s);
 await m.autoEnable({...s,token:selection.token});await m.scanNow();await m.scanNow();
 assert.equal(m.autoStatus().enabled,false);assert.equal(attempts,1);
 x.reopen();x.pick(x.file);bridge.commit=commit;x.unknown();
 assert.equal((await x.attempt()).code,'CORE_LOST_RECEIPT');
 x.reopen();assert.equal((await x.attempt()).code,'IMPORT_PREVIOUS_OUTCOME_UNKNOWN');
 assert.equal(x.calls.length,0);
});

test('RC6: a literal source-project destination and automatic source grouping have separate receipts',async t=>{
 for(const [first,second] of [['','source-project'],['source-project','']]){
  const x=guardedImport(t);
  assert.equal((await x.attempt(first)).imported,1);
  x.current().invalidateImportScope('project');x.reopen();
  assert.equal((await x.attempt(second)).imported,1);
  assert.equal((await x.attempt(first)).skipped,1);
  assert.equal((await x.attempt(second)).skipped,1);
  assert.deepEqual(x.calls.map(c=>c.galaxy),[first||'source',second||'source']);
 }
});

test('RC6: legacy grouping receipts recognize matching content and never infer a missing outcome',async t=>{
 for(const status of ['complete','in_progress']){
  const x=guardedImport(t),file=path.join(x.options.stateDirectory,'imports-v1.json');
  const {sha256,content_hash}=require('../import_manager.cjs').textFile(x.file,'');
  const seen={['source-project\n'+x.file]:{status,sha256,content_hash,ids:['star-000000000042']}};
  fs.writeFileSync(file,JSON.stringify({format:'cosmos-local-imports-v1',generation:'legacy',enabled:false,seen}),{mode:0o600});
  x.reopen();
  if(status==='complete'){
   assert.equal((await x.attempt('')).skipped,1);
   assert.equal((await x.attempt('source-project')).imported,1);
  }else{
   for(const project of ['','source-project'])assert.equal((await x.attempt(project)).code,'IMPORT_PREVIOUS_OUTCOME_UNKNOWN');
   assert.equal(x.calls.length,0);
  }
 }
});

test('RC6: a refused change keeps the last successful receipt for the same source',async t=>{
 const x=guardedImport(t),bridge=x.options.bridge,commit=bridge.commit;
 assert.equal((await x.attempt()).imported,1);
 fs.writeFileSync(x.file,'Updated');bridge.commit=async()=>refused();
 assert.equal((await x.attempt()).code,refused().code);
 fs.writeFileSync(x.file,'Sample');bridge.commit=commit;x.reopen();
 assert.equal((await x.attempt()).skipped,1);assert.equal(x.calls.length,1);
});

test('RC6: a success without a saved ID or a failed read after commit cannot release the reservation',async t=>{
 for(const reply of [{ok:true,last_write:{}},{ok:false,code:'READ_REJECTED',write_outcome:'NOT_WRITTEN',last_write:{memory_id:'star-000000000123'}}]){
  const x=guardedImport(t),bridge=x.options.bridge;let attempts=0;
  bridge.commit=async()=>{attempts++;return reply;};
  assert.equal((await x.attempt()).ok,false);
  x.reopen();
  assert.equal((await x.attempt()).code,'IMPORT_PREVIOUS_OUTCOME_UNKNOWN');
  assert.equal(attempts,1);
 }
});
