'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createImportManager}=require('../import_manager.cjs');
function setup(){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-import-check-')));for(const d of ['source','state'])fs.mkdirSync(path.join(root,d),{mode:0o700});let picked=null,calls=[],pending=null,n=0,unknown=false;const bridge={async preview(op){pending=op;return{ok:true,previewId:'p'};},async commit(){if(unknown)return{ok:false,code:'CORE_LOST_RECEIPT',write_outcome:'UNKNOWN'};const op=pending;calls.push(op);return{ok:true,last_write:{action:op.action,memory_id:'star-'+String(++n).padStart(12,'0')}};}};const options={dialog:{async showOpenDialog(){return{canceled:false,filePaths:[picked]};}},getWindow:()=>null,bridge,stateDirectory:path.join(root,'state')};return{root,source:path.join(root,'source'),calls,options,pick:p=>picked=p,unknown:()=>unknown=true};}
test('manual: preview, exact bytes hash, project, duplicate suppression and changed-file new version',async()=>{const x=setup(),p=path.join(x.source,'需求.md');fs.writeFileSync(p,'手動與自動匯入須寫入相同資料庫。');x.pick(p);const m=createImportManager(x.options);try{let r=await m.importPick({project:'匯入功能'});assert.equal(r.ok,true);assert.equal(x.calls.length,0);assert.deepEqual(r.import_preview.scope,['匯入功能']);r=await m.importCommit(r.import_preview.token);assert.equal(r.imported,1);assert.equal(x.calls[0].galaxy,'匯入功能');assert.match(x.calls[0].source,/sha256=/);r=await m.importPick({project:'匯入功能'});r=await m.importCommit(r.import_preview.token);assert.equal(r.skipped,1);assert.equal(x.calls.length,1);fs.writeFileSync(p,'原始檔案改變後，另存新草稿。');r=await m.importPick({project:'匯入功能'});r=await m.importCommit(r.import_preview.token);assert.equal(r.imported,1);assert.equal(x.calls.length,2);}finally{m.shutdown();}});
test('changed preview and symlink are rejected before a write',async()=>{const x=setup(),p=path.join(x.source,'需求.txt');fs.writeFileSync(p,'這是使用者選取的來源。');x.pick(p);const m=createImportManager(x.options);try{let r=await m.importPick({project:'來源核對'});fs.appendFileSync(p,'新增內容。');r=await m.importCommit(r.import_preview.token);assert.equal(r.code,'IMPORT_SOURCE_CHANGED');assert.equal(x.calls.length,0);const link=path.join(x.source,'別名.txt');fs.symlinkSync(p,link);x.pick(link);r=await m.importPick({project:'來源核對'});assert.equal(r.code,'SOURCE_SYMLINK_REJECTED');}finally{m.shutdown();}});
test('automatic: explicit folder, nested files, unchanged skip, source change and restart/disable',async()=>{const x=setup();fs.mkdirSync(path.join(x.source,'nested'));const p=path.join(x.source,'nested','進度.md');fs.writeFileSync(p,'自動匯入只讀明示選取的資料夾。');x.pick(x.source);let m=createImportManager(x.options);try{assert.equal(m.autoStatus().enabled,false);let r=await m.autoPick({project:'資料夾匯入'});await m.autoEnable(r.token);await m.scanNow();assert.equal(x.calls.length,1);await m.scanNow();assert.equal(x.calls.length,1);m.shutdown();m=createImportManager(x.options);await m.scanNow();assert.equal(x.calls.length,1);fs.appendFileSync(p,'檔案變更需要保存新版。');await m.scanNow();assert.equal(x.calls.length,2);await m.autoDisable();fs.appendFileSync(p,'停止後不得繼續匯入。');await m.scanNow();assert.equal(x.calls.length,2);}finally{m.shutdown();}});
test('long text keeps all non-whitespace content and unknown writes stop automatic use',async()=>{const x=setup(),p=path.join(x.source,'長文.md');const text='來源與範圍。'.repeat(4000);fs.writeFileSync(p,text);x.pick(p);let blocked=false;const m=createImportManager({...x.options,onUnknown:()=>blocked=true});try{let r=await m.importPick({project:'長文匯入'});assert.ok(r.import_preview.records_count>1);r=await m.importCommit(r.import_preview.token);assert.equal(x.calls.map(c=>c.content).join(''),text);fs.writeFileSync(p,'接續內容不能在不明回執後重送。');x.unknown();r=await m.importPick({project:'長文匯入'});r=await m.importCommit(r.import_preview.token);assert.equal(r.ok,false);assert.equal(blocked,true);assert.equal(m.autoStatus().enabled,false);}finally{m.shutdown();}});
test('Codex export routing excludes analysis/tools and tool-only appends do not duplicate memories',async()=>{const x=setup(),p=path.join(x.source,'對話.jsonl');const events=[{type:'session_meta',payload:{cwd:'/work/論文檢查'}},{type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'請保留論文檢查的來源。'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'analysis',content:[{type:'output_text',text:'not-imported-reasoning'}]}},{type:'response_item',payload:{type:'message',role:'assistant',channel:'final',content:[{type:'output_text',text:'來源仍需核對。'}]}}];fs.writeFileSync(p,events.map(JSON.stringify).join('\n')+'\n');x.pick(p);const m=createImportManager(x.options);try{let r=await m.importPick({project:''});assert.deepEqual(r.import_preview.scope,['論文檢查']);await m.importCommit(r.import_preview.token);assert.equal(x.calls.length,1);assert.equal(x.calls[0].galaxy,'論文檢查');assert.ok(!x.calls[0].content.includes('not-imported-reasoning'));fs.appendFileSync(p,JSON.stringify({type:'item.completed',item:{type:'command_execution',aggregated_output:'not-imported-tool-output'}})+'\n');r=await m.importPick({project:''});r=await m.importCommit(r.import_preview.token);assert.equal(r.imported,0);assert.equal(x.calls.length,1);}finally{m.shutdown();}});

test('Codex exec export without session metadata is parsed',()=>{const{exportedGroups}=require('../import_manager.cjs');const x=exportedGroups(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'來源與工作進度已保存。'}}),' .jsonl'.trim(),'原生接續');assert.equal(x[0].name,'原生接續');assert.ok(x[0].text.includes('來源與工作進度'));});

test('progress reports actual completed chunks while a later write is pending; history stays bounded and contains no source text',async()=>{
 const x=setup(),p=path.join(x.source,'private-title.md');fs.writeFileSync(p,'sensitive-source-body '.repeat(340));x.pick(p);
 const commit=x.options.bridge.commit;let release,entered;const waiting=new Promise(resolve=>entered=resolve);let count=0;
 x.options.bridge.commit=async()=>{count++;if(count===2){entered();await new Promise(resolve=>release=resolve);}return commit();};
 const m=createImportManager(x.options);
 try{
  let preview=await m.importPick({project:'Progress'});const total=preview.import_preview.records_count;assert.ok(total>1);
  const pending=m.importCommit(preview.import_preview.token);await waiting;let status=m.autoStatus();
  assert.equal(status.progress.phase,'importing');assert.equal(status.progress.total,total);assert.equal(status.progress.processed,1);assert.equal(status.progress.imported,1);assert.equal(status.progress.failed,0);
  release();const result=await pending;assert.equal(result.ok,true);status=m.autoStatus();assert.equal(status.progress.phase,'completed');assert.equal(status.progress.processed,total);assert.equal(status.progress.imported,total);
  preview=await m.importPick({project:'Progress'});await m.importCommit(preview.import_preview.token);status=m.autoStatus();assert.equal(status.progress.imported,0);assert.equal(status.progress.skipped,total);assert.equal(status.progress.processed,total);
  for(let i=0;i<6;i++){fs.writeFileSync(p,'changed source '+i);preview=await m.importPick({project:'Progress'});await m.importCommit(preview.import_preview.token);}
  status=m.autoStatus();assert.equal(status.history.length,5);const summary=JSON.stringify({progress:status.progress,history:status.history});assert.ok(!summary.includes('private-title'));assert.ok(!summary.includes(x.root));assert.ok(!summary.includes('sensitive-source-body'));
  status.history[0].imported=999;status.progress.imported=999;assert.notEqual(m.autoStatus().progress.imported,999);assert.notEqual(m.autoStatus().history[0].imported,999);
 }finally{if(release)release();m.shutdown();}
});

test('failed and UNKNOWN import progress never claims completed or a successful new record',async()=>{
 const x=setup(),p=path.join(x.source,'receipt.md');fs.writeFileSync(p,'Synthetic source awaiting an actual receipt.');x.pick(p);const m=createImportManager(x.options);
 try{
  let preview=await m.importPick({project:'Unknown'});x.unknown();const result=await m.importCommit(preview.import_preview.token);assert.equal(result.ok,false);
  const status=m.autoStatus();assert.equal(status.progress.phase,'outcome_unknown');assert.equal(status.progress.imported,0);assert.equal(status.progress.failed,1);assert.equal(status.history[0].phase,'outcome_unknown');assert.equal(x.calls.length,0);
 }finally{m.shutdown();}
});

test('SQLite import progress counts rows and preserved links and skips the whole known source',async()=>{
 const crypto=require('node:crypto'),x=setup(),p=path.join(x.source,'selected.sqlite3');fs.writeFileSync(p,'synthetic database-reader test source');x.pick(p);
 const rows=[1,2].map(i=>({id:'old-'+i,galaxy:'Database project',kind:'fact',title:'Record '+i,content:'Synthetic row body '+i,source:'synthetic://source/'+i,tags:'[]'}));
 const links=[{from_id:'old-2',to_id:'old-1',relation:'related'}];
 const m=createImportManager({...x.options,databaseReader:async()=>({rows,links,source_sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')})});
 try{
  let preview=await m.importExistingPreview(),result=await m.importExistingCommit(preview.import_preview.token);assert.equal(result.ok,true);assert.equal(result.imported,2);assert.equal(x.calls.length,3);
  let status=m.autoStatus();assert.equal(status.progress.phase,'completed');assert.equal(status.progress.total,3);assert.equal(status.progress.processed,3);assert.equal(status.progress.imported,3);assert.equal(status.progress.failed,0);assert.equal(status.progress_unit,'records_and_links');
  preview=await m.importExistingPreview();result=await m.importExistingCommit(preview.import_preview.token);assert.equal(result.imported,0);assert.equal(x.calls.length,3);status=m.autoStatus();assert.equal(status.progress.skipped,3);assert.equal(status.progress.processed,3);
 }finally{m.shutdown();}
});

test('autoEnable stays blocked after UNKNOWN and SQLite commit rejects post-preview symlink swap',async()=>{
 const crypto=require('node:crypto'),x=setup(),folder=path.join(x.source,'auto');fs.mkdirSync(folder);const note=path.join(folder,'note.md');fs.writeFileSync(note,'Synthetic note.');
 const m=createImportManager(x.options);
 try{
  x.pick(folder);const picked=await m.autoPick({project:'Guard'});assert.equal(picked.ok,true);
  m.stopUnknown();
  const enabled=await m.autoEnable(picked.token);assert.equal(enabled.ok,false);assert.equal(enabled.code,'IMPORT_WRITES_BLOCKED');
 }finally{m.shutdown();}
 const x2=setup(),db=path.join(x2.source,'swap.sqlite3'),other=path.join(x2.source,'other.sqlite3');
 fs.writeFileSync(db,'synthetic-bytes');fs.writeFileSync(other,'synthetic-bytes');x2.pick(db);
 const m2=createImportManager({...x2.options,databaseReader:async()=>({rows:[{id:'old-1',galaxy:'Swap',kind:'fact',title:'T',content:'C',source:'synthetic://swap/1',tags:['t']}],links:[],source_sha256:crypto.createHash('sha256').update(fs.readFileSync(db)).digest('hex')})});
 try{
  const preview=await m2.importExistingPreview();assert.equal(preview.ok,true);
  fs.unlinkSync(db);fs.symlinkSync(other,db);
  const res=await m2.importExistingCommit(preview.import_preview.token);assert.equal(res.ok,false);assert.equal(res.code,'SOURCE_SYMLINK_REJECTED');
  assert.equal(x2.calls.length,0);
 }finally{m2.shutdown();}
});
